#!/bin/sh
# Creates the server .env with random passwords and keys (generated here, never printed).
# An existing .env is not overwritten. Run as root on the server:
#
#   sh /srv/sitekit/deploy/make-env.sh example.com
#
# Then fill in the email settings (EMAIL_HOST_PASSWORD…) and check SITE_NAME / languages.
set -eu
DOMAIN="${1:?Usage: make-env.sh <domain>, for example make-env.sh example.com}"
APP_DIR="${APP_DIR:-/srv/sitekit}"
APP_USER="${APP_USER:-sitekit}"
ENV="$APP_DIR/.env"
if [ -e "$ENV" ]; then
    echo "$ENV already exists, not touching it."
    exit 1
fi
rand() { python3 -c "import secrets; print(secrets.token_urlsafe($1))"; }

umask 077
cat > "$ENV" <<CONF
DJANGO_SECRET_KEY=$(rand 64)
DJANGO_DEBUG=
DJANGO_ALLOWED_HOSTS=$DOMAIN,www.$DOMAIN
DJANGO_CSRF_TRUSTED_ORIGINS=https://$DOMAIN
DJANGO_TIME_ZONE=UTC
DJANGO_ADMIN_PATH=backstage-$(python3 -c "import secrets; print(secrets.token_hex(4))")
DJANGO_ADMIN_LANGUAGE=
DJANGO_NUM_PROXIES=1
DJANGO_SSL_REDIRECT=1
DJANGO_HSTS_SECONDS=2592000

SITE_NAME=Site Kit
SITE_DEFAULT_LANGUAGE=en
SITE_CURRENCY=USD
SITE_PUBLIC_PAGES=shop,contact
SITE_URL=https://$DOMAIN

# Email (any SMTP). Without EMAIL_HOST, password reset emails are not sent.
DJANGO_FROM_EMAIL=Site <noreply@$DOMAIN>
EMAIL_HOST=
EMAIL_PORT=587
EMAIL_HOST_USER=
EMAIL_HOST_PASSWORD=
EMAIL_USE_TLS=1

POSTGRES_DB=sitekit
POSTGRES_USER=sitekit
POSTGRES_PASSWORD=$(rand 32)
POSTGRES_HOST=127.0.0.1
POSTGRES_PORT=5432

S3_ACCESS_KEY=sitekit
S3_SECRET_KEY=$(rand 32)
S3_ENDPOINT_URL=https://files.$DOMAIN
S3_PUBLIC_URL=https://files.$DOMAIN
S3_PUBLIC_BUCKET=sitekit-public
S3_PRIVATE_BUCKET=sitekit-private
S3_REGION=us-east-1
MINIO_PORT=9000
MINIO_CONSOLE_PORT=9001

DEEPL_API_KEY=
GOOGLE_SITE_VERIFICATION=
CONF
chown "$APP_USER:$APP_USER" "$ENV"
chmod 600 "$ENV"
echo "Done: $ENV is created. Admin address:"
grep '^DJANGO_ADMIN_PATH=' "$ENV"
