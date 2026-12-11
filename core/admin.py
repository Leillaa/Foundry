"""Django admin: everything the team panel does not cover (site settings, services, FAQ,
languages, glossary, API keys) plus full access to the data."""

import json

from django import forms
from django.conf import settings
from django.contrib import admin, messages
from django.contrib.contenttypes.admin import GenericTabularInline
from django.http import HttpResponse
from django.shortcuts import get_object_or_404
from django.template.response import TemplateResponse
from django.urls import path, reverse
from django.utils.html import format_html, format_html_join
from django.utils.text import capfirst

from . import autotranslate, languages
from .i18n import _, gettext_lazy
from .models import (
    FAQ, ApiKey, Category, ContentTranslation, GlossaryTerm, Idea, IdeaFile, Lead, LeadFile, Product, ProductImage,
    ProductPart, Profile, Service, ShopColor, ShopEvent, SiteLanguage, SiteSettings, Task, TaskCategory, TaskItem,
)
from .security import check_upload


class BaseAdmin(admin.ModelAdmin):
    """Plain titles instead of Django's "Select X to change": they read badly in many languages."""

    def changelist_view(self, request, extra_context=None):
        title = capfirst(self.model._meta.verbose_name_plural)
        return super().changelist_view(request, {**(extra_context or {}), "title": title})

    def changeform_view(self, request, object_id=None, form_url="", extra_context=None):
        title = capfirst(self.model._meta.verbose_name)
        return super().changeform_view(request, object_id, form_url, {**(extra_context or {}), "title": title})


class TranslationInline(GenericTabularInline):
    """Translations of the object's texts. Machine ones update by themselves; a row edited
    here becomes a manual translation. Delete a row to get machine translation back."""

    model = ContentTranslation
    ct_field = "content_type"
    ct_fk_field = "object_id"
    extra = 0
    fields = ["field", "language", "text", "is_manual"]
    verbose_name_plural = gettext_lazy("Translations")

    def get_formset(self, request, obj=None, **kwargs):
        formset = super().get_formset(request, obj, **kwargs)
        form = formset.form
        fields = getattr(self.parent_model, "translated_fields", ())
        targets = languages.translation_targets()
        form.base_fields["field"].widget = forms.Select(choices=[(name, name) for name in fields])
        form.base_fields["language"].widget = forms.Select(choices=[(code, code) for code in targets])
        original_clean = form.clean

        def clean(self):
            data = original_clean(self)
            if self.has_changed() and "text" in self.changed_data:
                data["is_manual"] = True
                data["source_hash"] = ""
                self.instance.is_manual = True
            return data

        form.clean = clean
        return formset

    def has_add_permission(self, request, obj=None):
        return bool(obj and obj.pk)


class TranslatedAdmin(BaseAdmin):
    def get_inlines(self, request, obj):
        return [*super().get_inlines(request, obj), TranslationInline]

    def save_related(self, request, form, formsets, change):
        super().save_related(request, form, formsets, change)
        autotranslate.bump_version()


@admin.register(SiteSettings)
class SiteSettingsAdmin(TranslatedAdmin):
    def has_add_permission(self, request):
        return not SiteSettings.objects.exists()

    def has_delete_permission(self, request, obj=None):
        return False


@admin.register(Category)
class CategoryAdmin(TranslatedAdmin):
    list_display = ["name", "slug", "order"]
    list_editable = ["order"]
    prepopulated_fields = {"slug": ["name"]}


@admin.register(Service)
class ServiceAdmin(TranslatedAdmin):
    list_display = ["name", "slug", "order", "is_active"]
    list_editable = ["order", "is_active"]
    prepopulated_fields = {"slug": ["name"]}


class ProductImageInline(admin.TabularInline):
    model = ProductImage
    extra = 1
    fields = ["image", "order"]


@admin.register(ShopColor)
class ShopColorAdmin(TranslatedAdmin):
    list_display = ["swatch", "name", "hex", "finish", "order", "is_active"]
    list_display_links = ["swatch", "name"]
    list_editable = ["hex", "finish", "order", "is_active"]

    @admin.display(description="")
    def swatch(self, color):
        return format_html(
            '<span style="display:inline-block;width:22px;height:22px;border-radius:50%;background:{};'
            'box-shadow:inset 0 0 0 1px rgba(0,0,0,.15)"></span>', color.hex,
        )


class ProductPartForm(forms.ModelForm):
    class Meta:
        model = ProductPart
        fields = ["name", "model", "default_color", "keep_materials", "order"]

    def clean_model(self):
        model = self.cleaned_data["model"]
        # A new file is checked as in the panel: type, size and content.
        if model and hasattr(model, "content_type"):
            problem = check_upload(model, settings.PRODUCT_MODEL_EXTENSIONS, settings.PRODUCT_MODEL_MAX_MB)
            if problem:
                raise forms.ValidationError(problem)
        return model


