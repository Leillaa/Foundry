"""Machine translation with DeepL: content is written in the main language (DEFAULT_LANGUAGE),
every other site language is filled in automatically.

- Content translations (products, categories, FAQ…) are stored in ContentTranslation.
  A translation written by hand is marked manual and never overwritten; an empty manual
  translation turns machine translation back on.
- The interface of admin-added languages (buttons, menus, page texts) is translated too:
  only strings missing from the language file, uploaded translations are kept.
- Glossary: how to translate particular words into a language (GlossaryTerm).

Without DEEPL_API_KEY nothing is translated and everything works as before.
"""

import hashlib
import html
import json
import logging
import re
import threading
import time
import urllib.error
import urllib.request

from django.conf import settings
from django.core.cache import cache
from django.db import close_old_connections, transaction

from .i18n import _

log = logging.getLogger(__name__)

BATCH = 50  # DeepL accepts up to 50 texts per request
BATCH_CHARS = 60_000
TIMEOUT = 15
VERSION_KEY = "content-translations:version"
STATUS_KEY = "deepl:last-error"


class DeepLError(Exception):
    pass


def enabled() -> bool:
    return bool(settings.DEEPL_API_KEY)


def _endpoint(path: str) -> str:
    host = "api-free.deepl.com" if settings.DEEPL_API_KEY.endswith(":fx") else "api.deepl.com"
    return f"https://{host}/v2/{path}"


def _request(path: str, payload: dict | None = None, method: str | None = None):
    data = json.dumps(payload).encode() if payload is not None else None
    headers = {"Authorization": f"DeepL-Auth-Key {settings.DEEPL_API_KEY}"}
    if data:
        # Content-Type only with a body: DeepL answers 400 to a GET with it.
        headers["Content-Type"] = "application/json"
    request = urllib.request.Request(_endpoint(path), data=data, method=method or ("POST" if data else "GET"), headers=headers)
    try:
        with urllib.request.urlopen(request, timeout=TIMEOUT) as response:
            body = response.read()
            return json.loads(body) if body else None
    except urllib.error.HTTPError as error:
        reason = {
            403: _("the DeepL key is not valid"),
            456: _("the monthly DeepL character limit is used up"),
            429: _("too many requests to DeepL, will retry later"),
        }.get(error.code)
        if reason is None:
            detail = error.read()[:200].decode(errors="replace")
            reason = _("DeepL answered with error {code}: {detail}").format(code=error.code, detail=detail)
        raise DeepLError(reason) from None
    except (urllib.error.URLError, TimeoutError, OSError) as error:
        raise DeepLError(_("DeepL is unreachable: {error}").format(error=error)) from None


def _languages(kind: str) -> set[str]:
    key = f"deepl:{kind}"
    codes = cache.get(key)
    if codes is None:
        codes = [item["language"].upper() for item in _request(f"languages?type={kind}")]
        cache.set(key, codes, 60 * 60 * 24)
    return set(codes)


PREFERRED = {"en": "EN-US", "pt": "PT-PT", "zh": "ZH-HANS"}


def deepl_code(code: str) -> str | None:
    """Site language code (es, pt…) → DeepL target code. None if DeepL does not know it."""
    targets = _languages("target")
    for candidate in (PREFERRED.get(code), code.upper()):
        if candidate and candidate in targets:
            return candidate
    return next((item for item in sorted(targets) if item.startswith(f"{code.upper()}-")), None)


def source_code(code: str | None = None) -> str:
    return (code or settings.DEFAULT_LANGUAGE).upper()


def translate(texts: list[str], code: str, markup: bool = False, source: str | None = None,
              context: str = "", glossary: str | None = None) -> list[str]:
    """Translates texts into site language `code`. source: source language code (main by default).
    markup=True: texts contain XML tags. context: what the text is about (not translated,
    not billed, helps DeepL pick the right word). glossary: DeepL glossary id."""
    target = deepl_code(code)
    if target is None:
        raise DeepLError(_("DeepL does not translate into “{code}”").format(code=code))
    result: list[str] = []
    start = 0
    while start < len(texts):
        end, size = start, 0
        while end < len(texts) and end - start < BATCH and (end == start or size + len(texts[end]) < BATCH_CHARS):
            size += len(texts[end])
            end += 1
        payload = {"text": texts[start:end], "source_lang": source_code(source), "target_lang": target, "preserve_formatting": True}
        if markup:
            payload.update(tag_handling="xml", ignore_tags=["x"])
        if context:
            payload["context"] = context
        if glossary:
            payload["glossary_id"] = glossary
        answer = _request("translate", payload)
        result += [item["text"] for item in answer["translations"]]
        start = end
    return result


# ---------- Glossary ----------

