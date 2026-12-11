"""Translations API for agents: /api/v1/glossary/, /api/v1/translations/, /api/v1/languages/.
Key scope: translations. Reference with examples: docs/API.en.md, section "Translations".

- Glossary: how to translate terms into each language (DeepL follows it).
- Translations of database texts (products, categories, FAQ…): view, fix by hand or give
  back to machine translation.
- Interface strings of languages added in the admin (buttons, menus, pages).
"""

from django.conf import settings
from django.contrib.contenttypes.models import ContentType
from django.core.cache import cache
from django.db import transaction
from rest_framework import generics, serializers, status
from rest_framework.response import Response
from rest_framework.views import APIView

from . import autotranslate, languages
from .agent_api import Agent, int_param, scope
from .i18n import _
from .models import ApiKey, ContentTranslation, GlossaryTerm, SiteLanguage

SCOPE = [scope(ApiKey.Scope.TRANSLATIONS)]


def deepl_failed(error):
    autotranslate.remember_error(error)
    return Response({"detail": _("Translation failed: {error}").format(error=error)}, status=status.HTTP_503_SERVICE_UNAVAILABLE)


def one_of(values):
    return _("One of: {values}.").format(values=", ".join(sorted(values)))


# ---------- Glossary ----------

class GlossarySerializer(serializers.ModelSerializer):
    class Meta:
        model = GlossaryTerm
        fields = ["id", "source", "language", "target", "note", "updated_at"]
        read_only_fields = ["id", "updated_at"]
        # A repeated term in POST is an edit, so uniqueness is checked by hand (see GlossaryView.post).
        validators = []

    def _line(self, value):
        value = value.strip()
        if "\t" in value or "\n" in value:
            raise serializers.ValidationError(_("No tabs or line breaks."))
        if not value:
            raise serializers.ValidationError(_("Cannot be empty."))
        return value

    def validate_source(self, value):
        return self._line(value)

    def validate_target(self, value):
        return self._line(value)

    def validate_language(self, value):
        targets = languages.translation_targets()
        if value not in targets:
            raise serializers.ValidationError(one_of(targets))
        return value

    def validate(self, attrs):
        if self.instance is not None:
            source = attrs.get("source", self.instance.source)
            language = attrs.get("language", self.instance.language)
            if GlossaryTerm.objects.filter(source=source, language=language).exclude(pk=self.instance.pk).exists():
                raise serializers.ValidationError({"source": _("This term is already in the glossary.")})
        return attrs


class GlossaryView(Agent, APIView):
    """GET ?language=: the glossary. POST: one term or a list; an existing term (same source
    and language) is updated."""

    permission_classes = SCOPE

    def get(self, request):
        terms = GlossaryTerm.objects.all()
        if request.query_params.get("language"):
            terms = terms.filter(language=request.query_params["language"])
        return Response(GlossarySerializer(terms, many=True).data)

    def post(self, request):
        items = request.data if isinstance(request.data, list) else [request.data]
        if not items or len(items) > 1000:
            return Response({"detail": _("Send a term or a list of up to 1000 terms.")}, status=status.HTTP_400_BAD_REQUEST)
        checked, errors = [], {}
        for index, item in enumerate(items):
            serializer = GlossarySerializer(data=item)
            if serializer.is_valid():
                checked.append(serializer.validated_data)
            else:
                errors[index] = serializer.errors
        if errors:
            return Response(errors if isinstance(request.data, list) else errors[0], status=status.HTTP_400_BAD_REQUEST)
        saved, created = [], 0
        with transaction.atomic():
            for data in checked:
                term, is_new = GlossaryTerm.objects.update_or_create(
                    source=data["source"], language=data["language"],
                    defaults={key: value for key, value in data.items() if key not in ("source", "language")},
                )
                created += is_new
                saved.append(term)
        result = GlossarySerializer(saved, many=True).data
        code = status.HTTP_201_CREATED if created else status.HTTP_200_OK
        return Response(result if isinstance(request.data, list) else result[0], status=code)


