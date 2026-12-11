"""Tests of the kit: public API, forms, accounts, team panel, API v1, translations, SEO.

Run: python manage.py test core
They need PostgreSQL (docker compose up -d); files go to memory, DeepL is off.
"""

import io
import time
from unittest import mock

from django.conf import settings
from django.contrib.auth import get_user_model
from django.core.cache import cache
from django.core.files.uploadedfile import SimpleUploadedFile
from django.core.management import call_command
from django.test import TestCase, override_settings

from . import autotranslate, languages
from .models import (
    ApiKey, Category, ContentTranslation, Idea, Lead, Product, ProductPart, Service, ShopColor, ShopEvent, SiteLanguage,
    SiteSettings, Task, TaskComment, Visit, VisitEvent,
)

TEST_STORAGES = {
    "default": {"BACKEND": "django.core.files.storage.InMemoryStorage"},
    "private": {"BACKEND": "django.core.files.storage.InMemoryStorage"},
    "staticfiles": {"BACKEND": "django.contrib.staticfiles.storage.StaticFilesStorage"},
}
PASSWORD = "Zx9!kit-pass-word"


def png_file(name="photo.png"):
    from PIL import Image

    buffer = io.BytesIO()
    Image.new("RGB", (4, 4), "orange").save(buffer, "PNG")
    return SimpleUploadedFile(name, buffer.getvalue(), content_type="image/png")


def binary_stl(triangles=1):
    """Binary STL: an 80-byte header, the triangle count and 50 bytes per triangle."""
    return b"\0" * 80 + triangles.to_bytes(4, "little") + b"\0" * 50 * triangles


@override_settings(
    STORAGES=TEST_STORAGES, LEAD_FORM_TOKEN_REQUIRED=False, DEEPL_API_KEY="",
    DEFAULT_LANGUAGE="en", LANGUAGE_CODE="en", SITE_URL="https://example.com",
)
class KitTestCase(TestCase):
    """Demo content from seed_demo; English is the main language, Russian is a translation."""

    @classmethod
    def setUpClass(cls):
        super().setUpClass()
        languages.builtin.cache_clear()

    @classmethod
    def setUpTestData(cls):
        call_command("seed_demo", no_activity=True, stdout=io.StringIO())

    def setUp(self):
        cache.clear()
        autotranslate.forget_memo()

    def make_user(self, email, staff=False):
        user = get_user_model().objects.create_user(username=email, email=email, password=PASSWORD, is_staff=staff)
        client = self.client_class()
        client.force_login(user)
        return user, client

    def staff_client(self, email="boss@example.com"):
        user, client = self.make_user(email, staff=True)
        client.post("/api/panel/unlock/", {"password": PASSWORD}, content_type="application/json")
        return user, client

    def post_lead(self, client=None, **overrides):
        data = {"name": "Ann", "contact": "@ann", "service": "consultation", "description": "Hello"}
        data.update(overrides)
        return (client or self.client).post("/api/leads/", data, content_type="application/json")


