@echo off
chcp 65001 >nul
cd /d "%~dp0"
echo Створення адміністратора (спершу запустіть start.bat).
docker compose -f deploy\local\docker-compose.yml exec backend python create_admin.py
pause