class ProductPartInline(admin.TabularInline):
    model = ProductPart
    form = ProductPartForm
    extra = 0
    verbose_name_plural = gettext_lazy("3D viewer: parts the buyer can recolor separately")


@admin.register(Product)
class ProductAdmin(TranslatedAdmin):
    inlines = [ProductImageInline, ProductPartInline]
    filter_horizontal = ["colors"]
    list_display = ["title", "category", "price", "badge", "order", "is_published"]
    list_editable = ["price", "order", "is_published"]
    list_filter = ["category", "is_published"]
    search_fields = ["title"]


@admin.register(FAQ)
class FAQAdmin(TranslatedAdmin):
    list_display = ["question", "order", "is_published"]
    list_editable = ["order", "is_published"]


class LeadFileInline(admin.TabularInline):
    model = LeadFile
    extra = 0
    can_delete = False
    fields = ["download_link"]
    readonly_fields = ["download_link"]

    def has_add_permission(self, request, obj=None):
        return False

    @admin.display(description=gettext_lazy("file"))
    def download_link(self, obj):
        # Private storage gives a temporary signed link.
        return format_html('<a href="{}">{}</a>', obj.file.url, obj.original_name)


@admin.register(Lead)
class LeadAdmin(BaseAdmin):
    list_display = ["id", "created_at", "kind", "name", "contact", "email", "service", "language", "status"]
    list_editable = ["status"]
    list_filter = ["status", "kind", "service", "language", "created_at"]
    search_fields = ["name", "contact", "email", "phone", "description"]
    date_hierarchy = "created_at"
    inlines = [LeadFileInline]
    readonly_fields = [
        "user", "kind", "name", "contact", "email", "phone", "delivery", "delivery_address", "service",
        "description", "extra_pretty", "language", "created_at",
    ]
    fields = [
        "status", "manager_note", "created_at", "kind", "language", "user", "name", "contact", "email", "phone",
        "delivery", "delivery_address", "service", "description", "extra_pretty",
    ]

    @admin.display(description=gettext_lazy("extra fields"))
    def extra_pretty(self, lead):
        if not lead.extra:
            return "—"
        return format_html_join("", "<div><b>{}</b>: {}</div>", ((key, value) for key, value in lead.extra.items()))

    def has_add_permission(self, request):
        return False


@admin.register(Profile)
class ProfileAdmin(admin.ModelAdmin):
    list_display = ["user", "phone", "city"]
    search_fields = ["user__email", "user__first_name", "phone", "city", "address"]


class TaskItemInline(admin.TabularInline):
    model = TaskItem
    extra = 0


class IdeaFileInline(admin.TabularInline):
    model = IdeaFile
    extra = 0
    fields = ["original_name", "size", "uploaded_by", "created_at"]
    readonly_fields = fields


@admin.register(Idea)
class IdeaAdmin(BaseAdmin):
    """Ideas are created in the team panel (Ideas tab); here they can be viewed and edited."""

    list_display = ["title", "status", "created_by", "created_at"]
    list_filter = ["status"]
    search_fields = ["title", "description"]
    readonly_fields = ["created_by", "created_at", "updated_at", "done_at"]
    inlines = [IdeaFileInline]


@admin.register(TaskCategory)
class TaskCategoryAdmin(BaseAdmin):
    list_display = ["name", "order", "tasks_count"]
    list_editable = ["order"]
    search_fields = ["name"]

    @admin.display(description=gettext_lazy("tasks"))
    def tasks_count(self, category):
        return category.tasks.count()


@admin.register(ShopEvent)
class ShopEventAdmin(BaseAdmin):
    """Read only: the site writes events, statistics live in the team panel."""

    list_display = ["created_at", "kind", "title", "quantity", "price", "lead"]
    list_filter = ["kind", "created_at"]
    search_fields = ["title"]
    date_hierarchy = "created_at"

    def has_add_permission(self, request):
        return False

    def has_change_permission(self, request, obj=None):
        return False


@admin.register(Task)
class TaskAdmin(BaseAdmin):
    list_display = ["title", "category", "status", "priority", "assignee", "due_date", "created_at"]
    list_filter = ["category", "status", "priority", "assignee"]
    search_fields = ["title", "description"]
    inlines = [TaskItemInline]


# ---------- Languages ----------

