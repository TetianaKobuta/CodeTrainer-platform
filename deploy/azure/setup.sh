#!/usr/bin/env bash
# =====================================================================
#  Налаштування сервера CodeTrainer на віртуальній машині Azure (Ubuntu 24.04)
#
#  Запуск (з кореня репозиторію):
#      bash deploy/azure/setup.sh
#
#  Скрипт встановлює все потрібне і налаштовує:
#    - MySQL (база codetrainer і окремий користувач з випадковим паролем)
#    - Docker (пісочниця для коду учнів)
#    - бекенд FastAPI як службу systemd (запускається сам після перезавантаження)
#    - збирає фронтенд React
#    - Caddy: сайт на https://<адреса> з безкоштовним сертифікатом Let's Encrypt
#
#  Скрипт можна запускати повторно: вже створене (база, паролі, .env) не перезаписується.
# =====================================================================
set -euo pipefail

REPO_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
BACKEND="$REPO_DIR/backend"
FRONTEND="$REPO_DIR/frontend/myapp"
WEB_ROOT="/var/www/codetrainer"
APP_USER="$(whoami)"
SETTINGS="$REPO_DIR/deploy/azure/server.conf"

step() { echo; echo "==================== $* ===================="; }

if [ "$APP_USER" = "root" ]; then
    echo "Запустіть скрипт від звичайного користувача (не через sudo): bash deploy/azure/setup.sh"
    exit 1
fi

# ---------- 1. Адреса сайту ----------
if [ -f "$SETTINGS" ]; then
    # shellcheck disable=SC1090
    source "$SETTINGS"
fi
if [ -z "${DOMAIN:-}" ]; then
    echo "Введіть DNS-адресу віртуальної машини з порталу Azure"
    echo "(наприклад codetrainer-demo.polandcentral.cloudapp.azure.com):"
    read -r DOMAIN
    DOMAIN="$(echo "$DOMAIN" | tr -d '[:space:]' | sed -e 's#^https\?://##' -e 's#/.*$##')"
    if [ -z "$DOMAIN" ]; then echo "Адресу не введено"; exit 1; fi
    echo "DOMAIN=$DOMAIN" > "$SETTINGS"
fi
echo "Адреса сайту: https://$DOMAIN"

# ---------- 2. Пакети ----------
step "Встановлення програм (кілька хвилин)"
sudo apt-get update -y
sudo DEBIAN_FRONTEND=noninteractive apt-get install -y \
    git curl ca-certificates gnupg debian-keyring debian-archive-keyring apt-transport-https \
    python3 python3-venv python3-pip mysql-server docker.io openssl

# Node.js 22 (у стандартних пакетах Ubuntu старіша версія, а React Router 7 потребує 20+)
if ! node --version 2>/dev/null | grep -qE '^v(2[2-9]|[3-9][0-9])'; then
    curl -fsSL https://deb.nodesource.com/setup_22.x | sudo -E bash -
    sudo apt-get install -y nodejs
fi

if ! command -v caddy >/dev/null 2>&1; then
    curl -1sLf 'https://dl.cloudsmith.io/public/caddy/stable/gpg.key' \
        | sudo gpg --dearmor --yes -o /usr/share/keyrings/caddy-stable-archive-keyring.gpg
    curl -1sLf 'https://dl.cloudsmith.io/public/caddy/stable/debian.deb.txt' \
        | sudo tee /etc/apt/sources.list.d/caddy-stable.list >/dev/null
    sudo chmod o+r /usr/share/keyrings/caddy-stable-archive-keyring.gpg /etc/apt/sources.list.d/caddy-stable.list
    sudo apt-get update -y
    sudo apt-get install -y caddy
fi

# ---------- 3. Файл підкачки (щоб вистачило пам'яті на збірку фронтенду) ----------
if ! swapon --show | grep -q /swapfile; then
    step "Створення файлу підкачки 2 ГБ"
    sudo fallocate -l 2G /swapfile
    sudo chmod 600 /swapfile
    sudo mkswap /swapfile
    sudo swapon /swapfile
    grep -q '^/swapfile' /etc/fstab || echo '/swapfile none swap sw 0 0' | sudo tee -a /etc/fstab >/dev/null
fi

# ---------- 4. Docker ----------
step "Налаштування Docker (пісочниця)"
sudo systemctl enable --now docker
sudo usermod -aG docker "$APP_USER"
sudo docker pull python:3.12-alpine
sudo docker pull node:22-alpine

