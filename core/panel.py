"""Team panel on the site: orders and requests, team tasks, ideas, shop products, statistics.

Only staff (is_staff) get here. Being signed in is not enough: to open the panel a staff member
enters the password again, and the panel stays open in this session for PANEL_HOURS hours.
The mark lives on the server, in the session, and is checked on every request. Signing out
or changing the password closes the panel.
"""

import time
from datetime import timedelta
from pathlib import Path

from django.conf import settings
from django.contrib.auth import get_user_model
from django.db import transaction
from django.db.models import Count, DecimalField, F, Sum
from django.db.models.functions import TruncDate
from django.utils import timezone
from rest_framework import generics, parsers, permissions, serializers, status
from rest_framework.exceptions import PermissionDenied
from rest_framework.response import Response
from rest_framework.throttling import ScopedRateThrottle
from rest_framework.views import APIView

from . import autotranslate, history, languages
from .i18n import _
from .models import (
    Category, Idea, IdeaFile, Lead, Product, ProductImage, ProductPart, Service, ShopColor, ShopEvent,
    Task, TaskCategory, TaskComment, TaskFile, TaskItem,
)
from .security import IMAGE_EXTENSIONS, check_upload, download_url, safe_name

PANEL_SESSION_KEY = "panel_until"
MAX_FILES_AT_ONCE = 20


def panel_is_open(request):
    return request.session.get(PANEL_SESSION_KEY, 0) > time.time()


class IsStaff(permissions.BasePermission):
    def has_permission(self, request, view):
        user = request.user
        return bool(user and user.is_authenticated and user.is_active and user.is_staff)


class PanelOpen(IsStaff):
    """A staff member who confirmed the password in this session."""

    def has_permission(self, request, view):
        if not super().has_permission(request, view):
            return False
        if not panel_is_open(request):
            raise PermissionDenied({"detail": _("Confirm the password to open the panel."), "code": "panel_locked"})
        return True


class PanelView:
    permission_classes = [PanelOpen]
    parser_classes = [parsers.JSONParser, parsers.MultiPartParser, parsers.FormParser]


class UnlockView(APIView):
    """GET: is the panel open. POST: the staff member enters the password again."""

    permission_classes = [IsStaff]
    throttle_classes = [ScopedRateThrottle]
    throttle_scope = "auth"

    def get_throttles(self):
        return super().get_throttles() if self.request.method == "POST" else []

    def get(self, request):
        return Response({"open": panel_is_open(request)})

    def post(self, request):
        if not request.user.check_password(request.data.get("password") or ""):
            return Response({"password": [_("Wrong password.")]}, status=status.HTTP_400_BAD_REQUEST)
        request.session[PANEL_SESSION_KEY] = time.time() + settings.PANEL_HOURS * 3600
        request.session.cycle_key()
        return Response({"open": True, "hours": settings.PANEL_HOURS})


class LockView(APIView):
    """Close the panel without signing out."""

    permission_classes = [IsStaff]

    def post(self, request):
        request.session.pop(PANEL_SESSION_KEY, None)
        return Response(status=status.HTTP_204_NO_CONTENT)


def check_image(image):
    problem = check_upload(image, settings.IMAGE_EXTENSIONS, settings.PRODUCT_PHOTO_MAX_MB)
    if problem:
        raise serializers.ValidationError(problem)
    return image


def next_order(model):
    last = model.objects.order_by("-order").values_list("order", flat=True).first()
    return (last or 0) + 1


# ---------- Translations of content ----------

class PanelLanguagesView(PanelView, APIView):
    """Main content language and the languages the editor offers translations for."""

    def get(self, request):
        names = {item["code"]: item["name"] for item in languages.ordered()}
        return Response({
            "default": settings.DEFAULT_LANGUAGE,
            "targets": [{"code": code, "name": names.get(code, code)} for code in languages.translation_targets()],
            "autotranslate": autotranslate.enabled(),
        })