class ContentApiTests(KitTestCase):
    def test_settings(self):
        data = self.client.get("/api/settings/").json()
        self.assertEqual(data["currency"], settings.CURRENCY)
        self.assertEqual(data["default_language"], "en")
        self.assertEqual(data["tagline"], "Things made with care")

    def test_products_categories_and_parts(self):
        products = self.client.get("/api/products/").json()
        self.assertEqual(len(products), 6)
        lamp = next(item for item in products if item["title"] == "Table lamp")
        self.assertEqual([part["name"] for part in lamp["parts"]], ["Base", "Shade"])
        self.assertEqual(len(lamp["colors"]), 8)
        self.assertEqual(lamp["category"], "home")
        home = self.client.get("/api/products/?category=desk").json()
        self.assertEqual({item["category"] for item in home}, {"desk"})
        self.assertEqual(self.client.get(f"/api/products/{lamp['id']}/").json()["title"], "Table lamp")

    def test_unpublished_products_are_hidden(self):
        Product.objects.filter(title="Table lamp").update(is_published=False)
        titles = [item["title"] for item in self.client.get("/api/products/").json()]
        self.assertNotIn("Table lamp", titles)

    def test_content_in_another_language(self):
        products = self.client.get("/api/products/", HTTP_ACCEPT_LANGUAGE="ru").json()
        lamp = next(item for item in products if item["title"] == "Настольная лампа")
        self.assertEqual(lamp["parts"][0]["name"], "Основание")
        self.assertEqual(lamp["parts"][0]["name_original"], "Base")
        categories = self.client.get("/api/categories/", HTTP_ACCEPT_LANGUAGE="ru").json()
        self.assertIn("Подарки", [item["name"] for item in categories])

    def test_missing_translation_falls_back_to_original(self):
        ContentTranslation.objects.filter(language="ru", field="title").delete()
        autotranslate.bump_version()
        autotranslate.forget_memo()
        titles = [item["title"] for item in self.client.get("/api/products/", HTTP_ACCEPT_LANGUAGE="ru").json()]
        self.assertIn("Table lamp", titles)

    def test_languages(self):
        data = self.client.get("/api/languages/").json()
        self.assertEqual(data["default"], "en")
        self.assertEqual([item["code"] for item in data["languages"]], ["en", "ru"])

    def test_services_and_faq(self):
        self.assertEqual([item["slug"] for item in self.client.get("/api/services/").json()], ["consultation", "custom-order", "wholesale"])
        self.assertEqual(len(self.client.get("/api/faqs/").json()), 2)


class LeadTests(KitTestCase):
    def test_request_is_saved(self):
        response = self.post_lead(extra={"budget": "100", "deadline": "May"})
        self.assertEqual(response.status_code, 201)
        lead = Lead.objects.get()
        self.assertEqual((lead.kind, lead.service.slug, lead.language), ("request", "consultation", "en"))
        self.assertEqual(lead.extra, {"budget": "100", "deadline": "May"})

    def test_language_of_the_client_is_kept(self):
        self.client.post("/api/leads/", {"name": "Аня", "email": "a@example.com"}, content_type="application/json", HTTP_ACCEPT_LANGUAGE="ru")
        self.assertEqual(Lead.objects.get().language, "ru")

    def test_some_way_to_reply_is_needed(self):
        response = self.post_lead(contact="")
        self.assertEqual(response.status_code, 400)
        self.assertIn("contact", response.json())
        russian = self.client.post("/api/leads/", {"name": "Аня"}, content_type="application/json", HTTP_ACCEPT_LANGUAGE="ru")
        self.assertIn("почту", russian.json()["contact"][0])

    def test_delivery_needs_an_address(self):
        self.assertEqual(self.post_lead(delivery="delivery").status_code, 400)
        self.assertEqual(self.post_lead(delivery="delivery", delivery_address="1 Main St").status_code, 201)

    def test_bad_extra_and_unknown_service(self):
        self.assertEqual(self.post_lead(extra=["not", "an", "object"]).status_code, 400)
        self.assertEqual(self.post_lead(service="nope").status_code, 400)

    def test_cart_order_takes_prices_from_the_database(self):
        lamp = Product.objects.get(title="Table lamp")
        response = self.post_lead(service=None, items=[{"product": lamp.pk, "quantity": 2}])
        self.assertEqual(response.status_code, 201)
        lead = Lead.objects.get()
        self.assertEqual(lead.kind, "shop")
        event = ShopEvent.objects.get(kind="order")
        self.assertEqual((event.quantity, event.price, event.lead_id), (2, lamp.price, lead.pk))

    def test_honeypot_saves_nothing_but_looks_successful(self):
        self.assertEqual(self.post_lead(website="spam.example").status_code, 201)
        self.assertFalse(Lead.objects.exists())

    def test_status_cannot_be_set_from_outside(self):
        self.post_lead(status="done", manager_note="x")
        lead = Lead.objects.get()
        self.assertEqual((lead.status, lead.manager_note), ("new", ""))

    def test_files_are_checked(self):
        ok = self.client.post("/api/leads/", {"name": "Ann", "email": "a@example.com", "files": [png_file()]})
        self.assertEqual(ok.status_code, 201)
        self.assertEqual(Lead.objects.get().files.get().original_name, "photo.png")
        fake = SimpleUploadedFile("photo.png", b"<script>alert(1)</script>")
        self.assertEqual(self.client.post("/api/leads/", {"name": "Ann", "email": "a@example.com", "files": [fake]}).status_code, 400)
        exe = SimpleUploadedFile("tool.exe", b"MZ")
        self.assertEqual(self.client.post("/api/leads/", {"name": "Ann", "email": "a@example.com", "files": [exe]}).status_code, 400)

    def test_leads_cannot_be_read_publicly(self):
        self.post_lead()
        self.assertEqual(self.client.get("/api/leads/").status_code, 405)


