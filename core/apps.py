from django.apps import AppConfig

from .i18n import gettext_lazy


class CoreConfig(AppConfig):
    default_auto_field = "django.db.models.BigAutoField"
    name = "core"
    verbose_name = gettext_lazy("Site")
