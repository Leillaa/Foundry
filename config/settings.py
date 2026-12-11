"""Project settings. Everything that differs between your computer and the server comes from .env."""

import os
from pathlib import Path
from urllib.parse import urlsplit

from dotenv import load_dotenv

BASE_DIR = Path(__file__).resolve().parent.parent
load_dotenv(BASE_DIR / ".env")


def env_list(name):
    return [item.strip() for item in os.environ.get(name, "").split(",") if item.strip()]


DEBUG = os.environ.get("DJANGO_DEBUG") == "1"
# The built-in Django admin is not at /admin/, so bots don't find it by guessing.
ADMIN_PATH = os.environ.get("DJANGO_ADMIN_PATH", "backstage").strip("/") + "/"
SECRET_KEY = os.environ["DJANGO_SECRET_KEY"]
ALLOWED_HOSTS = env_list("DJANGO_ALLOWED_HOSTS")
CSRF_TRUSTED_ORIGINS = env_list("DJANGO_CSRF_TRUSTED_ORIGINS")
if DEBUG:
    # The Vite dev server proxies /api to Django: the page is opened on its address.
    CSRF_TRUSTED_ORIGINS += ["http://localhost:5173", "http://127.0.0.1:5173"]

# ---------- The site ----------

# Shown in the admin, emails and search results until set in the admin (Site settings).
SITE_NAME = os.environ.get("SITE_NAME", "Site Kit")
# Main language: content is written in it and it lives at the root of the site (/),
# other languages live under /<code>/. The frontend must have frontend/src/locales/<code>.json.
DEFAULT_LANGUAGE = os.environ.get("SITE_DEFAULT_LANGUAGE", "en").strip().lower()[:2] or "en"
# Shop currency, ISO 4217: USD, EUR, GEL…
CURRENCY = os.environ.get("SITE_CURRENCY", "USD").strip().upper() or "USD"
# Public pages for search engines (sitemap.xml, hreflang), without the language prefix.
# The home page is always public; list the others (SITE_PUBLIC_PAGES=shop,contact) when you create them.
PUBLIC_PAGES = ["", *[page.strip("/") for page in (env_list("SITE_PUBLIC_PAGES") or ["shop", "contact"]) if page.strip("/")]]
# Pages hidden from search engines.
PRIVATE_PAGES = ["account", "studio"]

INSTALLED_APPS = [
    "django.contrib.admin",
    "django.contrib.auth",
    "django.contrib.contenttypes",
    "django.contrib.sessions",
    "django.contrib.messages",
    "django.contrib.staticfiles",
    "rest_framework",
    "core",
]

MIDDLEWARE = [
    "django.middleware.security.SecurityMiddleware",
    "whitenoise.middleware.WhiteNoiseMiddleware",
    "django.contrib.sessions.middleware.SessionMiddleware",
    "django.middleware.common.CommonMiddleware",
    "django.middleware.csrf.CsrfViewMiddleware",
    "django.contrib.auth.middleware.AuthenticationMiddleware",
    "django.contrib.messages.middleware.MessageMiddleware",
    "django.middleware.clickjacking.XFrameOptionsMiddleware",
    "core.middleware.ApiLanguageMiddleware",
    "core.middleware.AdminLoginLimitMiddleware",
    "core.middleware.SecurityHeadersMiddleware",
]

ROOT_URLCONF = "config.urls"

FRONTEND_DIST = BASE_DIR / "frontend" / "dist"
# Interface dictionaries bundled with the frontend: their languages are built in, and
# uploaded translations are checked against them.
FRONTEND_LOCALES = BASE_DIR / "frontend" / "src" / "locales"

TEMPLATES = [
    {
        "BACKEND": "django.template.backends.django.DjangoTemplates",
        # FRONTEND_DIST holds index.html of the built React app.
        "DIRS": [BASE_DIR / "templates", FRONTEND_DIST],
        "APP_DIRS": True,
        "OPTIONS": {
            "context_processors": [
                "django.template.context_processors.request",
                "django.contrib.auth.context_processors.auth",
                "django.contrib.messages.context_processors.messages",
            ],
        },
    },
]

WSGI_APPLICATION = "config.wsgi.application"

DATABASES = {
    "default": {
        "ENGINE": "django.db.backends.postgresql",
        "NAME": os.environ["POSTGRES_DB"],
        "USER": os.environ["POSTGRES_USER"],
        "PASSWORD": os.environ["POSTGRES_PASSWORD"],
        "HOST": os.environ.get("POSTGRES_HOST", "127.0.0.1"),
        "PORT": os.environ.get("POSTGRES_PORT", "5432"),
    }
}

AUTH_PASSWORD_VALIDATORS = [
    {"NAME": "django.contrib.auth.password_validation.UserAttributeSimilarityValidator"},
    {"NAME": "django.contrib.auth.password_validation.MinimumLengthValidator"},
    {"NAME": "django.contrib.auth.password_validation.CommonPasswordValidator"},
    {"NAME": "django.contrib.auth.password_validation.NumericPasswordValidator"},
]

