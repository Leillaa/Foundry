# Деплой

[English version](DEPLOY.en.md)

Схема: один сервер с Ubuntu 24.04. nginx принимает HTTPS и передаёт запросы в gunicorn (Django
отдаёт и API, и собранный сайт). PostgreSQL и MinIO работают в Docker и слушают только 127.0.0.1.

```
браузер ──https──> nginx ──> gunicorn :8010 (Django: сайт, API, панель, админка)
                     └────> MinIO :9000 (files.example.com: фото, 3D-модели, файлы клиентов по временным ссылкам)
```

Ниже `example.com` — ваш домен. Нужны три записи DNS на IP сервера: `example.com`,
`www.example.com` и `files.example.com`.

## 1. Сервер

```bash
# Если на сервере уже работают другие сайты, не делайте apt upgrade и ufw enable без проверки.
sudo apt update && sudo apt install -y nginx certbot python3-certbot-nginx python3-venv git docker.io docker-compose-v2 curl rsync
# Vite 8 нужен Node 20.19+ или 22, а в Ubuntu 24.04 по умолчанию Node 18:
curl -fsSL https://deb.nodesource.com/setup_22.x | sudo bash - && sudo apt install -y nodejs
sudo adduser --system --group --home /srv/sitekit sitekit
sudo ufw allow OpenSSH && sudo ufw allow 'Nginx Full' && sudo ufw enable
```

Пользователь `sitekit`, от которого работает сайт, не входит в группу docker: она равна правам root.
Docker запускается через `sudo` от вашего обычного пользователя.

Наружу открыты только 22, 80 и 443. PostgreSQL (5432) и MinIO (9000, 9001) слушают 127.0.0.1.

Другие имя пользователя или папка? Тогда поменяйте их в `deploy/sitekit.service`, а при запуске
скриптов задайте `APP_USER`/`APP_DIR` (для `make-env.sh`) и `DEPLOY_APP`/`DEPLOY_PATH` (для `update.sh`).

## 2. Код и настройки

```bash
sudo git clone <адрес вашего репозитория> /srv/sitekit
sudo chown -R sitekit:sitekit /srv/sitekit
sudo sh /srv/sitekit/deploy/make-env.sh example.com
```

`make-env.sh` создаёт `/srv/sitekit/.env` со случайными паролями и ключами (они нигде не
выводятся) и печатает адрес админки Django. Запишите его. Затем откройте `.env` и проверьте:

| Переменная | Что указать |
|---|---|
| `SITE_NAME`, `SITE_DEFAULT_LANGUAGE`, `SITE_CURRENCY` | название, основной язык, валюта |
| `SITE_PUBLIC_PAGES` | ваши страницы для карты сайта |
| `EMAIL_HOST` и остальные `EMAIL_*` | SMTP почтового сервиса, иначе письма восстановления пароля не уйдут |
| `DJANGO_FROM_EMAIL` | адрес отправителя на вашем домене |
| `DEEPL_API_KEY` | ключ автоперевода (необязательно) |
| `POSTGRES_PORT` | если 5432 уже занят системным PostgreSQL — например `5433` |

## 3. База и хранилище

```bash
cd /srv/sitekit && sudo docker compose up -d     # от своего пользователя, не sitekit

sudo -u sitekit -H bash                          # дальше от sitekit
cd /srv/sitekit
python3 -m venv .venv
.venv/bin/pip install -r requirements.txt
```

## 4. HTTPS и nginx

```bash
# Сначала сертификаты: конфиг сайта ссылается на них, без них nginx -t не пройдёт.
sudo certbot certonly --nginx -d example.com -d www.example.com -d files.example.com
sudo cp deploy/nginx-app.conf /etc/nginx/snippets/sitekit-app.conf
sudo sh -c "sed 's/example\.com/ВАШ-ДОМЕН/g' deploy/nginx.conf > /etc/nginx/sites-available/sitekit"
sudo ln -s /etc/nginx/sites-available/sitekit /etc/nginx/sites-enabled/sitekit
sudo nginx -t && sudo systemctl reload nginx     # reload не обрывает другие сайты
```

## 5. Сборка и первый запуск

От пользователя `sitekit`, в `/srv/sitekit`:

```bash
(cd frontend && npm ci && npm run build)
.venv/bin/python manage.py migrate
.venv/bin/python manage.py createcachetable
.venv/bin/python manage.py setup_storage
.venv/bin/python manage.py collectstatic --noinput
.venv/bin/python manage.py update_geoip          # база стран для статистики
.venv/bin/python manage.py check --deploy
```

`seed_demo` на сервере не запускайте: он для своего компьютера.

`check --deploy` предупредит про `SECURE_HSTS_INCLUDE_SUBDOMAINS` и `SECURE_HSTS_PRELOAD`.
Их включают, только когда все поддомены точно работают по HTTPS; без них сайт защищён.

Запуск как службы:

```bash
sudo cp deploy/sitekit.service /etc/systemd/system/sitekit.service
sudo systemctl daemon-reload
sudo systemctl enable --now sitekit
```

## 6. Аккаунты команды

База на сервере новая, аккаунтов в ней нет:

```bash
sudo -u sitekit -H .venv/bin/python manage.py createsuperuser   # логин — почта
```

Остальным сотрудникам: пусть зарегистрируются на сайте, затем в админке Django
(`https://example.com/<DJANGO_ADMIN_PATH>/`) откройте пользователя и отметьте «Статус персонала».
В кабинете у него появится ссылка на панель команды (`/studio`).

Пароли сотрудников — длинные и уникальные. Панель при входе ещё раз спрашивает пароль.

## 7. Обновление сайта

С компьютера, из папки проекта:

```bash
DEPLOY_SERVER=root@203.0.113.10 DEPLOY_DOMAIN=example.com ./deploy/update.sh
```

Скрипт прогоняет тесты, собирает сайт, копирует код на сервер, сохраняет копию базы в
`/srv/backups/sitekit-before-update-*.sql.gz`, применяет миграции, переводит новые тексты (если
есть ключ DeepL) и перезапускает сайт. Заказы, аккаунты, товары и файлы не теряются: они в томах
Docker, а `.env` и загрузки не копируются. Конфиг nginx меняется, только если новый прошёл `nginx -t`.
Если сайт после перезапуска не отвечает, скрипт покажет журнал.

Чтобы не вводить пароль каждый раз, один раз добавьте ключ: `ssh-copy-id root@203.0.113.10`.

## 8. Резервные копии

Раз в сутки (cron root: `sudo crontab -e`):

```bash
mkdir -p /srv/backups && chmod 700 /srv/backups
cd /srv/sitekit && docker compose exec -T postgres sh -c 'pg_dump -U "$POSTGRES_USER" "$POSTGRES_DB"' | gzip > /srv/backups/db-$(date +%F).sql.gz
docker run --rm -v site-kit_minio_data:/data -v /srv/backups:/backup alpine tar czf /backup/files-$(date +%F).tar.gz -C /data .
find /srv/backups -mtime +14 -delete
```

Проверьте имя тома командой `docker volume ls`. Копии храните ещё и вне сервера.

## Что уже защищено

- **Вход.** Сессия в cookie `HttpOnly`, `Secure` и `SameSite=Lax`: скрипт на странице её не прочитает.
  Изменяющие запросы проверяются на CSRF. После 8 неверных паролей вход в аккаунт закрыт на 15 минут.
  Смена пароля завершает сессии на других устройствах. Ссылка восстановления одноразовая и живёт 2 часа.
- **Чужие заказы.** Покупатель видит только свои заказы. Номер, статус и заметку заказа он изменить
  не может. Панель — только для сотрудников и только после повторного ввода пароля.
- **Файлы.** Принимаются только разрешённые типы, и содержимое должно им соответствовать: страница
  или скрипт под видом модели не пройдут. Файлы клиентов лежат в закрытом хранилище, ссылки временные
  (10 минут) и открываются как скачивание.
- **Спам.** Поле-ловушка, токен формы (форма, отправленная быстрее 3 секунд, не сохраняется), лимиты
  заявок с одного адреса и лимиты nginx. Адрес посетителя берётся из заголовка, который ставит nginx.
- **Браузер.** CSP запрещает встроенные и чужие скрипты, сайт нельзя встроить в чужой фрейм,
  HTTPS обязателен (HSTS).
- **Код сайта.** В сборке нет комментариев, карт исходников, ключей и адреса админки. Админка Django
  не на `/admin/` и ограничена 10 попытками входа.