GLOSSARY_KEY = "deepl:glossary:"


def glossary_terms(code: str) -> list[tuple[str, str]]:
    from .models import GlossaryTerm

    terms = {}
    for source, target in GlossaryTerm.objects.filter(language=code).values_list("source", "target"):
        source, target = source.strip(), target.strip()
        if source and target:
            terms[source] = target
    return sorted(terms.items())


def glossary_version(code: str, terms=None) -> str:
    terms = glossary_terms(code) if terms is None else terms
    if not terms:
        return ""
    return source_hash("\n".join(f"{source}\t{target}" for source, target in terms))


def ensure_glossary(code: str) -> str | None:
    """DeepL glossary id for the current terms of a language. Glossaries cannot be edited
    in DeepL, so a changed list creates a new glossary and deletes the old one. If DeepL
    does not support glossaries for this language pair, texts are translated without one."""
    terms = glossary_terms(code)
    if not terms:
        return None
    version = glossary_version(code, terms)
    glossary = cache.get(GLOSSARY_KEY + version + code)
    if glossary:
        return glossary
    try:
        answer = _request("glossaries", {
            "name": f"site-{code}-{version}", "source_lang": settings.DEFAULT_LANGUAGE, "target_lang": code,
            "entries": "\n".join(f"{source}\t{target}" for source, target in terms), "entries_format": "tsv",
        })
    except DeepLError as error:
        log.warning("Glossary for %s: %s", code, error)
        return None
    glossary = answer["glossary_id"]
    cache.set(GLOSSARY_KEY + version + code, glossary, None)
    current_key = f"{GLOSSARY_KEY}current:{code}"
    old = cache.get(current_key)
    cache.set(current_key, glossary, None)
    if old and old != glossary:
        try:
            _request(f"glossaries/{old}", method="DELETE")
        except DeepLError:
            pass
    return glossary


def context_of(obj) -> str:
    """All texts of the object: DeepL sees what the item is and picks words by meaning."""
    parts = [(getattr(obj, field) or "").strip() for field in obj.translated_fields]
    return (f"{settings.SITE_NAME}: " + " · ".join(part for part in parts if part))[:2000]


def usage() -> dict | None:
    """DeepL characters used this month."""
    if not enabled():
        return None
    try:
        data = _request("usage")
    except DeepLError as error:
        return {"error": str(error)}
    return {"used": data.get("character_count", 0), "limit": data.get("character_limit", 0)}


def remember_error(error: Exception | None):
    if error is None:
        cache.delete(STATUS_KEY)
    else:
        log.warning("Machine translation: %s", error)
        cache.set(STATUS_KEY, str(error), 60 * 60 * 24 * 7)


def last_error() -> str | None:
    return cache.get(STATUS_KEY)


def source_hash(text: str) -> str:
    return hashlib.sha256(text.encode()).hexdigest()[:16]


# ---------- Content from the database ----------

def _rows(obj):
    from django.contrib.contenttypes.models import ContentType

    from .models import ContentTranslation

    content_type = ContentType.objects.get_for_model(type(obj))
    rows = {(row.field, row.language): row for row in ContentTranslation.objects.filter(content_type=content_type, object_id=obj.pk)}
    return content_type, rows


def translate_object(obj, languages: list[str] | None = None) -> int:
    """Translates fields that have no translation or whose original changed.
    Returns the number of new translations."""
    from . import languages as site_languages
    from .models import ContentTranslation

    if not enabled():
        return 0
    content_type, rows = _rows(obj)
    codes = site_languages.translation_targets() if languages is None else languages
    codes = [code for code in codes if code != settings.DEFAULT_LANGUAGE and deepl_code(code)]
    done = 0
    fields = []
    for field in obj.translated_fields:
        if (getattr(obj, field) or "").strip():
            fields.append(field)
        else:
            # No original text: machine translations are not needed any more.
            ContentTranslation.objects.filter(content_type=content_type, object_id=obj.pk, field=field, is_manual=False).delete()

    for code in codes:
        version = glossary_version(code)
        todo = []
        for field in fields:
            text = getattr(obj, field).strip()
            digest = source_hash(f"{text}\x1f{version}" if version else text)
            row = rows.get((field, code))
            if row and (row.is_manual or row.source_hash == digest):
                continue
            todo.append((field, text, digest))
        if not todo:
            continue
        translated = translate([text for _, text, _ in todo], code, context=context_of(obj), glossary=ensure_glossary(code))
        for (field, _source, digest), value in zip(todo, translated, strict=True):
            # DeepL mixes “curly” and "straight" quotes: keep one kind.
            value = value.replace("“", '"').replace("”", '"')
            limit = type(obj)._meta.get_field(field).max_length
            same = ContentTranslation.objects.filter(content_type=content_type, object_id=obj.pk, field=field, language=code)
            if same.filter(is_manual=True).exists():
                continue  # Someone wrote it by hand while DeepL was answering.
            same.update_or_create(
                content_type=content_type, object_id=obj.pk, field=field, language=code,
                defaults={"text": value[:limit] if limit else value, "source_hash": digest, "is_manual": False},
            )
            done += 1
    if done:
        bump_version()
    return done


