#!/usr/bin/env bash
# Install or update Krikbuzz Live on an Ubuntu server. Safe to run again.
#
#   bash deploy/setup.sh                    uses https://<public-ip>.sslip.io
#   bash deploy/setup.sh match.example.com  uses your own domain
#
# To update after new commits: git pull && bash deploy/setup.sh
set -euo pipefail
cd "$(dirname "$0")/.."
ENV_FILE=.env.production

# A 1 GB server needs swap to build the web app.
if [ "$(awk '/MemTotal/ {print $2}' /proc/meminfo)" -lt 2000000 ] && [ ! -f /swapfile ]; then
  echo "==> Small server: adding 2 GB of swap"
  sudo fallocate -l 2G /swapfile
  sudo chmod 600 /swapfile
  sudo mkswap /swapfile >/dev/null
  sudo swapon /swapfile
  echo '/swapfile none swap sw 0 0' | sudo tee -a /etc/fstab >/dev/null
fi

if ! command -v docker >/dev/null; then
  echo "==> Installing Docker"
  curl -fsSL https://get.docker.com | sudo sh
fi

# Secrets are generated once, on the server, and never leave it.
if [ ! -f "$ENV_FILE" ]; then
  echo "==> Creating $ENV_FILE"
  if [ -n "${1:-}" ]; then
    domain=$1
  else
    ip=$(curl -4 -fsS https://checkip.amazonaws.com)
    domain="${ip//./-}.sslip.io"
  fi
  (
    umask 077
    cat > "$ENV_FILE" <<ENV
DOMAIN=$domain
POSTGRES_PASSWORD=$(openssl rand -hex 24)
JWT_SECRET=$(openssl rand -hex 32)
# Optional. Edit, then run: bash deploy/setup.sh.
LLM_API_KEY=
LLM_FALLBACK_API_KEY=
VAPID_PUBLIC_KEY=
VAPID_PRIVATE_KEY=
ENV
  )
elif [ -n "${1:-}" ]; then
  sed -i "s/^DOMAIN=.*/DOMAIN=$1/" "$ENV_FILE"
fi

# SKIP_BUILD=1 uses an image that was already loaded with `docker load`.
build=--build
[ "${SKIP_BUILD:-}" = 1 ] && build=--no-build
echo "==> Starting ($build)"
sudo docker compose --env-file "$ENV_FILE" -f docker-compose.prod.yml up -d "$build" --wait

# Caddy reads its config only when it starts.
sudo docker compose --env-file "$ENV_FILE" -f docker-compose.prod.yml restart caddy

chmod +x deploy/backup.sh
echo "15 21 * * * root $PWD/deploy/backup.sh" | sudo tee /etc/cron.d/krikbuzz-backup >/dev/null

echo
echo "Ready: https://$(grep '^DOMAIN=' "$ENV_FILE" | cut -d= -f2)"
echo "The HTTPS certificate can take a minute on the first run."
