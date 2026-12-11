"""API for your own scripts and agents: /api/v1/. Reference with examples: docs/API.en.md.

Authentication by key (header Authorization: Bearer sk_…). A key is created in the Django
admin, section "API keys", and opens only the scopes ticked in it. Actions are done on behalf
of the staff member the key belongs to. Under the hood these are the same handlers as in the
team panel: the same file checks, the same task history. Only the key sign-in and what the
panel lacks live here: creating and fully editing orders, site settings, the statistics
export, bulk handling of errors.
"""

from datetime import timedelta

from django.conf import settings
from django.db.models import Count, Q
from django.utils import timezone
from django.utils.dateparse import parse_datetime
from rest_framework import authentication, exceptions, generics, parsers, permissions, serializers, status
from rest_framework.response import Response
from rest_framework.throttling import ScopedRateThrottle
from rest_framework.views import APIView

from . import analytics, panel
from .i18n import _
from .models import ApiKey, ClientError, Lead, LeadFile, PageView, ShopEvent, SiteSettings
from .security import safe_name
from .serializers import LeadSerializer


# ---------- Key authentication ----------

class ApiKeyAuthentication(authentication.BaseAuthentication):
    keyword = "Bearer"

    def authenticate(self, request):
        header = authentication.get_authorization_header(request).decode("latin-1").split()
        if not header or header[0] != self.keyword:
            return None
        if len(header) != 2 or not header[1].startswith(ApiKey.PREFIX):
            raise exceptions.AuthenticationFailed(_("Invalid API key."))
        key = ApiKey.objects.select_related("user").filter(key_hash=ApiKey.hash(header[1]), is_active=True).first()
        now = timezone.now()
        if key is None or (key.expires_at and key.expires_at <= now):
            raise exceptions.AuthenticationFailed(_("The API key was not found, is turned off or has expired."))
        if not (key.user.is_active and key.user.is_staff):
            raise exceptions.AuthenticationFailed(_("The staff member this key belongs to is no longer in the team."))
        # The last request time is written at most once a minute, not on every request.
        if not key.last_used_at or now - key.last_used_at > timedelta(minutes=1):
            ApiKey.objects.filter(pk=key.pk).update(last_used_at=now)
        return key.user, key

    def authenticate_header(self, request):
        return self.keyword


class HasScope(permissions.BasePermission):
    scope = ""

    def has_permission(self, request, view):
        key = request.auth
        if not isinstance(key, ApiKey):
            return False
        if self.scope and self.scope not in key.scopes:
            raise exceptions.PermissionDenied(_("The key has no access to the “{scope}” scope. Tick it in the admin.").format(scope=self.scope))
        return True


def scope(name):
    return type(f"Scope_{name or 'any'}", (HasScope,), {"scope": name})


class Agent:
    """Common to all /api/v1/ handlers: key-only authentication and its own request limit."""

    authentication_classes = [ApiKeyAuthentication]
    throttle_classes = [ScopedRateThrottle]
    throttle_scope = "agent"
    parser_classes = [parsers.JSONParser, parsers.MultiPartParser, parsers.FormParser]


def agent(view, scope_name):
    """A panel handler → the same handler with key authentication and a scope check."""
    return type(f"Agent{view.__name__}", (Agent, view), {"permission_classes": [scope(scope_name)]}).as_view()


def int_param(request, name, default, low, high):
    try:
        return max(low, min(int(request.query_params.get(name, default)), high))
    except (TypeError, ValueError):
        return default


# ---------- About the key ----------

class MeView(Agent, APIView):
    permission_classes = [scope("")]

    def get(self, request):
        key = request.auth
        return Response({
            "key": {"name": key.name, "prefix": key.prefix, "scopes": key.scopes, "expires_at": key.expires_at},
            "user": {"id": request.user.pk, "name": panel.person_name(request.user)},
            "docs": "docs/API.en.md",
        })