class TranslationsField(serializers.JSONField):
    """{language: {field: text}} on write; {language: {field: {text, manual}}} on read.
    Send only what was edited: a text becomes a manual translation, an empty text gives
    the field back to machine translation."""

    def __init__(self, **kwargs):
        super().__init__(required=False, **kwargs)

    def get_attribute(self, instance):
        return instance

    def to_representation(self, instance):
        return autotranslate.translations_of(instance)

    def to_internal_value(self, data):
        data = super().to_internal_value(data)
        if isinstance(data, str):  # multipart sends JSON as a string
            import json

            try:
                data = json.loads(data or "{}")
            except ValueError:
                raise serializers.ValidationError(_("Invalid JSON.")) from None
        if not isinstance(data, dict):
            raise serializers.ValidationError(_("Expected an object: {language: {field: text}}."))
        fields = self.parent.Meta.model.translated_fields
        targets = set(languages.translation_targets())
        clean = {}
        for code, values in data.items():
            if code not in targets:
                raise serializers.ValidationError(_("Unknown language: {code}.").format(code=code))
            if not isinstance(values, dict):
                raise serializers.ValidationError(_("Expected an object: {language: {field: text}}."))
            for field, text in values.items():
                if field not in fields or not isinstance(text, str):
                    raise serializers.ValidationError(_("This field is not translated: {field}.").format(field=field))
                clean.setdefault(code, {})[field] = text
        return clean


class TranslatedSerializer(serializers.ModelSerializer):
    """Saves the object and its hand-written translations in one transaction: machine
    translation starts after the commit and does not overwrite them."""

    translations = TranslationsField()

    def save(self, **kwargs):
        translations = self.validated_data.pop("translations", {})
        with transaction.atomic():
            obj = super().save(**kwargs)
            for code, values in translations.items():
                for field, text in values.items():
                    autotranslate.set_translation(obj, field, code, text)
        return obj


# ---------- Products ----------

class PanelCategorySerializer(TranslatedSerializer):
    class Meta:
        model = Category
        fields = ["id", "slug", "name", "order", "translations"]
        read_only_fields = ["order"]


class PanelCategoriesView(PanelView, generics.ListCreateAPIView):
    serializer_class = PanelCategorySerializer
    queryset = Category.objects.all()
    pagination_class = None

    def perform_create(self, serializer):
        serializer.save(order=next_order(Category))


class PanelCategoryView(PanelView, generics.UpdateAPIView, generics.DestroyAPIView):
    serializer_class = PanelCategorySerializer
    queryset = Category.objects.all()
    http_method_names = ["patch", "delete"]

    def perform_destroy(self, category):
        if category.products.exists():
            raise serializers.ValidationError({"detail": _("The category has products. Move them to another category first.")})
        category.delete()


class GallerySerializer(serializers.ModelSerializer):
    class Meta:
        model = ProductImage
        fields = ["id", "image"]

    def validate_image(self, image):
        return check_image(image)


class PanelColorSerializer(TranslatedSerializer):
    class Meta:
        model = ShopColor
        fields = ["id", "name", "hex", "finish", "order", "is_active", "translations"]

    def validate_hex(self, value):
        return value.upper()

    def create(self, validated_data):
        if "order" not in self.initial_data:
            validated_data["order"] = next_order(ShopColor)
        return super().create(validated_data)


class PanelPartSerializer(TranslatedSerializer):
    default_color = serializers.PrimaryKeyRelatedField(queryset=ShopColor.objects.all(), allow_null=True, required=False)
    file_name = serializers.SerializerMethodField()
    size = serializers.SerializerMethodField()

    class Meta:
        model = ProductPart
        fields = ["id", "name", "model", "file_name", "size", "default_color", "keep_materials", "order", "translations"]
        extra_kwargs = {"model": {"required": True}}

    def get_file_name(self, part):
        return Path(part.model.name).name if part.model else ""

    def get_size(self, part):
        try:
            return part.model.size
        except Exception:  # the file is gone from storage: just do not show the size
            return None

    def validate_model(self, model):
        problem = check_upload(model, settings.PRODUCT_MODEL_EXTENSIONS, settings.PRODUCT_MODEL_MAX_MB)
        if problem:
            raise serializers.ValidationError(problem)
        return model


class PanelProductSerializer(TranslatedSerializer):
    category = serializers.SlugRelatedField(slug_field="slug", queryset=Category.objects.all())
    gallery = GallerySerializer(many=True, read_only=True)
    parts = PanelPartSerializer(many=True, read_only=True)
    colors = serializers.PrimaryKeyRelatedField(many=True, queryset=ShopColor.objects.all(), required=False)
    # A form without this field means an unchecked box to DRF. Not sent: the product is shown.
    is_published = serializers.BooleanField(default=True)

    class Meta:
        model = Product
        fields = [
            "id", "title", "category", "caption", "description", "price", "badge", "image", "image_alt",
            "order", "is_published", "gallery", "parts", "colors", "translations",
        ]

    def validate_image(self, image):
        return check_image(image)

    def create(self, validated_data):
        # A new product without an order goes to the end of the shop, not first.
        if "order" not in self.initial_data:
            validated_data["order"] = next_order(Product)
        return super().create(validated_data)


