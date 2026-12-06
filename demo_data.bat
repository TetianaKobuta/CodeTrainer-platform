@echo off
chcp 65001 >nul
cd /d "%~dp0"
echo УВАГА: усі дані на сайті буде видалено і замінено демонстраційними
echo (вчителі, учні, курси, завдання). Спершу запустіть start.bat.
set /p ANSWER=Продовжити? Введіть y і натисніть Enter: 
if /i not "%ANSWER%"=="y" (
  echo Скасовано.
  pause
  exit /b 0
)
docker compose -f deploy\local\docker-compose.yml exec backend python seed_demo.py --yes
pause
