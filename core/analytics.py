"""Own visitor counter: visits, sources, moves between pages, funnels, retention,
who is on the site now and JavaScript errors of visitors.

No cookies and no stored IP addresses. The browser makes up a visitor id itself and keeps it
in localStorage. The IP address is used at request time only to find the country (DB-IP Lite
database, CC BY 4.0); the address itself is not written anywhere. Staff and bots are not counted.
"""

import hashlib
import re
import uuid
from collections import Counter, defaultdict
from datetime import timedelta
from pathlib import Path
from urllib.parse import urlsplit

from django.conf import settings
from django.contrib.auth import get_user
from django.core.cache import cache
from django.db import IntegrityError
from django.db.models import Avg, Count, Exists, F, OuterRef, Q, Sum
from django.db.models.functions import TruncDate
from django.utils import timezone
from rest_framework import permissions, status
from rest_framework.response import Response
from rest_framework.throttling import ScopedRateThrottle
from rest_framework.views import APIView

from .i18n import _
from .models import ClientError, PageView, Visit, VisitEvent, Visitor
from .panel import PERIOD_DAYS, SERIES_DAYS, PanelView, period_start
from .security import client_ip

# A visit ends after 30 minutes without actions. "On the site now": signs of life within the
# last 90 seconds (an open tab pings every 30 seconds).
VISIT_IDLE = timedelta(minutes=30)
ONLINE_WINDOW = timedelta(seconds=90)

PATH_RE = re.compile(r"^/[a-z0-9/_\-.]{0,199}$")
BOT_RE = re.compile(r"bot|crawl|spider|slurp|headless|lighthouse|pagespeed|preview|facebookexternalhit|curl|wget|python", re.I)
MOBILE_RE = re.compile(r"Mobi|Android|iPhone|iPad|iPod", re.I)


# ---------- Where visitors come from ----------

# Source name → (domain marks, type). The type groups sources in the panel.
SOURCES = [
    ("Google", ("google.",), "search"),
    ("Yandex", ("yandex.", "ya.ru"), "search"),
    ("Bing", ("bing.com",), "search"),
    ("DuckDuckGo", ("duckduckgo.com",), "search"),
    ("Instagram", ("instagram.com",), "social"),
    ("Facebook", ("facebook.com", "fb.com", "fb.me"), "social"),
    ("TikTok", ("tiktok.com",), "social"),
    ("YouTube", ("youtube.com", "youtu.be"), "social"),
    ("VK", ("vk.com", "vk.ru"), "social"),
    ("Pinterest", ("pinterest.",), "social"),
    ("Threads", ("threads.net", "threads.com"), "social"),
    ("X", ("x.com", "t.co", "twitter.com"), "social"),
    ("LinkedIn", ("linkedin.com", "lnkd.in"), "social"),
    ("Telegram", ("t.me", "telegram.org", "telegram.me"), "messenger"),
    ("WhatsApp", ("whatsapp.com", "wa.me"), "messenger"),
    ("ChatGPT", ("chatgpt.com", "openai.com"), "ai"),
    ("Perplexity", ("perplexity.ai",), "ai"),
]
UTM_NAMES = {name.lower(): (name, kind) for name, _, kind in SOURCES}
UTM_NAMES.update({"ig": ("Instagram", "social"), "fb": ("Facebook", "social"), "tg": ("Telegram", "messenger"), "wa": ("WhatsApp", "messenger"), "yandex": ("Yandex", "search")})


def own_hosts():
    hosts = {"localhost", "127.0.0.1"}
    for host in settings.ALLOWED_HOSTS:
        hosts.add(host.lstrip("."))
    for origin in getattr(settings, "CSRF_TRUSTED_ORIGINS", []):
        hosts.add(urlsplit(origin).hostname or "")
    return {host.removeprefix("www.") for host in hosts if host and host != "*"}


def classify_source(referrer, utm):
    """(name, type) of the visit source. Empty: a direct visit, a typed address, a bookmark or
    an app that does not tell where the person came from (messengers often do this)."""
    utm = (utm or "").strip().lower()[:40]
    if utm:
        if utm in UTM_NAMES:
            return UTM_NAMES[utm]
        return utm, "campaign"
    host = (urlsplit((referrer or "")[:500]).hostname or "").lower().removeprefix("www.").removeprefix("m.").removeprefix("l.")
    if not host or host in own_hosts() or any(host.endswith("." + own) for own in own_hosts()):
        return "", "direct"
    for name, marks, kind in SOURCES:
        for mark in marks:
            if mark.endswith(".") and (host.startswith(mark) or f".{mark}" in host):
                return name, kind
            if host == mark or host.endswith("." + mark):
                return name, kind
    return host[:60], "referral"