class SiteLanguageForm(forms.ModelForm):
    file = forms.FileField(
        label=gettext_lazy("translation file (.json)"), required=False,
        help_text=gettext_lazy(
            "Download a sample (a dictionary of the site), translate the quoted texts to the right of the colon "
            "and upload it here. Do not change the keys on the left, {{placeholders}} and tags like <b>, <br/>."
        ),
    )

    class Meta:
        model = SiteLanguage
        fields = ["code", "name", "is_active", "order"]

    def clean_file(self):
        upload = self.cleaned_data.get("file")
        if not upload:
            if not (self.instance.pk and self.instance.translations) and not autotranslate.enabled():
                raise forms.ValidationError(_("Upload a translation file (or set DEEPL_API_KEY in .env and the site will translate itself)."))
            return None
        try:
            data = languages.parse_file(upload.read())
        except ValueError as error:
            raise forms.ValidationError(str(error)) from None
        clean, report = languages.check_translations(data)
        if report.errors:
            shown = report.errors[:15]
            more = len(report.errors) - len(shown)
            raise forms.ValidationError(
                [_("The file was not accepted: this translation would break pages:")] + shown
                + ([_("…and {count} more").format(count=more)] if more else [])
            )
        if report.translated == 0:
            raise forms.ValidationError(_("The file has no texts with the site's keys."))
        self.report = report
        return clean


@admin.register(SiteLanguage)
class SiteLanguageAdmin(BaseAdmin):
    form = SiteLanguageForm
    list_display = ["name", "code", "is_active", "order", "coverage_short", "updated_at"]
    list_editable = ["is_active", "order"]
    readonly_fields = ["auto", "coverage", "templates", "download", "updated_at"]
    fieldsets = [
        (None, {"fields": ["code", "name", "is_active", "order"]}),
        (gettext_lazy("Translation"), {"fields": ["auto", "templates", "file", "coverage", "download", "updated_at"]}),
    ]
    actions = ["translate_missing"]

    @admin.display(description=gettext_lazy("machine translation"))
    def auto(self, obj):
        if not autotranslate.enabled():
            return _("Off: set DEEPL_API_KEY in .env on the server. Until then translations are uploaded as files.")
        parts = [_("On (DeepL). A new language and everything untranslated is translated automatically, no file needed.")]
        if obj and obj.pk and obj.auto_translated:
            parts.append(_("This language was translated automatically: missing texts were filled in by machine translation."))
        error = autotranslate.last_error()
        if error:
            parts.append(_("Last error: {error}.").format(error=error))
        usage = autotranslate.usage()
        if usage and "used" in usage and usage["limit"]:
            parts.append(_("Used this month: {used} of {limit} characters.").format(used=f"{usage['used']:,}", limit=f"{usage['limit']:,}"))
        return " ".join(parts)

    @admin.action(description=gettext_lazy("Translate what is missing (DeepL)"))
    def translate_missing(self, request, queryset):
        if not autotranslate.enabled():
            messages.error(request, _("Machine translation is off: DEEPL_API_KEY is not set."))
            return
        for item in queryset:
            autotranslate.in_background(autotranslate.translate_new_language, item.pk)
        messages.success(request, _("Translation started. Reload the page in a minute or two."))

    def get_urls(self):
        return [
            path("template/<str:code>/", self.admin_site.admin_view(self.template_view), name="core_sitelanguage_template"),
            path("<int:pk>/download/", self.admin_site.admin_view(self.download_view), name="core_sitelanguage_download"),
        ] + super().get_urls()

    @staticmethod
    def _json(data, filename):
        response = HttpResponse(json.dumps(data, ensure_ascii=False, indent=2), content_type="application/json; charset=utf-8")
        response["Content-Disposition"] = f'attachment; filename="{filename}"'
        return response

    def template_view(self, request, code):
        if code not in languages.builtin():
            return HttpResponse(status=404)
        return self._json(languages.reference(code), f"{code}.json")

    def download_view(self, request, pk):
        item = get_object_or_404(SiteLanguage, pk=pk)
        return self._json(item.translations, f"{item.code}.json")

    @admin.display(description=gettext_lazy("sample to translate"))
    def templates(self, obj):
        return format_html_join(
            " · ", '<a href="{}">{}</a>',
            ((reverse("admin:core_sitelanguage_template", args=[code]), f"{name} ({code}.json)") for code, name in languages.builtin().items()),
        )

    @admin.display(description=gettext_lazy("current file"))
    def download(self, obj):
        if not obj or not obj.pk or not obj.translations:
            return "—"
        return format_html('<a href="{}">{}</a>', reverse("admin:core_sitelanguage_download", args=[obj.pk]), _("Download {name}").format(name=f"{obj.code}.json"))

    def _report(self, obj):
        return languages.check_translations(obj.translations)[1]

    @admin.display(description=gettext_lazy("translated"))
    def coverage_short(self, obj):
        return f"{self._report(obj).coverage}%"

    @admin.display(description=gettext_lazy("completeness"))
    def coverage(self, obj):
        if not obj or not obj.pk or not obj.translations:
            return "—"
        report = self._report(obj)
        missing = report.missing[:20]
        summary = _("{coverage}% of texts ({translated} of {total}).").format(
            coverage=report.coverage, translated=report.translated, total=report.total,
        )
        tail = (_("Not translated (shown in English):") + " " + ", ".join(missing) + (" …" if len(report.missing) > len(missing) else "")) if missing else _("Everything is translated.")
        return f"{summary} {tail}"

    def save_model(self, request, obj, form, change):
        clean = form.cleaned_data.get("file")
        if clean is not None:
            obj.translations = clean
        super().save_model(request, obj, form, change)
        report = getattr(form, "report", None)
        if not report and autotranslate.enabled() and not change:
            messages.success(request, _("Language added, the site translates it by itself. In a minute or two it will be at /{code}/.").format(code=obj.code))
        if report:
            messages.success(request, _("Translation uploaded: {coverage}% of texts. It is already on the site at /{code}/.").format(coverage=report.coverage, code=obj.code))
            for warning in report.warnings[:10]:
                messages.warning(request, warning)
            if len(report.warnings) > 10:
                messages.warning(request, _("…and {count} more warnings.").format(count=len(report.warnings) - 10))
            if report.unknown:
                messages.info(request, _("Skipped keys the site does not have: {keys}").format(keys=", ".join(report.unknown[:10])))