class GlossaryTermView(Agent, APIView):
    permission_classes = SCOPE

    def patch(self, request, pk):
        term = generics.get_object_or_404(GlossaryTerm, pk=pk)
        serializer = GlossarySerializer(term, data=request.data, partial=True)
        serializer.is_valid(raise_exception=True)
        serializer.save()
        return Response(serializer.data)

    def delete(self, request, pk):
        generics.get_object_or_404(GlossaryTerm, pk=pk).delete()
        return Response(status=status.HTTP_204_NO_CONTENT)


# ---------- Translations of database texts ----------

def model_names():
    """Short names of models with translations: product, category, shopcolor, productpart, service, faq, sitesettings."""
    return {model._meta.model_name: model for model in autotranslate.translatable_models()}


def translation_items(rows):
    """Translation rows → API answer, with the original text in the main language."""
    rows = list(rows)
    objects = {}
    for content_type_id in {row.content_type_id for row in rows}:
        model = ContentType.objects.get_for_id(content_type_id).model_class()
        ids = [row.object_id for row in rows if row.content_type_id == content_type_id]
        objects[content_type_id] = (model, model.objects.in_bulk(ids))
    items = []
    for row in rows:
        model, found = objects[row.content_type_id]
        obj = found.get(row.object_id)
        if obj is None:
            continue
        items.append({
            "id": row.pk, "model": model._meta.model_name, "object_id": row.object_id, "object": str(obj),
            "field": row.field, "language": row.language, "source": getattr(obj, row.field, ""),
            "text": row.text, "is_manual": row.is_manual, "updated_at": row.updated_at,
        })
    return items


def apply_change(obj, field, language, text=None, auto=False):
    """A hand-written translation (text) or machine translation again (auto)."""
    if auto:
        content_type = ContentType.objects.get_for_model(type(obj))
        ContentTranslation.objects.filter(content_type=content_type, object_id=obj.pk, field=field, language=language).delete()
        autotranslate.translate_object(obj, [language])
        autotranslate.bump_version()
    else:
        autotranslate.set_translation(obj, field, language, text)


class ChangeSerializer(serializers.Serializer):
    model = serializers.CharField()
    object_id = serializers.IntegerField()
    field = serializers.CharField()
    language = serializers.CharField()
    text = serializers.CharField(required=False, allow_blank=False, trim_whitespace=True)
    auto = serializers.BooleanField(required=False, default=False)

    def validate(self, attrs):
        model = model_names().get(attrs["model"])
        if model is None:
            raise serializers.ValidationError({"model": one_of(model_names())})
        if attrs["field"] not in model.translated_fields:
            raise serializers.ValidationError({"field": one_of(model.translated_fields)})
        targets = languages.translation_targets()
        if attrs["language"] not in targets:
            raise serializers.ValidationError({"language": one_of(targets)})
        if attrs["auto"] == ("text" in attrs):
            raise serializers.ValidationError(_('Send one of the two: "text" (your translation) or "auto": true (machine).'))
        obj = model.objects.filter(pk=attrs["object_id"]).first()
        if obj is None:
            raise serializers.ValidationError({"object_id": _("No such object.")})
        if not (getattr(obj, attrs["field"]) or "").strip():
            raise serializers.ValidationError({"field": _("The original text of this field is empty: nothing to translate.")})
        limit = model._meta.get_field(attrs["field"]).max_length
        if "text" in attrs and limit and len(attrs["text"]) > limit:
            raise serializers.ValidationError({"text": _("Not longer than {count} characters.").format(count=limit)})
        attrs["obj"] = obj
        return attrs