# ---------- Country and device ----------

_geo = {"reader": None, "mtime": None}


def country_of(ip):
    """Two-letter country code, or empty when the country database is missing or the address is local."""
    path = Path(settings.GEOIP_DB)
    try:
        mtime = path.stat().st_mtime
    except OSError:
        return ""
    if _geo["mtime"] != mtime:
        try:
            import maxminddb

            _geo["reader"] = maxminddb.open_database(str(path))
            _geo["mtime"] = mtime
        except Exception:
            _geo["reader"], _geo["mtime"] = None, None
            return ""
    try:
        record = _geo["reader"].get(ip) if ip else None
    except ValueError:
        return ""
    code = ((record or {}).get("country") or {}).get("iso_code") or ""
    return code if len(code) == 2 else ""


def device_of(request, data):
    if data.get("m") in (True, 1, "1"):
        return Visit.Device.MOBILE
    if data.get("m") in (False, 0, "0"):
        return Visit.Device.DESKTOP
    return Visit.Device.MOBILE if MOBILE_RE.search(request.META.get("HTTP_USER_AGENT", "")) else Visit.Device.DESKTOP


def browser_of(user_agent):
    names = [("YaBrowser", "Yandex Browser"), ("SamsungBrowser", "Samsung"), ("Edg", "Edge"), ("OPR", "Opera"), ("Firefox", "Firefox"), ("CriOS", "Chrome"), ("Chrome", "Chrome"), ("Safari", "Safari")]
    systems = [("iPhone", "iPhone"), ("iPad", "iPad"), ("Android", "Android"), ("Windows", "Windows"), ("Mac OS", "Mac"), ("Linux", "Linux")]
    browser = next((label for mark, label in names if mark in user_agent), "")
    system = next((label for mark, label in systems if mark in user_agent), "")
    return " · ".join(item for item in (browser, system) if item)[:60]


# ---------- Data from the site ----------

def as_uuid(value):
    try:
        return uuid.UUID(str(value))
    except (TypeError, ValueError):
        return None


def clean_path(value):
    path = str(value or "")[:200].lower()
    if len(path) > 1:
        path = path.rstrip("/")
    return path if PATH_RE.match(path) else None


def clip(value, size):
    return str(value or "")[:size]


