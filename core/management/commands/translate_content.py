from django.core.management.base import BaseCommand, CommandError

from core import autotranslate
from core.models import SiteLanguage


class Command(BaseCommand):
    help = (
        "Translates with DeepL everything not translated yet: database texts into every site language and the "
        "interface of languages added in the admin. Finished and hand-written translations are kept."
    )

    def add_arguments(self, parser):
        parser.add_argument("--quiet-if-off", action="store_true", help="Exit silently when there is no DeepL key")

    def handle(self, *args, quiet_if_off=False, **options):
        if not autotranslate.enabled():
            if quiet_if_off:
                return
            raise CommandError("DEEPL_API_KEY is not set in .env.")
        try:
            for language in SiteLanguage.objects.all():
                count = autotranslate.translate_interface(language)
                if count:
                    self.stdout.write(f"Interface {language.code}: completed ({count} strings translated in total)")
            total = autotranslate.translate_all(stdout=self.stdout)
        except autotranslate.DeepLError as error:
            autotranslate.remember_error(error)
            raise CommandError(str(error)) from None
        autotranslate.remember_error(None)
        usage = autotranslate.usage() or {}
        self.stdout.write(f"Texts translated: {total}. DeepL this month: {usage.get('used', '?')} of {usage.get('limit', '?')} characters.")
