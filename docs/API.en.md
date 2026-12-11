# API reference

[Русская версия](API.md)

Site Kit has three APIs, all under `/api/`:

| Part | Address | Who uses it | Sign-in |
|---|---|---|---|
| Public | `/api/…` | the pages of your site | none, or the customer's session |
| Team panel | `/api/panel/…` | the panel at `/studio` | staff session + password confirmation |
| Agent API | `/api/v1/…` | your scripts, bots, AI agents | a key: `Authorization: Bearer sk_…` |

Answers are JSON. Texts come in the language of the request: the `Accept-Language` header
(`en`, `ru`, or any language added in the admin). Errors of a form come as
`{"field": ["message"]}` with status 400.

---

## 1. Public API

Use it to build your own pages. All lists are already translated into the request language.

| Method and path | What it does |
|---|---|
| `GET /api/settings/` | Site name, tagline, description, email, phone, address, links, currency, main language |
| `GET /api/categories/` | Shop categories `[{name, slug}]` |
| `GET /api/products/?category=<slug>` | Published products |
| `GET /api/products/<id>/` | One product |
| `GET /api/shop-colors/` | Colors of the 3D viewer |
| `GET /api/services/` | Services `[{slug, name, description}]` |
| `GET /api/faqs/` | Questions and answers |
| `GET /api/languages/` | `{default, languages: [{code, name, version}]}` |
| `GET /api/languages/<code>/` | Interface dictionary of a language added in the admin |
| `GET /api/leads/form-token/` | Anti-spam token for the form (see below) |
| `POST /api/leads/` | A request or a shop order |
| `POST /api/shop-events/` | `{kind: "view"\|"cart", product, quantity}`: for the shop statistics |
| `POST /api/t/` | The visitor counter (sent by `src/analytics.ts`) |

A product:

```json
{
  "id": 2, "title": "Table lamp", "subtitle": "Two parts, two colors",
  "description": "…", "category": "home", "price": "59.00", "badge": "Bestseller",
  "image": "https://files…/lamp.webp", "images": ["…"], "image_alt": "Table lamp",
  "parts": [{"id": 3, "name": "Base", "name_original": "Base", "model": "https://…/lamp-base.stl",
             "default_color": 2, "keep_materials": false}],
  "colors": []
}
```

`price: null` means “price on request”. `parts` empty: the product has photos only.
`colors` empty: every active color is allowed.

### Sending a form: `POST /api/leads/`

```json
{
  "name": "Maria", "email": "maria@example.com", "phone": "",
  "service": "custom-order",
  "description": "What the client wrote",
  "extra": {"Budget": "800", "Deadline": "May"},
  "website": ""
}
```

- One of `contact`, `email`, `phone` is required.
- `service` is a service slug or `null`.
- `extra` is any object: the panel shows it as a list. Add as many fields to your form as you like.
- `items: [{product, quantity}]` makes it a shop order. Prices are taken from the database,
  never from the browser. Add `delivery: "pickup"|"delivery"` and `delivery_address`.
- Files: send `multipart/form-data` with `files` (several). Types and sizes come from
  `LEAD_FILE_EXTENSIONS`, `LEAD_MAX_FILE_MB` and `LEAD_MAX_FILES` in `config/settings.py`.
- Anti-spam: `website` must be empty (a hidden field for bots). The header `X-Form-Token`
  must carry a token from `/api/leads/form-token/` that is at least a few seconds old.
  `src/api/client.ts` (`api.createLead`, `api.createLeadWithFiles`) does all of this for you.

### Customer account

| Method and path | What it does |
|---|---|
| `GET /api/auth/session/` | `{account}` or `{account: null}`; also sets the CSRF cookie |
| `POST /api/auth/register/` | `{name, email, password}` |
| `POST /api/auth/login/` | `{email, password}` |
| `POST /api/auth/logout/` | Sign out |
| `GET/PATCH /api/auth/me/` | Profile: name, phone, city, address, postcode |
| `POST /api/auth/password/` | `{old_password, password}` |
| `POST /api/auth/password-reset/` | `{email}`: sends a link to `/account/reset?uid=…&token=…` |
| `POST /api/auth/password-reset/confirm/` | `{uid, token, password}` |
| `GET /api/auth/orders/` | Own orders |

Requests that change something need the `X-CSRFToken` header from the `csrftoken` cookie.
`src/api/client.ts` adds it.