class AntiSpamTests(KitTestCase):
    def post(self, token=None):
        data = {"name": "Ann", "contact": "@ann"}
        if token is not None:
            data["form_token"] = token
        return self.client.post("/api/leads/", data, content_type="application/json")

    @override_settings(LEAD_FORM_TOKEN_REQUIRED=True)
    def test_form_token(self):
        self.assertEqual(self.post().status_code, 400)
        self.assertEqual(self.post("forged").status_code, 400)
        token = self.client.get("/api/leads/form-token/").json()["token"]
        self.assertEqual(self.post(token).status_code, 201)  # too fast: silently dropped
        self.assertFalse(Lead.objects.exists())
        with mock.patch("core.security.time.time", return_value=time.time() + 10):
            self.assertEqual(self.post(token).status_code, 201)
        self.assertEqual(Lead.objects.count(), 1)


class AccountTests(KitTestCase):
    def register(self, client=None, **data):
        payload = {"name": "Ann", "email": "Ann@Example.com", "password": PASSWORD, **data}
        return (client or self.client).post("/api/auth/register/", payload, content_type="application/json")

    def test_register_login_and_own_orders(self):
        response = self.register()
        self.assertEqual(response.status_code, 201)
        self.assertEqual(response.json()["account"]["email"], "ann@example.com")
        self.assertTrue(response.cookies["sessionid"]["httponly"])
        self.post_lead()
        other = self.client_class()
        self.post_lead(client=other, name="Bob")
        orders = self.client.get("/api/auth/orders/").json()
        self.assertEqual([item["service"] for item in orders], ["consultation"])
        self.assertEqual(self.register(self.client_class()).status_code, 400)

    def test_wrong_password_and_lock(self):
        self.register()
        client = self.client_class()
        wrong = {"email": "ann@example.com", "password": "nope"}
        for _ in range(settings.LOGIN_MAX_FAILURES):
            self.assertEqual(client.post("/api/auth/login/", wrong, content_type="application/json").status_code, 400)
        right = {"email": "ann@example.com", "password": PASSWORD}
        self.assertEqual(client.post("/api/auth/login/", right, content_type="application/json").status_code, 429)

    def test_csrf_is_checked(self):
        client = self.client_class(enforce_csrf_checks=True)
        self.assertEqual(self.register(client).status_code, 403)

    def test_password_reset_by_email(self):
        from django.core import mail

        self.register()
        self.client.post("/api/auth/password-reset/", {"email": "ann@example.com"}, content_type="application/json")
        self.assertEqual(len(mail.outbox), 1)
        self.assertIn("Site Kit", mail.outbox[0].subject)
        link = next(line for line in mail.outbox[0].body.splitlines() if "/account/reset?" in line)
        self.assertTrue(link.startswith("https://example.com/account/reset?"))
        query = dict(part.split("=", 1) for part in link.split("?", 1)[1].split("&"))
        response = self.client.post(
            "/api/auth/password-reset/confirm/", {"uid": query["uid"], "token": query["token"], "password": "New!pass-12345"},
            content_type="application/json",
        )
        self.assertEqual(response.status_code, 200)


