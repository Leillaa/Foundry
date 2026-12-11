# Справка по API

[English version](API.en.md)

В Site Kit три API, все под `/api/`:

| Часть | Адрес | Кто пользуется | Вход |
|---|---|---|---|
| Публичное | `/api/…` | страницы вашего сайта | без входа или сессия покупателя |
| Панель команды | `/api/panel/…` | панель на `/studio` | сессия сотрудника + подтверждение пароля |
| API для агентов | `/api/v1/…` | ваши скрипты, боты, ИИ-агенты | ключ: `Authorization: Bearer sk_…` |

Ответы в JSON. Тексты приходят на языке запроса: заголовок `Accept-Language` (`en`, `ru`
или любой язык, добавленный в админке). Ошибки формы приходят как `{"поле": ["сообщение"]}`
со статусом 400.

---

## 1. Публичное API

Из него собираются ваши страницы. Все списки уже переведены на язык запроса.

| Метод и путь | Что делает |
|---|---|
| `GET /api/settings/` | Название сайта, слоган, описание, почта, телефон, адрес, ссылки, валюта, основной язык |
| `GET /api/categories/` | Категории магазина `[{name, slug}]` |
| `GET /api/products/?category=<slug>` | Опубликованные товары |
| `GET /api/products/<id>/` | Один товар |
| `GET /api/shop-colors/` | Цвета 3D-просмотра |
| `GET /api/services/` | Услуги `[{slug, name, description}]` |
| `GET /api/faqs/` | Вопросы и ответы |
| `GET /api/languages/` | `{default, languages: [{code, name, version}]}` |
| `GET /api/languages/<code>/` | Словарь интерфейса для языка, добавленного в админке |
| `GET /api/leads/form-token/` | Антиспам-токен формы (см. ниже) |
| `POST /api/leads/` | Заявка или заказ из магазина |
| `POST /api/shop-events/` | `{kind: "view"\|"cart", product, quantity}`: для статистики магазина |
| `POST /api/t/` | Счётчик посетителей (отправляет `src/analytics.ts`) |

Товар:

```json
{
  "id": 2, "title": "Настольная лампа", "subtitle": "Две детали, два цвета",
  "description": "…", "category": "home", "price": "59.00", "badge": "Хит",
  "image": "https://files…/lamp.webp", "images": ["…"], "image_alt": "Настольная лампа",
  "parts": [{"id": 3, "name": "Основание", "name_original": "Base", "model": "https://…/lamp-base.stl",
             "default_color": 2, "keep_materials": false}],
  "colors": []
}
```

`price: null` — «цена по запросу». Пустой `parts` — у товара только фото.
Пустой `colors` — доступны все активные цвета.

### Отправка формы: `POST /api/leads/`

```json
{
  "name": "Мария", "email": "maria@example.com", "phone": "",
  "service": "custom-order",
  "description": "Что написал клиент",
  "extra": {"Бюджет": "800", "Срок": "май"},
  "website": ""
}
```

- Нужно хотя бы одно из `contact`, `email`, `phone`.
- `service` — slug услуги или `null`.
- `extra` — любой объект, панель покажет его списком. Добавляйте в свою форму сколько угодно полей.
- `items: [{product, quantity}]` превращает заявку в заказ из магазина. Цены берутся из базы,
  а не из браузера. Добавьте `delivery: "pickup"|"delivery"` и `delivery_address`.
- Файлы: отправляйте `multipart/form-data` с полем `files` (можно несколько). Типы и размеры
  задаются в `config/settings.py`: `LEAD_FILE_EXTENSIONS`, `LEAD_MAX_FILE_MB`, `LEAD_MAX_FILES`.
- Антиспам: поле `website` должно быть пустым (скрытая ловушка для ботов). Заголовок
  `X-Form-Token` несёт токен из `/api/leads/form-token/`, выданный хотя бы несколько секунд назад.
  `src/api/client.ts` (`api.createLead`, `api.createLeadWithFiles`) делает всё это сам.

### Кабинет покупателя

| Метод и путь | Что делает |
|---|---|
| `GET /api/auth/session/` | `{account}` или `{account: null}`; заодно ставит CSRF-cookie |
| `POST /api/auth/register/` | `{name, email, password}` |
| `POST /api/auth/login/` | `{email, password}` |
| `POST /api/auth/logout/` | Выход |
| `GET/PATCH /api/auth/me/` | Профиль: имя, телефон, город, адрес, индекс |
| `POST /api/auth/password/` | `{old_password, password}` |
| `POST /api/auth/password-reset/` | `{email}`: письмо со ссылкой на `/account/reset?uid=…&token=…` |
| `POST /api/auth/password-reset/confirm/` | `{uid, token, password}` |
| `GET /api/auth/orders/` | Свои заказы |

