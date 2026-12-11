"""Serializers of the public API: what the site's pages read and send."""

import json

from django.conf import settings
from django.utils import translation
from rest_framework import serializers

from .i18n import _
from .models import FAQ, Category, Lead, LeadFile, Product, ProductPart, Service, ShopColor, ShopEvent, SiteSettings
from .security import SafeFileField, safe_name


class LocalizedField(serializers.ReadOnlyField):
    """Text in the request language, see Translatable."""

    def get_attribute(self, instance):
        return instance.localized(self.source)


class SiteSettingsSerializer(serializers.ModelSerializer):
    tagline = LocalizedField()
    description = LocalizedField()
    address = LocalizedField()
    currency = serializers.SerializerMethodField()
    default_language = serializers.SerializerMethodField()

    class Meta:
        model = SiteSettings
        fields = ["site_name", "tagline", "description", "email", "phone", "address", "links", "currency", "default_language"]

    def get_currency(self, _obj):
        return settings.CURRENCY

    def get_default_language(self, _obj):
        return settings.DEFAULT_LANGUAGE


class CategorySerializer(serializers.ModelSerializer):
    name = LocalizedField()

    class Meta:
        model = Category
        fields = ["name", "slug"]


class ShopColorSerializer(serializers.ModelSerializer):
    name = LocalizedField()
    # Original name: the order text the team reads is written in the main language.
    name_original = serializers.CharField(source="name", read_only=True)

    class Meta:
        model = ShopColor
        fields = ["id", "name", "name_original", "hex", "finish"]


class ProductPartSerializer(serializers.ModelSerializer):
    name = LocalizedField()
    name_original = serializers.CharField(source="name", read_only=True)

    class Meta:
        model = ProductPart
        fields = ["id", "name", "name_original", "model", "default_color", "keep_materials"]


class ProductSerializer(serializers.ModelSerializer):
    title = LocalizedField()
    badge = LocalizedField()
    image_alt = LocalizedField()
    description = LocalizedField()
    category = serializers.SlugRelatedField(slug_field="slug", read_only=True)
    images = serializers.SerializerMethodField()
    # 3D viewer: product parts and the colors the buyer chooses from (empty: all colors).
    parts = ProductPartSerializer(many=True, read_only=True)
    colors = serializers.PrimaryKeyRelatedField(many=True, read_only=True)

    class Meta:
        model = Product
        fields = ["id", "title", "subtitle", "description", "category", "price", "badge", "image", "images", "image_alt", "parts", "colors"]

    def get_images(self, product) -> list[str]:
        """The main photo followed by the extra ones. Absolute URLs, like the image field."""
        urls = [product.image.url, *(photo.image.url for photo in product.gallery.all())]
        request = self.context.get("request")
        return [request.build_absolute_uri(url) for url in urls] if request else urls


class FAQSerializer(serializers.ModelSerializer):
    question = LocalizedField()
    answer = LocalizedField()

    class Meta:
        model = FAQ
        fields = ["id", "question", "answer"]


class ServiceSerializer(serializers.ModelSerializer):
    name = LocalizedField()
    description = LocalizedField()

    class Meta:
        model = Service
        fields = ["slug", "name", "description"]


class CartLineSerializer(serializers.Serializer):
    product = serializers.IntegerField(min_value=1)
    quantity = serializers.IntegerField(min_value=1, max_value=999)


class JSONObjectField(serializers.JSONField):
    """A JSON object; in multipart forms it arrives as a string."""

    def to_internal_value(self, data):
        if isinstance(data, str):
            try:
                data = json.loads(data or "{}")
            except json.JSONDecodeError:
                raise serializers.ValidationError(_("Expected a JSON object.")) from None
        if not isinstance(data, dict):
            raise serializers.ValidationError(_("Expected a JSON object."))
        if len(json.dumps(data)) > 10_000:
            raise serializers.ValidationError(_("Too much data."))
        return {str(key)[:60]: value for key, value in data.items()}


class LeadSerializer(serializers.ModelSerializer):
    # A hidden trap field: people don't see it, spam bots fill it in.
    website = serializers.CharField(required=False, allow_blank=True, write_only=True)
    service = serializers.SlugRelatedField(slug_field="slug", queryset=Service.objects.all(), required=False, allow_null=True)
    files = serializers.ListField(
        child=SafeFileField(extensions_setting="LEAD_FILE_EXTENSIONS", max_mb_setting="LEAD_MAX_FILE_MB", allow_empty_file=False),
        required=False, write_only=True,
    )
    description = serializers.CharField(required=False, allow_blank=True, max_length=5000)
    extra = JSONObjectField(required=False)
    # Cart items: for sales statistics. The order text for the team is in description.
    items = CartLineSerializer(many=True, required=False, write_only=True, max_length=50)

    class Meta:
        model = Lead
        fields = [
            "id", "kind", "service", "name", "contact", "email", "phone", "delivery", "delivery_address",
            "description", "extra", "website", "files", "items",
        ]
        read_only_fields = ["id"]

    def validate_files(self, files):
        if len(files) > settings.LEAD_MAX_FILES:
            raise serializers.ValidationError(_("Not more than {count} files.").format(count=settings.LEAD_MAX_FILES))
        return files

    def create(self, validated_data):
        files = validated_data.pop("files", [])
        items = validated_data.pop("items", [])
        if items and "kind" not in validated_data:
            validated_data["kind"] = Lead.Kind.SHOP
        lead = super().create(validated_data)
        for upload in files:
            LeadFile.objects.create(lead=lead, file=upload, original_name=safe_name(upload.name))
        if items:
            # Price and title come from the database, not from the browser.
            products = Product.objects.in_bulk([line["product"] for line in items])
            ShopEvent.objects.bulk_create([
                ShopEvent(
                    kind=ShopEvent.Kind.ORDER, product=products[line["product"]], title=products[line["product"]].title,
                    quantity=line["quantity"], price=products[line["product"]].price, lead=lead,
                )
                for line in items if line["product"] in products
            ])
        return lead

    def validate(self, attrs):
        attrs.pop("website", None)
        # Any of the three works: contact (phone, messenger…), email, phone.
        if not any((attrs.get(field) or "").strip() for field in ("contact", "email", "phone")):
            raise serializers.ValidationError({"contact": [_("Leave an email or a phone so we can reply.")]})
        if attrs.get("delivery") == Lead.Delivery.DELIVERY and not (attrs.get("delivery_address") or "").strip():
            raise serializers.ValidationError({"delivery_address": [_("Enter the delivery address.")]})
        attrs["language"] = translation.get_language() or settings.DEFAULT_LANGUAGE
        return attrs
