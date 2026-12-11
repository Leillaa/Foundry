<div align="center">

# Site Kit

**Заготовка сайта на Django + React: магазин с 3D-просмотром, панель команды, статистика, API и переводы.**
Пишете свои страницы — всё остальное уже работает.

[English](README.en.md) · [Справка по API](docs/API.md) · [Деплой](docs/DEPLOY.md)

![Django 5.2](https://img.shields.io/badge/Django-5.2-0C4B33?logo=django&logoColor=white)
![React 19](https://img.shields.io/badge/React-19-149ECA?logo=react&logoColor=white)
![TypeScript](https://img.shields.io/badge/TypeScript-7-3178C6?logo=typescript&logoColor=white)
![three.js](https://img.shields.io/badge/three.js-3D-000000?logo=threedotjs&logoColor=white)
![PostgreSQL](https://img.shields.io/badge/PostgreSQL-17-4169E1?logo=postgresql&logoColor=white)
![License: MIT](https://img.shields.io/badge/license-MIT-yellow)

<img src="docs/screenshots/panel-orders.webp" alt="Панель команды: заказы" width="900">

</div>

---

## Что внутри

В комплекте нет дизайна и контента: страницы сайта — нейтральная заготовка, которую вы заменяете
своими. Готовым остаётся всё, что сложно писать с нуля.

| | |
|---|---|
| 🛒 **Магазин** | Категории, товары с фото, цены в вашей валюте, корзина, оформление заказа, кабинет покупателя |
| 🧊 **3D-просмотр товаров** | Загрузите STL, 3MF, OBJ или GLB — покупатель крутит модель и выбирает цвет каждой детали |
| 🗂 **Панель команды** | `/studio`: заказы, задачи, товары, идеи, статистика. На русском и английском |
| 📊 **Статистика** | Свой счётчик без сторонних сервисов: визиты, источники, страны, устройства, воронка форм, продажи |
| 🌍 **Переводы** | Интерфейс в JSON, контент переводится в админке или автоматически через DeepL, новые языки добавляются без кода |
| 🔌 **API для агентов** | `/api/v1/` с ключами и разделами доступа: импорт товаров, боты, отчёты, ИИ-агенты |
| 🛡 **Безопасность** | CSRF, лимиты входа, антиспам форм, закрытое хранилище файлов, CSP, панель с повторным вводом пароля |
| 🚀 **Деплой** | nginx, gunicorn, systemd и скрипт обновления одной командой с резервной копией базы |

## Скриншоты

### Панель команды

Панель открывается по адресу `/studio` только сотрудникам и спрашивает пароль ещё раз.
Язык панели переключается кнопкой EN/RU и не зависит от языка сайта.

<table>
<tr>
<td width="50%"><img src="docs/screenshots/panel-products.webp" alt="Товары"><br><sub><b>Товары.</b> Категории, цены, публикация, порядок</sub></td>
<td width="50%"><img src="docs/screenshots/panel-product-editor.webp" alt="Редактор товара"><br><sub><b>Редактор товара.</b> Фото, 3D-детали, переводы рядом с оригиналом</sub></td>
</tr>
<tr>
<td><img src="docs/screenshots/panel-tasks-ru.webp" alt="Задачи"><br><sub><b>Задачи команды.</b> Исполнители, сроки, приоритеты, категории</sub></td>
<td><img src="docs/screenshots/panel-task-ru.webp" alt="Задача"><br><sub><b>Задача.</b> Чек-лист, комментарии, файлы, история изменений</sub></td>
</tr>
<tr>
<td><img src="docs/screenshots/panel-colors.webp" alt="Цвета"><br><sub><b>Цвета 3D-просмотра.</b> Оттенок и фактура: матовый, глянец, шёлк, металл, прозрачный</sub></td>
<td><img src="docs/screenshots/panel-ideas.webp" alt="Идеи"><br><sub><b>Идеи.</b> Общий список задумок команды с файлами</sub></td>
</tr>
<tr>
<td><img src="docs/screenshots/panel-stats.webp" alt="Статистика"><br><sub><b>Статистика продаж.</b> День, неделя, месяц; заказы по типам и статусам</sub></td>
<td><img src="docs/screenshots/panel-visitors-ru.webp" alt="Посетители"><br><sub><b>Посетители.</b> Источники, UTM, страны, устройства, воронка форм</sub></td>
</tr>
</table>

### Сайт-заготовка

<table>
<tr>
<td width="50%"><img src="docs/screenshots/site-shop.webp" alt="Магазин"><br><sub><b>Магазин.</b> Категории и карточки товаров</sub></td>
<td width="50%"><img src="docs/screenshots/site-product-3d-ru.webp" alt="3D-просмотр"><br><sub><b>Карточка товара.</b> 3D-модель и выбор цвета каждой детали</sub></td>
</tr>
<tr>
<td><img src="docs/screenshots/site-home.webp" alt="Главная"><br><sub><b>Главная.</b> Нейтральная заготовка: замените своим дизайном</sub></td>
<td align="center"><img src="docs/screenshots/site-shop-mobile.webp" alt="Магазин на телефоне" width="260"><br><sub><b>Телефон.</b> Страницы адаптивные</sub></td>
</tr>
</table>

## Быстрый старт

Нужны Python 3.12+, Node 20.19+ (или 22) и Docker.

```bash
# 1. Настройки
cp .env.example .env            # для своего компьютера можно ничего не менять

# 2. База и хранилище файлов (PostgreSQL и MinIO в Docker)
docker compose up -d

# 3. Сервер
python3 -m venv .venv
.venv/bin/pip install -r requirements.txt
.venv/bin/python manage.py migrate
.venv/bin/python manage.py createcachetable
.venv/bin/python manage.py setup_storage      # создаёт хранилища для файлов
.venv/bin/python manage.py seed_demo          # демо-товары, заказы и статистика (необязательно)
.venv/bin/python manage.py createsuperuser    # логин — почта
.venv/bin/python manage.py runserver

# 4. Сайт (во втором терминале)
cd frontend
npm install
npm run dev
```

Откройте:

| Адрес | Что там |
|---|---|
| http://localhost:5173 | Сайт |
| http://localhost:5173/studio | Панель команды (войдите как созданный суперпользователь) |
| http://localhost:5173/backstage/ | Админка Django (адрес задаётся в `DJANGO_ADMIN_PATH`) |
| http://localhost:9001 | Консоль MinIO |

`seed_demo` можно запускать повторно: он добавляет только то, чего нет. С флагом `--no-activity`
он не создаёт демо-заказы и статистику.

## Как сделать свой сайт

Бэкенд, панель и магазин трогать не нужно. Ваша работа — в `frontend/src`:

```
frontend/src/
├── App.tsx              маршруты сайта
├── pages/               страницы: HomePage, ShopPage, ContactPage, AccountPage…  ← заменяйте
├── components/          шапка и подвал (Layout), корзина, карточка товара, ссылки с языком
├── styles/starter.css   нейтральные стили заготовки                             ← заменяйте
├── locales/en.json      тексты сайта (ru.json — то же по-русски)
├── api/client.ts        готовые вызовы API: товары, заявки, вход, заказы
├── store/               корзина, аккаунт покупателя, настройки сайта
├── shop/                3D-просмотр и выбор цвета
├── analytics.ts         счётчик посетителей: trackPage, trackStep
└── panel/               панель команды (менять не нужно)
```

**Новая страница** — три шага:

1. Создайте компонент в `pages/` и добавьте маршрут в `App.tsx`:
   ```tsx
   <Route path="/about" element={<AboutPage />} />
   ```
   Адрес без языка: страница сама откроется и на `/about`, и на `/ru/about`.
2. Ссылки на неё — через `LocalLink` из `components/LocalLink.tsx`: он добавит язык к адресу.
3. Чтобы страница попала в карту сайта и получила заголовок для поисковиков, впишите её в
   `SITE_PUBLIC_PAGES` в `.env` и добавьте `meta.pages.about` в `locales/*.json`:
   ```json
   "about": { "title": "О нас", "description": "Кто мы и что делаем." }
   ```

**Форма заявки** — `api.createLead({...})`. Любые свои поля кладите в `extra`: панель покажет их
в заказе. Пример — `pages/ContactPage.tsx`.

**Дизайн.** `styles/starter.css` — короткий и нейтральный, его можно удалить целиком. Панель
команды со своими стилями лежит отдельно (`panel/panel.css`) и от дизайна сайта не зависит.

## Переводы

- **Интерфейс** — JSON в `frontend/src/locales`. Встроены английский и русский.
- **Новый язык** добавляется в админке Django → «Языки сайта», без пересборки. С ключом DeepL
  интерфейс и контент переведутся сами; любую строку можно поправить руками.
- **Контент** переводится рядом с оригиналом: товары, категории и цвета — в панели, услуги,
  вопросы и настройки сайта — в админке. Ручной перевод автоперевод никогда не перезапишет.
- **Глоссарий** — термины, которые всегда переводятся одинаково.
- Основной язык живёт в корне (`/shop`), остальные — с префиксом (`/ru/shop`).

Ключ DeepL (`DEEPL_API_KEY` в `.env`) необязателен: бесплатный тариф — 500 000 символов в месяц.

## Настройки

Всё в `.env`, каждая переменная подписана в [`.env.example`](.env.example). Главное:

| Переменная | Что задаёт |
|---|---|
| `SITE_NAME` | Название в админке, панели, письмах и поисковиках (меняется и в админке) |
| `SITE_DEFAULT_LANGUAGE` | Основной язык сайта |
| `SITE_CURRENCY` | Валюта цен: `USD`, `EUR`, `RUB`… |
| `SITE_PUBLIC_PAGES` | Страницы для карты сайта |
| `DJANGO_ADMIN_PATH` | Адрес админки Django. На сервере придумайте свой |
| `DEEPL_API_KEY` | Автоперевод |
| `EMAIL_*` | Почта для восстановления пароля |

Название, слоган, контакты и ссылки сайта редактируются в админке → «Настройки сайта».

## API

| | Адрес | Для чего |
|---|---|---|
| Публичное | `/api/…` | Ваши страницы: товары, категории, заявки, вход покупателя |
| Панель | `/api/panel/…` | Панель команды |
| Для агентов | `/api/v1/…` | Скрипты и боты по ключу `sk_…` с выбранными разделами доступа |

```bash
python manage.py create_api_key --user you@example.com --name "Бот заказов" --scopes orders,tasks
curl -H "Authorization: Bearer sk_…" http://localhost:8000/api/v1/orders/?status=new
```

Полная справка: [docs/API.md](docs/API.md).

## Устройство

```
браузер ──> nginx ──> gunicorn: Django (API, панель, админка, собранный сайт)
               └────> MinIO или любое S3: фото товаров, 3D-модели, файлы клиентов
                       PostgreSQL: всё остальное
```

```
config/            настройки Django
core/              модели, API, панель, переводы, статистика, безопасность
  management/      команды: seed_demo, setup_storage, create_api_key, translate_content, update_geoip
  locale/          тексты сервера и админки по-русски
deploy/            nginx, systemd, создание .env и скрипт обновления
frontend/          React + Vite
static/            шрифты и стили админки
docs/              справка по API, деплой, скриншоты
```

Django в рабочем режиме сам отдаёт собранный сайт и подставляет на каждую страницу заголовок,
описание и ссылки на другие языки — поисковики видят их без JavaScript.

## Проверки

```bash
.venv/bin/python manage.py test core     # тесты бэкенда (нужна запущенная база)
cd frontend && npm run typecheck         # типы TypeScript
cd frontend && npm run build             # сборка для сервера
```

## Деплой

Один сервер с Ubuntu: nginx + HTTPS, gunicorn под systemd, PostgreSQL и MinIO в Docker.
Обновление — одна команда с компьютера: тесты, сборка, копия базы, миграции, перезапуск.
Пошагово: [docs/DEPLOY.md](docs/DEPLOY.md).

## Лицензия

[MIT](LICENSE): можно использовать, менять и продавать сайты на этой основе, в том числе в закрытых
проектах. Нужно только сохранить текст лицензии.

Страны посетителей определяются по базе [DB-IP Lite](https://db-ip.com) (CC BY 4.0): она
скачивается командой `update_geoip` и в репозиторий не входит.
