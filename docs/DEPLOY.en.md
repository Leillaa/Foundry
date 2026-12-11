# Deployment

[Русская версия](DEPLOY.md)

The setup: one Ubuntu 24.04 server. nginx terminates HTTPS and passes requests to gunicorn (Django
serves both the API and the built site). PostgreSQL and MinIO run in Docker and listen on 127.0.0.1 only.

```
browser ──https──> nginx ──> gunicorn :8010 (Django: site, API, panel, admin)
                     └────> MinIO :9000 (files.example.com: photos, 3D models, customer files via expiring links)
```

Below, `example.com` is your domain. You need three DNS records pointing at the server:
`example.com`, `www.example.com` and `files.example.com`.

## 1. Server

```bash
# If the server already hosts other sites, don't run apt upgrade or ufw enable without checking.
sudo apt update && sudo apt install -y nginx certbot python3-certbot-nginx python3-venv git docker.io docker-compose-v2 curl rsync
# Vite 8 needs Node 20.19+ or 22; Ubuntu 24.04 ships Node 18:
curl -fsSL https://deb.nodesource.com/setup_22.x | sudo bash - && sudo apt install -y nodejs
sudo adduser --system --group --home /srv/sitekit sitekit
sudo ufw allow OpenSSH && sudo ufw allow 'Nginx Full' && sudo ufw enable
```

The `sitekit` user that runs the site is not in the docker group: that group equals root.
Run Docker with `sudo` from your normal user.

Only 22, 80 and 443 are open. PostgreSQL (5432) and MinIO (9000, 9001) listen on 127.0.0.1.

A different user name or folder? Change them in `deploy/sitekit.service`, and set `APP_USER`/`APP_DIR`
(for `make-env.sh`) and `DEPLOY_APP`/`DEPLOY_PATH` (for `update.sh`) when running the scripts.

## 2. Code and settings

```bash
sudo git clone <your repository URL> /srv/sitekit
sudo chown -R sitekit:sitekit /srv/sitekit
sudo sh /srv/sitekit/deploy/make-env.sh example.com
```

`make-env.sh` creates `/srv/sitekit/.env` with random passwords and keys (never printed) and prints
the Django admin address. Write it down. Then open `.env` and check:

| Variable | What to set |
|---|---|
| `SITE_NAME`, `SITE_DEFAULT_LANGUAGE`, `SITE_CURRENCY` | name, main language, currency |
| `SITE_PUBLIC_PAGES` | your pages for the sitemap |
| `EMAIL_HOST` and the other `EMAIL_*` | your mail service's SMTP, or password reset emails won't go out |
| `DJANGO_FROM_EMAIL` | sender address on your domain |
| `DEEPL_API_KEY` | machine translation key (optional) |
| `POSTGRES_PORT` | if 5432 is taken by a system PostgreSQL, e.g. `5433` |

## 3. Database and storage

```bash
cd /srv/sitekit && sudo docker compose up -d     # as your own user, not sitekit

sudo -u sitekit -H bash                          # the rest as sitekit
cd /srv/sitekit
python3 -m venv .venv
.venv/bin/pip install -r requirements.txt
```

## 4. HTTPS and nginx

```bash
# Certificates first: the site config refers to them, nginx -t fails without them.
sudo certbot certonly --nginx -d example.com -d www.example.com -d files.example.com
sudo cp deploy/nginx-app.conf /etc/nginx/snippets/sitekit-app.conf
sudo sh -c "sed 's/example\.com/YOUR-DOMAIN/g' deploy/nginx.conf > /etc/nginx/sites-available/sitekit"
sudo ln -s /etc/nginx/sites-available/sitekit /etc/nginx/sites-enabled/sitekit
sudo nginx -t && sudo systemctl reload nginx     # reload doesn't drop other sites
```

## 5. Build and first run

As `sitekit`, in `/srv/sitekit`:

```bash
(cd frontend && npm ci && npm run build)
.venv/bin/python manage.py migrate
.venv/bin/python manage.py createcachetable
.venv/bin/python manage.py setup_storage
.venv/bin/python manage.py collectstatic --noinput
.venv/bin/python manage.py update_geoip          # country database for statistics
.venv/bin/python manage.py check --deploy
```

Don't run `seed_demo` on the server: it is for your own computer.

`check --deploy` warns about `SECURE_HSTS_INCLUDE_SUBDOMAINS` and `SECURE_HSTS_PRELOAD`. Turn them
on only when every subdomain surely works over HTTPS; the site is protected without them.

Run as a service:

```bash
sudo cp deploy/sitekit.service /etc/systemd/system/sitekit.service
sudo systemctl daemon-reload
sudo systemctl enable --now sitekit
```

## 6. Team accounts

The server database is new and has no accounts:

```bash
sudo -u sitekit -H .venv/bin/python manage.py createsuperuser   # the login is an email
```

Other team members: let them sign up on the site, then in the Django admin
(`https://example.com/<DJANGO_ADMIN_PATH>/`) open the user and tick "Staff status".
A link to the team panel (`/studio`) appears in their account.

Staff passwords should be long and unique. The panel asks for the password once more.

## 7. Updating the site

From your computer, in the project folder:

```bash
DEPLOY_SERVER=root@203.0.113.10 DEPLOY_DOMAIN=example.com ./deploy/update.sh
```

The script runs the tests, builds the site, copies the code to the server, saves a database backup
to `/srv/backups/sitekit-before-update-*.sql.gz`, applies migrations, translates new texts (with a
DeepL key) and restarts the site. Orders, accounts, products and files are kept: they live in Docker
volumes, and `.env` and uploads are not copied. The nginx config changes only if the new one passes
`nginx -t`. If the site doesn't answer after the restart, the script prints the log.

To stop typing the password every time, add your key once: `ssh-copy-id root@203.0.113.10`.

## 8. Backups

Once a day (root's cron: `sudo crontab -e`):

```bash
mkdir -p /srv/backups && chmod 700 /srv/backups
cd /srv/sitekit && docker compose exec -T postgres sh -c 'pg_dump -U "$POSTGRES_USER" "$POSTGRES_DB"' | gzip > /srv/backups/db-$(date +%F).sql.gz
docker run --rm -v site-kit_minio_data:/data -v /srv/backups:/backup alpine tar czf /backup/files-$(date +%F).tar.gz -C /data .
find /srv/backups -mtime +14 -delete
```

Check the volume name with `docker volume ls`. Keep copies off the server too.

## What is already protected

- **Login.** The session cookie is `HttpOnly`, `Secure` and `SameSite=Lax`: page scripts can't read it.
  Changing requests are CSRF-checked. After 8 wrong passwords the account login locks for 15 minutes.
  Changing the password ends sessions on other devices. Reset links are single-use and last 2 hours.
- **Other people's orders.** Buyers see only their own orders and can't change an order's number,
  status or note. The panel is staff-only and asks for the password again.
- **Files.** Only allowed types are accepted, and the content must match the type: a page or a script
  disguised as a model won't pass. Customer files are in private storage, links expire in 10 minutes
  and always download rather than open in the browser.
- **Spam.** A honeypot field, a form token (forms sent faster than 3 seconds are dropped), per-address
  request limits and nginx limits. The visitor address comes from the header nginx sets.
- **Browser.** CSP forbids inline and third-party scripts, the site can't be framed, HTTPS is
  enforced (HSTS).
- **Site code.** The build has no comments, source maps, keys or the admin address. The Django admin
  isn't at `/admin/` and allows 10 login attempts.
