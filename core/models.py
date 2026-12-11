import uuid
from pathlib import Path

from django.conf import settings
from django.core.files.storage import storages
from django.core.validators import MinValueValidator, RegexValidator
from django.db import models
from django.db.models.signals import post_delete, post_save
from django.dispatch import receiver
from django.utils import translation

from .i18n import gettext_lazy as _


class Translatable:
    """Content is written in the site's main language (settings.DEFAULT_LANGUAGE).
    Other languages live in ContentTranslation: filled in by hand in the panel or
    machine-translated by DeepL (see autotranslate.py). When a language has no
    translation, English is shown, and if there is no English either, the original."""

    translated_fields: tuple[str, ...] = ()

    def localized(self, field):
        value = getattr(self, field)
        language = translation.get_language() or settings.DEFAULT_LANGUAGE
        if language == settings.DEFAULT_LANGUAGE or not value or not self.pk:
            return value
        from django.contrib.contenttypes.models import ContentType

        from .autotranslate import lookup

        key = (ContentType.objects.get_for_model(type(self)).pk, self.pk, field)
        for code in dict.fromkeys([language, "en"]):
            if code == settings.DEFAULT_LANGUAGE:
                break
            text = lookup(code).get(key)
            if text:
                return text
        return value


def private_storage():
    return storages["private"]


def random_name(folder, filename):
    """Never trust the client's file name: a random name with the original extension."""
    return f"{folder}/{uuid.uuid4().hex}{Path(filename).suffix.lower()}"


def lead_file_path(instance, filename):
    return random_name("leads", filename)


def task_file_path(instance, filename):
    return random_name("tasks", filename)


def idea_file_path(instance, filename):
    return random_name("ideas", filename)


def product_model_path(instance, filename):
    return random_name("products/models", filename)


# ---------- Site ----------

class SiteSettings(Translatable, models.Model):
    """One record: the site's name and contacts. Pages read it from /api/settings/."""

    translated_fields = ("tagline", "description", "address")

    site_name = models.CharField(_("site name"), max_length=80, default="My site")
    tagline = models.CharField(_("tagline"), max_length=160, blank=True)
    description = models.TextField(_("description"), blank=True, help_text=_("For search engines and link previews."))
    email = models.EmailField(_("email"), blank=True)
    phone = models.CharField(_("phone"), max_length=40, blank=True)
    address = models.CharField(_("address"), max_length=200, blank=True)
    links = models.JSONField(
        _("links"), default=list, blank=True,
        help_text=_('Social networks and marketplaces: [{"label": "Instagram", "url": "https://instagram.com/…"}]'),
    )

    class Meta:
        verbose_name = _("site settings")
        verbose_name_plural = _("site settings")

    def __str__(self):
        return self.site_name

    def save(self, *args, **kwargs):
        self.pk = 1
        super().save(*args, **kwargs)

    @classmethod
    def load(cls):
        return cls.objects.get_or_create(pk=1)[0]


class FAQ(Translatable, models.Model):
    translated_fields = ("question", "answer")

    question = models.CharField(_("question"), max_length=200)
    answer = models.TextField(_("answer"))
    order = models.PositiveIntegerField(_("order"), default=0)
    is_published = models.BooleanField(_("published"), default=True)

    class Meta:
        ordering = ["order", "id"]
        verbose_name = _("question")
        verbose_name_plural = _("FAQ")

    def __str__(self):
        return self.question


# ---------- Shop ----------

class Category(Translatable, models.Model):
    translated_fields = ("name",)

    name = models.CharField(_("name"), max_length=64)
    slug = models.SlugField(_("slug"), unique=True, help_text=_("Latin letters, used in links and the API."))
    order = models.PositiveIntegerField(_("order"), default=0)

    class Meta:
        ordering = ["order", "name"]
        verbose_name = _("category")
        verbose_name_plural = _("categories")

    def __str__(self):
        return self.name