class PanelTests(KitTestCase):
    def test_guests_and_customers_are_refused(self):
        self.assertEqual(self.client.get("/api/panel/leads/").status_code, 403)
        _user, client = self.make_user("client@example.com")
        self.assertEqual(client.get("/api/panel/leads/").status_code, 403)

    def test_staff_needs_password_again(self):
        _user, client = self.make_user("boss@example.com", staff=True)
        locked = client.get("/api/panel/leads/")
        self.assertEqual((locked.status_code, locked.json()["code"]), (403, "panel_locked"))
        self.assertEqual(client.post("/api/panel/unlock/", {"password": "x"}, content_type="application/json").status_code, 400)
        self.assertEqual(client.post("/api/panel/unlock/", {"password": PASSWORD}, content_type="application/json").status_code, 200)
        self.assertEqual(client.get("/api/panel/leads/").status_code, 200)
        client.post("/api/panel/lock/")
        self.assertEqual(client.get("/api/panel/leads/").status_code, 403)

    def test_panel_messages_follow_panel_language(self):
        _user, client = self.make_user("boss@example.com", staff=True)
        response = client.get("/api/panel/leads/", HTTP_ACCEPT_LANGUAGE="ru")
        self.assertEqual(response.json()["detail"], "Подтвердите пароль, чтобы открыть панель.")

    def test_leads_with_items_and_status(self):
        lamp = Product.objects.get(title="Table lamp")
        self.post_lead(service=None, items=[{"product": lamp.pk, "quantity": 2}])
        _user, client = self.staff_client()
        lead = client.get("/api/panel/leads/").json()[0]
        self.assertEqual(lead["kind"], "shop")
        self.assertEqual(lead["items"][0]["title"], "Table lamp")
        self.assertEqual(lead["total"], float(lamp.price) * 2)
        changed = client.patch(f"/api/panel/leads/{lead['id']}/", {"status": "done", "name": "Hacker"}, content_type="application/json")
        self.assertEqual((changed.json()["status"], changed.json()["name"]), ("done", "Ann"))

    def test_product_with_translations(self):
        _user, client = self.staff_client()
        response = client.post("/api/panel/products/", {
            "title": "Mug", "category": "home", "price": "9.50", "image": png_file(),
            "translations": '{"ru": {"title": "Кружка"}}',
        })
        self.assertEqual(response.status_code, 201, response.content)
        product = response.json()
        self.assertEqual(product["translations"]["ru"]["title"], {"text": "Кружка", "manual": True})
        self.assertEqual(product["order"], Product.objects.order_by("-order").first().order)
        self.assertIn("Кружка", [item["title"] for item in self.client.get("/api/products/", HTTP_ACCEPT_LANGUAGE="ru").json()])
        # An empty text gives the field back to machine translation (here: the original is shown).
        client.patch(f"/api/panel/products/{product['id']}/", {"translations": {"ru": {"title": ""}}}, content_type="application/json")
        autotranslate.forget_memo()
        self.assertIn("Mug", [item["title"] for item in self.client.get("/api/products/", HTTP_ACCEPT_LANGUAGE="ru").json()])
        bad = client.patch(f"/api/panel/products/{product['id']}/", {"translations": {"xx": {"title": "?"}}}, content_type="application/json")
        self.assertEqual(bad.status_code, 400)
        self.assertEqual(client.delete(f"/api/panel/products/{product['id']}/").status_code, 204)

    def test_fake_photo_is_rejected(self):
        _user, client = self.staff_client()
        fake = SimpleUploadedFile("photo.png", b"<svg onload=alert(1)>")
        self.assertEqual(client.post("/api/panel/products/", {"title": "x", "category": "home", "image": fake}).status_code, 400)

    def test_3d_parts(self):
        _user, client = self.staff_client()
        vase = Product.objects.get(title="Ribbed vase")
        part = client.post(f"/api/panel/products/{vase.pk}/parts/", {
            "name": "Lid", "model": SimpleUploadedFile("lid.stl", binary_stl(2)), "keep_materials": "true",
        })
        self.assertEqual(part.status_code, 201, part.content)
        self.assertTrue(part.json()["keep_materials"])
        fake = client.post(f"/api/panel/products/{vase.pk}/parts/", {"name": "x", "model": SimpleUploadedFile("x.stl", b"\0" * 90)})
        self.assertEqual(fake.status_code, 400)
        shop = self.client.get(f"/api/products/{vase.pk}/").json()
        self.assertEqual([item["name"] for item in shop["parts"]], ["Vase", "Lid"])
        self.assertEqual(client.delete(f"/api/panel/product-parts/{part.json()['id']}/").status_code, 204)

    def test_colors(self):
        _user, client = self.staff_client()
        created = client.post("/api/panel/colors/", {"name": "Mint", "hex": "#9fe0c8", "finish": "silk"}, content_type="application/json")
        self.assertEqual(created.json()["hex"], "#9FE0C8")
        self.assertEqual(client.post("/api/panel/colors/", {"name": "Bad", "hex": "red"}, content_type="application/json").status_code, 400)

    def test_languages_for_the_editor(self):
        _user, client = self.staff_client()
        data = client.get("/api/panel/languages/").json()
        self.assertEqual((data["default"], [item["code"] for item in data["targets"]]), ("en", ["ru"]))