# The Django admin speaks the main language (Russian and English are translated, see core/locale).
LANGUAGE_CODE = os.environ.get("DJANGO_ADMIN_LANGUAGE", DEFAULT_LANGUAGE)
LANGUAGES = [("en", "English"), ("ru", "Русский")]
if DEFAULT_LANGUAGE not in dict(LANGUAGES):
    LANGUAGES.append((DEFAULT_LANGUAGE, DEFAULT_LANGUAGE))
TIME_ZONE = os.environ.get("DJANGO_TIME_ZONE", "UTC")
USE_I18N = True
USE_TZ = True

# ---------- Uploads ----------

IMAGE_EXTENSIONS = {".jpg", ".jpeg", ".png", ".webp"}
# Files attached to orders by clients.
LEAD_MAX_FILES = 10
LEAD_MAX_FILE_MB = 50
LEAD_FILE_EXTENSIONS = IMAGE_EXTENSIONS | {".heic", ".pdf", ".txt", ".zip", ".stl", ".3mf", ".obj", ".step", ".stp"}
# Files attached by the team to tasks and ideas. No SVG: it can contain scripts.
TASK_MAX_FILE_MB = 200
TASK_FILE_EXTENSIONS = LEAD_FILE_EXTENSIONS | {".gif", ".mp4", ".mov", ".dxf", ".glb"}
PRODUCT_PHOTO_MAX_MB = 10
# 3D models of product parts (public bucket).
PRODUCT_MODEL_EXTENSIONS = {".stl", ".3mf", ".obj", ".glb"}
PRODUCT_MODEL_MAX_MB = 40
# Bigger files are written to a temporary file instead of memory.
FILE_UPLOAD_MAX_MEMORY_SIZE = 5 * 1024 * 1024

# Country database for the visitor counter (DB-IP Lite, CC BY 4.0). Downloaded with
# `manage.py update_geoip`. Without it the country is simply not detected.
GEOIP_DB = BASE_DIR / "var" / "geoip-country.mmdb"

# How many proxies are in front of Django. Behind nginx: 1, so the client address comes
# from X-Forwarded-For set by nginx and cannot be faked to bypass limits. Locally: 0.
NUM_PROXIES = int(os.environ.get("DJANGO_NUM_PROXIES", "0" if DEBUG else "1"))

REST_FRAMEWORK = {
    "DEFAULT_RENDERER_CLASSES": ["rest_framework.renderers.JSONRenderer"],
    "DEFAULT_PARSER_CLASSES": ["rest_framework.parsers.JSONParser"],
    # Session login (HttpOnly cookie) with CSRF checks.
    "DEFAULT_AUTHENTICATION_CLASSES": ["rest_framework.authentication.SessionAuthentication"],
    "NUM_PROXIES": NUM_PROXIES,
    "DEFAULT_THROTTLE_RATES": {
        "leads": "6/hour",
        "leads_day": "15/day",
        "auth": "30/hour",
        "register": "5/hour",
        "password_reset": "5/hour",
        "shop_events": "300/hour",
        "track": "1200/hour",
        # /api/v1/ with a key: per staff member.
        "agent": "3000/hour",
    },
}

# Spam protection: a request form cannot be sent faster than LEAD_MIN_SECONDS after the page
# was opened. Bots send instantly or without the form token at all.
LEAD_FORM_TOKEN_REQUIRED = True
LEAD_MIN_SECONDS = 3

# Login: after 8 wrong passwords for one email, it is locked for 15 minutes.
LOGIN_MAX_FAILURES = 8
LOGIN_LOCK_MINUTES = 15
ADMIN_LOGIN_MAX_ATTEMPTS = 10
# The team panel asks for the password again and stays open for this many hours.
PANEL_HOURS = 8

# Rate-limit counters are shared by all server processes, so they live in the database.
# The table is created with: python manage.py createcachetable
CACHES = {
    "default": {"BACKEND": "django.core.cache.backends.db.DatabaseCache", "LOCATION": "site_cache"},
}

SESSION_COOKIE_AGE = 60 * 60 * 24 * 30
SESSION_COOKIE_HTTPONLY = True
SESSION_COOKIE_SAMESITE = "Lax"
CSRF_COOKIE_SAMESITE = "Lax"
PASSWORD_RESET_TIMEOUT = 60 * 60 * 2

# Links in emails are built from this address.
SITE_URL = os.environ.get("SITE_URL", "http://localhost:5173").rstrip("/")
# Google Search Console verification code ("HTML tag" method, content value only).
GOOGLE_SITE_VERIFICATION = os.environ.get("GOOGLE_SITE_VERIFICATION", "").strip()
# Machine translation of content and interface (DeepL). Free keys end with :fx.
# Empty: translations are filled in by hand.
DEEPL_API_KEY = os.environ.get("DEEPL_API_KEY", "").strip()