def translations_of(obj) -> dict:
    """{language: {field: {"text": …, "manual": bool}}} for the panel editor."""
    if not obj or not obj.pk:
        return {}
    _content_type, rows = _rows(obj)
    result: dict = {}
    for (field, code), row in rows.items():
        result.setdefault(code, {})[field] = {"text": row.text, "manual": row.is_manual}
    return result


def set_translation(obj, field: str, code: str, text: str):
    """A translation written by hand. An empty text turns machine translation back on."""
    from .models import ContentTranslation

    content_type, _rows_ = _rows(obj)
    text = (text or "").strip()
    if text:
        limit = type(obj)._meta.get_field(field).max_length
        ContentTranslation.objects.update_or_create(
            content_type=content_type, object_id=obj.pk, field=field, language=code,
            defaults={"text": text[:limit] if limit else text, "source_hash": "", "is_manual": True},
        )
    else:
        ContentTranslation.objects.filter(content_type=content_type, object_id=obj.pk, field=field, language=code).delete()
        in_background(translate_by_pk, type(obj), obj.pk)
    bump_version()


def translatable_models():
    from django.apps import apps

    from .models import Translatable

    return [model for model in apps.get_app_config("core").get_models() if issubclass(model, Translatable)]


def translate_all(languages: list[str] | None = None, stdout=None) -> int:
    """Translates all content that has no translation or an outdated one."""
    total = 0
    for model in translatable_models():
        for obj in model.objects.all():
            count = translate_object(obj, languages)
            total += count
            if count and stdout:
                stdout.write(f"  {model._meta.model_name}: {obj} — {count}")
    return total


ALL_LOCK = "autotranslate:all:running"
ALL_RERUN = "autotranslate:all:rerun"


def translate_all_once():
    """translate_all for the background: if it is already running, it repeats once more at the end
    (for example when several glossary terms are added in a row)."""
    if not cache.add(ALL_LOCK, 1, 60 * 30):
        cache.set(ALL_RERUN, 1, 60 * 30)
        return
    try:
        while True:
            cache.delete(ALL_RERUN)
            translate_all()
            if not cache.get(ALL_RERUN):
                break
    finally:
        cache.delete(ALL_LOCK)


# ---------- Reading translations on the site ----------

_memo: dict[str, tuple[float, int, dict]] = {}
_memo_lock = threading.Lock()
MEMO_SECONDS = 5


def bump_version():
    try:
        cache.incr(VERSION_KEY)
    except ValueError:
        cache.set(VERSION_KEY, 1, None)


def lookup(language: str) -> dict:
    """Translations into a language: {(content_type_id, object_id, field): text}. Kept in process
    memory; the version in the shared cache is checked every few seconds so edits reach all processes."""
    from .models import ContentTranslation

    now = time.monotonic()
    memo = _memo.get(language)
    if memo and now - memo[0] < MEMO_SECONDS:
        return memo[2]
    version = cache.get(VERSION_KEY, 0)
    if memo and memo[1] == version:
        _memo[language] = (now, version, memo[2])
        return memo[2]
    data = {
        (ct, pk, field): text
        for ct, pk, field, text in ContentTranslation.objects.filter(language=language)
        .values_list("content_type_id", "object_id", "field", "text")
    }
    with _memo_lock:
        _memo[language] = (now, version, data)
    return data


def forget_memo():
    _memo.clear()


# ---------- Interface of admin-added languages ----------

VAR_RE = re.compile(r"\{\{\s*\w+\s*\}\}")
TAG_RE = re.compile(r"</?[a-zA-Z0-9]+\s*/?>")


def _to_markup(text: str) -> str:
    """Dictionary text → XML for DeepL: tags as they are, {{placeholders}} in <x>, the rest escaped."""
    parts = re.split(f"({VAR_RE.pattern}|{TAG_RE.pattern})", text)
    out = []
    for part in parts:
        if VAR_RE.fullmatch(part):
            out.append(f"<x>{part}</x>")
        elif TAG_RE.fullmatch(part):
            out.append(re.sub(r"\s+", "", part))
        else:
            out.append(html.escape(part, quote=False))
    return "".join(out)