class TaskTests(KitTestCase):
    def test_task_flow_with_history_in_each_language(self):
        boss, client = self.staff_client()
        helper, _other = self.make_user("helper@example.com", staff=True)
        task = client.post("/api/panel/tasks/", {"title": "Write texts", "assignee": helper.pk}, content_type="application/json").json()
        client.patch(f"/api/panel/tasks/{task['id']}/", {"status": "done", "priority": "urgent"}, content_type="application/json")
        events = [item["event"] for item in client.get(f"/api/panel/tasks/{task['id']}/").json()["comments"]]
        self.assertEqual(events, ["created", "assigned", "status", "priority"])
        english = client.get(f"/api/panel/tasks/{task['id']}/").json()["comments"]
        russian = client.get(f"/api/panel/tasks/{task['id']}/", HTTP_ACCEPT_LANGUAGE="ru").json()["comments"]
        self.assertEqual(english[2]["text"], "status: Done")
        self.assertEqual(russian[2]["text"], "статус: Готово")
        self.assertIsNotNone(Task.objects.get(pk=task["id"]).done_at)

    def test_items_comments_and_files(self):
        _user, client = self.staff_client()
        task = client.post("/api/panel/tasks/", {"title": "Photos"}, content_type="application/json").json()
        detail = client.post(f"/api/panel/tasks/{task['id']}/items/", {"title": "Shoot"}, content_type="application/json").json()
        self.assertEqual(detail["items"][0]["title"], "Shoot")
        detail = client.post(f"/api/panel/tasks/{task['id']}/comments/", {"text": "Done soon"}, content_type="application/json").json()
        self.assertTrue(detail["comments"][-1]["mine"])
        detail = client.post(f"/api/panel/tasks/{task['id']}/files/", {"files": [png_file()]}).json()
        self.assertTrue(detail["files"][0]["is_image"])
        self.assertEqual(detail["comments"][-1]["params"], {"names": ["photo.png"]})

    def test_customer_cannot_see_tasks(self):
        _user, client = self.make_user("client@example.com")
        self.assertEqual(client.get("/api/panel/tasks/").status_code, 403)


class IdeaTests(KitTestCase):
    def test_create_files_and_done(self):
        _user, client = self.staff_client()
        idea = client.post("/api/panel/ideas/", {"title": "  Gift   box "}, content_type="application/json").json()
        self.assertEqual(idea["title"], "Gift box")
        idea = client.post(f"/api/panel/ideas/{idea['id']}/files/", {"files": [png_file(), SimpleUploadedFile("notes.txt", b"hello")]}).json()
        self.assertEqual((len(idea["photos"]), len(idea["files"])), (1, 1))
        done = client.patch(f"/api/panel/ideas/{idea['id']}/", {"status": "done"}, content_type="application/json").json()
        self.assertIsNotNone(done["done_at"])
        self.assertEqual(Idea.objects.count(), 2)  # one from seed_demo