DEFAULT_FROM_EMAIL = os.environ.get("DJANGO_FROM_EMAIL", f"{SITE_NAME} <noreply@localhost>")
if os.environ.get("EMAIL_HOST"):
    EMAIL_BACKEND = "django.core.mail.backends.smtp.EmailBackend"
    EMAIL_HOST = os.environ["EMAIL_HOST"]
    EMAIL_PORT = int(os.environ.get("EMAIL_PORT", "587"))
    EMAIL_HOST_USER = os.environ.get("EMAIL_HOST_USER", "")
    EMAIL_HOST_PASSWORD = os.environ.get("EMAIL_HOST_PASSWORD", "")
    EMAIL_USE_TLS = os.environ.get("EMAIL_USE_TLS", "1") == "1"
    EMAIL_USE_SSL = os.environ.get("EMAIL_USE_SSL") == "1"
    EMAIL_TIMEOUT = 15
else:
    # Locally emails are printed to the console.
    EMAIL_BACKEND = "django.core.mail.backends.console.EmailBackend"

STATIC_URL = "/static/"
STATICFILES_DIRS = [BASE_DIR / "static"]
STATIC_ROOT = BASE_DIR / "staticfiles"
if FRONTEND_DIST.is_dir():
    STATICFILES_DIRS.append(("app", FRONTEND_DIST))

# ---------- File storage (S3: MinIO locally, any S3 on the server) ----------
# The public bucket is readable by everyone (product photos and models). The private one
# serves files only by temporary signed links (client and team files).

S3_PUBLIC_BUCKET = os.environ["S3_PUBLIC_BUCKET"]
S3_PRIVATE_BUCKET = os.environ["S3_PRIVATE_BUCKET"]
S3_PUBLIC_URL = urlsplit(os.environ["S3_PUBLIC_URL"])

S3_OPTIONS = {
    "access_key": os.environ["S3_ACCESS_KEY"],
    "secret_key": os.environ["S3_SECRET_KEY"],
    "endpoint_url": os.environ["S3_ENDPOINT_URL"],
    "region_name": os.environ.get("S3_REGION", "us-east-1"),
    "addressing_style": "path",
    "signature_version": "s3v4",
    "file_overwrite": False,
}

STORAGES = {
    "default": {
        "BACKEND": "storages.backends.s3.S3Storage",
        "OPTIONS": {
            **S3_OPTIONS,
            "bucket_name": S3_PUBLIC_BUCKET,
            "querystring_auth": False,
            "url_protocol": f"{S3_PUBLIC_URL.scheme}:",
            "custom_domain": f"{S3_PUBLIC_URL.netloc}/{S3_PUBLIC_BUCKET}",
        },
    },
    "private": {
        "BACKEND": "storages.backends.s3.S3Storage",
        "OPTIONS": {
            **S3_OPTIONS,
            "bucket_name": S3_PRIVATE_BUCKET,
            "querystring_auth": True,
            "querystring_expire": 600,
        },
    },
    "staticfiles": {
        "BACKEND": (
            "django.contrib.staticfiles.storage.StaticFilesStorage"
            if DEBUG
            else "whitenoise.storage.CompressedManifestStaticFilesStorage"
        ),
    },
}

DEFAULT_AUTO_FIELD = "django.db.models.BigAutoField"

X_FRAME_OPTIONS = "DENY"
SECURE_CONTENT_TYPE_NOSNIFF = True
SECURE_REFERRER_POLICY = "strict-origin-when-cross-origin"

# Storage origins: the browser loads photos and downloads files from them (for CSP).
S3_BROWSER_ORIGINS = sorted({
    f"{S3_PUBLIC_URL.scheme}://{S3_PUBLIC_URL.netloc}",
    "{0.scheme}://{0.netloc}".format(urlsplit(os.environ["S3_ENDPOINT_URL"])),
})

if not DEBUG:
    # HTTPS only. nginx passes the scheme in X-Forwarded-Proto.
    SECURE_PROXY_SSL_HEADER = ("HTTP_X_FORWARDED_PROTO", "https")
    SECURE_SSL_REDIRECT = os.environ.get("DJANGO_SSL_REDIRECT", "1") == "1"
    SESSION_COOKIE_SECURE = True
    CSRF_COOKIE_SECURE = True
    SECURE_HSTS_SECONDS = int(os.environ.get("DJANGO_HSTS_SECONDS", str(60 * 60 * 24 * 30)))
    SECURE_HSTS_INCLUDE_SUBDOMAINS = False

LOGGING = {
    "version": 1,
    "disable_existing_loggers": False,
    "handlers": {"console": {"class": "logging.StreamHandler"}},
    "root": {"handlers": ["console"], "level": "WARNING"},
}