class Product(Translatable, models.Model):
    translated_fields = ("title", "caption", "description", "badge", "image_alt")

    title = models.CharField(_("title"), max_length=120)
    category = models.ForeignKey(Category, verbose_name=_("category"), related_name="products", on_delete=models.PROTECT)
    caption = models.CharField(_("caption"), max_length=120, blank=True, help_text=_("Empty: the category name is shown."))
    description = models.TextField(_("description"), blank=True)
    price = models.DecimalField(
        _("price"), max_digits=10, decimal_places=2, null=True, blank=True,
        validators=[MinValueValidator(0)], help_text=_("For example 12.50. Empty: price on request."),
    )
    badge = models.CharField(_("badge"), max_length=32, blank=True, help_text=_("For example: New, Bestseller."))
    image = models.ImageField(_("photo"), upload_to="products/")
    image_alt = models.CharField(_("photo description"), max_length=200, blank=True)
    order = models.PositiveIntegerField(_("order"), default=0, help_text=_("Smaller numbers come first."))
    is_published = models.BooleanField(_("published"), default=True)
    colors = models.ManyToManyField(
        "ShopColor", verbose_name=_("colors for the 3D viewer"), blank=True, related_name="products",
        help_text=_("Colors the buyer can choose from. Empty: all active colors."),
    )

    class Meta:
        ordering = ["order", "id"]
        verbose_name = _("product")
        verbose_name_plural = _("products")

    def __str__(self):
        return self.title

    @property
    def subtitle(self):
        return self.localized("caption") or self.category.localized("name")


class ProductImage(models.Model):
    """Extra product photo, shown in the gallery after the main one."""

    product = models.ForeignKey(Product, verbose_name=_("product"), related_name="gallery", on_delete=models.CASCADE)
    image = models.ImageField(_("photo"), upload_to="products/")
    order = models.PositiveIntegerField(_("order"), default=0)

    class Meta:
        ordering = ["order", "id"]
        verbose_name = _("extra photo")
        verbose_name_plural = _("extra photos")

    def __str__(self):
        return f"#{self.pk} · {self.product}"


class ShopColor(Translatable, models.Model):
    """A color of the 3D viewer palette: buyers paint product parts with it."""

    translated_fields = ("name",)

    class Finish(models.TextChoices):
        MATTE = "matte", _("Matte")
        GLOSS = "gloss", _("Gloss")
        SILK = "silk", _("Silk")
        METAL = "metal", _("Metallic")
        CLEAR = "clear", _("Translucent")

    name = models.CharField(_("name"), max_length=40)
    hex = models.CharField(
        _("color"), max_length=7, help_text="#RRGGBB",
        validators=[RegexValidator(r"^#[0-9A-Fa-f]{6}$", _("A color like #RRGGBB, for example #F26B1D."))],
    )
    finish = models.CharField(_("surface"), max_length=8, choices=Finish, default=Finish.MATTE)
    order = models.PositiveIntegerField(_("order"), default=0)
    is_active = models.BooleanField(_("available"), default=True, help_text=_("Unavailable colors are hidden from buyers."))

    class Meta:
        ordering = ["order", "id"]
        verbose_name = _("palette color")
        verbose_name_plural = _("palette colors")

    def __str__(self):
        return f"{self.name} ({self.hex})"


class ProductPart(Translatable, models.Model):
    """A 3D part of a product: one model file that can be painted on its own.
    All parts of a product must share coordinates (exported from one project)."""

    translated_fields = ("name",)

    product = models.ForeignKey(Product, verbose_name=_("product"), related_name="parts", on_delete=models.CASCADE)
    name = models.CharField(_("name"), max_length=40, help_text=_("For example: Base, Lettering."))
    model = models.FileField(_("3D model"), upload_to=product_model_path, help_text="STL, 3MF, OBJ, GLB")
    default_color = models.ForeignKey(
        ShopColor, verbose_name=_("default color"), null=True, blank=True, on_delete=models.SET_NULL, related_name="+",
    )
    keep_materials = models.BooleanField(
        _("keep the file's own materials"), default=False,
        help_text=_("GLB only: show textures and colors from the file. The buyer cannot repaint this part."),
    )
    order = models.PositiveIntegerField(_("order"), default=0)

    class Meta:
        ordering = ["order", "id"]
        verbose_name = _("3D part")
        verbose_name_plural = _("3D parts")

    def __str__(self):
        return f"{self.name} · {self.product}"