# ---------- Tasks: list filters ----------

class TasksView(panel.TasksView):
    def get_queryset(self):
        tasks = super().get_queryset()
        params = self.request.query_params
        if params.get("status"):
            tasks = tasks.filter(status__in=params["status"].split(","))
        if params.get("assignee"):
            value = params["assignee"]
            tasks = tasks.filter(assignee__isnull=True) if value == "none" else tasks.filter(assignee_id=self.request.user.pk if value == "me" else value)
        if params.get("category"):
            tasks = tasks.filter(category_id=params["category"])
        if params.get("lead"):
            tasks = tasks.filter(lead_id=params["lead"])
        return tasks


# ---------- Orders ----------

class AgentLeadSerializer(LeadSerializer):
    """An order from an agent: like a request from the site, plus status, manager note and language.
    No bot protection (the key already proved it is one of us)."""

    status = serializers.ChoiceField(choices=Lead.Status.choices, required=False)
    manager_note = serializers.CharField(required=False, allow_blank=True, max_length=5000)
    language = serializers.CharField(required=False, max_length=8)

    class Meta(LeadSerializer.Meta):
        fields = [*LeadSerializer.Meta.fields, "status", "manager_note", "language"]

    def validate(self, attrs):
        language = attrs.get("language")
        if self.instance is not None:
            # A partial change: check only what was sent.
            merged = {field: getattr(self.instance, field) for field in ("contact", "email", "phone", "delivery", "delivery_address")}
            merged.update(attrs)
            if not any((merged.get(field) or "").strip() for field in ("contact", "email", "phone")):
                raise serializers.ValidationError({"contact": [_("At least one way to reach the client is needed: contact, email or phone.")]})
            if merged.get("delivery") == Lead.Delivery.DELIVERY and not (merged.get("delivery_address") or "").strip():
                raise serializers.ValidationError({"delivery_address": [_("Enter the delivery address.")]})
            attrs.pop("website", None)
            return attrs
        attrs = super().validate(attrs)
        attrs["language"] = language or settings.DEFAULT_LANGUAGE
        return attrs

    def update(self, lead, validated_data):
        validated_data.pop("items", None)
        files = validated_data.pop("files", [])
        lead = super(LeadSerializer, self).update(lead, validated_data)
        for upload in files:
            LeadFile.objects.create(lead=lead, file=upload, original_name=safe_name(upload.name))
        return lead


LEADS = panel.PanelLeadView.queryset


def lead_detail(request, lead, code=status.HTTP_200_OK):
    data = panel.PanelLeadSerializer(LEADS.get(pk=lead.pk), context={"request": request}).data
    data["tasks"] = list(lead.tasks.values("id", "title", "status"))
    return Response(data, status=code)


class OrdersView(Agent, APIView):
    """GET: orders (newest first) with filters. POST: a new order."""

    permission_classes = [scope(ApiKey.Scope.ORDERS)]

    def get(self, request):
        leads = LEADS
        params = request.query_params
        if params.get("status"):
            leads = leads.filter(status__in=params["status"].split(","))
        if params.get("kind"):
            leads = leads.filter(kind__in=params["kind"].split(","))
        if params.get("service"):
            leads = leads.filter(service__slug__in=params["service"].split(","))
        if params.get("since"):
            since = parse_datetime(params["since"]) or parse_datetime(params["since"] + "T00:00:00")
            if since is None:
                return Response({"since": [_("A date like 2026-12-01 or 2026-12-01T10:00:00+00:00.")]}, status=status.HTTP_400_BAD_REQUEST)
            leads = leads.filter(created_at__gte=since if since.tzinfo else timezone.make_aware(since))
        if params.get("q"):
            q = params["q"]
            leads = leads.filter(Q(name__icontains=q) | Q(contact__icontains=q) | Q(email__icontains=q) | Q(phone__icontains=q) | Q(description__icontains=q))
        limit = int_param(request, "limit", 200, 1, 1000)
        return Response(panel.PanelLeadSerializer(leads.order_by("-created_at")[:limit], many=True, context={"request": request}).data)

    def post(self, request):
        serializer = AgentLeadSerializer(data=request.data)
        serializer.is_valid(raise_exception=True)
        lead = serializer.save(user=None)
        return lead_detail(request, lead, status.HTTP_201_CREATED)


