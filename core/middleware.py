from django.conf import settings
from django.utils import translation
from django.utils.cache import patch_vary_headers

from .i18n import _


class ApiLanguageMiddleware:
    """API answers in the language from Accept-Language (the site language or, for the team
    panel, the panel language). The Django admin keeps LANGUAGE_CODE."""

    def __init__(self, get_response):
        self.get_response = get_response

    def __call__(self, request):
        if not request.path.startswith("/api/"):
            return self.get_response(request)
        from .languages import supported_codes

        language = request.headers.get("Accept-Language", "")[:2].lower()
        if language not in supported_codes() and language not in ("ru", "en"):
            language = settings.DEFAULT_LANGUAGE
        with translation.override(language):
            response = self.get_response(request)
        patch_vary_headers(response, ["Accept-Language"])
        return response


class AdminLoginLimitMiddleware:
    """Django admin: at most ADMIN_LOGIN_MAX_ATTEMPTS login attempts per 15 minutes per address."""

    WINDOW = 15 * 60

    def __init__(self, get_response):
        self.get_response = get_response
        self.path = f"/{settings.ADMIN_PATH}login/"

    def __call__(self, request):
        if request.method == "POST" and request.path == self.path:
            from django.core.cache import cache
            from django.http import HttpResponse

            from .security import client_ip

            key = f"admin-login:{client_ip(request)}"
            attempts = cache.get(key, 0)
            if attempts >= settings.ADMIN_LOGIN_MAX_ATTEMPTS:
                return HttpResponse(_("Too many login attempts. Try again in 15 minutes."), status=429, content_type="text/plain; charset=utf-8")
            cache.set(key, attempts + 1, self.WINDOW)
        return self.get_response(request)


class SecurityHeadersMiddleware:
    """Content security policy: scripts only from the site itself, no inline scripts and no
    foreign frames. Even if <script> gets into some text, the browser will not run it."""

    def __init__(self, get_response):
        self.get_response = get_response
        storage = " ".join(settings.S3_BROWSER_ORIGINS)
        self.policy = "; ".join([
            "default-src 'self'",
            "script-src 'self'",
            "style-src 'self' 'unsafe-inline'",
            f"img-src 'self' data: blob: {storage}",
            f"media-src 'self' blob: {storage}",
            "font-src 'self' data:",
            f"connect-src 'self' {storage}",
            "worker-src 'self' blob:",
            "object-src 'none'",
            "base-uri 'self'",
            "form-action 'self'",
            "frame-ancestors 'none'",
        ])

    def __call__(self, request):
        response = self.get_response(request)
        response.setdefault("Content-Security-Policy", self.policy)
        response.setdefault("Permissions-Policy", "camera=(), microphone=(), geolocation=(), payment=()")
        return response
