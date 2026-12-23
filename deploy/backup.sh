#!/usr/bin/env bash
# Daily database backup (installed by setup.sh as a cron job). Keeps the last 3.
#
# Restore into an empty database:
#   gunzip -c backups/<file>.sql.gz | sudo docker exec -i krikbuzz-postgres-1 psql -U krikbuzz
set -euo pipefail
umask 077
cd "$(dirname "$0")/.."
mkdir -p backups
file="backups/krikbuzz-$(date +%F).sql.gz"
docker exec krikbuzz-postgres-1 pg_dump -U krikbuzz krikbuzz | gzip > "$file.tmp"
mv "$file.tmp" "$file"
ls -1t backups/*.sql.gz | tail -n +4 | xargs -r rm --