class OrderView(Agent, APIView):
    """GET: everything about an order: fields, files (temporary links), cart items, linked tasks.
    PATCH: change any field, more files can be sent (multipart, field files). DELETE: remove with files."""

    permission_classes = [scope(ApiKey.Scope.ORDERS)]

    def get_lead(self, pk):
        return generics.get_object_or_404(Lead, pk=pk)

    def get(self, request, pk):
        return lead_detail(request, self.get_lead(pk))

    def patch(self, request, pk):
        serializer = AgentLeadSerializer(self.get_lead(pk), data=request.data, partial=True)
        serializer.is_valid(raise_exception=True)
        return lead_detail(request, serializer.save())

    def delete(self, request, pk):
        self.get_lead(pk).delete()
        return Response(status=status.HTTP_204_NO_CONTENT)


class OrderFileView(Agent, APIView):
    permission_classes = [scope(ApiKey.Scope.ORDERS)]

    def delete(self, request, pk):
        item = generics.get_object_or_404(LeadFile, pk=pk)
        lead = item.lead
        item.delete()
        return lead_detail(request, lead)


# ---------- Site settings ----------

class SettingsSerializer(panel.TranslatedSerializer):
    class Meta:
        model = SiteSettings
        fields = ["site_name", "tagline", "description", "email", "phone", "address", "links", "translations"]

    def validate_links(self, links):
        if not isinstance(links, list) or not all(
            isinstance(item, dict) and isinstance(item.get("label"), str) and isinstance(item.get("url"), str) for item in links
        ):
            raise serializers.ValidationError(_('A list of links: [{"label": "…", "url": "https://…"}].'))
        return [{"label": item["label"][:60], "url": item["url"][:300]} for item in links[:30]]


class SettingsView(Agent, APIView):
    """GET: the site name, contacts and links. PATCH: change any of them (and their translations)."""

    permission_classes = [scope(ApiKey.Scope.SETTINGS)]

    def get(self, request):
        return Response(SettingsSerializer(SiteSettings.load()).data)

    def patch(self, request):
        serializer = SettingsSerializer(SiteSettings.load(), data=request.data, partial=True)
        serializer.is_valid(raise_exception=True)
        serializer.save()
        return Response(SettingsSerializer(SiteSettings.load()).data)


# ---------- Errors ----------

def error_data(item):
    return {
        "id": item.id, "message": item.message, "source": item.source, "line": item.line, "stack": item.stack,
        "path": item.path, "browser": item.browser, "device": item.device, "count": item.count, "visitors": item.visitors,
        "first_seen": item.first_seen, "last_seen": item.last_seen, "resolved": item.resolved,
    }


class ErrorsView(Agent, APIView):
    """GET ?status=open|resolved|all: all errors in one answer."""

    permission_classes = [scope(ApiKey.Scope.ERRORS)]

    def get(self, request):
        items = ClientError.objects.order_by("resolved", "-last_seen")
        state = request.query_params.get("status", "all")
        if state == "open":
            items = items.filter(resolved=False)
        elif state == "resolved":
            items = items.filter(resolved=True)
        return Response([error_data(item) for item in items[:5000]])


class ErrorView(Agent, APIView):
    permission_classes = [scope(ApiKey.Scope.ERRORS)]

    def patch(self, request, pk):
        item = generics.get_object_or_404(ClientError, pk=pk)
        item.resolved = bool(request.data.get("resolved"))
        item.save(update_fields=["resolved"])
        return Response(error_data(item))

    def delete(self, request, pk):
        generics.get_object_or_404(ClientError, pk=pk).delete()
        return Response(status=status.HTTP_204_NO_CONTENT)


