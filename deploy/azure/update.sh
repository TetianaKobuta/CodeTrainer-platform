#!/usr/bin/env bash
# Оновлення CodeTrainer на сервері після нових змін на GitHub:
#     bash deploy/azure/update.sh
set -euo pipefail

REPO_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
SETTINGS="$REPO_DIR/deploy/azure/server.conf"
WEB_ROOT="/var/www/codetrainer"

if [ ! -f "$SETTINGS" ]; then
    echo "Спочатку запустіть bash deploy/azure/setup.sh"
    exit 1
fi
# shellcheck disable=SC1090
source "$SETTINGS"

cd "$REPO_DIR"
echo "== Завантаження змін з GitHub"
git pull --ff-only

echo "== Бекенд"
cd "$REPO_DIR/backend"
venv/bin/pip install -r requirements.txt -q
sudo systemctl restart codetrainer

echo "== Фронтенд"
cd "$REPO_DIR/frontend/myapp"
npm ci --no-audit --no-fund
REACT_APP_API_URL="https://$DOMAIN" npm run build
sudo rm -rf "${WEB_ROOT:?}"/*
sudo cp -r build/* "$WEB_ROOT"/

echo
echo "Оновлено: https://$DOMAIN"