@admin.register(GlossaryTerm)
class GlossaryTermAdmin(BaseAdmin):
    list_display = ["source", "language", "target", "note", "updated_at"]
    list_display_links = ["source"]
    list_editable = ["target", "note"]
    list_filter = ["language"]
    search_fields = ["source", "target"]
    fields = ["source", "language", "target", "note"]

    def changelist_view(self, request, extra_context=None):
        if request.method == "GET":
            messages.info(
                request,
                _("How to translate terms into each language. After a change, machine translations update by "
                  "themselves in a couple of minutes; translations written by hand stay as they are."),
            )
        return super().changelist_view(request, extra_context)


# ---------- API keys ----------

class ApiKeyForm(forms.ModelForm):
    scopes = forms.MultipleChoiceField(
        label=gettext_lazy("Access"), choices=ApiKey.Scope.choices, widget=forms.CheckboxSelectMultiple,
        help_text=gettext_lazy("Tick only what the program needs. The key will not open other scopes."),
    )

    class Meta:
        model = ApiKey
        fields = ["name", "user", "scopes", "expires_at", "is_active"]


@admin.register(ApiKey)
class ApiKeyAdmin(BaseAdmin):
    """Keys for /api/v1/ (see docs/API.en.md). A key is shown once, right after it is
    created; if it is lost, turn the old one off and create a new one."""

    form = ApiKeyForm
    list_display = ["name", "prefix_label", "user", "scopes_label", "is_active", "last_used_at", "expires_at"]
    list_filter = ["is_active"]
    readonly_fields = ["prefix_label", "created_at", "last_used_at"]

    @admin.display(description=gettext_lazy("key"))
    def prefix_label(self, key):
        return f"{key.prefix}…" if key.prefix else "—"

    @admin.display(description=gettext_lazy("access"))
    def scopes_label(self, key):
        return ", ".join(key.scopes) or "—"

    def get_fields(self, request, obj=None):
        fields = ["name", "user", "scopes", "expires_at", "is_active"]
        return fields + ["prefix_label", "created_at", "last_used_at"] if obj else fields

    def save_model(self, request, obj, form, change):
        if change:
            return super().save_model(request, obj, form, change)
        key, raw = ApiKey.issue(
            name=obj.name, user=obj.user, scopes=form.cleaned_data["scopes"], expires_at=obj.expires_at, is_active=obj.is_active,
        )
        obj.pk, obj.prefix = key.pk, key.prefix
        obj._state.adding = False
        obj._raw_key = raw

    def response_add(self, request, obj, post_url_continue=None):
        # The key is shown on a separate page, once. It does not go into messages:
        # those live in a cookie or the session.
        return TemplateResponse(request, "admin/core/apikey/created.html", {
            **self.admin_site.each_context(request), "title": _("Key created"), "key": obj, "raw_key": obj._raw_key,
            "opts": self.model._meta, "list_url": reverse("admin:core_apikey_changelist"),
            "site_url": settings.SITE_URL,
        })
