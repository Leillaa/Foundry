"""Site languages.

Built-in languages are the interface dictionaries bundled with the frontend
(frontend/src/locales/<code>.json). More languages are added in the admin: their interface is
machine-translated by DeepL or uploaded as a JSON file with the same keys.

An uploaded file is checked against the main language dictionary, so a translation cannot
break a page:
- where the original has a list, the translation must have a list, where text, text;
- placeholders like {{count}} and tags like <b>, <br/> must stay in place.
Missing keys are shown in English (or in the main language).
"""

import json
import re
from functools import cache

from django.conf import settings
from django.core.cache import cache as shared_cache

from .i18n import _

NATIVE_NAMES = {
    "en": "English", "ru": "Русский", "uk": "Українська", "be": "Беларуская", "kk": "Қазақша", "ka": "ქართული",
    "de": "Deutsch", "fr": "Français", "es": "Español", "it": "Italiano", "pt": "Português", "pl": "Polski",
    "nl": "Nederlands", "tr": "Türkçe", "zh": "中文", "ja": "日本語", "ko": "한국어", "ar": "العربية", "he": "עברית",
}
CODE_RE = re.compile(r"^[a-z]{2}$")
TOKEN_RE = re.compile(r"\{\{\s*\w+\s*\}\}|</?[a-zA-Z0-9]+\s*/?>")
PLURAL_EXTRA = ("_zero", "_two", "_few", "_many")
MAX_FILE_BYTES = 2 * 1024 * 1024
# How much longer a line may be than the English one before we warn that it may not fit.
LONG_RATIO = 1.7
CACHE_KEY = "site-languages:active"


@cache
def builtin() -> dict[str, str]:
    """{code: name} of languages bundled with the frontend. The main language comes first."""
    codes = sorted(path.stem for path in settings.FRONTEND_LOCALES.glob("*.json") if CODE_RE.match(path.stem))
    codes = sorted(codes, key=lambda code: (code != settings.DEFAULT_LANGUAGE, code))
    return {code: NATIVE_NAMES.get(code, code.upper()) for code in codes}


@cache
def reference(code: str) -> dict:
    """A bundled interface dictionary."""
    with open(settings.FRONTEND_LOCALES / f"{code}.json", encoding="utf-8") as file:
        return json.load(file)


def main_reference() -> dict:
    """The dictionary everything is checked against: the main language, or English."""
    codes = builtin()
    return reference(settings.DEFAULT_LANGUAGE if settings.DEFAULT_LANGUAGE in codes else next(iter(codes)))


def english_reference() -> dict | None:
    return reference("en") if "en" in builtin() else None


def tokens(text: str) -> list[str]:
    return sorted(re.sub(r"\s+", "", token) for token in TOKEN_RE.findall(text))


class Report:
    def __init__(self):
        self.errors: list[str] = []
        self.warnings: list[str] = []
        self.missing: list[str] = []
        self.unknown: list[str] = []
        self.total = 0
        self.translated = 0

    @property
    def coverage(self) -> int:
        return round(100 * self.translated / self.total) if self.total else 0