@receiver(post_delete, sender=ProductPart)
def delete_part_model(sender, instance, **kwargs):
    instance.model.delete(save=False)


# ---------- Orders and requests ----------

class Service(Translatable, models.Model):
    """What a visitor can ask for in a request form: consultation, custom order, repair…
    The list is managed in the admin, forms read it from /api/services/."""

    translated_fields = ("name", "description")

    slug = models.SlugField(_("code"), unique=True, help_text=_("Latin letters: forms and the API send it."))
    name = models.CharField(_("name"), max_length=80)
    description = models.CharField(_("description"), max_length=300, blank=True)
    order = models.PositiveIntegerField(_("order"), default=0)
    is_active = models.BooleanField(_("shown in forms"), default=True)

    class Meta:
        ordering = ["order", "id"]
        verbose_name = _("service")
        verbose_name_plural = _("services")

    def __str__(self):
        return self.name


class Lead(models.Model):
    """An order or a request from the site: the request form, the shop cart or the API."""

    class Kind(models.TextChoices):
        REQUEST = "request", _("Request")
        SHOP = "shop", _("Shop order")

    class Delivery(models.TextChoices):
        PICKUP = "pickup", _("Pickup")
        DELIVERY = "delivery", _("Delivery")

    class Status(models.TextChoices):
        NEW = "new", _("New")
        IN_PROGRESS = "in_progress", _("In progress")
        DONE = "done", _("Done")
        REJECTED = "rejected", _("Rejected")

    user = models.ForeignKey(
        settings.AUTH_USER_MODEL, verbose_name=_("account"), null=True, blank=True, related_name="leads", on_delete=models.SET_NULL,
    )
    kind = models.CharField(_("type"), max_length=16, choices=Kind, default=Kind.REQUEST)
    service = models.ForeignKey(Service, verbose_name=_("service"), null=True, blank=True, related_name="leads", on_delete=models.SET_NULL)
    name = models.CharField(_("name"), max_length=120)
    contact = models.CharField(_("contact"), max_length=120, blank=True, help_text=_("Phone, messenger or anything else."))
    email = models.EmailField(_("email"), blank=True)
    phone = models.CharField(_("phone"), max_length=40, blank=True)
    delivery = models.CharField(_("delivery"), max_length=16, choices=Delivery, blank=True)
    delivery_address = models.CharField(_("delivery address"), max_length=300, blank=True)
    description = models.TextField(_("description"), blank=True)
    extra = models.JSONField(
        _("extra fields"), default=dict, blank=True,
        help_text=_("Any additional form fields: {\"budget\": \"500\", \"deadline\": \"May\"}."),
    )
    language = models.CharField(_("client language"), max_length=8, blank=True)
    status = models.CharField(_("status"), max_length=16, choices=Status, default=Status.NEW)
    manager_note = models.TextField(_("manager note"), blank=True)
    created_at = models.DateTimeField(_("created"), auto_now_add=True)

    class Meta:
        ordering = ["-created_at"]
        verbose_name = _("order")
        verbose_name_plural = _("orders")

    def __str__(self):
        return f"#{self.pk} — {self.name}"


class LeadFile(models.Model):
    """A client's file in the private bucket."""

    lead = models.ForeignKey(Lead, verbose_name=_("order"), related_name="files", on_delete=models.CASCADE)
    file = models.FileField(_("file"), storage=private_storage, upload_to=lead_file_path)
    original_name = models.CharField(_("original name"), max_length=255)

    class Meta:
        verbose_name = _("order file")
        verbose_name_plural = _("order files")

    def __str__(self):
        return self.original_name


@receiver(post_delete, sender=LeadFile)
def delete_lead_file(sender, instance, **kwargs):
    instance.file.delete(save=False)