class StatsTests(KitTestCase):
    def test_events_and_report(self):
        lamp = Product.objects.get(title="Table lamp")
        self.client.post("/api/shop-events/", {"kind": "view", "product": lamp.pk}, content_type="application/json")
        self.client.post("/api/shop-events/", {"kind": "cart", "product": lamp.pk, "quantity": 3}, content_type="application/json")
        self.assertEqual(self.client.post("/api/shop-events/", {"kind": "order", "product": lamp.pk}, content_type="application/json").status_code, 400)
        self.post_lead(service=None, items=[{"product": lamp.pk, "quantity": 1}])
        self.post_lead()
        _user, client = self.staff_client()
        report = client.get("/api/panel/stats/?period=day").json()
        today = report["summary"]["day"]["current"]
        self.assertEqual((today["leads"], today["shop_orders"], today["views"], today["cart_adds"], today["items_sold"]), (2, 1, 1, 3, 1))
        self.assertEqual(today["revenue"], float(lamp.price))
        self.assertEqual({row["value"] for row in report["by_kind"]}, {"shop", "request"})
        self.assertEqual(report["by_service"][0]["label"], "Consultation")
        self.assertEqual(report["top_bought"][0]["title"], "Table lamp")


class VisitorTests(KitTestCase):
    visitor = "4b1f6a4e-0c1d-4f5e-9a8b-1c2d3e4f5a6b"

    def track(self, **data):
        return self.client.post("/api/t/", {"v": self.visitor, **data}, content_type="application/json", HTTP_USER_AGENT="Mozilla/5.0")

    def test_pages_events_and_report(self):
        visit = self.track(t="page", p="/", r="https://www.google.com/").json()["s"]
        self.track(t="page", p="/shop", s=visit)
        self.track(t="event", n="shop", s=visit)
        self.track(t="event", n="form", d="contact", s=visit)
        self.assertEqual(Visit.objects.get().source, "Google")
        self.assertEqual(Visit.objects.get().pages, 2)
        self.assertEqual(VisitEvent.objects.count(), 2)
        _user, client = self.staff_client()
        report = client.get("/api/panel/visitors/?period=day").json()
        self.assertEqual(report["current"]["visits"], 1)
        self.assertEqual([step["count"] for step in report["funnels"]["shop"]][:2], [1, 1])
        self.assertEqual(report["forms"], [{"value": "contact", "started": 1, "sent": 0}])

    def test_bots_and_errors(self):
        bot = self.client.post("/api/t/", {"v": self.visitor, "t": "page", "p": "/"}, content_type="application/json", HTTP_USER_AGENT="Googlebot")
        self.assertEqual(bot.status_code, 204)
        self.assertFalse(Visit.objects.exists())
        self.track(t="error", msg="x is undefined", src="/assets/index-AbC12345.js", line=3)
        self.track(t="error", msg="x is undefined", src="/assets/index-ZzZ98765.js", line=3)
        _user, client = self.staff_client()
        errors = client.get("/api/panel/errors/").json()
        self.assertEqual((len(errors), errors[0]["count"]), (1, 2))


