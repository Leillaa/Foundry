"""Demo content to try the kit: site settings, services, categories, colors, products with
generated photos and 3D models, a few team tasks and ideas, sample orders and 30 days of
made-up visits (so the panel statistics have something to show).

    python manage.py seed_demo            — add what is missing (safe to run again)
    python manage.py seed_demo --no-activity — without sample orders and visits
    python manage.py seed_demo --flush    — delete the demo products, categories and services first

Pictures and models are drawn by code, so the repository carries no images. Texts are written
in the main language (SITE_DEFAULT_LANGUAGE); English and Russian versions are saved as
hand-written translations, so the language switch works without DeepL.
"""

import io
import math
import random
import struct
import uuid
from datetime import timedelta
from decimal import Decimal

from django.conf import settings
from django.contrib.auth import get_user_model
from django.core.files.base import ContentFile
from django.core.management.base import BaseCommand
from django.db import transaction
from django.utils import timezone
from PIL import Image, ImageDraw, ImageFilter

from core import autotranslate, languages
from core.models import (
    FAQ, Category, Idea, Lead, PageView, Product, ProductPart, Service, ShopColor, ShopEvent, SiteSettings, Task,
    TaskCategory, TaskItem, Visit, VisitEvent, Visitor,
)

# ---------- Texts: {language: text}; the main language is taken, others become translations ----------

SITE = {
    "tagline": {"en": "Things made with care", "ru": "Вещи, сделанные с заботой"},
    "description": {
        "en": "A demo store built with Site Kit: products with a 3D viewer, requests, accounts and a team panel.",
        "ru": "Демо-магазин на Site Kit: товары с 3D-просмотром, заявки, кабинет покупателя и панель команды.",
    },
    "address": {"en": "1 Example Street, Sample City", "ru": "Пример-стрит, 1, Город"},
}

SERVICES = [
    ("consultation", {"en": "Consultation", "ru": "Консультация"},
     {"en": "Tell us about your task and we will suggest a solution.", "ru": "Расскажите о задаче, а мы предложим решение."}),
    ("custom-order", {"en": "Custom order", "ru": "Заказ под вас"},
     {"en": "A product made to your size, color or design.", "ru": "Изделие по вашему размеру, цвету или дизайну."}),
    ("wholesale", {"en": "Wholesale", "ru": "Опт"},
     {"en": "Prices for shops and companies.", "ru": "Цены для магазинов и компаний."}),
]

CATEGORIES = [
    ("home", {"en": "Home", "ru": "Для дома"}),
    ("desk", {"en": "Desk", "ru": "Для рабочего стола"}),
    ("gifts", {"en": "Gifts", "ru": "Подарки"}),
]

COLORS = [
    ({"en": "Snow", "ru": "Снег"}, "#F4F1EA", ShopColor.Finish.MATTE),
    ({"en": "Graphite", "ru": "Графит"}, "#2B2E33", ShopColor.Finish.MATTE),
    ({"en": "Terracotta", "ru": "Терракота"}, "#C8643B", ShopColor.Finish.MATTE),
    ({"en": "Sage", "ru": "Шалфей"}, "#9CAF88", ShopColor.Finish.SILK),
    ({"en": "Ocean", "ru": "Океан"}, "#2F6F9F", ShopColor.Finish.GLOSS),
    ({"en": "Sunflower", "ru": "Подсолнух"}, "#F2C14E", ShopColor.Finish.GLOSS),
    ({"en": "Gold", "ru": "Золото"}, "#C9A227", ShopColor.Finish.METAL),
    ({"en": "Frost", "ru": "Иней"}, "#DCEBF5", ShopColor.Finish.CLEAR),
]