---

## 2. Team panel API

Used by the panel itself (`src/panel/api.ts`). A staff member must be signed in, and the panel must
be unlocked in this session: `POST /api/panel/unlock/ {password}` opens it for `PANEL_HOURS` hours.
A closed panel answers `403 {"code": "panel_locked"}`.

The routes are listed in `core/urls.py`: categories, products, photos, 3D parts, colors, orders,
team tasks (checklists, comments, files, history), task categories, ideas, statistics, visitors,
client errors, content languages. The Agent API below exposes the same handlers, so its reference
also describes the panel.

---

## 3. Agent API (`/api/v1/`)

For your own programs: import products, a Telegram bot for orders, nightly reports, an AI agent
that answers requests or fixes translations.

### Keys

Create a key in the Django admin → **API keys**, or on the server:

```bash
python manage.py create_api_key --user you@example.com --name "Local agent"
python manage.py create_api_key --user you@example.com --name "Reports" --scopes stats,errors
```

The key (`sk_…`) is shown once. It acts on behalf of the staff member it belongs to and opens only
the ticked scopes:

| Scope | Opens |
|---|---|
| `products` | categories, products, photos, 3D parts, colors |
| `tasks` | team, tasks, checklists, comments, files, task categories |
| `ideas` | ideas and their files |
| `orders` | orders and requests, services |
| `stats` | statistics export |
| `errors` | client errors |
| `settings` | site name, contacts, links |
| `translations` | glossary, content translations, interface strings |

Limit: 3000 requests an hour per staff member. A key can have an expiry date and can be turned off.

```bash
export KEY=sk_…
curl -H "Authorization: Bearer $KEY" https://example.com/api/v1/
```

### Products — scope `products`

| Method and path | |
|---|---|
| `GET/POST /api/v1/categories/` | `{name, slug, translations?}` |
| `PATCH/DELETE /api/v1/categories/<id>/` | A category with products cannot be deleted |
| `GET/POST /api/v1/products/` | Create: `multipart/form-data` with `image` |
| `GET/PATCH/DELETE /api/v1/products/<id>/` | |
| `POST /api/v1/products/<id>/photos/` | Extra photo: field `image` |
| `DELETE /api/v1/photos/<id>/` | |
| `POST /api/v1/products/<id>/parts/` | 3D part: `model` (STL, 3MF, OBJ, GLB), `name`, `default_color`, `keep_materials` |
| `PATCH/DELETE /api/v1/parts/<id>/` | |
| `GET/POST /api/v1/colors/` | `{name, hex: "#RRGGBB", finish: matte\|gloss\|silk\|metal\|clear, is_active}` |
| `PATCH/DELETE /api/v1/colors/<id>/` | |

Product fields: `title`, `category` (slug), `caption`, `description`, `price` (empty = on request),
`badge`, `image`, `image_alt`, `order`, `is_published`, `colors` (ids; empty = all).

```bash
curl -H "Authorization: Bearer $KEY" \
  -F title="Desk lamp" -F category=home -F price=49 -F description="Oak and linen" \
  -F image=@lamp.jpg https://example.com/api/v1/products/

curl -H "Authorization: Bearer $KEY" -F name=Base -F model=@base.stl \
  https://example.com/api/v1/products/7/parts/
```

#### Translations of content

Every object with texts accepts `translations` when it is created or changed, and returns them:

```json
{"title": "Desk lamp", "translations": {"ru": {"title": "Настольная лампа", "description": ""}}}
```

A non-empty text is saved as a hand-written translation: machine translation never overwrites it.
An empty text gives the field back to machine translation. In answers each field looks like
`{"text": "…", "manual": true}`.

### Tasks — scope `tasks`

| Method and path | |
|---|---|
| `GET /api/v1/team/` | Staff members `[{id, name, me}]` |
| `GET /api/v1/tasks/?status=new,in_progress&assignee=me\|none\|<id>&category=<id>&lead=<id>` | |
| `POST /api/v1/tasks/` | `{title, description, priority: urgent\|normal\|later, assignee, category, due_date, lead}` |
| `GET/PATCH/DELETE /api/v1/tasks/<id>/` | Status: `new`, `in_progress`, `done` |
| `POST /api/v1/tasks/<id>/items/` | Checklist item `{title}` |
| `PATCH/DELETE /api/v1/task-items/<id>/` | `{is_done}` |
| `POST /api/v1/tasks/<id>/comments/` | `{text}` |
| `DELETE /api/v1/task-comments/<id>/` | Own comments only |
| `POST /api/v1/tasks/<id>/files/` | `multipart`, field `files` |
| `DELETE /api/v1/task-files/<id>/` | |
| `GET/POST /api/v1/task-categories/`, `DELETE /api/v1/task-categories/<id>/` | |