class Profile(models.Model):
    """Buyer's delivery details: prefilled in order forms when signed in."""

    user = models.OneToOneField(settings.AUTH_USER_MODEL, related_name="profile", on_delete=models.CASCADE)
    phone = models.CharField(_("phone"), max_length=40, blank=True)
    city = models.CharField(_("city"), max_length=100, blank=True)
    address = models.CharField(_("address"), max_length=200, blank=True)
    postcode = models.CharField(_("postcode"), max_length=20, blank=True)

    class Meta:
        verbose_name = _("buyer profile")
        verbose_name_plural = _("buyer profiles")

    def __str__(self):
        return self.user.email or self.user.username


class ShopEvent(models.Model):
    """A shop event for statistics: product view, add to cart, purchase.
    Title and price are stored as a snapshot, so statistics survive product edits.
    Staff actions are not recorded."""

    class Kind(models.TextChoices):
        VIEW = "view", _("View")
        CART = "cart", _("Added to cart")
        ORDER = "order", _("Ordered")

    kind = models.CharField(_("event"), max_length=8, choices=Kind)
    product = models.ForeignKey(Product, verbose_name=_("product"), null=True, blank=True, related_name="events", on_delete=models.SET_NULL)
    title = models.CharField(_("product title"), max_length=120)
    quantity = models.PositiveIntegerField(_("quantity"), default=1)
    price = models.DecimalField(_("price"), max_digits=10, decimal_places=2, null=True, blank=True)
    lead = models.ForeignKey(Lead, verbose_name=_("order"), null=True, blank=True, related_name="shop_events", on_delete=models.SET_NULL)
    created_at = models.DateTimeField(_("time"), auto_now_add=True, db_index=True)

    class Meta:
        ordering = ["-created_at"]
        indexes = [models.Index(fields=["kind", "created_at"])]
        verbose_name = _("shop event")
        verbose_name_plural = _("shop events")

    def __str__(self):
        return f"{self.get_kind_display()}: {self.title}"


# ---------- Team: tasks and ideas ----------

class TaskCategory(models.Model):
    name = models.CharField(_("name"), max_length=40, unique=True)
    order = models.PositiveIntegerField(_("order"), default=0)
    created_at = models.DateTimeField(_("created"), auto_now_add=True)

    class Meta:
        ordering = ["order", "id"]
        verbose_name = _("task category")
        verbose_name_plural = _("task categories")

    def __str__(self):
        return self.name


class Task(models.Model):
    class Status(models.TextChoices):
        NEW = "new", _("New")
        IN_PROGRESS = "in_progress", _("In progress")
        DONE = "done", _("Done")

    class Priority(models.TextChoices):
        URGENT = "urgent", _("Urgent")
        NORMAL = "normal", _("Normal")
        LATER = "later", _("Can wait")

    title = models.CharField(_("task"), max_length=200)
    description = models.TextField(_("details"), blank=True)
    status = models.CharField(_("status"), max_length=16, choices=Status, default=Status.NEW)
    priority = models.CharField(_("priority"), max_length=16, choices=Priority, default=Priority.NORMAL)
    assignee = models.ForeignKey(
        settings.AUTH_USER_MODEL, verbose_name=_("assignee"), null=True, blank=True, related_name="tasks", on_delete=models.SET_NULL,
    )
    created_by = models.ForeignKey(
        settings.AUTH_USER_MODEL, verbose_name=_("created by"), null=True, blank=True, related_name="created_tasks", on_delete=models.SET_NULL,
    )
    category = models.ForeignKey(TaskCategory, verbose_name=_("category"), null=True, blank=True, related_name="tasks", on_delete=models.SET_NULL)
    due_date = models.DateField(_("due date"), null=True, blank=True)
    lead = models.ForeignKey(Lead, verbose_name=_("order"), null=True, blank=True, related_name="tasks", on_delete=models.SET_NULL)
    created_at = models.DateTimeField(_("created"), auto_now_add=True)
    updated_at = models.DateTimeField(_("updated"), auto_now=True)
    done_at = models.DateTimeField(_("done"), null=True, blank=True)

    class Meta:
        ordering = ["-created_at"]
        verbose_name = _("task")
        verbose_name_plural = _("tasks")

    def __str__(self):
        return self.title