PRODUCTS = [
    {
        "key": "vase", "category": "home", "price": "34.00", "art": ("#F3E6D8", "#C8643B", "vase"),
        "title": {"en": "Ribbed vase", "ru": "Ребристая ваза"},
        "caption": {"en": "Choose the color in 3D", "ru": "Выберите цвет в 3D"},
        "description": {
            "en": "A tall vase with soft ribs. Rotate it in 3D and try every color before you order.",
            "ru": "Высокая ваза с мягкими рёбрами. Покрутите её в 3D и примерьте любой цвет перед заказом.",
        },
        "badge": {"en": "New", "ru": "Новинка"},
        "parts": [("body", {"en": "Vase", "ru": "Ваза"}, "Terracotta")],
    },
    {
        "key": "lamp", "category": "home", "price": "59.00", "art": ("#E8EEF2", "#2F6F9F", "lamp"),
        "title": {"en": "Table lamp", "ru": "Настольная лампа"},
        "caption": {"en": "Two parts, two colors", "ru": "Две детали, два цвета"},
        "description": {
            "en": "The base and the shade are separate parts: pick a color for each one in the 3D viewer.",
            "ru": "Основание и абажур — отдельные детали: подберите цвет каждой в 3D-просмотре.",
        },
        "badge": {"en": "Bestseller", "ru": "Хит"},
        "parts": [("base", {"en": "Base", "ru": "Основание"}, "Graphite"), ("shade", {"en": "Shade", "ru": "Абажур"}, "Sunflower")],
    },
    {
        "key": "organizer", "category": "desk", "price": "22.00", "art": ("#EEF0E6", "#9CAF88", "box"),
        "title": {"en": "Desk organizer", "ru": "Органайзер для стола"},
        "caption": {"en": "Pens, cards, small things", "ru": "Ручки, визитки, мелочи"},
        "description": {
            "en": "A compact organizer that keeps the desk tidy.",
            "ru": "Компактный органайзер, который держит стол в порядке.",
        },
        "badge": {},
        "parts": [("box", {"en": "Organizer", "ru": "Органайзер"}, "Sage")],
    },
    {
        "key": "stand", "category": "desk", "price": "18.00", "art": ("#F1ECE4", "#2B2E33", "stand"),
        "title": {"en": "Phone stand", "ru": "Подставка для телефона"},
        "caption": {"en": "Steady and minimal", "ru": "Устойчивая и простая"},
        "description": {"en": "Holds a phone upright or sideways.", "ru": "Держит телефон вертикально или горизонтально."},
        "badge": {},
        "parts": [],
    },
    {
        "key": "ornament", "category": "gifts", "price": "12.00", "art": ("#F6EEDC", "#C9A227", "star"),
        "title": {"en": "Star ornament", "ru": "Ёлочная звезда"},
        "caption": {"en": "A small gift", "ru": "Маленький подарок"},
        "description": {"en": "A light ornament for a tree or a window.", "ru": "Лёгкое украшение для ёлки или окна."},
        "badge": {"en": "Gift", "ru": "Подарок"},
        "parts": [],
    },
    {
        "key": "planter", "category": "gifts", "price": "27.00", "art": ("#E9F0EA", "#5E8C61", "planter"),
        "title": {"en": "Mini planter", "ru": "Мини-кашпо"},
        "caption": {"en": "For succulents", "ru": "Для суккулентов"},
        "description": {"en": "A small planter with a drainage tray.", "ru": "Небольшое кашпо с поддоном для воды."},
        "badge": {},
        "parts": [("pot", {"en": "Pot", "ru": "Горшок"}, "Snow")],
    },
]

FAQS = [
    ({"en": "How long does delivery take?", "ru": "Сколько идёт доставка?"},
     {"en": "Usually 3–7 days. The exact date is in the order confirmation.", "ru": "Обычно 3–7 дней. Точная дата будет в подтверждении заказа."}),
    ({"en": "Can I choose another color?", "ru": "Можно выбрать другой цвет?"},
     {"en": "Yes: pick it in the 3D viewer of the product, it goes into the order.", "ru": "Да: выберите его в 3D-просмотре товара, он попадёт в заказ."}),
]


def pick(texts):
    """Text in the main language (or English if the main language has none)."""
    return texts.get(settings.DEFAULT_LANGUAGE) or texts.get("en") or ""


def save_translations(obj, fields):
    """{field: {language: text}} → hand-written translations for every site language that has a text."""
    targets = set(languages.translation_targets())
    for field, texts in fields.items():
        for code, text in texts.items():
            if code in targets and text:
                autotranslate.set_translation(obj, field, code, text)


# ---------- Pictures ----------