class TrackView(APIView):
    """POST /api/t/: everything the counter on the site sends:
    page (a page opened), ping (the tab is open), event (a funnel step), error (a JavaScript error).

    No authentication and no CSRF, so the counter works for everyone, signed-in buyers too.
    A staff sign-in is seen through the Django session; such a visitor is marked and not counted."""

    authentication_classes = []
    permission_classes = [permissions.AllowAny]
    throttle_classes = [ScopedRateThrottle]
    throttle_scope = "track"

    def post(self, request):
        data = request.data if isinstance(request.data, dict) else {}
        if BOT_RE.search(request.META.get("HTTP_USER_AGENT", "")):
            return Response(status=status.HTTP_204_NO_CONTENT)
        kind = data.get("t")
        if kind == "error":
            return self.error(request, data)
        visitor_id = as_uuid(data.get("v"))
        if visitor_id is None or kind not in ("page", "ping", "event"):
            return Response(status=status.HTTP_400_BAD_REQUEST)

        # request.user is always anonymous here (authentication is off for the counter),
        # so staff are recognized through the Django session directly.
        user = get_user(request._request)
        if user.is_authenticated and user.is_staff:
            now = timezone.now()
            Visitor.objects.update_or_create(pk=visitor_id, defaults={"is_staff": True, "last_seen": now}, create_defaults={"is_staff": True, "first_seen": now, "last_seen": now})
            return Response(status=status.HTTP_204_NO_CONTENT)
        if Visitor.objects.filter(pk=visitor_id, is_staff=True).exists():
            return Response(status=status.HTTP_204_NO_CONTENT)

        return getattr(self, kind)(request, data, visitor_id)

    def page(self, request, data, visitor_id):
        path = clean_path(data.get("p"))
        if path is None:
            return Response(status=status.HTTP_400_BAD_REQUEST)
        now = timezone.now()
        device = device_of(request, data)
        visitor, created = Visitor.objects.get_or_create(pk=visitor_id, defaults={"first_seen": now, "last_seen": now, "device": device})
        visit_id = as_uuid(data.get("s"))
        visit = Visit.objects.filter(pk=visit_id, visitor=visitor, last_seen__gte=now - VISIT_IDLE).first() if visit_id else None

        if visit is None:
            country = country_of(client_ip(request))
            source, source_kind = classify_source(data.get("r"), data.get("u"))
            returning = not created and visitor.visits.exists()
            visit = Visit.objects.create(
                visitor=visitor, started_at=now, last_seen=now, source=source, source_kind=source_kind,
                landing=path, exit=path, country=country, device=device, is_returning=returning,
            )
            PageView.objects.create(visit=visit, path=path, created_at=now)
            Visitor.objects.filter(pk=visitor.pk).update(last_seen=now, device=device, country=country or visitor.country)
        elif not (visit.exit == path and now - visit.last_seen < timedelta(seconds=3)):
            # The same page again within 3 seconds is a repeat of one opening: not counted.
            PageView.objects.create(visit=visit, path=path, prev=visit.exit, created_at=now)
            Visit.objects.filter(pk=visit.pk).update(pages=F("pages") + 1, exit=path, last_seen=now)
            Visitor.objects.filter(pk=visitor.pk).update(last_seen=now)

        return Response({"s": str(visit.pk)})

    def ping(self, request, data, visitor_id):
        now = timezone.now()
        Visit.objects.filter(pk=as_uuid(data.get("s")), visitor_id=visitor_id, last_seen__gte=now - VISIT_IDLE).update(last_seen=now)
        return Response(status=status.HTTP_204_NO_CONTENT)

    def event(self, request, data, visitor_id):
        name = data.get("n")
        if name not in VisitEvent.Name.values:
            return Response(status=status.HTTP_400_BAD_REQUEST)
        now = timezone.now()
        visit = Visit.objects.filter(pk=as_uuid(data.get("s")), visitor_id=visitor_id, last_seen__gte=now - VISIT_IDLE).first()
        if visit:
            self.remember(visit, name, re.sub(r"[^a-z0-9_-]", "", clip(data.get("d"), 40).lower()), now)
            Visit.objects.filter(pk=visit.pk).update(last_seen=now)
        return Response(status=status.HTTP_204_NO_CONTENT)

    @staticmethod
    def remember(visit, name, detail, now):
        try:
            VisitEvent.objects.get_or_create(visit=visit, name=name, defaults={"detail": detail, "created_at": now})
        except IntegrityError:
            pass

    def error(self, request, data):
        message = " ".join(clip(data.get("msg"), 500).split())
        if not message:
            return Response(status=status.HTTP_400_BAD_REQUEST)
        source = clip(data.get("src"), 300)
        try:
            line = max(0, min(int(data.get("line") or 0), 10**7))
        except (TypeError, ValueError):
            line = 0
        # Built file names change with every release (index-AbC123.js): the hash is dropped
        # for grouping, so the same error stays one record.
        place = re.sub(r"-[A-Za-z0-9_-]{6,}(?=\.js)", "", urlsplit(source).path)
        fingerprint = hashlib.sha1(f"{message}|{place}|{line}".encode()).hexdigest()
        user_agent = request.META.get("HTTP_USER_AGENT", "")
        now = timezone.now()
        fields = {
            "path": clean_path(data.get("p")) or "", "browser": browser_of(user_agent),
            "device": device_of(request, data), "last_seen": now,
        }
        # "Visits affected": one visit is counted once a day.
        visit = as_uuid(data.get("s")) or client_ip(request)
        new_visit = cache.add(f"err:{fingerprint}:{visit}", 1, 60 * 60 * 24)
        updated = ClientError.objects.filter(fingerprint=fingerprint).update(
            count=F("count") + 1, visitors=F("visitors") + (1 if new_visit else 0), resolved=False, **fields,
        )
        if not updated:
            try:
                ClientError.objects.create(
                    fingerprint=fingerprint, message=message, source=source, line=line,
                    stack=clip(data.get("stack"), 4000), first_seen=now, **fields,
                )
            except IntegrityError:
                ClientError.objects.filter(fingerprint=fingerprint).update(count=F("count") + 1, **fields)
        return Response(status=status.HTTP_204_NO_CONTENT)


# ---------- Summary for the panel ----------

# Funnel steps. The panel shows its own labels by step code; `label` is for API clients.
FUNNELS = {
    "shop": ["visit", VisitEvent.Name.SHOP, VisitEvent.Name.PRODUCT, VisitEvent.Name.CART, VisitEvent.Name.CHECKOUT, VisitEvent.Name.ORDER],
    "lead": ["visit", VisitEvent.Name.FORM, VisitEvent.Name.LEAD],
}
RETENTION_WEEKS = 8
ROUTE_LENGTH = 5