class TaskItem(models.Model):
    task = models.ForeignKey(Task, related_name="items", on_delete=models.CASCADE)
    title = models.CharField(_("item"), max_length=200)
    is_done = models.BooleanField(_("done"), default=False)
    order = models.PositiveIntegerField(_("order"), default=0)

    class Meta:
        ordering = ["order", "id"]
        verbose_name = _("checklist item")
        verbose_name_plural = _("checklist items")

    def __str__(self):
        return self.title


class TaskComment(models.Model):
    """A comment or a history record. History is stored as an event code with parameters
    (see history.py) and shown in the reader's language."""

    class Kind(models.TextChoices):
        COMMENT = "comment", _("Comment")
        EVENT = "event", _("Event")

    task = models.ForeignKey(Task, related_name="comments", on_delete=models.CASCADE)
    author = models.ForeignKey(settings.AUTH_USER_MODEL, null=True, blank=True, on_delete=models.SET_NULL)
    kind = models.CharField(max_length=16, choices=Kind, default=Kind.COMMENT)
    text = models.TextField(_("text"), blank=True)
    event = models.CharField(_("event"), max_length=32, blank=True)
    params = models.JSONField(default=dict, blank=True)
    created_at = models.DateTimeField(auto_now_add=True)

    class Meta:
        ordering = ["created_at", "id"]
        verbose_name = _("task comment")
        verbose_name_plural = _("task comments")

    def __str__(self):
        return (self.text or self.event)[:60]


class TaskFile(models.Model):
    task = models.ForeignKey(Task, related_name="files", on_delete=models.CASCADE)
    file = models.FileField(_("file"), storage=private_storage, upload_to=task_file_path)
    original_name = models.CharField(_("original name"), max_length=255)
    size = models.PositiveBigIntegerField(_("size"), default=0)
    uploaded_by = models.ForeignKey(settings.AUTH_USER_MODEL, null=True, blank=True, on_delete=models.SET_NULL)
    created_at = models.DateTimeField(auto_now_add=True)

    class Meta:
        ordering = ["created_at", "id"]
        verbose_name = _("task file")
        verbose_name_plural = _("task files")

    def __str__(self):
        return self.original_name


@receiver(post_delete, sender=TaskFile)
def delete_task_file(sender, instance, **kwargs):
    instance.file.delete(save=False)


class Idea(models.Model):
    """A team idea: a draft that never reaches the site. Photos, files and a done mark."""

    class Status(models.TextChoices):
        IDEA = "idea", _("Not done yet")
        DONE = "done", _("Done")

    title = models.CharField(_("title"), max_length=200)
    description = models.TextField(_("description"), blank=True)
    status = models.CharField(_("status"), max_length=8, choices=Status, default=Status.IDEA)
    created_by = models.ForeignKey(
        settings.AUTH_USER_MODEL, verbose_name=_("author"), null=True, blank=True, related_name="ideas", on_delete=models.SET_NULL,
    )
    created_at = models.DateTimeField(_("created"), auto_now_add=True)
    updated_at = models.DateTimeField(_("updated"), auto_now=True)
    done_at = models.DateTimeField(_("done"), null=True, blank=True)

    class Meta:
        ordering = ["-created_at"]
        verbose_name = _("idea")
        verbose_name_plural = _("ideas")

    def __str__(self):
        return self.title


class IdeaFile(models.Model):
    idea = models.ForeignKey(Idea, related_name="files", on_delete=models.CASCADE)
    file = models.FileField(_("file"), storage=private_storage, upload_to=idea_file_path)
    original_name = models.CharField(_("original name"), max_length=255)
    size = models.PositiveBigIntegerField(_("size"), default=0)
    uploaded_by = models.ForeignKey(settings.AUTH_USER_MODEL, null=True, blank=True, on_delete=models.SET_NULL)
    created_at = models.DateTimeField(auto_now_add=True)

    class Meta:
        ordering = ["created_at", "id"]
        verbose_name = _("idea file")
        verbose_name_plural = _("idea files")

    def __str__(self):
        return self.original_name


@receiver(post_delete, sender=IdeaFile)
def delete_idea_file(sender, instance, **kwargs):
    instance.file.delete(save=False)


# ---------- Languages and translations ----------

