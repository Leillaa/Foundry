"""Server-side texts: error messages, admin labels, task history.

Code is written in English. Translations live in core/locale/<language>.json as a flat
{"English text": "Translation"} dictionary, so adding a language means adding one JSON file,
with no compile step. Texts are picked for the active Django language: API requests use
the Accept-Language header (see middleware.ApiLanguageMiddleware), the Django admin uses
LANGUAGE_CODE. Missing strings fall back to English.

Placeholders use str.format: _("Not more than {count} files.").format(count=10)
"""

import json
from functools import cache
from pathlib import Path

from django.utils import translation
from django.utils.functional import lazy

LOCALE_DIR = Path(__file__).resolve().parent / "locale"


@cache
def catalog(language: str) -> dict[str, str]:
    path = LOCALE_DIR / f"{language}.json"
    if not path.exists():
        return {}
    with open(path, encoding="utf-8") as file:
        return json.load(file)


def gettext(text: str) -> str:
    language = (translation.get_language() or "en")[:2]
    if language == "en":
        return text
    return catalog(language).get(text, text)


gettext_lazy = lazy(gettext, str)
_ = gettext