PRODUCTS = Product.objects.select_related("category").prefetch_related("gallery", "parts", "colors")


class PanelProductsView(PanelView, generics.ListCreateAPIView):
    serializer_class = PanelProductSerializer
    queryset = PRODUCTS
    pagination_class = None


class PanelProductView(PanelView, generics.RetrieveUpdateDestroyAPIView):
    serializer_class = PanelProductSerializer
    queryset = PRODUCTS
    http_method_names = ["get", "patch", "delete"]

    def perform_update(self, serializer):
        old_image = serializer.instance.image
        old_name = old_image.name if old_image else ""
        product = serializer.save()
        # A replaced photo is removed from storage so files do not pile up.
        if "image" in serializer.validated_data and old_name and old_name != product.image.name:
            old_image.storage.delete(old_name)

    def perform_destroy(self, product):
        files = [product.image, *(photo.image for photo in product.gallery.all())]
        # Part models are removed by the ProductPart post_delete signal.
        product.delete()
        for file in files:
            if file:
                file.storage.delete(file.name)


class PanelPartsView(PanelView, APIView):
    """A new part of the 3D viewer: a model file and a name."""

    def post(self, request, pk):
        product = generics.get_object_or_404(Product, pk=pk)
        serializer = PanelPartSerializer(data=request.data)
        serializer.is_valid(raise_exception=True)
        part = serializer.save(product=product, order=product.parts.count())
        return Response(PanelPartSerializer(part).data, status=status.HTTP_201_CREATED)


class PanelPartView(PanelView, generics.UpdateAPIView, generics.DestroyAPIView):
    serializer_class = PanelPartSerializer
    queryset = ProductPart.objects.all()
    http_method_names = ["patch", "delete"]

    def perform_update(self, serializer):
        old = serializer.instance.model
        old_name = old.name
        part = serializer.save()
        if "model" in serializer.validated_data and old_name and old_name != part.model.name:
            old.storage.delete(old_name)


class PanelColorsView(PanelView, generics.ListCreateAPIView):
    serializer_class = PanelColorSerializer
    queryset = ShopColor.objects.all()
    pagination_class = None


class PanelColorView(PanelView, generics.UpdateAPIView, generics.DestroyAPIView):
    serializer_class = PanelColorSerializer
    queryset = ShopColor.objects.all()
    http_method_names = ["patch", "delete"]


class PanelGalleryAddView(PanelView, APIView):
    def post(self, request, pk):
        product = generics.get_object_or_404(Product, pk=pk)
        serializer = GallerySerializer(data=request.data)
        serializer.is_valid(raise_exception=True)
        photo = serializer.save(product=product, order=product.gallery.count())
        return Response(GallerySerializer(photo).data, status=status.HTTP_201_CREATED)


class PanelGalleryDeleteView(PanelView, generics.DestroyAPIView):
    queryset = ProductImage.objects.all()

    def perform_destroy(self, photo):
        name, storage = photo.image.name, photo.image.storage
        photo.delete()
        storage.delete(name)


# ---------- Orders and requests ----------