class TranslationsView(Agent, APIView):
    """GET: translations with filters. PATCH {"items": [...]}: fix many translations at once."""

    permission_classes = SCOPE

    def get(self, request):
        params = request.query_params
        rows = ContentTranslation.objects.order_by("content_type_id", "object_id", "field", "language")
        if params.get("language"):
            rows = rows.filter(language__in=params["language"].split(","))
        if params.get("model"):
            model = model_names().get(params["model"])
            if model is None:
                return Response({"model": [one_of(model_names())]}, status=status.HTTP_400_BAD_REQUEST)
            rows = rows.filter(content_type=ContentType.objects.get_for_model(model))
            if params.get("object_id"):
                rows = rows.filter(object_id=int_param(request, "object_id", 0, 0, 2**62))
        if params.get("field"):
            rows = rows.filter(field=params["field"])
        if params.get("manual") in ("true", "1", "false", "0"):
            rows = rows.filter(is_manual=params["manual"] in ("true", "1"))
        if params.get("q"):
            rows = rows.filter(text__icontains=params["q"])
        limit = int_param(request, "limit", 1000, 1, 10000)
        return Response(translation_items(rows[:limit]))

    def patch(self, request):
        items = request.data.get("items") if isinstance(request.data, dict) else None
        if not isinstance(items, list) or not items or len(items) > 500:
            return Response({"items": [_("A list of changes, up to 500 at once.")]}, status=status.HTTP_400_BAD_REQUEST)
        changes = [ChangeSerializer(data=item) for item in items]
        errors = {index: change.errors for index, change in enumerate(changes) if not change.is_valid()}
        if errors:
            return Response(errors, status=status.HTTP_400_BAD_REQUEST)
        try:
            for change in changes:
                data = change.validated_data
                apply_change(data["obj"], data["field"], data["language"], data.get("text"), data["auto"])
        except autotranslate.DeepLError as error:
            return deepl_failed(error)
        return Response({"updated": len(changes)})


class TranslationView(Agent, APIView):
    """PATCH {"text": "…"}: your own translation (no longer changed automatically);
    {"auto": true}: machine translation again."""

    permission_classes = SCOPE

    def get(self, request, pk):
        return Response(translation_items([generics.get_object_or_404(ContentTranslation, pk=pk)])[0])

    def patch(self, request, pk):
        row = generics.get_object_or_404(ContentTranslation, pk=pk)
        model = ContentType.objects.get_for_id(row.content_type_id).model_class()
        change = ChangeSerializer(data={
            "model": model._meta.model_name, "object_id": row.object_id, "field": row.field, "language": row.language,
            **{key: request.data[key] for key in ("text", "auto") if key in request.data},
        })
        change.is_valid(raise_exception=True)
        data = change.validated_data
        try:
            apply_change(data["obj"], row.field, row.language, data.get("text"), data["auto"])
        except autotranslate.DeepLError as error:
            return deepl_failed(error)
        row = ContentTranslation.objects.filter(
            content_type_id=row.content_type_id, object_id=row.object_id, field=row.field, language=row.language,
        ).first()
        return Response(translation_items([row])[0] if row else {"detail": _("The translation will be updated in a few seconds.")})


class TranslationStatusView(Agent, APIView):
    """GET: is machine translation on, DeepL usage, the last error. POST: translate everything missing now."""

    permission_classes = SCOPE

    def get(self, request):
        counts = {}
        for language, manual in ContentTranslation.objects.values_list("language", "is_manual"):
            entry = counts.setdefault(language, {"auto": 0, "manual": 0})
            entry["manual" if manual else "auto"] += 1
        return Response({
            "enabled": autotranslate.enabled(),
            "default_language": settings.DEFAULT_LANGUAGE,
            "targets": languages.translation_targets(),
            "usage": autotranslate.usage(),
            "last_error": autotranslate.last_error(),
            "running": bool(cache.get(autotranslate.ALL_LOCK)),
            "glossary_terms": GlossaryTerm.objects.count(),
            "models": {name: list(model.translated_fields) for name, model in sorted(model_names().items())},
            "translations": counts,
        })

    def post(self, request):
        if not autotranslate.enabled():
            return Response({"detail": _("Machine translation is off: DEEPL_API_KEY is not set.")}, status=status.HTTP_409_CONFLICT)
        autotranslate.in_background(autotranslate.translate_all_once)
        return Response({"started": True}, status=status.HTTP_202_ACCEPTED)