Запросам, которые что-то меняют, нужен заголовок `X-CSRFToken` из cookie `csrftoken`.
`src/api/client.ts` добавляет его сам.

---

## 2. API панели команды

Им пользуется сама панель (`src/panel/api.ts`). Сотрудник должен войти, а панель должна быть
открыта в этой сессии: `POST /api/panel/unlock/ {password}` открывает её на `PANEL_HOURS` часов.
Закрытая панель отвечает `403 {"code": "panel_locked"}`.

Маршруты перечислены в `core/urls.py`: категории, товары, фото, 3D-детали, цвета, заказы, задачи
команды (чек-листы, комментарии, файлы, история), категории задач, идеи, статистика, посетители,
ошибки на сайте, языки контента. API для агентов ниже открывает те же обработчики, так что его
справка описывает и панель.

---

## 3. API для агентов (`/api/v1/`)

Для своих программ: импорт товаров, Telegram-бот для заказов, ночные отчёты, ИИ-агент, который
отвечает на заявки или правит переводы.

### Ключи

Ключ создаётся в админке Django → **Ключи API** или на сервере:

```bash
python manage.py create_api_key --user you@example.com --name "Локальный агент"
python manage.py create_api_key --user you@example.com --name "Отчёты" --scopes stats,errors
```

Ключ (`sk_…`) показывается один раз. Он действует от имени сотрудника, которому принадлежит,
и открывает только отмеченные разделы:

| Раздел | Что открывает |
|---|---|
| `products` | категории, товары, фото, 3D-детали, цвета |
| `tasks` | команда, задачи, чек-листы, комментарии, файлы, категории задач |
| `ideas` | идеи и их файлы |
| `orders` | заказы и заявки, услуги |
| `stats` | выгрузка статистики |
| `errors` | ошибки на сайте |
| `settings` | название сайта, контакты, ссылки |
| `translations` | глоссарий, переводы контента и интерфейса |

Лимит: 3000 запросов в час на сотрудника. У ключа можно задать срок действия, его можно выключить.

```bash
export KEY=sk_…
curl -H "Authorization: Bearer $KEY" https://example.com/api/v1/
```

### Товары — раздел `products`

| Метод и путь | |
|---|---|
| `GET/POST /api/v1/categories/` | `{name, slug, translations?}` |
| `PATCH/DELETE /api/v1/categories/<id>/` | Категорию с товарами удалить нельзя |
| `GET/POST /api/v1/products/` | Создание: `multipart/form-data` с `image` |
| `GET/PATCH/DELETE /api/v1/products/<id>/` | |
| `POST /api/v1/products/<id>/photos/` | Дополнительное фото: поле `image` |
| `DELETE /api/v1/photos/<id>/` | |
| `POST /api/v1/products/<id>/parts/` | 3D-деталь: `model` (STL, 3MF, OBJ, GLB), `name`, `default_color`, `keep_materials` |
| `PATCH/DELETE /api/v1/parts/<id>/` | |
| `GET/POST /api/v1/colors/` | `{name, hex: "#RRGGBB", finish: matte\|gloss\|silk\|metal\|clear, is_active}` |
| `PATCH/DELETE /api/v1/colors/<id>/` | |

Поля товара: `title`, `category` (slug), `caption`, `description`, `price` (пусто — по запросу),
`badge`, `image`, `image_alt`, `order`, `is_published`, `colors` (id; пусто — все).

```bash
curl -H "Authorization: Bearer $KEY" \
  -F title="Настольная лампа" -F category=home -F price=49 -F description="Дуб и лён" \
  -F image=@lamp.jpg https://example.com/api/v1/products/

curl -H "Authorization: Bearer $KEY" -F name=Основание -F model=@base.stl \
  https://example.com/api/v1/products/7/parts/
```

#### Переводы контента

Любой объект с текстами принимает `translations` при создании и изменении и возвращает их:

```json
{"title": "Desk lamp", "translations": {"ru": {"title": "Настольная лампа", "description": ""}}}
```

Непустой текст сохраняется как ручной перевод: автоперевод его никогда не перезапишет. Пустой
текст отдаёт поле обратно автопереводу. В ответах каждое поле выглядит как
`{"text": "…", "manual": true}`.

### Задачи — раздел `tasks`