Every change is written to the task history on behalf of the key's owner.

### Ideas — scope `ideas`

`GET/POST /api/v1/ideas/`, `GET/PATCH/DELETE /api/v1/ideas/<id>/` (`title`, `description`,
`status: idea|done`), `POST /api/v1/ideas/<id>/files/`, `DELETE /api/v1/idea-files/<id>/`.

### Orders — scope `orders`

| Method and path | |
|---|---|
| `GET /api/v1/orders/?status=new&kind=request,shop&service=<slug>&since=2026-12-01&q=…&limit=200` | Newest first |
| `POST /api/v1/orders/` | Like the site form, plus `status`, `manager_note`, `language`; no anti-spam |
| `GET /api/v1/orders/<id>/` | All fields, files (temporary links), cart items, linked tasks |
| `PATCH /api/v1/orders/<id>/` | Any field; more files in `multipart` |
| `DELETE /api/v1/orders/<id>/` | With the files |
| `DELETE /api/v1/order-files/<id>/` | One file |
| `GET /api/v1/services/` | `[{slug, name}]` |

### Statistics — scope `stats`

`GET /api/v1/stats/?days=30&raw=1&download=0`: sales and visitor summaries for a day, week and month,
open errors and raw data (visits, sales, orders) for the last `days` days. `download=1` sends it as a
file `stats-YYYY-MM-DD.json`. `raw=0` leaves out the raw data.

### Errors — scope `errors`

| Method and path | |
|---|---|
| `GET /api/v1/errors/?status=open\|resolved\|all` | JavaScript errors of visitors, grouped |
| `PATCH/DELETE /api/v1/errors/<id>/` | `{resolved}` |
| `POST /api/v1/errors/bulk/` | `{"action": "resolve"\|"reopen"\|"delete", "ids": [1, 2]}` or `"all": true` |

### Settings — scope `settings`

`GET/PATCH /api/v1/settings/`: `site_name`, `tagline`, `description`, `email`, `phone`, `address`,
`links: [{label, url}]`, `translations`.

### Translations — scope `translations`

| Method and path | |
|---|---|
| `GET /api/v1/languages/` | Built-in and admin-added languages |
| `GET /api/v1/languages/<code>/strings/?q=` | Interface strings of a language added in the admin: key, main language, English, translation |
| `PATCH /api/v1/languages/<code>/strings/` | `{"strings": {"nav.shop": "…", "nav.home": null}}`; `null` gives a string back to machine translation |
| `GET /api/v1/translations/?language=ru&model=product&object_id=&field=&manual=false&q=` | Content translations |
| `PATCH /api/v1/translations/` | `{"items": [{"id": 5, "text": "…"}, {"id": 6, "auto": true}]}`, up to 500 |
| `PATCH /api/v1/translations/<id>/` | `{"text": "…"}` or `{"auto": true}` |
| `GET /api/v1/translations/status/` | Machine translation on/off, DeepL usage, the last error |
| `POST /api/v1/translations/status/` | Translate everything missing now |
| `GET/POST /api/v1/glossary/?language=ru` | Terms that must always be translated one way |
| `PATCH/DELETE /api/v1/glossary/<id>/` | |

Models with translations: `product`, `category`, `shopcolor`, `productpart`, `service`, `faq`, `sitesettings`.

---

## Example: a small agent in Python

```python
import os, requests

API = "https://example.com/api/v1"
session = requests.Session()
session.headers["Authorization"] = f"Bearer {os.environ['SITE_KEY']}"

# New orders → a task for each one
for order in session.get(f"{API}/orders/", params={"status": "new"}).json():
    if not session.get(f"{API}/tasks/", params={"lead": order["id"]}).json():
        session.post(f"{API}/tasks/", json={
            "title": f"Reply to order #{order['id']}: {order['name']}",
            "lead": order["id"], "priority": "urgent",
        })
```