class ApiV1Tests(KitTestCase):
    def setUp(self):
        super().setUp()
        self.boss = get_user_model().objects.create_user(username="boss@example.com", email="boss@example.com", password=PASSWORD, is_staff=True)
        _key, self.raw = ApiKey.issue(name="Agent", user=self.boss, scopes=["products", "orders", "tasks", "ideas", "settings", "stats"])

    def call(self, method, url, key=None, **data):
        return getattr(self.client, method)(url, data or None, content_type="application/json", HTTP_AUTHORIZATION=f"Bearer {key or self.raw}")

    def test_key_and_scopes(self):
        self.assertEqual(self.client.get("/api/v1/").status_code, 401)
        self.assertEqual(self.call("get", "/api/v1/", key="sk_wrong").status_code, 401)
        self.assertEqual(self.call("get", "/api/v1/").json()["user"]["name"], "boss@example.com")
        self.assertEqual(self.call("get", "/api/v1/errors/").status_code, 403)
        self.boss.is_staff = False
        self.boss.save()
        self.assertEqual(self.call("get", "/api/v1/").status_code, 401)

    def test_orders(self):
        created = self.call("post", "/api/v1/orders/", name="Phone order", phone="+100", service="custom-order", status="in_progress")
        self.assertEqual(created.status_code, 201, created.content)
        order = created.json()
        self.assertEqual((order["status"], order["service"], order["language"]), ("in_progress", "custom-order", "en"))
        self.assertEqual(len(self.call("get", "/api/v1/orders/?service=custom-order").json()), 1)
        changed = self.call("patch", f"/api/v1/orders/{order['id']}/", manager_note="Called back")
        self.assertEqual(changed.json()["manager_note"], "Called back")

    def test_products_tasks_ideas_and_settings(self):
        self.assertEqual(len(self.call("get", "/api/v1/products/").json()), 6)
        task = self.call("post", "/api/v1/tasks/", title="From agent").json()
        self.assertEqual(TaskComment.objects.get(task_id=task["id"]).author, self.boss)
        self.assertEqual(self.call("get", "/api/v1/tasks/?assignee=none").status_code, 200)
        self.assertEqual(self.call("post", "/api/v1/ideas/", title="Agent idea").status_code, 201)
        settings_data = self.call("patch", "/api/v1/settings/", phone="+200", links=[{"label": "Shop", "url": "https://example.com"}]).json()
        self.assertEqual((settings_data["phone"], SiteSettings.load().phone), ("+200", "+200"))
        self.assertEqual(self.call("patch", "/api/v1/settings/", links="nope").status_code, 400)

    def test_stats_export(self):
        response = self.call("get", "/api/v1/stats/?days=7&download=1")
        self.assertIn("stats-", response["Content-Disposition"])
        self.assertIn("visitors", response.json())


class TranslationApiTests(KitTestCase):
    def setUp(self):
        super().setUp()
        boss = get_user_model().objects.create_user(username="boss@example.com", email="boss@example.com", password=PASSWORD, is_staff=True)
        _key, raw = ApiKey.issue(name="Translator", user=boss, scopes=["translations"])
        self.auth = {"HTTP_AUTHORIZATION": f"Bearer {raw}"}

    def test_glossary_and_translations(self):
        term = self.client.post("/api/v1/glossary/", {"source": "Vase", "language": "ru", "target": "Ваза"}, content_type="application/json", **self.auth)
        self.assertEqual(term.status_code, 201)
        again = self.client.post("/api/v1/glossary/", {"source": "Vase", "language": "ru", "target": "Вазочка"}, content_type="application/json", **self.auth)
        self.assertEqual((again.status_code, again.json()["target"]), (200, "Вазочка"))
        bad = self.client.post("/api/v1/glossary/", {"source": "Vase", "language": "xx", "target": "?"}, content_type="application/json", **self.auth)
        self.assertEqual(bad.status_code, 400)
        rows = self.client.get("/api/v1/translations/?model=product&field=title&language=ru", **self.auth).json()
        lamp = next(row for row in rows if row["source"] == "Table lamp")
        changed = self.client.patch(f"/api/v1/translations/{lamp['id']}/", {"text": "Лампа"}, content_type="application/json", **self.auth)
        self.assertEqual((changed.json()["text"], changed.json()["is_manual"]), ("Лампа", True))
        status = self.client.get("/api/v1/translations/status/", **self.auth).json()
        self.assertEqual((status["enabled"], status["targets"]), (False, ["ru"]))

    def test_admin_language_strings(self):
        es = SiteLanguage.objects.create(code="es", name="Español", translations={"meta": {"title": "Kit"}})
        strings = self.client.get("/api/v1/languages/es/strings/", **self.auth).json()
        self.assertEqual(strings[0]["key"], "meta.title")
        self.client.patch("/api/v1/languages/es/strings/", {"strings": {"meta.title": "Mi tienda"}}, content_type="application/json", **self.auth)
        es.refresh_from_db()
        self.assertEqual(es.translations["meta"]["title"], "Mi tienda")
        self.assertEqual([item["code"] for item in self.client.get("/api/languages/").json()["languages"]], ["en", "ru", "es"])


