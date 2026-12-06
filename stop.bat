@echo off
chcp 65001 >nul
cd /d "%~dp0"
docker compose -f deploy\local\docker-compose.yml down
echo Сайт зупинено. Дані (користувачі, курси) збережено.
pause