class PanelLeadSerializer(serializers.ModelSerializer):
    kind_label = serializers.CharField(source="get_kind_display", read_only=True)
    service = serializers.SlugRelatedField(slug_field="slug", read_only=True)
    service_name = serializers.CharField(source="service.name", read_only=True, default="")
    delivery_label = serializers.CharField(source="get_delivery_display", read_only=True)
    account = serializers.EmailField(source="user.email", read_only=True, default="")
    items = serializers.SerializerMethodField()
    total = serializers.SerializerMethodField()
    files = serializers.SerializerMethodField()

    class Meta:
        model = Lead
        fields = [
            "id", "created_at", "status", "manager_note", "kind", "kind_label", "service", "service_name",
            "name", "contact", "email", "phone", "account", "delivery", "delivery_label", "delivery_address",
            "description", "extra", "items", "total", "language", "files",
        ]
        read_only_fields = [field for field in fields if field not in ("status", "manager_note")]

    def get_items(self, lead):
        """Cart lines of a shop order, as they were at the moment of the order."""
        return [
            {"product": event.product_id, "title": event.title, "quantity": event.quantity,
             "price": float(event.price) if event.price is not None else None}
            for event in lead.shop_events.all() if event.kind == ShopEvent.Kind.ORDER
        ]

    def get_total(self, lead):
        items = self.get_items(lead)
        if not items or any(item["price"] is None for item in items):
            return None
        return round(sum(item["price"] * item["quantity"] for item in items), 2)

    def get_files(self, lead):
        # Private storage: links are temporary and signed.
        return [{"id": item.id, "name": item.original_name, "url": download_url(item.file, item.original_name)} for item in lead.files.all()]


LEADS = Lead.objects.select_related("service", "user").prefetch_related("files", "shop_events")


class PanelLeadsView(PanelView, generics.ListAPIView):
    serializer_class = PanelLeadSerializer
    queryset = LEADS
    pagination_class = None


class PanelLeadView(PanelView, generics.RetrieveUpdateDestroyAPIView):
    serializer_class = PanelLeadSerializer
    queryset = LEADS
    http_method_names = ["get", "patch", "delete"]


class PanelServicesView(PanelView, APIView):
    """Services for the order filter."""

    def get(self, request):
        return Response([{"slug": item.slug, "name": item.localized("name")} for item in Service.objects.all()])


# ---------- Team tasks ----------

def person_name(user):
    if not user:
        return ""
    return user.first_name or user.email or user.username


class TeamView(PanelView, APIView):
    """The team: staff members a task can be assigned to."""

    def get(self, request):
        people = get_user_model().objects.filter(is_staff=True, is_active=True).order_by("first_name", "email")
        return Response([{"id": user.pk, "name": person_name(user), "me": user.pk == request.user.pk} for user in people])


class TaskItemSerializer(serializers.ModelSerializer):
    class Meta:
        model = TaskItem
        fields = ["id", "title", "is_done", "order"]


class TaskCommentSerializer(serializers.ModelSerializer):
    """A comment or a history record. History comes as an event code with parameters,
    so the panel shows it in its own language; `text` is the server rendering."""

    text = serializers.SerializerMethodField()
    author_name = serializers.SerializerMethodField()
    mine = serializers.SerializerMethodField()

    class Meta:
        model = TaskComment
        fields = ["id", "kind", "text", "event", "params", "author", "author_name", "mine", "created_at"]

    def get_text(self, comment):
        return history.render(comment)

    def get_author_name(self, comment):
        return person_name(comment.author)

    def get_mine(self, comment):
        return comment.author_id == self.context["request"].user.pk


class TaskFileSerializer(serializers.ModelSerializer):
    url = serializers.SerializerMethodField()
    is_image = serializers.SerializerMethodField()
    uploaded_by_name = serializers.SerializerMethodField()

    class Meta:
        model = TaskFile
        fields = ["id", "original_name", "size", "url", "is_image", "uploaded_by_name", "created_at"]

    def get_url(self, item):
        # Private storage: the link is temporary and signed. Photos open inline, the rest downloads.
        return download_url(item.file, item.original_name, inline_image=True)

    def get_is_image(self, item):
        return Path(item.original_name).suffix.lower() in IMAGE_EXTENSIONS

    def get_uploaded_by_name(self, item):
        return person_name(item.uploaded_by)


class TaskCategorySerializer(serializers.ModelSerializer):
    class Meta:
        model = TaskCategory
        fields = ["id", "name", "order"]
        read_only_fields = ["order"]

    def validate_name(self, name):
        name = " ".join(name.split())
        if not name:
            raise serializers.ValidationError(_("Write a name."))
        if TaskCategory.objects.filter(name__iexact=name).exclude(pk=getattr(self.instance, "pk", None)).exists():
            raise serializers.ValidationError(_("This category already exists."))
        return name


class TaskCategoriesView(PanelView, generics.ListCreateAPIView):
    serializer_class = TaskCategorySerializer
    queryset = TaskCategory.objects.all()
    pagination_class = None

    def perform_create(self, serializer):
        serializer.save(order=next_order(TaskCategory))


