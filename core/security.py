"""Protection: client address, rate limits, the anti-bot form token, upload checks
and safe download links for files in the private storage."""

import time
from pathlib import Path
from urllib.parse import quote

from django.conf import settings
from django.core import signing
from django.middleware.csrf import CsrfViewMiddleware
from PIL import Image, UnidentifiedImageError
from rest_framework import serializers
from rest_framework.exceptions import PermissionDenied
from rest_framework.throttling import SimpleRateThrottle

from .i18n import _


def client_ip(request):
    """Client address. Behind nginx it is the last address in X-Forwarded-For, set by nginx
    itself: everything to the left was sent by the client and could be faked."""
    forwarded = request.META.get("HTTP_X_FORWARDED_FOR", "")
    if settings.NUM_PROXIES and forwarded:
        addresses = [item.strip() for item in forwarded.split(",") if item.strip()]
        if addresses:
            return addresses[-min(settings.NUM_PROXIES, len(addresses))]
    return request.META.get("REMOTE_ADDR", "")


# ---------- CSRF ----------

class _Check(CsrfViewMiddleware):
    def _reject(self, request, reason):
        return reason


def enforce_csrf(request):
    """CSRF check where the user is not signed in yet (login, registration).
    Otherwise another site could silently sign a visitor into its own account."""
    check = _Check(lambda _request: None)
    check.process_request(request)
    reason = check.process_view(request, None, (), {})
    if reason:
        raise PermissionDenied(f"CSRF: {reason}")


# ---------- Limits ----------

class DailyLeadThrottle(SimpleRateThrottle):
    scope = "leads_day"

    def get_cache_key(self, request, view):
        return self.cache_format % {"scope": self.scope, "ident": self.get_ident(request)}




# ---------- Form token ----------

FORM_SALT = "core.lead-form"


def form_token():
    return signing.dumps(time.time(), salt=FORM_SALT)


def form_token_problem(token):
    """None if the form token is genuine and the form was not filled faster than a human could."""
    if not settings.LEAD_FORM_TOKEN_REQUIRED:
        return None
    try:
        issued = signing.loads(token or "", salt=FORM_SALT, max_age=60 * 60 * 24)
    except signing.BadSignature:
        return "expired"
    if time.time() - float(issued) < settings.LEAD_MIN_SECONDS:
        return "too_fast"
    return None


# ---------- Files ----------

IMAGE_EXTENSIONS = {".jpg", ".jpeg", ".png", ".webp", ".gif"}
TEXT_EXTENSIONS = {".stl", ".obj", ".step", ".stp", ".gcode", ".txt", ".dxf", ".csv"}
ZIP_EXTENSIONS = {".3mf", ".zip"}
VIDEO_EXTENSIONS = {".mp4", ".mov"}
# Signs of a web page or a script at the start of a file: refused under any extension.
DANGEROUS_MARKERS = (b"<script", b"<html", b"<!doctype", b"<svg", b"<iframe", b"<?php", b"<body", b"javascript:")


def safe_name(name):
    """A file name for display: no path, no control characters."""
    name = Path(name.replace("\\", "/")).name
    name = "".join(char for char in name if char.isprintable() and char not in '<>:"|?*')
    return name.strip()[:200] or "file"


def check_upload(upload, allowed_extensions, max_mb):
    """The extension is allowed, the size is within the limit and the content matches the type.
    Returns an error message or None."""
    name = upload.name or ""
    extension = Path(name).suffix.lower()
    if extension not in allowed_extensions:
        return _("{name}: this file type is not accepted.").format(name=safe_name(name))
    if upload.size > max_mb * 1024 * 1024:
        return _("{name}: larger than {size} MB.").format(name=safe_name(name), size=max_mb)
    upload.seek(0)
    head = upload.read(8192)
    upload.seek(0)
    if not head:
        return _("{name}: the file is empty.").format(name=safe_name(name))
    if any(marker in head.lower() for marker in DANGEROUS_MARKERS):
        return _("{name}: the file looks like a web page or a script.").format(name=safe_name(name))
    if not content_matches(extension, head, upload):
        return _("{name}: the content does not look like {type}.").format(name=safe_name(name), type=extension.lstrip(".").upper())
    return None


def content_matches(extension, head, upload):
    if extension in IMAGE_EXTENSIONS:
        try:
            with Image.open(upload) as image:
                image.verify()
            return True
        except (UnidentifiedImageError, OSError, SyntaxError, ValueError):
            return False
        finally:
            upload.seek(0)
    if extension == ".heic":
        return head[4:8] == b"ftyp"
    if extension == ".pdf":
        return head.startswith(b"%PDF")
    if extension in ZIP_EXTENSIONS:
        return head.startswith(b"PK\x03\x04")
    if extension in VIDEO_EXTENSIONS:
        return head[4:8] in (b"ftyp", b"moov", b"wide", b"mdat", b"free")
    if extension == ".glb":
        return head.startswith(b"glTF")
    if extension == ".bgcode":
        return head.startswith(b"GCDE")
    if extension == ".stl":
        # A text STL starts with “solid”, a binary one has an 80-byte header and a triangle count.
        if head.lstrip().lower().startswith(b"solid"):
            return True
        if len(head) >= 84:
            triangles = int.from_bytes(head[80:84], "little")
            return upload.size == 84 + triangles * 50
        return False
    if extension in TEXT_EXTENSIONS:
        # STEP, OBJ, DXF, TXT: plain text without binary bytes.
        return b"\x00" not in head
    return False


class SafeFileField(serializers.FileField):
    """A file that passed check_upload. Types and size are setting names, read on every check."""

    def __init__(self, *, extensions_setting, max_mb_setting, **kwargs):
        self.extensions_setting, self.max_mb_setting = extensions_setting, max_mb_setting
        super().__init__(**kwargs)

    def to_internal_value(self, data):
        upload = super().to_internal_value(data)
        problem = check_upload(upload, getattr(settings, self.extensions_setting), getattr(settings, self.max_mb_setting))
        if problem:
            raise serializers.ValidationError(problem)
        return upload


def download_url(field_file, original_name, inline_image=False):
    """A temporary link to a file in the private storage. The file is always downloaded, never
    opened in the browser, so an uploaded page or script cannot run. Photos may be shown inline."""
    name = safe_name(original_name)
    extension = Path(name).suffix.lower()
    if inline_image and extension in IMAGE_EXTENSIONS:
        content_type = "image/png" if extension == ".png" else "image/webp" if extension == ".webp" else "image/gif" if extension == ".gif" else "image/jpeg"
        parameters = {"ResponseContentType": content_type, "ResponseContentDisposition": "inline"}
    else:
        parameters = {
            "ResponseContentType": "application/octet-stream",
            "ResponseContentDisposition": f"attachment; filename*=UTF-8''{quote(name)}",
        }
    try:
        return field_file.storage.url(field_file.name, parameters=parameters)
    except TypeError:
        # A storage without link parameters (tests).
        return field_file.url