# ---------- 5. MySQL ----------
step "Налаштування бази даних MySQL"
sudo systemctl enable --now mysql
ENV_FILE="$BACKEND/.env"
if [ -f "$ENV_FILE" ] && grep -q '^DB_PASSWORD=' "$ENV_FILE"; then
    DB_PASSWORD="$(grep '^DB_PASSWORD=' "$ENV_FILE" | cut -d= -f2-)"
    echo "Файл backend/.env вже є, використовую збережений пароль бази."
else
    DB_PASSWORD="$(openssl rand -hex 16)"
fi
sudo mysql <<SQL
CREATE DATABASE IF NOT EXISTS codetrainer CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;
CREATE USER IF NOT EXISTS 'codetrainer'@'localhost' IDENTIFIED BY '$DB_PASSWORD';
ALTER USER 'codetrainer'@'localhost' IDENTIFIED BY '$DB_PASSWORD';
GRANT ALL PRIVILEGES ON codetrainer.* TO 'codetrainer'@'localhost';
FLUSH PRIVILEGES;
SQL

# ---------- 6. Файл налаштувань бекенду ----------
if [ ! -f "$ENV_FILE" ]; then
    step "Створення backend/.env"
    cat > "$ENV_FILE" <<ENV
# Створено скриптом deploy/azure/setup.sh
CODE_RUNNER=docker
CODE_TIME_LIMIT=3
CODE_MEMORY_LIMIT_MB=128

DB_HOST=localhost
DB_PORT=3306
DB_USER=codetrainer
DB_PASSWORD=$DB_PASSWORD
DB_NAME=codetrainer

FRONTEND_URL=https://$DOMAIN

# Пошта для скидання пароля (заповніть і перезапустіть: sudo systemctl restart codetrainer)
# SMTP_HOST=smtp.gmail.com
# SMTP_PORT=587
# SMTP_USER=ваша.пошта@gmail.com
# SMTP_PASSWORD=пароль_застосунку_16_символів
# SMTP_TLS=starttls
ENV
    chmod 600 "$ENV_FILE"
fi

# ---------- 7. Бекенд ----------
step "Встановлення бібліотек Python"
cd "$BACKEND"
[ -d venv ] || python3 -m venv venv
venv/bin/pip install --upgrade pip -q
venv/bin/pip install -r requirements.txt -q

step "Служба codetrainer (бекенд)"
sudo tee /etc/systemd/system/codetrainer.service >/dev/null <<UNIT
[Unit]
Description=CodeTrainer backend (FastAPI)
After=network.target mysql.service docker.service
Requires=mysql.service docker.service

[Service]
User=$APP_USER
SupplementaryGroups=docker
WorkingDirectory=$BACKEND
ExecStart=$BACKEND/venv/bin/uvicorn main:app --host 127.0.0.1 --port 8000
Restart=always
RestartSec=3

[Install]
WantedBy=multi-user.target
UNIT
sudo systemctl daemon-reload
sudo systemctl enable codetrainer
sudo systemctl restart codetrainer

# ---------- 8. Фронтенд ----------
step "Збирання фронтенду (3-5 хвилин)"
cd "$FRONTEND"
npm ci --no-audit --no-fund
REACT_APP_API_URL="https://$DOMAIN" npm run build
sudo mkdir -p "$WEB_ROOT"
sudo rm -rf "${WEB_ROOT:?}"/*
sudo cp -r build/* "$WEB_ROOT"/

# ---------- 9. Caddy (HTTPS) ----------
step "Налаштування HTTPS (Caddy)"
sudo tee /etc/caddy/Caddyfile >/dev/null <<CADDY
$DOMAIN {
    encode gzip

    # запити до API передаються бекенду
    handle /api/* {
        reverse_proxy 127.0.0.1:8000
    }

    # усе інше - сайт React; невідомі адреси віддають index.html (маршрути React Router)
    handle {
        root * $WEB_ROOT
        try_files {path} /index.html
        file_server
    }
}
CADDY
sudo systemctl enable caddy
sudo systemctl restart caddy

# ---------- 10. Перевірка ----------
step "Перевірка"
for i in $(seq 1 30); do
    if curl -s -o /dev/null http://127.0.0.1:8000/api/dashboard; then break; fi
    sleep 2
done
if curl -s http://127.0.0.1:8000/api/dashboard | grep -q active; then
    echo "Бекенд працює."
else
    echo "Бекенд не відповідає. Подивіться журнал: sudo journalctl -u codetrainer -n 50"
fi

echo
echo "Готово! Сайт: https://$DOMAIN"
echo "(сертифікат HTTPS з'являється протягом 1-2 хвилин після першого запуску)"
echo
echo "Далі:"
echo "  створити адміністратора:   cd backend && venv/bin/python create_admin.py"
echo "  або заповнити демо-даними: cd backend && venv/bin/python seed_demo.py"
echo "  оновити сайт після змін:   bash deploy/azure/update.sh"