class TaskCategoryView(PanelView, generics.RetrieveUpdateDestroyAPIView):
    """Deleting a category keeps its tasks, just without a category."""

    serializer_class = TaskCategorySerializer
    queryset = TaskCategory.objects.all()
    http_method_names = ["patch", "delete"]


class TaskSerializer(serializers.ModelSerializer):
    """A task for the board: no comments or files, only counters."""

    category = serializers.PrimaryKeyRelatedField(queryset=TaskCategory.objects.all(), allow_null=True, required=False)
    category_name = serializers.CharField(source="category.name", read_only=True, default="")
    assignee = serializers.PrimaryKeyRelatedField(
        queryset=get_user_model().objects.filter(is_staff=True), allow_null=True, required=False,
    )
    lead = serializers.PrimaryKeyRelatedField(queryset=Lead.objects.all(), allow_null=True, required=False)
    assignee_name = serializers.SerializerMethodField()
    created_by_name = serializers.SerializerMethodField()
    lead_label = serializers.SerializerMethodField()
    items_total = serializers.SerializerMethodField()
    items_done = serializers.SerializerMethodField()
    comments_count = serializers.SerializerMethodField()
    files_count = serializers.SerializerMethodField()

    class Meta:
        model = Task
        fields = [
            "id", "title", "description", "status", "priority", "category", "category_name",
            "assignee", "assignee_name", "created_by_name",
            "due_date", "lead", "lead_label", "created_at", "updated_at", "done_at",
            "items_total", "items_done", "comments_count", "files_count",
        ]
        read_only_fields = ["created_at", "updated_at", "done_at"]

    def get_assignee_name(self, task):
        return person_name(task.assignee)

    def get_created_by_name(self, task):
        return person_name(task.created_by)

    def get_lead_label(self, task):
        return f"#{task.lead_id} · {task.lead.name}" if task.lead_id else ""

    def get_items_total(self, task):
        return len(task.items.all())

    def get_items_done(self, task):
        return sum(item.is_done for item in task.items.all())

    def get_comments_count(self, task):
        return sum(comment.kind == TaskComment.Kind.COMMENT for comment in task.comments.all())

    def get_files_count(self, task):
        return len(task.files.all())


class TaskDetailSerializer(TaskSerializer):
    items = TaskItemSerializer(many=True, read_only=True)
    comments = TaskCommentSerializer(many=True, read_only=True)
    files = TaskFileSerializer(many=True, read_only=True)

    class Meta(TaskSerializer.Meta):
        fields = [*TaskSerializer.Meta.fields, "items", "comments", "files"]


TASKS = Task.objects.select_related("assignee", "created_by", "lead", "category").prefetch_related(
    "items", "comments__author", "files__uploaded_by",
)


def log_assignment(task, user):
    if task.assignee_id is None:
        return
    if task.assignee_id == user.pk:
        history.log(task, user, "took")
    else:
        history.log(task, user, "assigned", name=person_name(task.assignee))


class TasksView(PanelView, generics.ListCreateAPIView):
    serializer_class = TaskSerializer
    queryset = TASKS
    pagination_class = None

    def perform_create(self, serializer):
        task = serializer.save(created_by=self.request.user)
        history.log(task, self.request.user, "created")
        log_assignment(task, self.request.user)


class TaskView(PanelView, generics.RetrieveUpdateDestroyAPIView):
    serializer_class = TaskDetailSerializer
    queryset = TASKS
    http_method_names = ["get", "patch", "delete"]

    def update(self, request, *args, **kwargs):
        super().update(request, *args, **kwargs)
        # Read again: the answer must include the history just written.
        return task_detail(request, self.get_object())

    def perform_update(self, serializer):
        user = self.request.user
        before = Task.objects.get(pk=serializer.instance.pk)
        data = serializer.validated_data
        extra = {}
        if "status" in data and data["status"] != before.status:
            extra["done_at"] = timezone.now() if data["status"] == Task.Status.DONE else None
        task = serializer.save(**extra)
        # Task history: what changed and who changed it.
        if task.status != before.status:
            history.log(task, user, "status", value=task.status)
        if task.assignee_id != before.assignee_id:
            if task.assignee_id is None:
                history.log(task, user, "unassigned")
            else:
                log_assignment(task, user)
        if task.priority != before.priority:
            history.log(task, user, "priority", value=task.priority)
        if task.due_date != before.due_date:
            if task.due_date:
                history.log(task, user, "due", date=task.due_date.isoformat())
            else:
                history.log(task, user, "due_removed")
        if task.category_id != before.category_id:
            if task.category_id:
                history.log(task, user, "category", name=task.category.name)
            else:
                history.log(task, user, "category_removed")
        if task.title != before.title:
            history.log(task, user, "renamed", title=task.title)

    def perform_destroy(self, task):
        # Files are removed from storage by the TaskFile post_delete signal.
        for item in task.files.all():
            item.delete()
        task.delete()


