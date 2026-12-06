# CodeTrainer

CodeTrainer - вебплатформа для навчання програмування в школі. Вчитель створює курси
і завдання на Python або JavaScript, учні розв'язують їх у браузері, а рішення
автоматично перевіряються на тестах в ізольованому середовищі (пісочниці).

**Розгортання:** [запустити в GitHub Codespaces](https://codespaces.new/TetianaKobuta/CodeTrainer-platform?quickstart=1)
(сайт стартує автоматично через 5-10 хвилин, адреса з'явиться на вкладці Ports, порт 8080).

## Основні файли

| Файл / папка | Що містить |
|---|---|
| `backend/main.py` | сервер на FastAPI: користувачі, курси, завдання, рішення, журнал, база даних MySQL |
| `backend/code_runner.py` | запуск коду учня в пісочниці (Docker або Judge0) з обмеженням часу і пам'яті |
| `backend/task_tests.py` | розбір тестів завдання і порівняння результату з очікуваним |
| `backend/seed_demo.py` | заповнення бази демонстраційними даними |
| `backend/tests/` | тести серверної частини (pytest) |
| `frontend/myapp/src/pages/` | сторінки інтерфейсу на React: вхід, курси, розв'язання завдань, журнал, статистика |
| `frontend/myapp/src/services/api.js` | запити до сервера |
| `deploy/local/docker-compose.yml` | запуск усієї платформи в Docker |
| `deploy/terraform/` | розгортання на віртуальній машині Azure |
| `start.bat`, `stop.bat` | запуск і зупинка платформи на Windows |

## Запуск локально

Потрібен [Docker Desktop](https://www.docker.com/products/docker-desktop/).

1. Запустити Docker Desktop.
2. Запустити `start.bat` (або `docker compose -f deploy/local/docker-compose.yml up -d --build`).
3. Відкрити http://localhost:8080
4. Створити адміністратора: `create_admin.bat`; демонстраційні дані: `demo_data.bat`.

Без Docker (потрібні Python, Node.js і MySQL з базою `codetrainer`).
У `backend` скопіювати `.env.example` у `.env` і вказати `CODE_RUNNER=local`, потім:

```bash
cd backend
pip install -r requirements.txt
uvicorn main:app --reload
```

```bash
cd frontend/myapp
npm install
npm start
```

Сайт відкриється на http://localhost:3000