class ErrorsBulkView(Agent, APIView):
    """POST {"action": "resolve"|"reopen"|"delete", "ids": [1, 2]} or {"action": …, "all": true}."""

    permission_classes = [scope(ApiKey.Scope.ERRORS)]

    def post(self, request):
        action = request.data.get("action")
        if action not in ("resolve", "reopen", "delete"):
            return Response({"action": [_("resolve, reopen or delete.")]}, status=status.HTTP_400_BAD_REQUEST)
        items = ClientError.objects.all()
        if request.data.get("all") is not True:
            ids = request.data.get("ids")
            if not isinstance(ids, list) or not all(isinstance(value, int) for value in ids):
                return Response({"ids": [_("A list of error ids or \"all\": true.")]}, status=status.HTTP_400_BAD_REQUEST)
            items = items.filter(pk__in=ids)
        if action == "delete":
            count, _ = items.delete()
        else:
            count = items.update(resolved=action == "resolve")
        return Response({"action": action, "count": count})


# ---------- All statistics in one file ----------

class StatsExportView(Agent, APIView):
    """All statistics in one JSON: sales and visitor summaries for a day, week and month,
    errors and raw data for the last `days` days (visits, sales, orders).
    ?download=1: send as a file (stats-2026-12-10.json)."""

    permission_classes = [scope(ApiKey.Scope.STATS)]

    def get(self, request):
        days = int_param(request, "days", 30, 1, 400)
        raw = request.query_params.get("raw", "1") != "0"
        now = timezone.now()
        since = now - timedelta(days=days)
        data = {
            "generated_at": now,
            "timezone": settings.TIME_ZONE,
            "sales": {period: panel.sales_report(period) for period in panel.PERIOD_DAYS},
            "visitors": {period: analytics.visitor_report(period) for period in panel.PERIOD_DAYS},
            "errors": {
                "open": ClientError.objects.filter(resolved=False).count(),
                "items": [error_data(item) for item in ClientError.objects.filter(resolved=False)[:500]],
            },
        }
        if raw:
            data["raw"] = self.raw(since)
            data["raw"]["days"] = days
        response = Response(data)
        if request.query_params.get("download") == "1":
            response["Content-Disposition"] = f'attachment; filename="stats-{timezone.localdate():%Y-%m-%d}.json"'
        return response

    def raw(self, since):
        visits = analytics.counted_visits(since).prefetch_related("events").order_by("started_at")[:20000]
        pages = {}
        for visit_id, path in PageView.objects.filter(visit__started_at__gte=since).order_by("created_at").values_list("visit_id", "path"):
            pages.setdefault(visit_id, []).append(path)
        return {
            "visits": [
                {
                    "started_at": visit.started_at, "seconds": round((visit.last_seen - visit.started_at).total_seconds()),
                    "source": visit.source or "direct", "source_kind": visit.source_kind, "country": visit.country,
                    "device": visit.device, "returning": visit.is_returning, "landing": visit.landing, "exit": visit.exit,
                    "pages": pages.get(visit.pk, []), "steps": sorted(event.name for event in visit.events.all()),
                }
                for visit in visits
            ],
            "sales": [
                {"at": event.created_at, "order": event.lead_id, "product": event.product_id, "title": event.title, "quantity": event.quantity, "price": float(event.price) if event.price is not None else None}
                for event in ShopEvent.objects.filter(kind=ShopEvent.Kind.ORDER, created_at__gte=since).order_by("created_at")
            ],
            "orders": list(
                Lead.objects.filter(created_at__gte=since).order_by("created_at")
                .values("id", "created_at", "kind", "service__slug", "status", "language", "delivery").annotate(files=Count("files"))
            ),
        }