class SiteLanguage(models.Model):
    """An extra site language. The interface is translated by DeepL or uploaded as a JSON
    file; content is translated by DeepL or by hand. Languages bundled with the frontend
    (frontend/src/locales/*.json) do not need a record here."""

    code = models.CharField(_("language code"), max_length=2, unique=True, help_text=_("Two letters, ISO 639-1: es, fr, de. The site will live at /es/."))
    name = models.CharField(_("name"), max_length=40, help_text=_("As native speakers write it: Español, Français."))
    translations = models.JSONField(_("interface translation"), default=dict, blank=True, editable=False)
    auto_translated = models.BooleanField(_("machine translated"), default=False, editable=False)
    is_active = models.BooleanField(_("shown on the site"), default=True)
    order = models.PositiveIntegerField(_("order in the menu"), default=10)
    updated_at = models.DateTimeField(_("updated"), auto_now=True)

    class Meta:
        ordering = ["order", "code"]
        verbose_name = _("site language")
        verbose_name_plural = _("site languages")

    def __str__(self):
        return f"{self.name} ({self.code})"

    def clean(self):
        from django.core.exceptions import ValidationError

        from .languages import CODE_RE, builtin

        self.code = (self.code or "").strip().lower()
        if not CODE_RE.match(self.code):
            raise ValidationError({"code": _("Two Latin letters, for example es or pl.")})
        if self.code in builtin():
            raise ValidationError({"code": _("This language is already built into the site.")})


@receiver(post_save, sender=SiteLanguage)
@receiver(post_delete, sender=SiteLanguage)
def forget_languages(**kwargs):
    from .languages import forget_cache

    forget_cache()


class ContentTranslation(models.Model):
    """A translation of a content field (product title, FAQ answer…) into a site language.
    is_manual: written by a person, never overwritten by machine translation."""

    content_type = models.ForeignKey("contenttypes.ContentType", on_delete=models.CASCADE)
    object_id = models.PositiveBigIntegerField()
    field = models.CharField(_("field"), max_length=40)
    language = models.CharField(_("language"), max_length=8)
    text = models.TextField(_("translation"))
    source_hash = models.CharField(_("source fingerprint"), max_length=16, blank=True)
    is_manual = models.BooleanField(_("written by hand"), default=False)
    updated_at = models.DateTimeField(_("updated"), auto_now=True)

    class Meta:
        constraints = [
            models.UniqueConstraint(fields=["content_type", "object_id", "field", "language"], name="unique_content_translation"),
        ]
        indexes = [models.Index(fields=["language"])]
        verbose_name = _("content translation")
        verbose_name_plural = _("content translations")

    def __str__(self):
        return f"{self.content_type.model} {self.object_id} · {self.field} · {self.language}"


class GlossaryTerm(models.Model):
    """How to translate a word or a phrase into a language (DeepL glossary)."""

    source = models.CharField(_("original"), max_length=200, help_text=_("As it is written in the main language."))
    language = models.CharField(_("language"), max_length=8, default="en", help_text=_("Target language code: en, es…"))
    target = models.CharField(_("translation"), max_length=200)
    note = models.CharField(_("note"), max_length=200, blank=True)
    updated_at = models.DateTimeField(_("updated"), auto_now=True)

    class Meta:
        ordering = ["language", "source"]
        constraints = [models.UniqueConstraint(fields=["source", "language"], name="unique_glossary_term")]
        verbose_name = _("glossary term")
        verbose_name_plural = _("translation glossary")

    def __str__(self):
        return f"{self.source} → {self.target} ({self.language})"

    def clean(self):
        from django.core.exceptions import ValidationError

        for name in ("source", "target"):
            value = getattr(self, name)
            if "\t" in value or "\n" in value:
                raise ValidationError({name: _("No tabs or line breaks.")})
            setattr(self, name, value.strip())
        self.language = (self.language or "").strip().lower()


@receiver(post_save, sender=GlossaryTerm)
@receiver(post_delete, sender=GlossaryTerm)
def retranslate_with_glossary(**kwargs):
    """Terms changed: machine translations are recalculated (manual ones are kept)."""
    from . import autotranslate

    autotranslate.in_background(autotranslate.translate_all_once)