| Метод и путь | |
|---|---|
| `GET /api/v1/team/` | Сотрудники `[{id, name, me}]` |
| `GET /api/v1/tasks/?status=new,in_progress&assignee=me\|none\|<id>&category=<id>&lead=<id>` | |
| `POST /api/v1/tasks/` | `{title, description, priority: urgent\|normal\|later, assignee, category, due_date, lead}` |
| `GET/PATCH/DELETE /api/v1/tasks/<id>/` | Статус: `new`, `in_progress`, `done` |
| `POST /api/v1/tasks/<id>/items/` | Пункт чек-листа `{title}` |
| `PATCH/DELETE /api/v1/task-items/<id>/` | `{is_done}` |
| `POST /api/v1/tasks/<id>/comments/` | `{text}` |
| `DELETE /api/v1/task-comments/<id>/` | Только свои комментарии |
| `POST /api/v1/tasks/<id>/files/` | `multipart`, поле `files` |
| `DELETE /api/v1/task-files/<id>/` | |
| `GET/POST /api/v1/task-categories/`, `DELETE /api/v1/task-categories/<id>/` | |

Каждое изменение пишется в историю задачи от имени владельца ключа.

### Идеи — раздел `ideas`

`GET/POST /api/v1/ideas/`, `GET/PATCH/DELETE /api/v1/ideas/<id>/` (`title`, `description`,
`status: idea|done`), `POST /api/v1/ideas/<id>/files/`, `DELETE /api/v1/idea-files/<id>/`.

### Заказы — раздел `orders`

| Метод и путь | |
|---|---|
| `GET /api/v1/orders/?status=new&kind=request,shop&service=<slug>&since=2026-12-01&q=…&limit=200` | Сначала новые |
| `POST /api/v1/orders/` | Как форма сайта, плюс `status`, `manager_note`, `language`; без антиспама |
| `GET /api/v1/orders/<id>/` | Все поля, файлы (временные ссылки), позиции корзины, связанные задачи |
| `PATCH /api/v1/orders/<id>/` | Любое поле; ещё файлы — в `multipart` |
| `DELETE /api/v1/orders/<id>/` | Вместе с файлами |
| `DELETE /api/v1/order-files/<id>/` | Один файл |
| `GET /api/v1/services/` | `[{slug, name}]` |

### Статистика — раздел `stats`

`GET /api/v1/stats/?days=30&raw=1&download=0`: сводки продаж и посетителей за день, неделю
и месяц, открытые ошибки и сырые данные (визиты, продажи, заказы) за последние `days` дней.
`download=1` отдаёт файлом `stats-ГГГГ-ММ-ДД.json`. `raw=0` — без сырых данных.

### Ошибки — раздел `errors`

| Метод и путь | |
|---|---|
| `GET /api/v1/errors/?status=open\|resolved\|all` | Ошибки JavaScript у посетителей, сгруппированные |
| `PATCH/DELETE /api/v1/errors/<id>/` | `{resolved}` |
| `POST /api/v1/errors/bulk/` | `{"action": "resolve"\|"reopen"\|"delete", "ids": [1, 2]}` или `"all": true` |

### Настройки — раздел `settings`

`GET/PATCH /api/v1/settings/`: `site_name`, `tagline`, `description`, `email`, `phone`, `address`,
`links: [{label, url}]`, `translations`.

### Переводы — раздел `translations`

| Метод и путь | |
|---|---|
| `GET /api/v1/languages/` | Встроенные языки и добавленные в админке |
| `GET /api/v1/languages/<code>/strings/?q=` | Строки интерфейса языка из админки: ключ, основной язык, английский, перевод |
| `PATCH /api/v1/languages/<code>/strings/` | `{"strings": {"nav.shop": "…", "nav.home": null}}`; `null` возвращает строку автопереводу |
| `GET /api/v1/translations/?language=ru&model=product&object_id=&field=&manual=false&q=` | Переводы контента |
| `PATCH /api/v1/translations/` | `{"items": [{"id": 5, "text": "…"}, {"id": 6, "auto": true}]}`, до 500 за раз |
| `PATCH /api/v1/translations/<id>/` | `{"text": "…"}` или `{"auto": true}` |
| `GET /api/v1/translations/status/` | Включён ли автоперевод, расход DeepL, последняя ошибка |
| `POST /api/v1/translations/status/` | Перевести всё недостающее сейчас |
| `GET/POST /api/v1/glossary/?language=ru` | Термины, которые всегда переводятся одинаково |
| `PATCH/DELETE /api/v1/glossary/<id>/` | |

Модели с переводами: `product`, `category`, `shopcolor`, `productpart`, `service`, `faq`, `sitesettings`.

---

## Пример: маленький агент на Python

```python
import os, requests

API = "https://example.com/api/v1"
session = requests.Session()
session.headers["Authorization"] = f"Bearer {os.environ['SITE_KEY']}"

# Новые заказы → по задаче на каждый
for order in session.get(f"{API}/orders/", params={"status": "new"}).json():
    if not session.get(f"{API}/tasks/", params={"lead": order["id"]}).json():
        session.post(f"{API}/tasks/", json={
            "title": f"Ответить на заказ №{order['id']}: {order['name']}",
            "lead": order["id"], "priority": "urgent",
        })
```