def _from_markup(text: str) -> str:
    text = re.sub(r"<x>\s*(\{\{\s*\w+\s*\}\})\s*</x>", r"\1", text)
    text = re.sub(r"<(\w+)\s*/>", r"<\1/>", text)
    return html.unescape(text)


def _leaves(ref, existing, path=()):
    """Strings of the reference dictionary missing from the translation: [(path, text)]."""
    if isinstance(ref, dict):
        for key, item in ref.items():
            yield from _leaves(item, existing.get(key) if isinstance(existing, dict) else None, path + (key,))
    elif isinstance(ref, list):
        for index, item in enumerate(ref):
            have = existing[index] if isinstance(existing, list) and index < len(existing) else None
            yield from _leaves(item, have, path + (index,))
    elif isinstance(ref, str) and ref.strip() and not (isinstance(existing, str) and existing.strip()):
        yield path, ref


def _at(data, path):
    for key in path:
        if isinstance(data, dict) and isinstance(key, str):
            data = data.get(key)
        elif isinstance(data, list) and isinstance(key, int) and data:
            data = data[min(key, len(data) - 1)]
        else:
            return None
    return data


def _put(data, ref, path, value):
    """Puts value at path, creating dicts and lists like in ref."""
    node, node_ref = data, ref
    for key in path[:-1]:
        node_ref = node_ref[key]
        kind = list if isinstance(node_ref, list) else dict
        if isinstance(node, list):
            while len(node) <= key:
                node.append(None)
            if not isinstance(node[key], kind):
                node[key] = kind()
        elif not isinstance(node.get(key), kind):
            node[key] = kind()
        node = node[key]
    last = path[-1]
    if isinstance(node, list):
        while len(node) <= last:
            node.append(None)
    node[last] = value


def _fill_lists(data, ref):
    """Empty list slots (None) are filled from the reference dictionary."""
    if isinstance(ref, dict) and isinstance(data, dict):
        for key in data:
            if key in ref:
                _fill_lists(data[key], ref[key])
    elif isinstance(ref, list) and isinstance(data, list):
        for index, item in enumerate(data):
            if item is None:
                data[index] = ref[min(index, len(ref) - 1)]
            else:
                _fill_lists(item, ref[min(index, len(ref) - 1)])


def translate_interface(language) -> int:
    """Completes the interface dictionary of an admin language with machine translation of
    missing strings. Returns the number of translated strings."""
    from . import languages

    ref = languages.main_reference()
    english = languages.english_reference()
    data = json.loads(json.dumps(language.translations or {}))
    missing = list(_leaves(ref, data))
    if not missing:
        return 0
    # Translate from English when it exists (it is the most common DeepL pair), otherwise from the main language.
    by_source: dict[str, list] = {"EN": [], source_code(): []}
    for path, text in missing:
        source_text = _at(english, path) if english else None
        if isinstance(source_text, str) and source_text.strip():
            by_source["EN"].append((path, source_text))
        else:
            by_source[source_code()].append((path, text))
    for source, items in by_source.items():
        if not items:
            continue
        translated = translate([_to_markup(text) for _, text in items], language.code, markup=True, source=source)
        for (path, _text), value in zip(items, translated, strict=True):
            _put(data, ref, path, _from_markup(value))
    _fill_lists(data, english or ref)
    # Strings where DeepL broke placeholders or tags are dropped: they will be shown in English.
    clean, report = languages.check_translations(data)
    language.translations = clean
    language.auto_translated = True
    language.save(update_fields=["translations", "auto_translated", "updated_at"])
    return report.translated


# ---------- Background runs ----------

def _run(job, *args, threaded=True):
    if threaded:
        close_old_connections()
    try:
        job(*args)
        remember_error(None)
    except DeepLError as error:
        remember_error(error)
    except Exception as error:  # noqa: BLE001 — background translation must not crash the process
        log.exception("Machine translation failed")
        remember_error(error)
    finally:
        if threaded:
            close_old_connections()


def in_background(job, *args):
    """Runs a translation after the database commit, in a thread: saving does not wait for DeepL."""
    if not enabled():
        return
    if getattr(settings, "AUTOTRANSLATE_SYNC", False):
        transaction.on_commit(lambda: _run(job, *args, threaded=False))
    else:
        transaction.on_commit(lambda: threading.Thread(target=_run, args=(job, *args), daemon=True).start())


def translate_by_pk(model, pk):
    obj = model.objects.filter(pk=pk).first()
    if obj is not None:
        translate_object(obj)


def translate_new_language(language_pk: int):
    from .models import SiteLanguage

    language = SiteLanguage.objects.filter(pk=language_pk).first()
    if language is None:
        return
    translate_interface(language)
    for model in translatable_models():
        for obj in model.objects.all():
            translate_object(obj, [language.code])