def task_detail(request, task):
    return Response(TaskDetailSerializer(TASKS.get(pk=task.pk), context={"request": request}).data)


class TaskItemsView(PanelView, APIView):
    def post(self, request, pk):
        task = generics.get_object_or_404(Task, pk=pk)
        serializer = TaskItemSerializer(data=request.data)
        serializer.is_valid(raise_exception=True)
        last = task.items.order_by("-order").values_list("order", flat=True).first()
        serializer.save(task=task, order=(last or 0) + 1)
        return task_detail(request, task)


class TaskItemView(PanelView, APIView):
    def patch(self, request, pk):
        item = generics.get_object_or_404(TaskItem, pk=pk)
        serializer = TaskItemSerializer(item, data=request.data, partial=True)
        serializer.is_valid(raise_exception=True)
        serializer.save()
        return task_detail(request, item.task)

    def delete(self, request, pk):
        item = generics.get_object_or_404(TaskItem, pk=pk)
        task = item.task
        item.delete()
        return task_detail(request, task)


class TaskCommentsView(PanelView, APIView):
    def post(self, request, pk):
        task = generics.get_object_or_404(Task, pk=pk)
        text = str(request.data.get("text") or "").strip()
        if not text:
            return Response({"text": [_("Write a comment.")]}, status=status.HTTP_400_BAD_REQUEST)
        TaskComment.objects.create(task=task, author=request.user, text=text[:5000])
        Task.objects.filter(pk=task.pk).update(updated_at=timezone.now())
        return task_detail(request, task)


class TaskCommentView(PanelView, APIView):
    def delete(self, request, pk):
        # Only your own comment can be deleted; nobody deletes history.
        comment = generics.get_object_or_404(TaskComment, pk=pk, author=request.user, kind=TaskComment.Kind.COMMENT)
        task = comment.task
        comment.delete()
        return task_detail(request, task)


def checked_uploads(request):
    """Files from the request after the checks, or a 400 response."""
    files = request.FILES.getlist("files")
    if not files:
        return None, Response({"files": [_("Choose a file.")]}, status=status.HTTP_400_BAD_REQUEST)
    if len(files) > MAX_FILES_AT_ONCE:
        return None, Response(
            {"files": [_("Not more than {count} files at once.").format(count=MAX_FILES_AT_ONCE)]},
            status=status.HTTP_400_BAD_REQUEST,
        )
    for upload in files:
        problem = check_upload(upload, settings.TASK_FILE_EXTENSIONS, settings.TASK_MAX_FILE_MB)
        if problem:
            return None, Response({"files": [problem]}, status=status.HTTP_400_BAD_REQUEST)
    return files, None


class TaskFilesView(PanelView, APIView):
    def post(self, request, pk):
        task = generics.get_object_or_404(Task, pk=pk)
        files, error = checked_uploads(request)
        if error:
            return error
        names = []
        for upload in files:
            name = safe_name(upload.name)
            TaskFile.objects.create(task=task, file=upload, original_name=name, size=upload.size, uploaded_by=request.user)
            names.append(name)
        history.log(task, request.user, "attached", names=names)
        return task_detail(request, task)


class TaskFileView(PanelView, APIView):
    def delete(self, request, pk):
        item = generics.get_object_or_404(TaskFile, pk=pk)
        task = item.task
        name = item.original_name
        item.delete()
        history.log(task, request.user, "file_deleted", name=name)
        return task_detail(request, task)


# ---------- Statistics ----------

PERIOD_DAYS = {"day": 1, "week": 7, "month": 30}
SERIES_DAYS = 30
TOP_SIZE = 8


def period_start(period, now):
    """Day: since midnight. Week and month: the last 7 and 30 days including today."""
    midnight = timezone.localtime(now).replace(hour=0, minute=0, second=0, microsecond=0)
    return midnight - timedelta(days=PERIOD_DAYS[period] - 1)