# ---------- Interface of languages added in the admin ----------

def flat(ref, path=()):
    """Strings of a dictionary: {"nav.shop": ("nav", "shop")}. Lists use the index: "steps.0.title"."""
    if isinstance(ref, dict):
        for key, item in ref.items():
            yield from flat(item, path + (key,))
    elif isinstance(ref, list):
        for index, item in enumerate(ref):
            yield from flat(item, path + (index,))
    elif isinstance(ref, str):
        yield ".".join(str(part) for part in path), path


def get_language(code):
    return generics.get_object_or_404(SiteLanguage, code=code)


class LanguagesView(Agent, APIView):
    permission_classes = SCOPE

    def get(self, request):
        result = [
            {"code": code, "name": name, "builtin": True, "is_active": True, "main": code == settings.DEFAULT_LANGUAGE}
            for code, name in languages.builtin().items()
        ]
        for item in SiteLanguage.objects.exclude(code__in=languages.builtin()):
            report = languages.check_translations(item.translations)[1]
            result.append({
                "code": item.code, "name": item.name, "builtin": False, "is_active": item.is_active, "main": False,
                "auto_translated": item.auto_translated, "coverage": report.coverage, "updated_at": item.updated_at,
            })
        return Response(result)


class LanguageStringsView(Agent, APIView):
    """GET ?q=: interface strings: key, main language, English and the translation.
    PATCH {"strings": {"key": "text" | null}}: fix them; null gives a string back to machine translation."""

    permission_classes = SCOPE

    def get(self, request, code):
        language = get_language(code)
        ref, english = languages.main_reference(), languages.english_reference() or {}
        query = (request.query_params.get("q") or "").lower()
        result = []
        for key, path in flat(ref):
            item = {
                "key": key, "source": autotranslate._at(ref, path), "en": autotranslate._at(english, path),
                "text": autotranslate._at(language.translations, path),
            }
            if query and not any(isinstance(value, str) and query in value.lower() for value in item.values()):
                continue
            result.append(item)
        return Response(result)

    def patch(self, request, code):
        language = get_language(code)
        strings = request.data.get("strings") if isinstance(request.data, dict) else None
        if not isinstance(strings, dict) or not strings:
            return Response({"strings": [_('{"key": "text"}; null gives a string back to machine translation.')]}, status=status.HTTP_400_BAD_REQUEST)
        ref = languages.main_reference()
        paths = dict(flat(ref))
        errors = {}
        for key, value in strings.items():
            if key not in paths:
                errors[key] = _("No such key (see GET …/strings/).")
            elif value is not None and (not isinstance(value, str) or not value.strip()):
                errors[key] = _("A text or null.")
            elif value is not None and languages.tokens(value) != languages.tokens(autotranslate._at(ref, paths[key])):
                need = ", ".join(languages.tokens(autotranslate._at(ref, paths[key]))) or _("no placeholders or tags")
                errors[key] = _("Placeholders and tags must match the original ({need}).").format(need=need)
        if errors:
            return Response(errors, status=status.HTTP_400_BAD_REQUEST)
        data = language.translations or {}
        removed = False
        for key, value in strings.items():
            if value is None:
                removed = True
                autotranslate._put(data, ref, paths[key], "")  # an empty place is translated again
            else:
                autotranslate._put(data, ref, paths[key], value)
        language.translations = data
        if removed and autotranslate.enabled():
            try:
                autotranslate.translate_interface(language)  # fills the empty places and saves
            except autotranslate.DeepLError as error:
                return deepl_failed(error)
        else:
            clean, _report = languages.check_translations(data)
            language.translations = clean
            language.save(update_fields=["translations", "updated_at"])
        return Response({"updated": len(strings)})
