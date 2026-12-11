"""Tags for search engines: the server writes them into the page of the React app.

Google and other search engines see each page's own title, description, canonical address,
versions in other languages (hreflang) and data about the site (JSON-LD) right away, without
waiting for JavaScript. Texts come from the site dictionaries (frontend/src/locales/*.json
and languages added in the admin):

    "meta": {
      "title": "Home page title",
      "description": "Default description",
      "pages": {"shop": {"title": "Shop", "description": "…"}}
    }

Public pages are listed in SITE_PUBLIC_PAGES (settings.PUBLIC_PAGES): "" is the home page.
"""

import json
import re
from html import escape
from xml.sax.saxutils import escape as xml_escape

from django.conf import settings
from django.http import HttpResponse
from django.template.loader import render_to_string

from . import languages

TAG_RE = re.compile(r"<[^>]+>")


def origin_of(request):
    return settings.SITE_URL if settings.SITE_URL and not settings.DEBUG else request.build_absolute_uri("/").rstrip("/")


def site_languages():
    """Site languages in switcher order, the main one first."""
    return [item["code"] for item in languages.ordered()]


def parse_path(path):
    """/es/shop → ("es", "shop"). An unknown page → (code, None). Private pages may have sub-paths."""
    parts = [part for part in path.strip("/").split("/") if part]
    language = settings.DEFAULT_LANGUAGE
    if parts and parts[0] != settings.DEFAULT_LANGUAGE and parts[0] in languages.supported_codes():
        language = parts.pop(0)
    page = parts[0] if parts else ""
    if page in settings.PRIVATE_PAGES:
        return language, page
    if len(parts) > 1 or page not in settings.PUBLIC_PAGES:
        return language, None
    return language, page


def page_url(origin, language, page):
    prefix = "" if language == settings.DEFAULT_LANGUAGE else f"/{language}"
    tail = f"/{page}" if page else ("" if prefix else "/")
    return f"{origin}{prefix}{tail}"


def bundle(language):
    """Dictionaries to look a text up in: the language itself, then English, then the main language."""
    from .models import SiteLanguage

    builtin = languages.builtin()
    chain = []
    if language in builtin:
        chain.append(languages.reference(language))
    else:
        item = SiteLanguage.objects.filter(code=language, is_active=True).only("translations").first()
        if item:
            chain.append(item.translations)
    for code in ("en", settings.DEFAULT_LANGUAGE):
        if code != language and code in builtin:
            chain.append(languages.reference(code))
    return chain


def text(chain, key):
    for data in chain:
        value = data
        for part in key.split("."):
            value = value.get(part) if isinstance(value, dict) else None
        if isinstance(value, str) and value.strip():
            return " ".join(TAG_RE.sub(" ", value).split())
    return ""


def describe(chain, page, site_name):
    """Title and description of a page."""
    home_title = text(chain, "meta.title") or site_name
    home_text = text(chain, "meta.description")
    if page is None:
        return f"{text(chain, 'meta.notFound') or '404'} — {site_name}", home_text
    if page == "":
        return home_title, home_text
    title = text(chain, f"meta.pages.{page}.title") or page.capitalize()
    return f"{title} — {site_name}", text(chain, f"meta.pages.{page}.description") or home_text


def structured_data(origin, site_settings):
    """Who we are, for Google: an organization and a web site."""
    same_as = [item.get("url") for item in site_settings.links or [] if isinstance(item, dict) and item.get("url")]
    organization = {
        "@context": "https://schema.org", "@type": "Organization", "name": site_settings.site_name,
        "url": f"{origin}/", "logo": f"{origin}/static/img/favicon.svg",
    }
    description = site_settings.localized("description")
    if description:
        organization["description"] = description
    if site_settings.email:
        organization["email"] = site_settings.email
    if same_as:
        organization["sameAs"] = same_as
    website = {"@context": "https://schema.org", "@type": "WebSite", "name": site_settings.site_name, "url": f"{origin}/"}
    return [organization, website]


def head_tags(origin, language, page):
    from .models import SiteSettings

    site_settings = SiteSettings.load()
    site_name = site_settings.site_name or settings.SITE_NAME
    title, description = describe(bundle(language), page, site_name)
    tags = [f"<title>{escape(title)}</title>", f'<meta name="description" content="{escape(description)}" />']
    if page is None or page in settings.PRIVATE_PAGES:
        tags.append('<meta name="robots" content="noindex, nofollow" />')
    else:
        url = page_url(origin, language, page)
        tags.append(f'<link rel="canonical" href="{escape(url)}" />')
        for code in site_languages():
            tags.append(f'<link rel="alternate" hreflang="{code}" href="{escape(page_url(origin, code, page))}" />')
        tags.append(f'<link rel="alternate" hreflang="x-default" href="{escape(page_url(origin, settings.DEFAULT_LANGUAGE, page))}" />')
        tags += [
            '<meta property="og:type" content="website" />',
            f'<meta property="og:site_name" content="{escape(site_name)}" />',
            f'<meta property="og:title" content="{escape(title)}" />',
            f'<meta property="og:description" content="{escape(description)}" />',
            f'<meta property="og:url" content="{escape(url)}" />',
            f'<meta property="og:locale" content="{escape(language)}" />',
            '<meta name="twitter:card" content="summary" />',
        ]
        if page == "":
            for item in structured_data(origin, site_settings):
                # "</" inside JSON must not close the script tag
                data = json.dumps(item, ensure_ascii=False).replace("</", "<\\/")
                tags.append(f'<script type="application/ld+json">{data}</script>')
    if settings.GOOGLE_SITE_VERIFICATION:
        tags.append(f'<meta name="google-site-verification" content="{escape(settings.GOOGLE_SITE_VERIFICATION)}" />')
    return "\n    ".join(tags)


def frontend_page(request):
    """A page of the React app with tags for search engines. An unknown address gets a 404 code."""
    language, page = parse_path(request.path)
    html = render_to_string("index.html", request=request)
    html = re.sub(r"<title>.*?</title>\s*", "", html, count=1, flags=re.S)
    html = re.sub(r'<meta name="description"[^>]*>\s*', "", html, count=1)
    html = html.replace("</head>", f"    {head_tags(origin_of(request), language, page)}\n  </head>", 1)
    html = re.sub(r'<html lang="[^"]*"', f'<html lang="{language}"', html, count=1)
    return HttpResponse(html, status=404 if page is None else 200)


def robots_txt(request):
    lines = ["User-agent: *", "Disallow: /api/"]
    for page in settings.PRIVATE_PAGES:
        lines += [f"Disallow: /{page}", f"Disallow: /*/{page}"]
    lines += ["", f"Sitemap: {origin_of(request)}/sitemap.xml", ""]
    return HttpResponse("\n".join(lines), content_type="text/plain; charset=utf-8")


def sitemap_xml(request):
    """Sitemap: all public pages in all languages."""
    origin = origin_of(request)
    codes = site_languages()
    out = ['<?xml version="1.0" encoding="UTF-8"?>',
           '<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9" xmlns:xhtml="http://www.w3.org/1999/xhtml">']
    for page in settings.PUBLIC_PAGES:
        alternates = "".join(
            f'<xhtml:link rel="alternate" hreflang="{code}" href="{xml_escape(page_url(origin, code, page))}"/>' for code in codes
        )
        for code in codes:
            priority = "1.0" if page == "" else "0.8"
            out.append(f"<url><loc>{xml_escape(page_url(origin, code, page))}</loc>{alternates}<priority>{priority}</priority></url>")
    out.append("</urlset>")
    return HttpResponse("\n".join(out), content_type="application/xml; charset=utf-8")
