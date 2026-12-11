#!/usr/bin/env bash
# Update the site on the server with one command. Run from your computer, in the project folder:
#
#   DEPLOY_SERVER=root@203.0.113.10 DEPLOY_DOMAIN=example.com ./deploy/update.sh
#   ./deploy/update.sh --no-tests      — the same without Django tests
#
# Server data is not touched: the database and files live in Docker volumes, and .env, .venv and
# uploads are not copied. A database backup goes to /srv/backups before every update.
# If the site does not answer after the update, the script prints the log.
set -euo pipefail

SERVER="${DEPLOY_SERVER:?Set DEPLOY_SERVER, for example root@203.0.113.10}"
DOMAIN="${DEPLOY_DOMAIN:?Set DEPLOY_DOMAIN, for example example.com}"
REMOTE="${DEPLOY_PATH:-/srv/sitekit}"
APP="${DEPLOY_APP:-sitekit}"
cd "$(dirname "$0")/.."

step() { printf '\n\033[1m▸ %s\033[0m\n' "$1"; }

if [[ "${1:-}" != "--no-tests" ]]; then
    step "Django tests"
    log=$(mktemp)
    if .venv/bin/python manage.py test core -v 0 >"$log" 2>&1; then
        grep -E "^Ran " "$log"
        rm -f "$log"
    else
        cat "$log"; rm -f "$log"
        echo "Tests failed, nothing was sent to the server."
        echo "If the local database is down: docker compose up -d, or run with --no-tests."
        exit 1
    fi
fi

step "Build"
(cd frontend && npm run build >/dev/null)
echo "Done."

step "Copy to the server"
rsync -az --exclude-from=deploy/rsync-exclude.txt --exclude=frontend/dist/ ./ "$SERVER:$REMOTE/"
# The build is copied whole and old files are removed, so they do not pile up.
rsync -az --delete frontend/dist/ "$SERVER:$REMOTE/frontend/dist/"
echo "Done."

step "Update on the server"
ssh "$SERVER" "REMOTE='$REMOTE' APP='$APP' DOMAIN='$DOMAIN' bash -s" <<'REMOTE_SCRIPT'
set -euo pipefail
cd "$REMOTE"
chown -R "$APP:$APP" "$REMOTE"

echo "Database backup before the update..."
mkdir -p /srv/backups && chmod 700 /srv/backups
backup="/srv/backups/$APP-before-update-$(date +%F-%H%M%S).sql.gz"
docker compose exec -T postgres sh -c 'pg_dump -U "$POSTGRES_USER" "$POSTGRES_DB"' </dev/null | gzip > "$backup"
if [ "$(gzip -dc "$backup" 2>/dev/null | head -c 100 | wc -c)" -lt 100 ]; then
    echo "The backup is empty: the update is stopped, the site is untouched."
    rm -f "$backup"
    exit 1
fi
echo "  $backup ($(du -h "$backup" | cut -f1))"
# Keep the 20 latest backups.
ls -1t /srv/backups/$APP-before-update-*.sql.gz | tail -n +21 | xargs -r rm -f

run() { sudo -u "$APP" -H "$@" </dev/null; }
echo "Libraries..."
run .venv/bin/pip install -q -r requirements.txt
echo "Database migrations (data is kept)..."
run .venv/bin/python manage.py migrate --noinput
run .venv/bin/python manage.py createcachetable
run .venv/bin/python manage.py collectstatic --noinput -v 0
# Country database for the visitor counter, once a month. If it fails, the counter works without countries.
run .venv/bin/python manage.py update_geoip --if-older 30 || echo "  Could not update the country database."
# Machine translation of anything not translated yet (skipped without a DeepL key).
run .venv/bin/python manage.py translate_content --quiet-if-off || echo "  Machine translation failed; untranslated texts show in the main language."

# nginx is updated only if the config changed, and only if the new one passes the check.
site="/etc/nginx/sites-available/$APP"; snippet="/etc/nginx/snippets/$APP-app.conf"
sed "s/example\.com/$DOMAIN/g" deploy/nginx.conf > /tmp/$APP.nginx.new
if ! cmp -s /tmp/$APP.nginx.new "$site" || ! cmp -s deploy/nginx-app.conf "$snippet"; then
    echo "The nginx config changed, checking..."
    cp "$site" /tmp/$APP.nginx.bak 2>/dev/null || rm -f /tmp/$APP.nginx.bak
    cp "$snippet" /tmp/$APP-app.nginx.bak 2>/dev/null || rm -f /tmp/$APP-app.nginx.bak
    cp /tmp/$APP.nginx.new "$site"
    cp deploy/nginx-app.conf "$snippet"
    ln -sf "$site" "/etc/nginx/sites-enabled/$APP"
    if nginx -t 2>/dev/null; then
        systemctl reload nginx
        echo "  nginx updated."
    else
        if [ -f /tmp/$APP.nginx.bak ]; then cp /tmp/$APP.nginx.bak "$site"; else rm -f "$site" "/etc/nginx/sites-enabled/$APP"; fi
        if [ -f /tmp/$APP-app.nginx.bak ]; then cp /tmp/$APP-app.nginx.bak "$snippet"; else rm -f "$snippet"; fi
        echo "  The new nginx config has an error: the old one is kept."
        nginx -t || true
    fi
fi

if ! cmp -s "deploy/$APP.service" "/etc/systemd/system/$APP.service"; then
    cp "deploy/$APP.service" "/etc/systemd/system/$APP.service"
    systemctl daemon-reload
    systemctl enable "$APP" >/dev/null 2>&1 || true
fi

echo "Restarting the site..."
systemctl restart "$APP"
for _ in $(seq 1 15); do
    sleep 1
    if curl -fsS -o /dev/null "https://$DOMAIN/api/auth/session/"; then
        echo "The site answers: https://$DOMAIN"
        exit 0
    fi
done
echo "The site does not answer after the restart. Last lines of the log:"
journalctl -u "$APP" -n 40 --no-pager
echo "Database backup before the update: $backup"
exit 1
REMOTE_SCRIPT

step "Done"
