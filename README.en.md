<div align="center">

# Site Kit

**A Django + React starter: a shop with 3D product views, a team panel, statistics, an API and translations.**
You write the pages — everything else already works.

[Русский](README.md) · [API reference](docs/API.en.md) · [Deployment](docs/DEPLOY.en.md)

![Django 5.2](https://img.shields.io/badge/Django-5.2-0C4B33?logo=django&logoColor=white)
![React 19](https://img.shields.io/badge/React-19-149ECA?logo=react&logoColor=white)
![TypeScript](https://img.shields.io/badge/TypeScript-7-3178C6?logo=typescript&logoColor=white)
![three.js](https://img.shields.io/badge/three.js-3D-000000?logo=threedotjs&logoColor=white)
![PostgreSQL](https://img.shields.io/badge/PostgreSQL-17-4169E1?logo=postgresql&logoColor=white)
![License: MIT](https://img.shields.io/badge/license-MIT-yellow)

<img src="docs/screenshots/panel-orders.webp" alt="Team panel: orders" width="900">

</div>

---

## What's inside

The kit has no design and no content: the site pages are a neutral starter you replace with your
own. What stays is everything that is hard to write from scratch.

| | |
|---|---|
| 🛒 **Shop** | Categories, products with photos, prices in your currency, cart, checkout, customer accounts |
| 🧊 **3D product views** | Upload STL, 3MF, OBJ or GLB — buyers rotate the model and pick a color for each part |
| 🗂 **Team panel** | `/studio`: orders, tasks, products, ideas, statistics. In English and Russian |
| 📊 **Statistics** | A built-in counter, no third-party services: visits, sources, countries, devices, form funnel, sales |
| 🌍 **Translations** | Interface in JSON, content translated in the panel or automatically with DeepL, new languages without code |
| 🔌 **Agent API** | `/api/v1/` with keys and access scopes: product import, bots, reports, AI agents |
| 🛡 **Security** | CSRF, login limits, form anti-spam, private file storage, CSP, panel re-asks the password |
| 🚀 **Deployment** | nginx, gunicorn, systemd and a one-command update script with a database backup |

## Screenshots

### Team panel

The panel lives at `/studio`, opens for staff only and asks for the password once more.
Its language switches with the EN/RU button, independently of the site language.

<table>
<tr>
<td width="50%"><img src="docs/screenshots/panel-products.webp" alt="Products"><br><sub><b>Products.</b> Categories, prices, publishing, order</sub></td>
<td width="50%"><img src="docs/screenshots/panel-product-editor.webp" alt="Product editor"><br><sub><b>Product editor.</b> Photos, 3D parts, translations next to the original</sub></td>
</tr>
<tr>
<td><img src="docs/screenshots/panel-tasks-ru.webp" alt="Tasks"><br><sub><b>Team tasks</b> (Russian UI). Assignees, due dates, priorities, categories</sub></td>
<td><img src="docs/screenshots/panel-task-ru.webp" alt="Task"><br><sub><b>A task</b> (Russian UI). Checklist, comments, files, change history</sub></td>
</tr>
<tr>
<td><img src="docs/screenshots/panel-colors.webp" alt="Colors"><br><sub><b>3D colors.</b> Shade and finish: matte, gloss, silk, metal, clear</sub></td>
<td><img src="docs/screenshots/panel-ideas.webp" alt="Ideas"><br><sub><b>Ideas.</b> The team's shared list of ideas, with files</sub></td>
</tr>
<tr>
<td><img src="docs/screenshots/panel-stats.webp" alt="Statistics"><br><sub><b>Sales.</b> Day, week, month; orders by kind and status</sub></td>
<td><img src="docs/screenshots/panel-visitors-ru.webp" alt="Visitors"><br><sub><b>Visitors</b> (Russian UI). Sources, UTM, countries, devices, form funnel</sub></td>
</tr>
</table>

### Starter site

<table>
<tr>
<td width="50%"><img src="docs/screenshots/site-shop.webp" alt="Shop"><br><sub><b>Shop.</b> Categories and product cards</sub></td>
<td width="50%"><img src="docs/screenshots/site-product-3d-ru.webp" alt="3D view"><br><sub><b>Product card.</b> A 3D model and a color for each part</sub></td>
</tr>
<tr>
<td><img src="docs/screenshots/site-home.webp" alt="Home"><br><sub><b>Home.</b> A neutral starter: replace it with your design</sub></td>
<td align="center"><img src="docs/screenshots/site-shop-mobile.webp" alt="Shop on a phone" width="260"><br><sub><b>Phone.</b> Pages are responsive</sub></td>
</tr>
</table>

## Quick start

You need Python 3.12+, Node 20.19+ (or 22) and Docker.

```bash
# 1. Settings
cp .env.example .env            # nothing to change for your own computer

# 2. Database and file storage (PostgreSQL and MinIO in Docker)
docker compose up -d

# 3. Backend
python3 -m venv .venv
.venv/bin/pip install -r requirements.txt
.venv/bin/python manage.py migrate
.venv/bin/python manage.py createcachetable
.venv/bin/python manage.py setup_storage      # creates the file buckets
.venv/bin/python manage.py seed_demo          # demo products, orders and statistics (optional)
.venv/bin/python manage.py createsuperuser    # the login is an email
.venv/bin/python manage.py runserver

# 4. Frontend (in a second terminal)
cd frontend
npm install
npm run dev
```

Open:

| Address | What's there |
|---|---|
| http://localhost:5173 | The site |
| http://localhost:5173/studio | Team panel (log in as the superuser you created) |
| http://localhost:5173/backstage/ | Django admin (the address is `DJANGO_ADMIN_PATH`) |
| http://localhost:9001 | MinIO console |

`seed_demo` can be run again: it only adds what is missing. With `--no-activity` it creates no
demo orders or statistics.

## Making your own site

The backend, the panel and the shop need no changes. Your work is in `frontend/src`:

```
frontend/src/
├── App.tsx              site routes
├── pages/               pages: HomePage, ShopPage, ContactPage, AccountPage…  ← replace
├── components/          header and footer (Layout), cart, product card, language-aware links
├── styles/starter.css   neutral starter styles                               ← replace
├── locales/en.json      site texts (ru.json is the same in Russian)
├── api/client.ts        ready API calls: products, requests, login, orders
├── store/               cart, customer account, site settings
├── shop/                3D viewer and color picker
├── analytics.ts         visitor counter: trackPage, trackStep
└── panel/               team panel (no changes needed)
```

**A new page** in three steps:

1. Create a component in `pages/` and add a route to `App.tsx`:
   ```tsx
   <Route path="/about" element={<AboutPage />} />
   ```
   Write the path without a language: the page opens at both `/about` and `/ru/about`.
2. Link to it with `LocalLink` from `components/LocalLink.tsx`: it adds the language to the address.
3. To put the page in the sitemap and give it a title for search engines, add it to
   `SITE_PUBLIC_PAGES` in `.env` and add `meta.pages.about` to `locales/*.json`:
   ```json
   "about": { "title": "About", "description": "Who we are and what we do." }
   ```

**A request form** is `api.createLead({...})`. Put any fields of your own into `extra`: the panel
shows them in the order. See `pages/ContactPage.tsx`.

**Design.** `styles/starter.css` is short and neutral; delete it whole if you like. The team panel
has its own styles (`panel/panel.css`) and does not depend on the site design.

## Translations

- **Interface**: JSON in `frontend/src/locales`. English and Russian are built in.
- **A new language** is added in the Django admin → "Site languages", with no rebuild. With a DeepL
  key the interface and the content translate themselves; any string can be fixed by hand.
- **Content** is translated next to the original: products, categories and colors in the panel,
  services, FAQ and site settings in the admin. Machine translation never overwrites a manual one.
- **Glossary**: terms that are always translated the same way.
- The main language lives at the root (`/shop`), the others under a prefix (`/ru/shop`).

The DeepL key (`DEEPL_API_KEY` in `.env`) is optional: the free plan covers 500,000 characters a month.

## Settings

Everything is in `.env`; each variable is explained in [`.env.example`](.env.example). The main ones:

| Variable | What it sets |
|---|---|
| `SITE_NAME` | Name in the admin, the panel, emails and search results (also editable in the admin) |
| `SITE_DEFAULT_LANGUAGE` | Main site language |
| `SITE_CURRENCY` | Price currency: `USD`, `EUR`, `RUB`… |
| `SITE_PUBLIC_PAGES` | Pages for the sitemap |
| `DJANGO_ADMIN_PATH` | Address of the Django admin. Make up your own on the server |
| `DEEPL_API_KEY` | Machine translation |
| `EMAIL_*` | Email for password reset |

The site name, tagline, contacts and links are edited in the admin → "Site settings".

## API

| | Address | For |
|---|---|---|
| Public | `/api/…` | Your pages: products, categories, requests, customer login |
| Panel | `/api/panel/…` | The team panel |
| Agents | `/api/v1/…` | Scripts and bots with an `sk_…` key limited to chosen scopes |

```bash
python manage.py create_api_key --user you@example.com --name "Order bot" --scopes orders,tasks
curl -H "Authorization: Bearer sk_…" http://localhost:8000/api/v1/orders/?status=new
```

Full reference: [docs/API.en.md](docs/API.en.md).

## How it fits together

```
browser ──> nginx ──> gunicorn: Django (API, panel, admin, the built site)
               └────> MinIO or any S3: product photos, 3D models, customer files
                       PostgreSQL: everything else
```

```
config/            Django settings
core/              models, API, panel, translations, statistics, security
  management/      commands: seed_demo, setup_storage, create_api_key, translate_content, update_geoip
  locale/          Russian texts of the server and the admin
deploy/            nginx, systemd, .env generator and the update script
frontend/          React + Vite
static/            fonts and admin styles
docs/              API reference, deployment, screenshots
```

In production Django serves the built site itself and puts the title, description and links to
other languages into every page, so search engines see them without JavaScript.

## Checks

```bash
.venv/bin/python manage.py test core     # backend tests (the database must be running)
cd frontend && npm run typecheck         # TypeScript types
cd frontend && npm run build             # production build
```

## Deployment

One Ubuntu server: nginx + HTTPS, gunicorn under systemd, PostgreSQL and MinIO in Docker.
Updating is one command from your computer: tests, build, database backup, migrations, restart.
Step by step: [docs/DEPLOY.en.md](docs/DEPLOY.en.md).

## License

[MIT](LICENSE): use it, change it and sell sites built on it, closed-source projects included.
Just keep the license text.

Visitor countries come from the [DB-IP Lite](https://db-ip.com) database (CC BY 4.0): the
`update_geoip` command downloads it, and it is not part of the repository.