@receiver(post_save)
def translate_on_save(sender, instance, raw=False, **kwargs):
    if raw or not issubclass(sender, Translatable):
        return
    from . import autotranslate

    autotranslate.in_background(autotranslate.translate_by_pk, sender, instance.pk)


@receiver(post_delete)
def forget_translations(sender, instance, **kwargs):
    if not issubclass(sender, Translatable):
        return
    from django.contrib.contenttypes.models import ContentType

    ContentTranslation.objects.filter(content_type=ContentType.objects.get_for_model(sender), object_id=instance.pk).delete()


@receiver(post_save, sender=SiteLanguage)
def translate_new_language(sender, instance, created, raw=False, update_fields=None, **kwargs):
    """A new (or re-enabled) language is translated in the background: interface and content."""
    if raw or update_fields:
        return
    from . import autotranslate

    autotranslate.in_background(autotranslate.translate_new_language, instance.pk)


# ---------- Visitors ----------
# Own counter instead of external services: no cookies and no IP addresses. The browser keeps
# a random visitor id (localStorage); the country is looked up at request time and the
# address itself is never stored.

class Visitor(models.Model):
    id = models.UUIDField(primary_key=True, editable=False)
    first_seen = models.DateTimeField(_("first visit"), db_index=True)
    last_seen = models.DateTimeField(_("last visit"))
    country = models.CharField(_("country"), max_length=2, blank=True)
    device = models.CharField(_("device"), max_length=8, blank=True)
    is_staff = models.BooleanField(_("staff"), default=False, help_text=_("Signed in as staff: excluded from statistics."))

    class Meta:
        verbose_name = _("visitor")
        verbose_name_plural = _("visitors")

    def __str__(self):
        return str(self.id)


class Visit(models.Model):
    """One visit: from the first page until 30 minutes without activity."""

    class Device(models.TextChoices):
        MOBILE = "mobile", _("Phone")
        DESKTOP = "desktop", _("Computer")

    id = models.UUIDField(primary_key=True, default=uuid.uuid4, editable=False)
    visitor = models.ForeignKey(Visitor, related_name="visits", on_delete=models.CASCADE)
    started_at = models.DateTimeField(_("start"), db_index=True)
    last_seen = models.DateTimeField(_("last action"), db_index=True)
    source = models.CharField(_("source"), max_length=60, blank=True, help_text=_("Empty: direct visit."))
    source_kind = models.CharField(_("source type"), max_length=12, blank=True)
    landing = models.CharField(_("first page"), max_length=200)
    exit = models.CharField(_("last page"), max_length=200)
    pages = models.PositiveIntegerField(_("pages"), default=1)
    country = models.CharField(_("country"), max_length=2, blank=True)
    device = models.CharField(_("device"), max_length=8, choices=Device, blank=True)
    is_returning = models.BooleanField(_("returning"), default=False)

    class Meta:
        ordering = ["-started_at"]
        verbose_name = _("visit")
        verbose_name_plural = _("visits")

    def __str__(self):
        return f"{self.started_at:%Y-%m-%d %H:%M} {self.landing}"


class PageView(models.Model):
    """An opened page. prev: the previous page of the same visit (empty: entry)."""

    visit = models.ForeignKey(Visit, related_name="views", on_delete=models.CASCADE)
    path = models.CharField(_("page"), max_length=200)
    prev = models.CharField(_("previous page"), max_length=200, blank=True)
    created_at = models.DateTimeField(_("time"), db_index=True)

    class Meta:
        ordering = ["-created_at"]
        verbose_name = _("page view")
        verbose_name_plural = _("page views")


