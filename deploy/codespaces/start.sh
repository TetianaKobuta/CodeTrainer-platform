#!/usr/bin/env bash
# Запуск CodeTrainer у GitHub Codespaces (виконується автоматично після старту).
cd "$(dirname "$0")/../.."
LOG=/tmp/codetrainer-start.log
exec > >(tee "$LOG") 2>&1

echo "Чекаю на Docker..."
for i in $(seq 1 60); do docker info >/dev/null 2>&1 && break; sleep 2; done

echo "Завантажую образи для пісочниці..."
docker pull -q python:3.12-alpine
docker pull -q node:22-alpine

echo "Збираю і запускаю сайт (перший раз 5-10 хвилин)..."
docker compose -f deploy/local/docker-compose.yml up -d --build

# Посилання Codespaces робимо публічним, щоб сайт відкривався без входу в GitHub
if [ -n "$CODESPACE_NAME" ]; then
  gh codespace ports visibility 8080:public -c "$CODESPACE_NAME" >/dev/null 2>&1 || true
  echo
  echo "Посилання Codespaces: https://${CODESPACE_NAME}-8080.${GITHUB_CODESPACES_PORT_FORWARDING_DOMAIN:-app.github.dev}"
fi

echo "Шукаю посилання Cloudflare..."
for i in $(seq 1 60); do
  URL=$(docker compose -f deploy/local/docker-compose.yml logs tunnel 2>/dev/null \
        | grep -oE 'https://[a-z0-9-]+\.trycloudflare\.com' | grep -v '//api\.' | tail -1)
  [ -n "$URL" ] && break; sleep 2
done
[ -n "$URL" ] && echo "Посилання Cloudflare: $URL" && echo "$URL" > link.txt
echo
echo "Готово. Через хвилину посилання запрацюють."
echo "Адміністратор: docker compose -f deploy/local/docker-compose.yml exec backend python create_admin.py"
echo "Демо-дані:     docker compose -f deploy/local/docker-compose.yml exec backend python seed_demo.py --yes"