class SeoTests(KitTestCase):
    def page(self, path):
        with mock.patch("core.seo.render_to_string", return_value='<html lang="en"><head><title>x</title></head><body></body></html>'):
            return self.client.get(path)

    def test_public_private_and_unknown_pages(self):
        home = self.page("/")
        self.assertContains(home, '<link rel="canonical" href="https://example.com/" />')
        self.assertContains(home, 'hreflang="ru" href="https://example.com/ru"')
        self.assertContains(home, "application/ld+json")
        shop = self.page("/ru/shop")
        self.assertContains(shop, '<html lang="ru"')
        self.assertContains(self.page("/account/reset"), "noindex")
        self.assertEqual(self.page("/no-such-page").status_code, 404)

    def test_robots_and_sitemap(self):
        self.assertIn("Disallow: /studio", self.client.get("/robots.txt").content.decode())
        sitemap = self.client.get("/sitemap.xml").content.decode()
        self.assertIn("<loc>https://example.com/ru/shop</loc>", sitemap)
        self.assertNotIn("/account", sitemap)


class AdminAndSecurityTests(KitTestCase):
    def test_admin_pages_open(self):
        admin = get_user_model().objects.create_superuser("root@example.com", "root@example.com", PASSWORD)
        self.client.force_login(admin)
        base = "/" + settings.ADMIN_PATH
        for model in ("product", "lead", "sitesettings", "service", "sitelanguage", "glossaryterm", "apikey", "task", "idea"):
            self.assertEqual(self.client.get(f"{base}core/{model}/").status_code, 200, model)
        lamp = Product.objects.get(title="Table lamp")
        page = self.client.get(f"{base}core/product/{lamp.pk}/change/")
        self.assertContains(page, "Translations")
        self.assertContains(page, "admin-theme.css")
        with mock.patch("core.seo.render_to_string", return_value="<html><head></head></html>"):
            self.assertEqual(self.client.get("/admin/").status_code, 404)  # the React app's 404, not the admin

    def test_security_headers(self):
        response = self.client.get("/api/settings/")
        self.assertIn("frame-ancestors 'none'", response["Content-Security-Policy"])
        self.assertEqual(response["X-Content-Type-Options"], "nosniff")

    def test_seed_is_repeatable(self):
        call_command("seed_demo", no_activity=True, stdout=io.StringIO())
        self.assertEqual((Product.objects.count(), Category.objects.count(), Service.objects.count(), ShopColor.objects.count()), (6, 3, 3, 8))
        self.assertTrue(ProductPart.objects.filter(model__endswith=".stl").exists())

    def test_seed_activity_feeds_the_statistics(self):
        from core.models import Lead, Visit
        call_command("seed_demo", stdout=io.StringIO())
        self.assertEqual(Lead.objects.count(), 4)
        self.assertGreater(Visit.objects.count(), 300)
        staff = get_user_model().objects.create_user("stats@example.com", "stats@example.com", "pass-12345", is_staff=True)
        self.client.force_login(staff)
        session = self.client.session
        session["panel_until"] = 10**12
        session.save()
        report = self.client.get("/api/panel/stats/?period=month").json()
        self.assertGreater(report["summary"]["month"]["current"]["views"], 0)
        visitors = self.client.get("/api/panel/visitors/?period=month").json()
        self.assertGreater(visitors["current"]["visits"], 0)

    def test_server_texts_have_russian_translations(self):
        """Every _("…") in core/*.py has a line in core/locale/ru.json."""
        import json
        import re
        from pathlib import Path

        folder = Path(__file__).resolve().parent
        catalog = json.loads((folder / "locale" / "ru.json").read_text(encoding="utf-8"))
        pattern = re.compile(r'(?<![A-Za-z0-9_])(?:_|gettext_lazy)\(\s*("(?:[^"\\]|\\.)*"(?:\s*"(?:[^"\\]|\\.)*")*|\'(?:[^\'\\]|\\.)*\')\s*[,)]')
        missing = []
        for path in folder.rglob("*.py"):
            if "migrations" in path.parts or path.name == "tests.py":
                continue
            for match in pattern.finditer(path.read_text(encoding="utf-8")):
                text = eval(match.group(1).replace("\n", " "))  # noqa: S307 — a literal from our own code
                if text and text not in catalog:
                    missing.append(f"{path.name}: {text}")
        self.assertEqual(missing, [])
