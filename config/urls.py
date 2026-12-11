from django.conf import settings
from django.contrib import admin
from django.urls import include, path, re_path

from core import seo
from core.i18n import gettext_lazy

admin.site.site_header = settings.SITE_NAME
admin.site.site_title = settings.SITE_NAME
admin.site.index_title = gettext_lazy("Site administration")

urlpatterns = [
    # The Django admin is not at /admin/: the address is set in .env (DJANGO_ADMIN_PATH).
    path(settings.ADMIN_PATH, admin.site.urls),
    path("api/", include("core.urls")),
    path("robots.txt", seo.robots_txt),
    path("sitemap.xml", seo.sitemap_xml),
    # Every other address is handled by the React app; the server writes search tags into the page (core/seo.py).
    re_path(rf"^(?!api(?:/|$)|{settings.ADMIN_PATH.rstrip('/')}(?:/|$)|static(?:/|$)).*$", seo.frontend_page),
]
