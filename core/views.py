"""Public API for the site's pages: settings, catalog, request form, languages."""

from django.conf import settings
from django.http import Http404
from rest_framework import generics, status
from rest_framework.decorators import api_view
from rest_framework.parsers import FormParser, JSONParser, MultiPartParser
from rest_framework.response import Response
from rest_framework.throttling import ScopedRateThrottle
from rest_framework.views import APIView

from . import languages
from .i18n import _
from .models import FAQ, Category, Product, Service, ShopColor, ShopEvent, SiteLanguage, SiteSettings
from .security import DailyLeadThrottle, form_token, form_token_problem
from .serializers import (
    CategorySerializer,
    FAQSerializer,
    LeadSerializer,
    ProductSerializer,
    ServiceSerializer,
    ShopColorSerializer,
    SiteSettingsSerializer,
)


class SiteSettingsView(generics.RetrieveAPIView):
    serializer_class = SiteSettingsSerializer

    def get_object(self):
        return SiteSettings.load()


class CategoryListView(generics.ListAPIView):
    queryset = Category.objects.all()
    serializer_class = CategorySerializer
    pagination_class = None


class ProductListView(generics.ListAPIView):
    """Published products. ?category=<slug> filters by category."""

    serializer_class = ProductSerializer
    pagination_class = None

    def get_queryset(self):
        products = Product.objects.filter(is_published=True).select_related("category").prefetch_related("gallery", "parts", "colors")
        category = self.request.query_params.get("category")
        return products.filter(category__slug=category) if category else products


class ProductView(generics.RetrieveAPIView):
    serializer_class = ProductSerializer
    queryset = Product.objects.filter(is_published=True).select_related("category").prefetch_related("gallery", "parts", "colors")


class ShopColorListView(generics.ListAPIView):
    """Palette of the 3D viewer."""

    queryset = ShopColor.objects.filter(is_active=True)
    serializer_class = ShopColorSerializer
    pagination_class = None


class FAQListView(generics.ListAPIView):
    queryset = FAQ.objects.filter(is_published=True)
    serializer_class = FAQSerializer
    pagination_class = None


class ServiceListView(generics.ListAPIView):
    """Services for request forms."""

    queryset = Service.objects.filter(is_active=True)
    serializer_class = ServiceSerializer
    pagination_class = None


@api_view(["GET"])
def lead_form_token(request):
    """Request form token: issued when a page opens, checked when the form is sent."""
    response = Response({"token": form_token()})
    response["Cache-Control"] = "no-store"
    return response


class LeadCreateView(generics.CreateAPIView):
    """A request or a cart order. Accepts JSON or multipart (with files).
    A signed-in buyer's order is linked to the account (then CSRF is checked as well).
    Spam protection: hourly and daily limits per address, a trap field and the form token."""

    serializer_class = LeadSerializer
    parser_classes = [JSONParser, MultiPartParser, FormParser]
    throttle_classes = [ScopedRateThrottle, DailyLeadThrottle]
    throttle_scope = "leads"

    def create(self, request, *args, **kwargs):
        if request.data.get("website"):
            # Answer a bot as usual so it does not try to get around the trap.
            return Response({}, status=status.HTTP_201_CREATED)
        problem = form_token_problem(request.headers.get("X-Form-Token") or request.data.get("form_token"))
        if problem == "too_fast":
            return Response({}, status=status.HTTP_201_CREATED)
        if problem:
            return Response(
                {"form_token": [_("The page was opened too long ago. Reload it and send the form again.")]},
                status=status.HTTP_400_BAD_REQUEST,
            )
        return super().create(request, *args, **kwargs)

    def perform_create(self, serializer):
        user = self.request.user if self.request.user.is_authenticated else None
        serializer.save(user=user)


class ShopEventView(APIView):
    """A product view or an add to cart, for shop statistics. Staff are not counted."""

    throttle_classes = [ScopedRateThrottle]
    throttle_scope = "shop_events"
    KINDS = {ShopEvent.Kind.VIEW, ShopEvent.Kind.CART}

    def post(self, request):
        kind = request.data.get("kind")
        try:
            product_id = int(request.data.get("product"))
            quantity = min(max(int(request.data.get("quantity") or 1), 1), 99)
        except (TypeError, ValueError):
            return Response(status=status.HTTP_400_BAD_REQUEST)
        if kind not in self.KINDS:
            return Response(status=status.HTTP_400_BAD_REQUEST)
        if not (request.user.is_authenticated and request.user.is_staff):
            product = Product.objects.filter(pk=product_id, is_published=True).only("title").first()
            if product:
                ShopEvent.objects.create(kind=kind, product=product, title=product.title, quantity=quantity)
        return Response(status=status.HTTP_204_NO_CONTENT)


@api_view(["GET"])
def language_list(request):
    """Languages for the switcher and the main language. `version` changes whenever an admin
    language is updated: the browser then knows its cached dictionary is stale."""
    response = Response({"default": settings.DEFAULT_LANGUAGE, "languages": languages.ordered()})
    response["Cache-Control"] = "public, max-age=60"
    return response


@api_view(["GET"])
def language_bundle(request, code):
    """Interface dictionary of an admin language. The URL contains the version, so it can be cached long."""
    item = SiteLanguage.objects.filter(code=code, is_active=True).only("translations").first()
    if item is None:
        raise Http404
    response = Response(item.translations)
    response["Cache-Control"] = "public, max-age=86400"
    return response