class VisitEvent(models.Model):
    """A funnel step, counted once per visit."""

    class Name(models.TextChoices):
        SHOP = "shop", _("Opened the shop")
        PRODUCT = "product", _("Opened a product")
        CART = "cart", _("Added to cart")
        CHECKOUT = "checkout", _("Started checkout")
        ORDER = "order", _("Placed an order")
        FORM = "form", _("Started a request form")
        LEAD = "lead", _("Sent a request")

    visit = models.ForeignKey(Visit, related_name="events", on_delete=models.CASCADE)
    name = models.CharField(_("step"), max_length=10, choices=Name)
    detail = models.CharField(_("details"), max_length=40, blank=True, help_text=_("Which form: contact, cart…"))
    created_at = models.DateTimeField(_("time"), db_index=True)

    class Meta:
        constraints = [models.UniqueConstraint(fields=["visit", "name"], name="visit_event_once")]
        verbose_name = _("funnel step")
        verbose_name_plural = _("funnel steps")


class ClientError(models.Model):
    """A JavaScript error in a visitor's browser. Identical errors share one record."""

    fingerprint = models.CharField(max_length=40, unique=True, editable=False)
    message = models.CharField(_("error"), max_length=500)
    source = models.CharField(_("file"), max_length=300, blank=True)
    line = models.PositiveIntegerField(_("line"), default=0)
    stack = models.TextField(_("stack"), blank=True)
    path = models.CharField(_("page"), max_length=200, blank=True)
    browser = models.CharField(_("browser"), max_length=60, blank=True)
    device = models.CharField(_("device"), max_length=8, blank=True)
    count = models.PositiveIntegerField(_("times"), default=1)
    visitors = models.PositiveIntegerField(_("visits affected"), default=1)
    first_seen = models.DateTimeField(_("first seen"))
    last_seen = models.DateTimeField(_("last seen"), db_index=True)
    resolved = models.BooleanField(_("resolved"), default=False)

    class Meta:
        ordering = ["-last_seen"]
        verbose_name = _("site error")
        verbose_name_plural = _("site errors")

    def __str__(self):
        return self.message[:80]


# ---------- API keys ----------

class ApiKey(models.Model):
    """A key for /api/v1/ (your own scripts and agents).

    Only a hash is stored: the key is shown once when created. It acts on behalf of a staff
    member (their name appears in task history) and only in the selected scopes. When the
    person stops being staff, the key stops working."""

    class Scope(models.TextChoices):
        PRODUCTS = "products", _("Shop: products, photos, 3D parts, colors")
        TASKS = "tasks", _("Team tasks: tasks, checklists, comments, files")
        IDEAS = "ideas", _("Team ideas")
        ORDERS = "orders", _("Orders and requests")
        STATS = "stats", _("Statistics: sales and visitors")
        ERRORS = "errors", _("Site errors")
        SETTINGS = "settings", _("Site settings and contacts")
        TRANSLATIONS = "translations", _("Translations: glossary, content and interface")

    PREFIX = "sk_"

    name = models.CharField(_("name"), max_length=80, help_text=_("Where the key is used, for example “Local agent”."))
    user = models.ForeignKey(
        settings.AUTH_USER_MODEL, verbose_name=_("on behalf of"), related_name="api_keys", on_delete=models.CASCADE,
        limit_choices_to={"is_staff": True},
    )
    prefix = models.CharField(_("key start"), max_length=12, editable=False)
    key_hash = models.CharField(max_length=64, unique=True, editable=False)
    scopes = models.JSONField(_("access"), default=list)
    is_active = models.BooleanField(_("active"), default=True)
    expires_at = models.DateTimeField(_("valid until"), null=True, blank=True, help_text=_("Empty: no expiry."))
    created_at = models.DateTimeField(_("created"), auto_now_add=True)
    last_used_at = models.DateTimeField(_("last request"), null=True, blank=True, editable=False)

    class Meta:
        ordering = ["-created_at"]
        verbose_name = _("API key")
        verbose_name_plural = _("API keys")

    def __str__(self):
        return f"{self.name} ({self.prefix}…)"

    @staticmethod
    def hash(raw):
        import hashlib

        return hashlib.sha256(raw.encode()).hexdigest()

    @classmethod
    def issue(cls, **fields):
        """A new key. Returns (record, raw key): the raw key is not stored anywhere."""
        import secrets

        raw = cls.PREFIX + secrets.token_urlsafe(32)
        key = cls.objects.create(prefix=raw[:10], key_hash=cls.hash(raw), **fields)
        return key, raw