def counted_visits(start, end=None):
    visits = Visit.objects.filter(started_at__gte=start, visitor__is_staff=False)
    return visits.filter(started_at__lt=end) if end else visits


def visit_numbers(visits):
    totals = visits.aggregate(
        visits=Count("id"), visitors=Count("visitor", distinct=True), pageviews=Sum("pages"),
        bounces=Count("id", filter=Q(pages=1)), returning=Count("id", filter=Q(is_returning=True)),
        duration=Avg(F("last_seen") - F("started_at")),
    )
    converted = visits.filter(Exists(VisitEvent.objects.filter(visit=OuterRef("pk"), name__in=[VisitEvent.Name.LEAD, VisitEvent.Name.ORDER]))).count()
    return {
        "visits": totals["visits"], "visitors": totals["visitors"], "pageviews": totals["pageviews"] or 0,
        "bounces": totals["bounces"], "returning": totals["returning"], "converted": converted,
        "duration": round(totals["duration"].total_seconds()) if totals["duration"] else 0,
    }


def funnel(visits, steps):
    result, filtered = [], visits
    for name in steps:
        if name != "visit":
            filtered = filtered.filter(Exists(VisitEvent.objects.filter(visit=OuterRef("pk"), name=name)))
        label = _("Visited the site") if name == "visit" else str(VisitEvent.Name(name).label)
        result.append({"step": str(name), "label": label, "count": filtered.count()})
    return result


def forms(visits):
    started = Counter(dict(VisitEvent.objects.filter(visit__in=visits, name=VisitEvent.Name.FORM).values("detail").annotate(n=Count("id")).values_list("detail", "n")))
    sent = Counter(dict(VisitEvent.objects.filter(visit__in=visits, name=VisitEvent.Name.LEAD).values("detail").annotate(n=Count("id")).values_list("detail", "n")))
    # A form is named by the `detail` the site sends with the event (trackStep("form", "contact")).
    return sorted(
        ({"value": key, "started": started[key], "sent": sent[key]} for key in set(started) | set(sent)),
        key=lambda row: -row["started"],
    )


def routes(visits, limit=10):
    """The most frequent whole routes: first page → … → left."""
    paths = defaultdict(list)
    views = PageView.objects.filter(visit__in=visits).order_by("visit_id", "created_at").values_list("visit_id", "path")[:30000]
    for visit_id, path in views:
        chain = paths[visit_id]
        if not chain or chain[-1] != path:
            chain.append(path)
    counter = Counter()
    for chain in paths.values():
        counter[tuple(chain[:ROUTE_LENGTH]) + (("…",) if len(chain) > ROUTE_LENGTH else ())] += 1
    return [{"pages": list(chain), "count": count} for chain, count in counter.most_common(limit)]


def retention(now):
    """Weekly cohorts: how many of the first-time visitors of a week came back in the next weeks."""
    local = timezone.localtime(now)
    this_week = (local - timedelta(days=local.weekday())).replace(hour=0, minute=0, second=0, microsecond=0)
    start = this_week - timedelta(weeks=RETENTION_WEEKS - 1)
    first = dict(Visitor.objects.filter(first_seen__gte=start, is_staff=False).values_list("id", "first_seen"))
    week_of = lambda moment: (timezone.localtime(moment) - start).days // 7  # noqa: E731
    cohorts = defaultdict(set)
    for visitor_id, first_seen in first.items():
        cohorts[week_of(first_seen)].add(visitor_id)
    came_back = defaultdict(set)
    for visitor_id, started in Visit.objects.filter(visitor_id__in=first.keys()).values_list("visitor_id", "started_at"):
        offset = week_of(started) - week_of(first[visitor_id])
        if offset > 0:
            came_back[(week_of(first[visitor_id]), offset)].add(visitor_id)
    rows = []
    for index in range(RETENTION_WEEKS):
        size = len(cohorts[index])
        weeks_passed = RETENTION_WEEKS - 1 - index
        rows.append({
            "week": (start + timedelta(weeks=index)).date().isoformat(), "size": size,
            "returned": [len(came_back[(index, offset)]) for offset in range(1, weeks_passed + 1)],
        })
    ever = len({visitor for (week, _), visitors in came_back.items() for visitor in visitors})
    return {"weeks": rows, "visitors": len(first), "returned": ever}


def shares(queryset, field):
    return [
        {"value": row[field], "count": row["n"]}
        for row in queryset.values(field).annotate(n=Count("id")).order_by("-n")
    ]