def money(value):
    return float(value or 0)


def period_numbers(start, end):
    leads = Lead.objects.filter(created_at__gte=start, created_at__lt=end)
    events = ShopEvent.objects.filter(created_at__gte=start, created_at__lt=end)
    counts = dict(events.values("kind").annotate(total=Sum("quantity")).values_list("kind", "total"))
    viewed = events.filter(kind=ShopEvent.Kind.VIEW).count()
    revenue = events.filter(kind=ShopEvent.Kind.ORDER, price__isnull=False).aggregate(
        total=Sum(F("price") * F("quantity"), output_field=DecimalField()),
    )["total"]
    return {
        "leads": leads.count(),
        "shop_orders": leads.filter(kind=Lead.Kind.SHOP).count(),
        "done": leads.filter(status=Lead.Status.DONE).count(),
        "views": viewed,
        "cart_adds": counts.get(ShopEvent.Kind.CART, 0),
        "items_sold": counts.get(ShopEvent.Kind.ORDER, 0),
        "revenue": money(revenue),
    }


def top_products(events, kind):
    rows = (
        events.filter(kind=kind)
        .values("product_id", "title")
        .annotate(count=Sum("quantity"), times=Count("id"), revenue=Sum(F("price") * F("quantity"), output_field=DecimalField()))
        .order_by("-count", "title")[: TOP_SIZE * 2]
    )
    # A product may have been renamed: merge by product, keep the latest name.
    merged = {}
    for row in rows:
        key = row["product_id"] or f"title:{row['title']}"
        item = merged.setdefault(key, {"product": row["product_id"], "title": row["title"], "count": 0, "times": 0, "revenue": 0.0})
        item["count"] += row["count"] or 0
        item["times"] += row["times"]
        item["revenue"] += money(row["revenue"])
    result = sorted(merged.values(), key=lambda item: (-item["count"], item["title"]))[:TOP_SIZE]
    products = Product.objects.in_bulk([item["product"] for item in result if item["product"]])
    for item in result:
        product = products.get(item["product"])
        item["image"] = product.image.url if product and product.image else ""
    return result


class StatsView(PanelView, APIView):
    """Summary for the Statistics tab: orders, sales and shop behaviour."""

    def get(self, request):
        period = request.query_params.get("period", "week")
        return Response(sales_report(period if period in PERIOD_DAYS else "week"))


def sales_report(period):
    """Orders, sales and shop behaviour for a period: day, week or month."""
    now = timezone.now()

    summary = {}
    for name, days in PERIOD_DAYS.items():
        start = period_start(name, now)
        # The same span before, for comparison: yesterday up to this hour, last week, last month.
        previous_start = start - timedelta(days=days)
        previous_end = now - timedelta(days=days)
        summary[name] = {"current": period_numbers(start, now), "previous": period_numbers(previous_start, previous_end)}

    start = period_start(period, now)
    leads = Lead.objects.filter(created_at__gte=start)
    events = ShopEvent.objects.filter(created_at__gte=start)

    series_start = period_start("month", now)
    tz = timezone.get_current_timezone()
    daily_leads = dict(
        Lead.objects.filter(created_at__gte=series_start).annotate(day=TruncDate("created_at", tzinfo=tz))
        .values("day").annotate(total=Count("id")).values_list("day", "total")
    )
    daily_events = {}
    for day, kind, total in (
        ShopEvent.objects.filter(created_at__gte=series_start).annotate(day=TruncDate("created_at", tzinfo=tz))
        .values("day", "kind").annotate(total=Sum("quantity")).values_list("day", "kind", "total")
    ):
        daily_events.setdefault(day, {})[kind] = total
    series = []
    for offset in range(SERIES_DAYS):
        day = (series_start + timedelta(days=offset)).date()
        kinds = daily_events.get(day, {})
        series.append({
            "date": day.isoformat(), "leads": daily_leads.get(day, 0),
            "views": kinds.get(ShopEvent.Kind.VIEW, 0), "cart_adds": kinds.get(ShopEvent.Kind.CART, 0),
            "items_sold": kinds.get(ShopEvent.Kind.ORDER, 0),
        })

    kinds = dict(Lead.Kind.choices)
    statuses = dict(Lead.Status.choices)
    services = {item.pk: item.localized("name") for item in Service.objects.all()}
    return {
        "period": period,
        "summary": summary,
        "series": series,
        "by_kind": [
            {"value": row["kind"], "label": str(kinds.get(row["kind"], row["kind"])), "count": row["count"]}
            for row in leads.values("kind").annotate(count=Count("id")).order_by("-count")
        ],
        "by_service": [
            {"value": row["service"], "label": services.get(row["service"], "") if row["service"] else "", "count": row["count"]}
            for row in leads.filter(kind=Lead.Kind.REQUEST).values("service").annotate(count=Count("id")).order_by("-count")
        ],
        "by_status": [
            {"value": row["status"], "label": str(statuses.get(row["status"], row["status"])), "count": row["count"]}
            for row in leads.values("status").annotate(count=Count("id")).order_by("-count")
        ],
        "top_viewed": top_products(events, ShopEvent.Kind.VIEW),
        "top_carted": top_products(events, ShopEvent.Kind.CART),
        "top_bought": top_products(events, ShopEvent.Kind.ORDER),
    }