def _check(ref, en, value, path: str, report: Report):
    """Compares value with the original ref. Returns the cleaned value (without unknown keys)."""
    if isinstance(ref, dict):
        if not isinstance(value, dict):
            report.errors.append(_("{path}: expected a set of keys {{…}}").format(path=path or "file"))
            _count_missing(ref, path, report)
            return None
        clean = {}
        for key, item in value.items():
            if key in ref:
                continue
            base = next((key[: -len(suffix)] for suffix in PLURAL_EXTRA if key.endswith(suffix)), None)
            if base and (f"{base}_other" in ref or f"{base}_one" in ref) and isinstance(item, str):
                clean[key] = item  # plural forms the original language does not have
            else:
                report.unknown.append(f"{path}.{key}".lstrip("."))
        for key, ref_item in ref.items():
            child = f"{path}.{key}".lstrip(".")
            en_item = en.get(key) if isinstance(en, dict) else None
            if key not in value:
                if _leaves(ref_item):
                    _count_missing(ref_item, child, report)
                continue
            checked = _check(ref_item, en_item, value[key], child, report)
            if checked is not None:
                clean[key] = checked
        return clean
    if isinstance(ref, list):
        if not isinstance(value, list):
            report.errors.append(_("{path}: expected a list […] like in the original").format(path=path))
            _count_missing(ref, path, report)
            return None
        if not ref:
            return value
        clean = []
        for index, item in enumerate(value):
            ref_item = ref[min(index, len(ref) - 1)]
            en_item = en[min(index, len(en) - 1)] if isinstance(en, list) and en else None
            checked = _check(ref_item, en_item, item, f"{path}[{index}]", report)
            if checked is None:
                return None
            clean.append(checked)
        if len(value) != len(ref):
            report.warnings.append(_("{path}: the original has {original} items, the translation {translated}").format(
                path=path, original=len(ref), translated=len(value)))
        report.total += max(0, len(ref) - len(value)) * _leaves(ref[0])
        return clean
    if not isinstance(ref, str):
        if type(value) is not type(ref):
            report.errors.append(_("{path}: expected a value like in the original ({value})").format(path=path, value=repr(ref)))
            return None
        return value
    report.total += 1
    if not isinstance(value, str):
        report.errors.append(_("{path}: expected text in quotes").format(path=path))
        return None
    if tokens(value) != tokens(ref):
        need = ", ".join(tokens(ref)) or _("no placeholders or tags")
        report.errors.append(_("{path}: placeholders and tags must match the original ({need})").format(path=path, need=need))
        return None
    if not value.strip():
        report.missing.append(path)
        return None
    sample = en if isinstance(en, str) else ref
    if len(value) > max(len(sample) * LONG_RATIO, len(sample) + 24):
        report.warnings.append(_("{path}: much longer than the original ({length} characters vs {original}), check that it fits").format(
            path=path, length=len(value), original=len(sample)))
    report.translated += 1
    return value


def _leaves(ref) -> int:
    if isinstance(ref, dict):
        return sum(_leaves(item) for item in ref.values())
    if isinstance(ref, list):
        return sum(_leaves(item) for item in ref)
    return 1 if isinstance(ref, str) else 0


def _count_missing(ref, path: str, report: Report):
    report.total += _leaves(ref)
    report.missing.append(path)


def check_translations(data) -> tuple[dict, Report]:
    """Checks an interface translation against the main dictionary. Returns (clean, report)."""
    report = Report()
    clean = _check(main_reference(), english_reference(), data, "", report) or {}
    return clean, report


def parse_file(raw: bytes):
    if len(raw) > MAX_FILE_BYTES:
        raise ValueError(_("The file is larger than 2 MB."))
    try:
        text = raw.decode("utf-8-sig")
    except UnicodeDecodeError:
        raise ValueError(_("The file must be in UTF-8.")) from None
    try:
        return json.loads(text)
    except json.JSONDecodeError as error:
        raise ValueError(_("Not JSON: line {line}, column {column}: {message}.").format(
            line=error.lineno, column=error.colno, message=error.msg)) from None


def active_codes() -> set[str]:
    """Codes of admin-added languages shown on the site. Cached, reset on save."""
    codes = shared_cache.get(CACHE_KEY)
    if codes is None:
        from .models import SiteLanguage

        codes = set(SiteLanguage.objects.filter(is_active=True).values_list("code", flat=True))
        shared_cache.set(CACHE_KEY, codes, 300)
    return codes


def supported_codes() -> set[str]:
    return set(builtin()) | active_codes()


def translation_targets() -> list[str]:
    """Languages content is translated into: everything except the main language."""
    from .models import SiteLanguage

    codes = list(builtin()) + list(SiteLanguage.objects.values_list("code", flat=True))
    return [code for code in dict.fromkeys(codes) if code != settings.DEFAULT_LANGUAGE]


def ordered() -> list[dict]:
    """Languages for the switcher: built-in first (main language first), then admin ones."""
    from .models import SiteLanguage

    items = [{"code": code, "name": name, "version": 0} for code, name in builtin().items()]
    items += [
        {"code": item.code, "name": item.name, "version": int(item.updated_at.timestamp())}
        for item in SiteLanguage.objects.filter(is_active=True).exclude(code__in=builtin())
    ]
    return items


def forget_cache():
    shared_cache.delete(CACHE_KEY)