class VisitorStatsView(PanelView, APIView):
    """GET /api/panel/visitors/?period=day|week|month: everything for the Visitors section."""

    def get(self, request):
        period = request.query_params.get("period", "week")
        return Response(visitor_report(period if period in PERIOD_DAYS else "week"))


def visitor_report(period):
    """Everything about visitors for a period: day, week or month."""
    now = timezone.now()
    start = period_start(period, now)
    days = PERIOD_DAYS[period]
    visits = counted_visits(start)
    views = PageView.objects.filter(visit__in=visits)

    online = counted_visits(now - VISIT_IDLE).filter(last_seen__gte=now - ONLINE_WINDOW).order_by("-last_seen")
    series_start = period_start("month", now)
    tz = timezone.get_current_timezone()
    daily = {
        row["day"]: row for row in counted_visits(series_start).annotate(day=TruncDate("started_at", tzinfo=tz))
        .values("day").annotate(visits=Count("id"), visitors=Count("visitor", distinct=True))
    }

    sources = (
        visits.values("source", "source_kind")
        .annotate(
            visits=Count("id", distinct=True),
            converted=Count("id", distinct=True, filter=Q(events__name__in=[VisitEvent.Name.LEAD, VisitEvent.Name.ORDER])),
        )
        .order_by("-visits")
    )
    return {
        "period": period,
        "current": visit_numbers(visits),
        "previous": visit_numbers(counted_visits(start - timedelta(days=days), now - timedelta(days=days))),
        "online": {
            "count": online.count(),
            "visits": [
                {"page": visit.exit, "country": visit.country, "device": visit.device, "source": visit.source, "pages": visit.pages, "since": visit.started_at}
                for visit in online[:20]
            ],
        },
        "series": [
            {"date": day.isoformat(), "visits": daily.get(day, {}).get("visits", 0), "visitors": daily.get(day, {}).get("visitors", 0)}
            for day in ((series_start + timedelta(days=offset)).date() for offset in range(SERIES_DAYS))
        ],
        "sources": [{"source": row["source"], "kind": row["source_kind"], "visits": row["visits"], "converted": row["converted"]} for row in sources[:30]],
        "countries": shares(visits, "country")[:30],
        "devices": shares(visits, "device"),
        "pages": [
            {"page": row["path"], "views": row["n"]}
            for row in views.values("path").annotate(n=Count("id")).order_by("-n")[:40]
        ],
        "entries": [
            {"page": row["landing"], "source": row["source"], "kind": row["source_kind"], "count": row["n"]}
            for row in visits.values("landing", "source", "source_kind").annotate(n=Count("id")).order_by("-n")[:300]
        ],
        "exits": [{"page": row["exit"], "count": row["n"]} for row in visits.values("exit").annotate(n=Count("id")).order_by("-n")[:60]],
        "transitions": [
            {"from": row["prev"], "to": row["path"], "count": row["n"]}
            for row in views.exclude(prev="").exclude(prev=F("path")).values("prev", "path").annotate(n=Count("id")).order_by("-n")[:300]
        ],
        "routes": routes(visits),
        "funnels": {name: funnel(visits, steps) for name, steps in FUNNELS.items()},
        "forms": forms(visits),
        "retention": retention(now),
        "errors": ClientError.objects.filter(resolved=False).count(),
        "geo": Path(settings.GEOIP_DB).exists(),
    }


class ClientErrorsView(PanelView, APIView):
    """GET /api/panel/errors/: visitors' errors, unresolved first."""

    def get(self, request):
        items = ClientError.objects.order_by("resolved", "-last_seen")[:200]
        return Response([
            {
                "id": item.id, "message": item.message, "source": item.source, "line": item.line, "stack": item.stack,
                "path": item.path, "browser": item.browser, "device": item.device, "count": item.count,
                "visitors": item.visitors, "first_seen": item.first_seen, "last_seen": item.last_seen, "resolved": item.resolved,
            }
            for item in items
        ])


class ClientErrorView(PanelView, APIView):
    """PATCH {resolved}: mark resolved (it comes back if it happens again). DELETE: remove the record."""

    def patch(self, request, pk):
        updated = ClientError.objects.filter(pk=pk).update(resolved=bool(request.data.get("resolved")))
        return Response(status=status.HTTP_204_NO_CONTENT if updated else status.HTTP_404_NOT_FOUND)

    def delete(self, request, pk):
        deleted, _ = ClientError.objects.filter(pk=pk).delete()
        return Response(status=status.HTTP_204_NO_CONTENT if deleted else status.HTTP_404_NOT_FOUND)
