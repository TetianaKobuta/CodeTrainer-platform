@echo off
chcp 65001 >nul
cd /d "%~dp0"
set COMPOSE=docker compose -f deploy\local\docker-compose.yml

echo Перевіряю, чи запущено Docker Desktop...
docker info >nul 2>&1
if errorlevel 1 (
  echo.
  echo [!] Docker Desktop не запущено. Відкрийте Docker Desktop, зачекайте,
  echo     поки внизу зліва з'явиться "Engine running", і запустіть start.bat знову.
  pause
  exit /b 1
)

echo Завантажую образи для пісочниці (перший раз це кілька хвилин)...
docker pull -q python:3.12-alpine
docker pull -q node:22-alpine

echo Збираю і запускаю сайт (перший раз 5-10 хвилин)...
%COMPOSE% up -d --build
if errorlevel 1 (
  echo.
  echo [!] Не вдалося запустити. Зробіть знімок екрана цього вікна.
  pause
  exit /b 1
)

echo Чекаю на публічне посилання...
powershell -NoProfile -ExecutionPolicy Bypass -File deploy\local\get-link.ps1
echo.
echo Сайт працює, поки увімкнено ноутбук і Docker Desktop.
echo Щоб зупинити - запустіть stop.bat
pause