# ---------- Ideas ----------

class IdeaFileSerializer(TaskFileSerializer):
    class Meta(TaskFileSerializer.Meta):
        model = IdeaFile


class IdeaSerializer(serializers.ModelSerializer):
    created_by_name = serializers.SerializerMethodField()
    photos = serializers.SerializerMethodField()
    files = serializers.SerializerMethodField()

    class Meta:
        model = Idea
        fields = ["id", "title", "description", "status", "created_by_name", "created_at", "updated_at", "done_at", "photos", "files"]
        read_only_fields = ["created_at", "updated_at", "done_at"]

    def validate_title(self, title):
        title = " ".join(title.split())
        if not title:
            raise serializers.ValidationError(_("Write a name."))
        return title

    def get_created_by_name(self, idea):
        return person_name(idea.created_by)

    def _split(self, idea, images):
        items = [item for item in idea.files.all() if (Path(item.original_name).suffix.lower() in IMAGE_EXTENSIONS) == images]
        return IdeaFileSerializer(items, many=True, context=self.context).data

    def get_photos(self, idea):
        return self._split(idea, True)

    def get_files(self, idea):
        return self._split(idea, False)


IDEAS = Idea.objects.select_related("created_by").prefetch_related("files__uploaded_by")


def idea_detail(request, idea, code=status.HTTP_200_OK):
    return Response(IdeaSerializer(IDEAS.get(pk=idea.pk), context={"request": request}).data, status=code)


class IdeasView(PanelView, generics.ListCreateAPIView):
    serializer_class = IdeaSerializer
    queryset = IDEAS
    pagination_class = None

    def create(self, request, *args, **kwargs):
        serializer = self.get_serializer(data=request.data)
        serializer.is_valid(raise_exception=True)
        idea = serializer.save(created_by=request.user)
        return idea_detail(request, idea, status.HTTP_201_CREATED)


class IdeaView(PanelView, generics.RetrieveUpdateDestroyAPIView):
    serializer_class = IdeaSerializer
    queryset = IDEAS
    http_method_names = ["get", "patch", "delete"]

    def perform_update(self, serializer):
        data = serializer.validated_data
        extra = {}
        if "status" in data and data["status"] != serializer.instance.status:
            extra["done_at"] = timezone.now() if data["status"] == Idea.Status.DONE else None
        serializer.save(**extra)

    def perform_destroy(self, idea):
        # Files are removed from storage by the IdeaFile post_delete signal.
        for item in idea.files.all():
            item.delete()
        idea.delete()


class IdeaFilesView(PanelView, APIView):
    def post(self, request, pk):
        idea = generics.get_object_or_404(Idea, pk=pk)
        files, error = checked_uploads(request)
        if error:
            return error
        for upload in files:
            IdeaFile.objects.create(
                idea=idea, file=upload, original_name=safe_name(upload.name), size=upload.size, uploaded_by=request.user,
            )
        Idea.objects.filter(pk=idea.pk).update(updated_at=timezone.now())
        return idea_detail(request, idea)


class IdeaFileView(PanelView, APIView):
    def delete(self, request, pk):
        item = generics.get_object_or_404(IdeaFile, pk=pk)
        idea = item.idea
        item.delete()
        return idea_detail(request, idea)