def product_image(background, accent, shape, size=900):
    """A soft studio-like picture: a gradient, a shadow and a simple shape."""
    image = Image.new("RGB", (size, size), background)
    draw = ImageDraw.Draw(image)
    top = Image.new("RGB", (size, size), "#FFFFFF")
    mask = Image.linear_gradient("L").resize((size, size)).point(lambda value: int(value * 0.55))
    image = Image.composite(image, top, mask)
    shadow = Image.new("L", (size, size), 0)
    ImageDraw.Draw(shadow).ellipse((size * 0.24, size * 0.78, size * 0.76, size * 0.86), fill=110)
    image.paste(Image.new("RGB", (size, size), "#000000"), (0, 0), shadow.filter(ImageFilter.GaussianBlur(size // 40)).point(lambda v: v // 3))
    draw = ImageDraw.Draw(image)
    c, s = size / 2, size
    if shape == "vase":
        draw.polygon([(c - s * .12, s * .80), (c - s * .18, s * .55), (c - s * .09, s * .30), (c - s * .07, s * .20),
                      (c + s * .07, s * .20), (c + s * .09, s * .30), (c + s * .18, s * .55), (c + s * .12, s * .80)], fill=accent)
        for offset in (-.08, -.03, .03, .08):
            draw.line([(c + s * offset, s * .25), (c + s * offset * 1.5, s * .55), (c + s * offset * 1.1, s * .79)], fill=background, width=4)
    elif shape == "lamp":
        draw.rectangle((c - s * .03, s * .45, c + s * .03, s * .78), fill="#2B2E33")
        draw.ellipse((c - s * .15, s * .74, c + s * .15, s * .82), fill="#2B2E33")
        draw.polygon([(c - s * .12, s * .22), (c + s * .12, s * .22), (c + s * .22, s * .48), (c - s * .22, s * .48)], fill=accent)
    elif shape == "box":
        draw.rounded_rectangle((c - s * .22, s * .45, c + s * .22, s * .80), radius=s * .03, fill=accent)
        draw.rounded_rectangle((c - s * .18, s * .30, c - s * .05, s * .46), radius=s * .02, fill="#C8643B")
        draw.rounded_rectangle((c + s * .02, s * .36, c + s * .16, s * .46), radius=s * .02, fill="#2F6F9F")
    elif shape == "stand":
        draw.polygon([(c - s * .20, s * .80), (c + s * .20, s * .80), (c + s * .05, s * .40), (c - s * .02, s * .40)], fill=accent)
        draw.rounded_rectangle((c - s * .08, s * .20, c + s * .14, s * .62), radius=s * .03, fill="#4A4F57")
    elif shape == "star":
        points = []
        for index in range(10):
            radius = s * (.28 if index % 2 == 0 else .12)
            angle = math.pi / 2 + index * math.pi / 5
            points.append((c + radius * math.cos(angle), s * .50 - radius * math.sin(angle)))
        draw.polygon(points, fill=accent)
    else:  # planter
        draw.polygon([(c - s * .20, s * .45), (c + s * .20, s * .45), (c + s * .15, s * .78), (c - s * .15, s * .78)], fill="#F4F1EA")
        for dx, h in ((-.06, .22), (0, .30), (.06, .20)):
            draw.ellipse((c + s * (dx - .04), s * (.45 - h), c + s * (dx + .04), s * .47), fill=accent)
    buffer = io.BytesIO()
    image.save(buffer, "WEBP", quality=86)
    return ContentFile(buffer.getvalue())


# ---------- 3D models (binary STL, Z up, millimetres) ----------

def lathe(profile, segments=72):
    """Triangles of a body of revolution: profile is [(radius, height), …] from bottom to top."""
    triangles = []
    ring = lambda r, z: [(r * math.cos(2 * math.pi * i / segments), r * math.sin(2 * math.pi * i / segments), z) for i in range(segments)]  # noqa: E731
    rings = [ring(r, z) for r, z in profile]
    for lower, upper in zip(rings, rings[1:]):
        for i in range(segments):
            j = (i + 1) % segments
            triangles += [(lower[i], lower[j], upper[j]), (lower[i], upper[j], upper[i])]
    bottom_r, bottom_z = profile[0]
    if bottom_r > 0:
        centre = (0, 0, bottom_z)
        triangles += [(centre, rings[0][(i + 1) % segments], rings[0][i]) for i in range(segments)]
    top_r, top_z = profile[-1]
    if top_r > 0:
        centre = (0, 0, top_z)
        triangles += [(centre, rings[-1][i], rings[-1][(i + 1) % segments]) for i in range(segments)]
    return triangles


def box(x0, y0, z0, x1, y1, z1):
    v = [(x, y, z) for z in (z0, z1) for y in (y0, y1) for x in (x0, x1)]
    faces = [(0, 2, 3, 1), (4, 5, 7, 6), (0, 1, 5, 4), (2, 6, 7, 3), (0, 4, 6, 2), (1, 3, 7, 5)]
    triangles = []
    for a, b, c, d in faces:
        triangles += [(v[a], v[b], v[c]), (v[a], v[c], v[d])]
    return triangles


def stl(triangles):
    data = bytearray(b"site-kit demo model".ljust(80, b" "))
    data += struct.pack("<I", len(triangles))
    for a, b, c in triangles:
        ux, uy, uz = (b[i] - a[i] for i in range(3))
        vx, vy, vz = (c[i] - a[i] for i in range(3))
        n = (uy * vz - uz * vy, uz * vx - ux * vz, ux * vy - uy * vx)
        length = math.sqrt(sum(value * value for value in n)) or 1
        data += struct.pack("<3f", *(value / length for value in n))
        for point in (a, b, c):
            data += struct.pack("<3f", *point)
        data += b"\0\0"
    return ContentFile(bytes(data))


def vase_profile():
    points = []
    for step in range(41):
        t = step / 40
        radius = 30 + 18 * math.sin(math.pi * t * 0.9) - 10 * t
        points.append((radius, t * 160))
    return [(0, 0), *points]


MODELS = {
    ("vase", "body"): lambda: lathe(vase_profile()),
    ("lamp", "base"): lambda: lathe([(0, 0), (55, 0), (55, 8), (14, 14), (8, 20), (8, 150), (0, 150)]),
    ("lamp", "shade"): lambda: lathe([(70, 110), (80, 112), (42, 200), (34, 202)], segments=96),
    ("organizer", "box"): lambda: box(-60, -35, 0, 60, 35, 6) + box(-60, -35, 0, -56, 35, 70) + box(56, -35, 0, 60, 35, 70)
    + box(-60, -35, 0, 60, -31, 70) + box(-60, 31, 0, 60, 35, 70) + box(-2, -35, 0, 2, 35, 55),
    ("planter", "pot"): lambda: lathe([(0, 0), (34, 0), (36, 4), (46, 70), (50, 72), (50, 76), (0, 76)]),
}


# ---------- The command ----------

class Command(BaseCommand):
    help = "Add demo content: settings, services, categories, colors, products with photos and 3D models, tasks and ideas"

    def add_arguments(self, parser):
        parser.add_argument("--flush", action="store_true", help="Delete demo products, categories and services first")
        parser.add_argument("--no-activity", action="store_true", help="Do not add sample orders and visits")

    def handle(self, *args, flush=False, no_activity=False, **options):
        if flush:
            self.flush()
        with transaction.atomic():
            self.site()
            services = self.services()
            categories = self.categories()
            colors = self.colors()
            self.products(categories, colors)
            self.faqs()
            self.team()
            if not no_activity:
                self.orders(services)
                self.activity()
        self.stdout.write(self.style.SUCCESS(
            f"Demo content is ready: {len(categories)} categories, {Product.objects.count()} products, "
            f"{len(colors)} colors, {len(services)} services."
        ))

    def flush(self):
        keys = [item["key"] for item in PRODUCTS]
        for product in Product.objects.filter(category__slug__in=[slug for slug, _names in CATEGORIES]):
            product.delete()
        Category.objects.filter(slug__in=[slug for slug, _names in CATEGORIES], products__isnull=True).delete()
        Service.objects.filter(slug__in=[slug for slug, _names, _texts in SERVICES]).delete()
        self.stdout.write(f"Removed demo data ({', '.join(keys)}).")

    def site(self):
        site = SiteSettings.load()
        if not site.tagline:
            site.site_name = settings.SITE_NAME
            for field, texts in SITE.items():
                setattr(site, field, pick(texts))
            site.email = "hello@example.com"
            site.phone = "+1 555 0100"
            site.links = [{"label": "Instagram", "url": "https://instagram.com/"}, {"label": "Telegram", "url": "https://t.me/"}]
            site.save()
            save_translations(site, SITE)

    def services(self):
        result = []
        for order, (slug, names, texts) in enumerate(SERVICES):
            service, created = Service.objects.get_or_create(slug=slug, defaults={"name": pick(names), "description": pick(texts), "order": order})
            if created:
                save_translations(service, {"name": names, "description": texts})
            result.append(service)
        return result

    def categories(self):
        result = {}
        for order, (slug, names) in enumerate(CATEGORIES):
            category, created = Category.objects.get_or_create(slug=slug, defaults={"name": pick(names), "order": order})
            if created:
                save_translations(category, {"name": names})
            result[slug] = category
        return result

    def colors(self):
        result = {}
        for order, (names, hex_value, finish) in enumerate(COLORS):
            color = ShopColor.objects.filter(hex=hex_value).first()
            if color is None:
                color = ShopColor.objects.create(name=pick(names), hex=hex_value, finish=finish, order=order)
                save_translations(color, {"name": names})
            result[names["en"]] = color
        return result

    def products(self, categories, colors):
        for order, item in enumerate(PRODUCTS):
            title = pick(item["title"])
            if Product.objects.filter(title=title).exists():
                continue
            fields = {name: item[name] for name in ("title", "caption", "description", "badge") if item[name]}
            product = Product(
                category=categories[item["category"]], price=Decimal(item["price"]), order=order,
                image_alt=pick(item["title"]), **{name: pick(texts) for name, texts in fields.items()},
            )
            product.image.save(f"{item['key']}.webp", product_image(*item["art"]), save=False)
            product.save()
            save_translations(product, {**fields, "image_alt": item["title"]})
            if item["parts"]:
                product.colors.set(colors.values())
            for part_order, (key, names, color_name) in enumerate(item["parts"]):
                part = ProductPart(product=product, name=pick(names), default_color=colors[color_name], order=part_order)
                part.model.save(f"{item['key']}-{key}.stl", stl(MODELS[(item["key"], key)]()), save=False)
                part.save()
                save_translations(part, {"name": names})
            self.stdout.write(f"  product: {title}")

    def faqs(self):
        for order, (questions, answers) in enumerate(FAQS):
            if not FAQ.objects.filter(question=pick(questions)).exists():
                faq = FAQ.objects.create(question=pick(questions), answer=pick(answers), order=order)
                save_translations(faq, {"question": questions, "answer": answers})

    def team(self):
        if Task.objects.exists():
            return
        author = get_user_model().objects.filter(is_staff=True).order_by("pk").first()
        russian = settings.DEFAULT_LANGUAGE == "ru"
        category, _created = TaskCategory.objects.get_or_create(name="Сайт" if russian else "Website", defaults={"order": 1})
        tasks = [
            ("Написать свою главную страницу" if russian else "Write your own home page", Task.Priority.URGENT,
             ["Поменять тексты в locales" if russian else "Change the texts in locales", "Добавить фото" if russian else "Add photos"]),
            ("Добавить свои товары" if russian else "Add your products", Task.Priority.NORMAL, []),
            ("Подключить DeepL для перевода" if russian else "Connect DeepL for translation", Task.Priority.LATER, []),
        ]
        for title, priority, items in tasks:
            task = Task.objects.create(title=title, priority=priority, category=category, created_by=author, assignee=author)
            for index, text in enumerate(items):
                TaskItem.objects.create(task=task, title=text, order=index)
        Idea.objects.get_or_create(
            title="Подарочная упаковка" if russian else "Gift wrapping",
            defaults={"description": "Предлагать упаковку в корзине." if russian else "Offer wrapping in the cart.", "created_by": author},
        )

    def orders(self, services):
        """Sample requests and shop orders in different statuses."""
        if Lead.objects.exists():
            return
        now = timezone.now()
        products = list(Product.objects.filter(price__isnull=False).order_by("order")[:3])
        samples = [
            dict(kind=Lead.Kind.SHOP, name="Alex Morgan", email="alex@example.com", phone="+1 555 0101", delivery=Lead.Delivery.DELIVERY,
                 delivery_address="12 Pine Road, Sample City", status=Lead.Status.NEW, hours=2, items=[(0, 1), (2, 2)]),
            dict(kind=Lead.Kind.REQUEST, name="Maria Ivanova", email="maria@example.com", service=services[1] if len(services) > 1 else None,
                 description="Hi! Could you make 20 vases in our brand colors for an office opening next month?",
                 extra={"Budget": "800"}, status=Lead.Status.NEW, hours=5),
            dict(kind=Lead.Kind.SHOP, name="Sam Lee", contact="@samlee", delivery=Lead.Delivery.PICKUP, status=Lead.Status.IN_PROGRESS, hours=30, items=[(1, 1)]),
            dict(kind=Lead.Kind.REQUEST, name="Chris Novak", phone="+1 555 0177", service=services[0] if services else None,
                 description="I would like a call about a custom lamp for a reading corner.", status=Lead.Status.DONE, hours=80),
        ]
        for sample in samples:
            hours, items = sample.pop("hours"), sample.pop("items", [])
            lines = [(products[index], quantity) for index, quantity in items if index < len(products)]
            if lines:
                sample["description"] = "\n".join(f"{product.title} × {quantity}" for product, quantity in lines)
            lead = Lead.objects.create(language=settings.DEFAULT_LANGUAGE, **sample)
            Lead.objects.filter(pk=lead.pk).update(created_at=now - timedelta(hours=hours))
            for product, quantity in lines:
                event = ShopEvent.objects.create(kind=ShopEvent.Kind.ORDER, product=product, title=product.title, quantity=quantity, price=product.price, lead=lead)
                ShopEvent.objects.filter(pk=event.pk).update(created_at=now - timedelta(hours=hours))

    def activity(self, days=30):
        """Made-up visits for the statistics: sources, pages, funnels, product views and carts."""
        if Visit.objects.exists():
            return
        rng = random.Random(7)
        now = timezone.now()
        products = list(Product.objects.all())
        sources = [("", "direct", 30), ("google.com", "search", 28), ("instagram", "social", 14), ("t.me", "messenger", 9),
                   ("chatgpt.com", "ai", 5), ("blog.example.com", "referral", 6), ("newsletter", "campaign", 8)]
        countries = ["US", "GB", "DE", "RU", "FR", "NL", "PL", "ES", ""]
        visitors = []
        views, events, shop = [], [], []
        for day in range(days, -1, -1):
            for _ in range(int(rng.randint(14, 34) * (1.25 if day < 10 else 1))):
                start = now - timedelta(days=day, seconds=rng.randint(0, 86000))
                if start > now:
                    continue
                returning = bool(visitors) and rng.random() < .28
                if returning:
                    visitor = rng.choice(visitors)
                else:
                    visitor = Visitor.objects.create(id=uuid.uuid4(), first_seen=start, last_seen=start,
                                                     country=rng.choice(countries), device=rng.choice(["mobile", "mobile", "desktop"]))
                    visitors.append(visitor)
                source, kind, _weight = rng.choices(sources, weights=[item[2] for item in sources])[0]
                path = ["/"] if rng.random() < .55 else [rng.choice(["/shop", "/shop", "/contact"])]
                for _step in range(rng.choice([0, 0, 1, 1, 2, 3])):
                    path.append(rng.choice(["/shop", "/shop", "/contact", "/account", "/"]))
                path = [page for index, page in enumerate(path) if index == 0 or page != path[index - 1]]
                visit = Visit(visitor=visitor, started_at=start, last_seen=start + timedelta(seconds=rng.randint(10, 600) * len(path)),
                              source=source, source_kind=kind, landing=path[0], exit=path[-1], pages=len(path),
                              country=visitor.country, device=visitor.device, is_returning=returning)
                visit.save()
                for index, page in enumerate(path):
                    views.append(PageView(visit=visit, path=page, prev=path[index - 1] if index else "", created_at=start + timedelta(seconds=40 * index)))
                steps = []
                if "/shop" in path:
                    steps.append(("shop", ""))
                    if rng.random() < .62 and products:
                        product = rng.choice(products)
                        steps.append(("product", str(product.id)))
                        shop.append(ShopEvent(kind=ShopEvent.Kind.VIEW, product=product, title=product.title))
                        if rng.random() < .3:
                            steps.append(("cart", ""))
                            shop.append(ShopEvent(kind=ShopEvent.Kind.CART, product=product, title=product.title))
                            if rng.random() < .55:
                                steps.append(("checkout", ""))
                                if rng.random() < .5:
                                    steps.append(("order", ""))
                if "/contact" in path and rng.random() < .45:
                    steps.append(("form", "contact"))
                    if rng.random() < .4:
                        steps.append(("lead", "contact"))
                for index, (name, detail) in enumerate(steps):
                    events.append(VisitEvent(visit=visit, name=name, detail=detail, created_at=start + timedelta(seconds=30 * (index + 1))))
                if shop:
                    for item in shop:
                        item.created_at = start
                    created = ShopEvent.objects.bulk_create(shop)
                    ShopEvent.objects.filter(pk__in=[item.pk for item in created]).update(created_at=start)
                    shop = []
        PageView.objects.bulk_create(views)
        VisitEvent.objects.bulk_create(events)
        self.stdout.write(f"  activity: {Visit.objects.count()} visits for {days} days")
