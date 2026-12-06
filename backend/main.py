from fastapi import FastAPI, HTTPException, Form, Body
from fastapi.middleware.cors import CORSMiddleware
from pydantic import BaseModel
import mysql.connector
import uvicorn
from typing import Optional, Any, List
import re
import os
import json
import shlex
import sys

from code_runner import run_code, build_function_test, warm_up, MAX_CODE_LENGTH
import hashlib
import secrets
from datetime import datetime, timedelta

from mailer import send_email, reset_email
from task_tests import (parse_tests, parse_params, build_header, tests_to_json,
                        outputs_match, command_line, TestsFormatError)

# bcrypt + passlib
from passlib.context import CryptContext
import bcrypt
from contextlib import asynccontextmanager


@asynccontextmanager
async def lifespan(app):
    # під час старту сервера: міграції БД і підготовка пісочниці
    run_migrations()
    yield


app = FastAPI(lifespan=lifespan)

# CORS
app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)

# БД
# Налаштування беруться з backend/.env (на сервері) або змінних середовища;
# якщо їх немає - локальні значення за замовчуванням.
db_config = {
    "host": os.getenv("DB_HOST", "localhost"),
    "port": int(os.getenv("DB_PORT", "3306")),
    "user": os.getenv("DB_USER", "root"),
    "password": os.getenv("DB_PASSWORD", ""),
    "database": os.getenv("DB_NAME", "codetrainer"),
}

# Пул з'єднань: не відкриваємо нове з'єднання з MySQL на кожен запит.
# db.close() повертає з'єднання в пул. DB_POOL_SIZE=0 вимикає пул (так працюють тести).
import mysql.connector.pooling
import threading
from concurrent.futures import ThreadPoolExecutor

# скільки тестів одного рішення запускати одночасно
TEST_WORKERS = int(os.getenv("TEST_WORKERS", "4"))

_pool = None
_pool_lock = threading.Lock()

def get_db():
    global _pool
    size = int(os.getenv("DB_POOL_SIZE", "10"))
    if size <= 0:
        return mysql.connector.connect(**db_config)
    with _pool_lock:
        if _pool is None:
            _pool = mysql.connector.pooling.MySQLConnectionPool(
                pool_name="codetrainer", pool_size=size, pool_reset_session=True, **db_config)
    try:
        return _pool.get_connection()
    except mysql.connector.errors.PoolError:
        # усі з'єднання пулу зайняті - відкриваємо тимчасове
        return mysql.connector.connect(**db_config)

# CONTEXT FOR HASHING
pwd_context = CryptContext(
    schemes=["bcrypt"],
    bcrypt__ident="2b",
    deprecated="auto"
)

# ----------------- МОДЕЛІ ДАНИХ -----------------
class UserRegister(BaseModel):
    nickname: str
    password: str
    email: Optional[str] = ""
    role: Optional[str] = "student"

class UserLogin(BaseModel):
    nickname: str
    password: str

class ForgotPasswordRequest(BaseModel):
    email: str

class CompleteResetRequest(BaseModel):
    token: str
    new_password: str

class TaskRequest(BaseModel):
    course_id: int
    title: str
    topic: Optional[str] = "Загальне"
    description: str
    # Параметри завдання [{"name": "a", "type": "int"}, ...] і тести
    # [{"args": ["2", "4"], "expected": "8"}, ...] (див. task_tests.py)
    params: Optional[Any] = None
    tests: Optional[Any] = None
    # Старі поля (завдання, створені до появи тестів); для нових завдань не потрібні
    expected_output: Optional[str] = ""
    input_data: Optional[str] = ""
    language: Optional[str] = "python"
    is_private: bool = False
    access_code: Optional[str] = ""
    task_type: Optional[str] = "argv"
    function_name: Optional[str] = ""
    has_deadline: bool = False
    deadline: Optional[str] = None
    max_score: int = 10          # максимальна оцінка за завдання

class GroupsRequest(BaseModel):
    nickname: str
    groups: List[str]

class CourseRequest(BaseModel):
    name: str
    description: Optional[str] = ""
    group_code: Optional[str] = ""
    join_code: Optional[str] = ""
    teacher_nickname: Optional[str] = ""   # власник курсу (вчитель, який його створив)

class SubmissionRequest(BaseModel):
    task_id: int
    student_nickname: str
    code: str
    # Не використовується: сервер сам перевіряє код на тестах,
    # щоб учень не міг підробити результат запитом із is_correct=1.
    is_correct: Optional[int] = None

class GroupCreate(BaseModel):
    name: str

class JoinRequest(BaseModel):
    code: str
    nickname: str

class StatusUpdate(BaseModel):
    status: str                  # 'returned' | 'closed'

class CommentCreate(BaseModel):
    author_nickname: str
    author_role: str             # 'student' | 'teacher'
    text: str

class ApproveData(BaseModel):
    # Необов'язкове: для вчителів клас не потрібен
    group_name: Optional[str] = None

# ----------------- ДОПОМІЖНІ ФУНКЦІЇ -----------------
def super_clean(text):
    if text is None: return ""
    text = str(text).strip()
    try:
        f_val = float(text)
        if f_val == int(f_val):
            text = str(int(f_val))
        else:
            text = str(f_val)
    except (ValueError, TypeError):
        pass
    return re.sub(r'[^a-zA-Z0-9.\u0400-\u04FF]', '', text)

def split_codes(value):
    """'7-А, 8-В' -> ['7-А', '8-В']"""
    return [g.strip() for g in (value or "").split(",") if g.strip()]

def course_allows_group(course, group_name):
    """Курс без обраних класів доступний усім; інакше - лише учням цих класів."""
    groups = split_codes(course.get("group_code"))
    return not groups or (group_name or "").strip() in groups

# ----------------- АВТОМАТИЧНА МІГРАЦІЯ БД -----------------
def ensure_column(cursor, table, column, ddl):
    """Додає колонку, якщо її немає. Повертає True, якщо колонку щойно створено."""
    cursor.execute(f"SHOW COLUMNS FROM `{table}` LIKE %s", (column,))
    if cursor.fetchone() is None:
        cursor.execute(f"ALTER TABLE `{table}` ADD COLUMN {column} {ddl}")
        print(f"MIGRATION: додано {table}.{column}")
        return True
    return False

def _migration_step(name, fn):
    """Кожен крок міграції виконується окремо: збій одного не блокує решту."""
    db = None
    cursor = None
    try:
        db = get_db()
        cursor = db.cursor(buffered=True)
        fn(cursor)
        db.commit()
        print(f"MIGRATION OK: {name}")
    except Exception as e:
        print(f"MIGRATION ERROR [{name}]: {e}")
    finally:
        if cursor: cursor.close()
        if db: db.close()


def _add_score_column(cursor):
    added = ensure_column(cursor, "submissions", "score", "INT NOT NULL DEFAULT 0")
    # для старих правильних рішень одразу виставляємо максимальну оцінку
    if added:
        cursor.execute("""
            UPDATE submissions s JOIN tasks t ON t.id = s.task_id
            SET s.score = t.max_score WHERE s.is_correct = 1
        """)


def _create_enrollments_table(cursor):
    cursor.execute("""
        CREATE TABLE IF NOT EXISTS course_enrollments (
            id INT AUTO_INCREMENT PRIMARY KEY,
            course_id INT NOT NULL,
            student_nickname VARCHAR(100) NOT NULL,
            joined_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
            UNIQUE KEY uq_course_student (course_id, student_nickname)
        ) DEFAULT CHARSET=utf8mb4
    """)


def _create_password_resets_table(cursor):
    # одноразові посилання для скидання пароля; зберігаємо лише SHA-256 токена
    cursor.execute("""
        CREATE TABLE IF NOT EXISTS password_resets (
            id INT AUTO_INCREMENT PRIMARY KEY,
            user_id INT NOT NULL,
            token_hash CHAR(64) NOT NULL,
            requested_at DATETIME NOT NULL,
            expires_at DATETIME NOT NULL,
            used TINYINT NOT NULL DEFAULT 0,
            INDEX idx_token (token_hash),
            INDEX idx_user (user_id)
        ) DEFAULT CHARSET=utf8mb4
    """)


def _create_comments_table(cursor):
    cursor.execute("""
        CREATE TABLE IF NOT EXISTS submission_comments (
            id INT AUTO_INCREMENT PRIMARY KEY,
            submission_id INT NOT NULL,
            author_nickname VARCHAR(100) NOT NULL,
            author_role VARCHAR(20) NOT NULL,
            text TEXT NOT NULL,
            created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
            INDEX idx_submission (submission_id)
        ) DEFAULT CHARSET=utf8mb4
    """)


def _create_base_tables(cursor):
    # Основні таблиці. На існуючій базі (локальній) нічого не змінюється - IF NOT EXISTS,
    # а на чистому сервері (Azure) створюється вся структура.
    statements = [
        """CREATE TABLE IF NOT EXISTS users (
            id INT AUTO_INCREMENT PRIMARY KEY,
            nickname VARCHAR(100) NOT NULL UNIQUE,
            password VARCHAR(255) NOT NULL,
            role VARCHAR(20) NOT NULL DEFAULT 'student',
            email VARCHAR(255) NULL,
            is_approved TINYINT NOT NULL DEFAULT 0,
            group_name VARCHAR(255) NULL
        ) DEFAULT CHARSET=utf8mb4""",
        """CREATE TABLE IF NOT EXISTS `groups` (
            id INT AUTO_INCREMENT PRIMARY KEY,
            name VARCHAR(100) NOT NULL UNIQUE
        ) DEFAULT CHARSET=utf8mb4""",
        """CREATE TABLE IF NOT EXISTS student_groups (
            id INT AUTO_INCREMENT PRIMARY KEY,
            nickname VARCHAR(100) NOT NULL,
            group_code VARCHAR(100) NOT NULL
        ) DEFAULT CHARSET=utf8mb4""",
        """CREATE TABLE IF NOT EXISTS courses (
            id INT AUTO_INCREMENT PRIMARY KEY,
            name VARCHAR(255) NOT NULL,
            description TEXT NULL,
            group_code VARCHAR(255) NULL,
            join_code VARCHAR(100) NULL
        ) DEFAULT CHARSET=utf8mb4""",
        """CREATE TABLE IF NOT EXISTS tasks (
            id INT AUTO_INCREMENT PRIMARY KEY,
            course_id INT NULL,
            title VARCHAR(255) NOT NULL,
            topic VARCHAR(255) NULL,
            description TEXT NULL,
            expected_output TEXT NULL,
            input_data TEXT NULL,
            language VARCHAR(20) NOT NULL DEFAULT 'python',
            is_private TINYINT NOT NULL DEFAULT 0,
            access_code VARCHAR(100) NULL,
            task_type VARCHAR(20) NULL,
            function_name VARCHAR(100) NULL,
            has_deadline TINYINT NOT NULL DEFAULT 0,
            deadline DATETIME NULL,
            INDEX idx_course (course_id)
        ) DEFAULT CHARSET=utf8mb4""",
        """CREATE TABLE IF NOT EXISTS submissions (
            id INT AUTO_INCREMENT PRIMARY KEY,
            task_id INT NOT NULL,
            student_nickname VARCHAR(100) NOT NULL,
            code MEDIUMTEXT NULL,
            is_correct TINYINT NOT NULL DEFAULT 0,
            created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
            INDEX idx_task (task_id),
            INDEX idx_student (student_nickname)
        ) DEFAULT CHARSET=utf8mb4""",
    ]
    for sql in statements:
        cursor.execute(sql)


def run_migrations():
    _migration_step("base tables", _create_base_tables)
    _migration_step("courses.teacher_nickname",
                    lambda c: ensure_column(c, "courses", "teacher_nickname", "VARCHAR(100) NULL"))
    _migration_step("tasks.max_score",
                    lambda c: ensure_column(c, "tasks", "max_score", "INT NOT NULL DEFAULT 10"))
    _migration_step("submissions.score", _add_score_column)
    _migration_step("submissions.status",
                    lambda c: ensure_column(c, "submissions", "status", "VARCHAR(20) NOT NULL DEFAULT 'submitted'"))
    _migration_step("submissions.max_score_override",
                    lambda c: ensure_column(c, "submissions", "max_score_override", "INT NULL"))
    _migration_step("tasks.tests",
                    lambda c: ensure_column(c, "tasks", "tests", "TEXT NULL"))
    _migration_step("tasks.params",
                    lambda c: ensure_column(c, "tasks", "params", "TEXT NULL"))
    warm_up()
    _migration_step("course_enrollments table", _create_enrollments_table)
    _migration_step("submission_comments table", _create_comments_table)
    _migration_step("password_resets table", _create_password_resets_table)

# ----------------- REGISTER -----------------
@app.post("/api/register")
def register_user(user: UserRegister):
    db = None
    try:
        db = get_db()
        cursor = db.cursor()

        # Через форму реєстрації можна стати лише учнем або вчителем.
        # Адміністратора створює скрипт create_admin.py на сервері.
        if user.role not in ("student", "teacher"):
            raise HTTPException(status_code=400, detail="Можна зареєструватися лише як учень або вчитель")

        # Перевірка унікальності нікнейму
        cursor.execute("SELECT * FROM users WHERE nickname = %s", (user.nickname,))
        if cursor.fetchone():
            raise HTTPException(status_code=400, detail="Нік зайнятий")

        password_bytes = user.password.encode('utf-8')
        salt = bcrypt.gensalt(rounds=12, prefix=b"2b")
        hashed_password = bcrypt.hashpw(password_bytes, salt).decode('utf-8')

        # Перевірка та очищення пошти, щоб вона не зберігалась порожньою
        clean_email = user.email.strip() if user.email else ""
        if not clean_email:
            user_email = f"{user.nickname}_{user.role}@codetrainer.local"
        else:
            user_email = clean_email

        # новий обліковий запис чекає на підтвердження адміністратором
        initial_approved = 0

        cursor.execute(
            "INSERT INTO users (nickname, password, role, email, is_approved) VALUES (%s, %s, %s, %s, %s)",
            (user.nickname, hashed_password, user.role, user_email, initial_approved)
        )
        db.commit()
        return {"status": "success"}
    except HTTPException as e: raise e
    except Exception as e:
        print("REGISTER ERROR:", e)
        raise HTTPException(status_code=500, detail=f"Помилка сервера: {str(e)}")
    finally:
        if db: db.close()

# ----------------- LOGIN -----------------
@app.post("/api/login")
def login_user(user: UserLogin):
    db = None
    try:
        db = get_db()
        cursor = db.cursor(dictionary=True)
        cursor.execute("SELECT * FROM users WHERE nickname = %s", (user.nickname,))
        db_user = cursor.fetchone()

        if not db_user:
            raise HTTPException(status_code=401, detail="Невірний нікнейм або пароль")

        stored_password = db_user["password"]
        is_password_correct = False

        # Перевірка пароля чистим bcrypt
        try:
            if bcrypt.checkpw(user.password.encode('utf-8'), stored_password.encode('utf-8')):
                is_password_correct = True
        except Exception as e:
            if user.password == stored_password:
                is_password_correct = True
                password_bytes = user.password.encode('utf-8')
                salt = bcrypt.gensalt(rounds=12, prefix=b"2b")
                new_hash = bcrypt.hashpw(password_bytes, salt).decode('utf-8')
                cursor.execute("UPDATE users SET password = %s WHERE id = %s", (new_hash, db_user["id"]))
                db.commit()

        if not is_password_correct:
            raise HTTPException(status_code=401, detail="Невірний нікнейм або пароль")

        # Повертаємо також group_name, щоб фронтенд міг зберегти його при логіні
        return {
            "status": "success",
            "role": db_user.get("role", "student"),
            "nickname": db_user["nickname"],
            "group_name": db_user.get("group_name") or "Не визначено"
        }
    except HTTPException as e: raise e
    except Exception as e:
        print("LOGIN ERROR:", e)
        raise HTTPException(status_code=500, detail="Помилка сервера")
    finally:
        if db: db.close()

# ----------------- АДМІН ПАНЕЛЬ ЕНДПОІНТИ -----------------

# 1. Отримання ВСІХ користувачів для модерації
# ----------------- СКИДАННЯ ПАРОЛЯ -----------------
RESET_MINUTES = int(os.getenv("PASSWORD_RESET_MINUTES", "30"))   # скільки діє посилання
RESET_COOLDOWN_SECONDS = 60                                       # не частіше одного листа на хвилину
MIN_PASSWORD_LENGTH = 6
FORGOT_MESSAGE = ("Якщо акаунт із цією поштою існує, ми надіслали на неї лист із посиланням "
                  "для скидання пароля. Перевірте також папку «Спам».")


def _token_hash(token):
    return hashlib.sha256(token.encode("utf-8")).hexdigest()


def _as_datetime(value):
    # MySQL повертає datetime, SQLite (у тестах) - рядок
    return value if isinstance(value, datetime) else datetime.fromisoformat(str(value))


@app.post("/api/forgot-password")
def forgot_password(data: ForgotPasswordRequest):
    """
    Надсилає на пошту посилання для скидання пароля.
    Відповідь однакова, чи є така пошта в системі, чи ні: так не можна дізнатися,
    які адреси зареєстровані.
    """
    email = data.email.strip()
    if "@" not in email:
        raise HTTPException(status_code=400, detail="Введіть коректну адресу пошти")
    db = None
    try:
        db = get_db()
        cursor = db.cursor(dictionary=True, buffered=True)
        cursor.execute("SELECT id, nickname, email FROM users WHERE LOWER(email) = LOWER(%s)", (email,))
        users = cursor.fetchall()
        now = datetime.now().replace(microsecond=0)
        for user in users:
            cursor.execute("SELECT MAX(requested_at) AS last FROM password_resets WHERE user_id = %s", (user["id"],))
            last = cursor.fetchone()["last"]
            if last and (now - _as_datetime(last)).total_seconds() < RESET_COOLDOWN_SECONDS:
                continue   # лист щойно надсилали - захист від засипання пошти листами
            token = secrets.token_urlsafe(32)
            cursor.execute(
                "INSERT INTO password_resets (user_id, token_hash, requested_at, expires_at, used) VALUES (%s, %s, %s, %s, 0)",
                (user["id"], _token_hash(token), now.isoformat(sep=" "),
                 (now + timedelta(minutes=RESET_MINUTES)).isoformat(sep=" ")))
            db.commit()
            link = f"{os.getenv('FRONTEND_URL', 'http://localhost:3000').rstrip('/')}/reset-password?token={token}"
            text, html = reset_email(user["nickname"], link, RESET_MINUTES)
            try:
                send_email(user["email"], "CodeTrainer: скидання пароля", text, html)
            except Exception as e:
                print("SEND EMAIL ERROR:", e)
                raise HTTPException(status_code=502, detail="Не вдалося надіслати лист. Спробуйте пізніше.")
        return {"status": "success", "message": FORGOT_MESSAGE}
    finally:
        if db: db.close()


@app.post("/api/complete-reset")
def complete_reset(data: CompleteResetRequest):
    """Встановлює новий пароль за одноразовим токеном із листа."""
    if len(data.new_password) < MIN_PASSWORD_LENGTH:
        raise HTTPException(status_code=400, detail=f"Пароль має містити щонайменше {MIN_PASSWORD_LENGTH} символів")
    db = None
    try:
        db = get_db()
        cursor = db.cursor(dictionary=True, buffered=True)
        cursor.execute("SELECT * FROM password_resets WHERE token_hash = %s", (_token_hash(data.token.strip()),))
        reset = cursor.fetchone()
        if not reset or reset["used"]:
            raise HTTPException(status_code=400, detail="Посилання недійсне або вже використане. Надішліть новий запит.")
        if _as_datetime(reset["expires_at"]) < datetime.now():
            raise HTTPException(status_code=400, detail="Термін дії посилання минув. Надішліть новий запит.")

        new_hash = bcrypt.hashpw(data.new_password.encode("utf-8"), bcrypt.gensalt(rounds=12, prefix=b"2b")).decode("utf-8")
        cursor.execute("UPDATE users SET password = %s WHERE id = %s", (new_hash, reset["user_id"]))
        # це й усі інші посилання користувача більше не діють
        cursor.execute("UPDATE password_resets SET used = 1 WHERE user_id = %s", (reset["user_id"],))
        db.commit()
        cursor.execute("SELECT nickname FROM users WHERE id = %s", (reset["user_id"],))
        user = cursor.fetchone()
        return {"status": "success", "nickname": user["nickname"] if user else None}
    finally:
        if db: db.close()


@app.get("/api/admin/pending-users")
def get_pending_users():
    db = None
    cursor = None
    try:
        db = get_db()
        cursor = db.cursor(dictionary=True, buffered=True)

        cursor.execute("""
            SELECT id, nickname, role, email, is_approved, group_name
            FROM users
            WHERE role != 'admin'
            ORDER BY is_approved ASC, id DESC
        """)
        users = cursor.fetchall()
        return users
    except Exception as e:
        print("ADMIN FETCH USERS ERROR:", e)
        raise HTTPException(status_code=500, detail=f"Помилка БД: {str(e)}")
    finally:
        if cursor: cursor.close()
        if db: db.close()


# 2. Отримання списку класів
@app.get("/api/admin/groups")
def get_groups():
    db = None
    cursor = None
    try:
        db = get_db()
        cursor = db.cursor(buffered=True)

        cursor.execute("SELECT name FROM `groups` ORDER BY name ASC")
        rows = cursor.fetchall()

        # Масив рядків: ["7-A", "8-В"]
        groups_list = [row[0] for row in rows] if rows else []
        return groups_list

    except Exception as e:
        print("ADMIN FETCH GROUPS ERROR:", e)
        raise HTTPException(status_code=500, detail=f"Помилка сервера при отриманні груп: {str(e)}")
    finally:
        if cursor: cursor.close()
        if db: db.close()


# 3. Створення класу
@app.post("/api/admin/groups")
def create_group(group: GroupCreate):
    db = None
    cursor = None
    try:
        name = group.name.strip()
        if not name:
            raise HTTPException(status_code=400, detail="Назва класу не може бути порожньою")

        db = get_db()
        cursor = db.cursor(buffered=True)

        cursor.execute("SELECT 1 FROM `groups` WHERE name = %s", (name,))
        if cursor.fetchone():
            raise HTTPException(status_code=400, detail=f"Клас '{name}' уже існує")

        cursor.execute("INSERT INTO `groups` (name) VALUES (%s)", (name,))
        db.commit()
        return {"status": "success"}
    except HTTPException as e:
        raise e
    except Exception as e:
        print("ADMIN CREATE GROUP ERROR:", e)
        raise HTTPException(status_code=400, detail=f"Не вдалося додати клас: {str(e)}")
    finally:
        if cursor: cursor.close()
        if db: db.close()


# 4. Перейменування класу (оновлює groups, users.group_name, courses.group_code)
@app.put("/api/admin/groups/{old_name}")
def rename_group(old_name: str, data: GroupCreate):
    new_name = data.name.strip()
    if not new_name:
        raise HTTPException(status_code=400, detail="Назва класу не може бути порожньою")

    db = None
    cursor = None
    try:
        db = get_db()
        cursor = db.cursor(dictionary=True, buffered=True)

        cursor.execute("SELECT 1 FROM `groups` WHERE name = %s", (old_name,))
        if not cursor.fetchone():
            raise HTTPException(status_code=404, detail=f"Клас '{old_name}' не знайдено")

        if new_name != old_name:
            cursor.execute("SELECT 1 FROM `groups` WHERE name = %s", (new_name,))
            if cursor.fetchone():
                raise HTTPException(status_code=400, detail=f"Клас '{new_name}' уже існує")

        cursor.execute("UPDATE `groups` SET name = %s WHERE name = %s", (new_name, old_name))
        cursor.execute("UPDATE users SET group_name = %s WHERE group_name = %s", (new_name, old_name))

        # group_code у курсах — рядок через кому ("7-А, 8-В"), правимо точний збіг
        cursor.execute("SELECT id, group_code FROM courses WHERE group_code LIKE %s", (f"%{old_name}%",))
        for course in cursor.fetchall():
            parts = split_codes(course["group_code"])
            if old_name in parts:
                parts = [new_name if p == old_name else p for p in parts]
                cursor.execute(
                    "UPDATE courses SET group_code = %s WHERE id = %s",
                    (", ".join(parts), course["id"])
                )

        db.commit()
        return {"status": "success"}
    except HTTPException as e:
        if db: db.rollback()
        raise e
    except Exception as e:
        if db: db.rollback()
        print("RENAME GROUP ERROR:", e)
        raise HTTPException(status_code=500, detail=f"Помилка сервера: {str(e)}")
    finally:
        if cursor: cursor.close()
        if db: db.close()


# 5. Видалення класу (заборонено, якщо в ньому є учні)
@app.delete("/api/admin/groups/{group_name}")
def delete_group(group_name: str):
    db = None
    cursor = None
    try:
        db = get_db()
        cursor = db.cursor(buffered=True)

        name = group_name.strip()

        cursor.execute("SELECT 1 FROM `groups` WHERE name = %s", (name,))
        if not cursor.fetchone():
            raise HTTPException(status_code=404, detail=f"Клас '{name}' не знайдено в базі даних")

        cursor.execute(
            "SELECT COUNT(*) FROM users WHERE group_name = %s AND role != 'teacher'",
            (name,)
        )
        students_count = cursor.fetchone()[0]
        if students_count > 0:
            raise HTTPException(
                status_code=400,
                detail=f"Не можна видалити клас '{name}': у ньому {students_count} учн."
            )

        cursor.execute("DELETE FROM `groups` WHERE name = %s", (name,))
        db.commit()
        return {"status": "success", "message": f"Клас '{name}' успішно видалено"}
    except HTTPException as e:
        raise e
    except Exception as e:
        print("ADMIN DELETE GROUP ERROR:", e)
        raise HTTPException(status_code=500, detail=f"Помилка сервера при видаленні: {str(e)}")
    finally:
        if cursor: cursor.close()
        if db: db.close()


# 6. ПІДТВЕРДЖЕННЯ КОРИСТУВАЧА (для вчителя group_name не потрібен)
@app.post("/api/admin/approve-user/{user_id}")
def approve_user(user_id: int, data: ApproveData):
    db = None
    cursor = None
    try:
        db = get_db()
        cursor = db.cursor()

        group = (data.group_name or "").strip()
        if group:
            cursor.execute(
                "UPDATE users SET is_approved = 1, group_name = %s WHERE id = %s",
                (group, user_id)
            )
        else:
            cursor.execute(
                "UPDATE users SET is_approved = 1 WHERE id = %s",
                (user_id,)
            )
        db.commit()
        return {"status": "success"}
    except Exception as e:
        print("APPROVE USER ERROR:", e)
        raise HTTPException(status_code=500, detail=f"Помилка БД: {str(e)}")
    finally:
        if cursor: cursor.close()
        if db: db.close()


# 7. ДЕАКТИВАЦІЯ КОРИСТУВАЧА
@app.post("/api/admin/deactivate-user/{user_id}")
def deactivate_user(user_id: int):
    db = None
    cursor = None
    try:
        db = get_db()
        cursor = db.cursor(buffered=True)

        cursor.execute("SELECT role FROM users WHERE id = %s", (user_id,))
        row = cursor.fetchone()
        if not row:
            raise HTTPException(status_code=404, detail="Користувача не знайдено")
        if row[0] == "admin":
            raise HTTPException(status_code=400, detail="Не можна деактивувати адміністратора")

        cursor.execute("UPDATE users SET is_approved = 0 WHERE id = %s", (user_id,))
        db.commit()
        return {"status": "success"}
    except HTTPException as e:
        raise e
    except Exception as e:
        print("DEACTIVATE USER ERROR:", e)
        raise HTTPException(status_code=500, detail=f"Помилка БД: {str(e)}")
    finally:
        if cursor: cursor.close()
        if db: db.close()


# 8. ЗМІНА КЛАСУ УЧНЯ (не змінює статус підтвердження)
class GroupAssign(BaseModel):
    group_name: str

@app.put("/api/admin/users/{user_id}/group")
def set_user_group(user_id: int, data: GroupAssign):
    group = data.group_name.strip()
    if not group:
        raise HTTPException(status_code=400, detail="Оберіть клас")

    db = None
    cursor = None
    try:
        db = get_db()
        cursor = db.cursor(buffered=True)

        cursor.execute("SELECT role FROM users WHERE id = %s", (user_id,))
        row = cursor.fetchone()
        if not row:
            raise HTTPException(status_code=404, detail="Користувача не знайдено")
        if row[0] in ("teacher", "admin"):
            raise HTTPException(status_code=400, detail="Клас можна призначати лише учням")

        cursor.execute("SELECT 1 FROM `groups` WHERE name = %s", (group,))
        if not cursor.fetchone():
            raise HTTPException(status_code=404, detail=f"Клас '{group}' не існує")

        cursor.execute("UPDATE users SET group_name = %s WHERE id = %s", (group, user_id))
        db.commit()
        return {"status": "success"}
    except HTTPException as e:
        raise e
    except Exception as e:
        print("SET USER GROUP ERROR:", e)
        raise HTTPException(status_code=500, detail=f"Помилка БД: {str(e)}")
    finally:
        if cursor: cursor.close()
        if db: db.close()


# ----------------- СТУДЕНТИ ТА ГРУПИ (LEGACY) -----------------
@app.post("/api/student/setup")
def student_setup(data: dict = Body(...)):
    db = get_db()
    cursor = db.cursor()
    nickname = data.get("nickname")
    groups = data.get("groups")

    cursor.execute("""
        UPDATE users
        SET group_name = %s
        WHERE nickname = %s
    """, (groups, nickname))

    db.commit()
    db.close()
    return {"status": "saved"}

@app.get("/api/student-courses/{nickname}")
def get_student_courses_legacy(nickname: str):
    db = get_db()
    cursor = db.cursor(dictionary=True)

    cursor.execute("SELECT group_name FROM users WHERE nickname=%s", (nickname,))
    user = cursor.fetchone()

    if not user or not user["group_name"]:
        db.close()
        return []

    student_groups = [g.strip().lower() for g in user["group_name"].split(",")]
    cursor.execute("SELECT * FROM courses")
    courses = cursor.fetchall()
    visible_courses = []

    for course in courses:
        if not course["group_code"]: continue
        course_groups = [g.strip().lower() for g in course["group_code"].split(",")]
        if any(g in course_groups for g in student_groups):
            visible_courses.append(course)

    db.close()
    return visible_courses

@app.post("/api/student/groups")
def set_student_groups(data: GroupsRequest):
    db = get_db()
    cursor = db.cursor()
    try:
        cursor.execute("DELETE FROM student_groups WHERE nickname=%s", (data.nickname,))
        for group in data.groups:
            cursor.execute(
                "INSERT INTO student_groups (nickname, group_code) VALUES (%s,%s)",
                (data.nickname, group.strip())
            )
        db.commit()
        return {"status": "saved"}
    finally:
        db.close()

@app.get("/api/student/courses/{nickname}")
def get_student_courses(nickname: str):
    db = get_db()
    cursor = db.cursor(dictionary=True)
    try:
        cursor.execute("""
            SELECT c.*
            FROM courses c
            JOIN student_groups sg ON c.group_code = sg.group_code
            WHERE sg.nickname=%s
            ORDER BY c.id DESC
        """, (nickname,))
        return cursor.fetchall()
    finally:
        db.close()

# ----------------- КУРСИ CRUD -----------------
@app.get("/api/courses")
def get_courses(teacher: Optional[str] = None):
    """Без teacher — усі курси (адмін). З teacher — лише курси цього вчителя."""
    db = None
    try:
        db = get_db()
        cursor = db.cursor(dictionary=True)
        if teacher:
            cursor.execute(
                "SELECT * FROM courses WHERE teacher_nickname = %s ORDER BY id DESC",
                (teacher,)
            )
        else:
            cursor.execute("SELECT * FROM courses ORDER BY id DESC")
        return cursor.fetchall()
    finally:
        if db: db.close()

def _check_join_code_unique(cursor, code, exclude_id=None):
    """Код доступу не може повторюватись у різних курсах (регістр не враховується)."""
    if not code:
        return
    if exclude_id is None:
        cursor.execute("SELECT id FROM courses WHERE LOWER(join_code) = LOWER(%s)", (code,))
    else:
        cursor.execute("SELECT id FROM courses WHERE LOWER(join_code) = LOWER(%s) AND id <> %s", (code, exclude_id))
    if cursor.fetchone():
        raise HTTPException(status_code=400, detail="Такий код доступу вже використовується в іншому курсі")


@app.post("/api/courses")
def create_course(course: CourseRequest):
    db = None
    try:
        db = get_db()
        cursor = db.cursor(buffered=True)
        code = (course.join_code or "").strip()
        _check_join_code_unique(cursor, code)
        cursor.execute(
            "INSERT INTO courses (name, description, group_code, join_code, teacher_nickname) VALUES (%s, %s, %s, %s, %s)",
            (course.name, course.description, course.group_code, code,
             (course.teacher_nickname or "").strip() or None)
        )
        db.commit()
        return {"status": "success", "id": cursor.lastrowid}
    except HTTPException as e:
        raise e
    except Exception as e:
        print("CREATE COURSE ERROR:", e)
        raise HTTPException(status_code=500, detail=str(e))
    finally:
        if db: db.close()

@app.put("/api/courses/{course_id}")
def update_course(course_id: int, course: CourseRequest):
    db = None
    try:
        db = get_db()
        cursor = db.cursor(buffered=True)
        code = (course.join_code or "").strip()
        _check_join_code_unique(cursor, code, exclude_id=course_id)
        cursor.execute(
            "UPDATE courses SET name=%s, description=%s, group_code=%s, join_code=%s WHERE id=%s",
            (course.name, course.description, course.group_code, code, course_id)
        )
        db.commit()
        return {"status": "updated"}
    except HTTPException as e:
        raise e
    except Exception as e:
        print("UPDATE COURSE ERROR:", e)
        raise HTTPException(status_code=500, detail=str(e))
    finally:
        if db: db.close()


# ---------- Приєднання учня до курсу за кодом доступу ----------
@app.post("/api/courses/join")
def join_course(data: JoinRequest):
    code = data.code.strip()
    nickname = data.nickname.strip()
    if not code or not nickname:
        raise HTTPException(status_code=400, detail="Введіть код доступу")

    db = None
    cursor = None
    try:
        db = get_db()
        cursor = db.cursor(dictionary=True, buffered=True)

        cursor.execute("SELECT role, is_approved, group_name FROM users WHERE nickname = %s", (nickname,))
        user = cursor.fetchone()
        if not user:
            raise HTTPException(status_code=404, detail="Користувача не знайдено")
        if user["role"] in ("teacher", "admin"):
            raise HTTPException(status_code=400, detail="Вчителі не приєднуються до курсів за кодом")
        if not user["is_approved"]:
            raise HTTPException(status_code=403, detail="Ваш акаунт ще не підтверджений адміністратором")

        cursor.execute("SELECT * FROM courses WHERE LOWER(join_code) = LOWER(%s)", (code,))
        courses = cursor.fetchall()
        if not courses:
            raise HTTPException(status_code=404, detail="Код невірний або курс не існує")

        # Класи курсу бачать його автоматично, а код доступу відкриває курс
        # окремим учням з інших класів (гурток, підготовка до олімпіади, переведений учень).
        group = user.get("group_name")
        already = [c for c in courses if split_codes(c.get("group_code")) and course_allows_group(c, group)]
        if len(already) == len(courses):
            return {"status": "already", "courses": courses,
                    "message": "Цей курс уже доступний вашому класу"}

        for c in courses:
            cursor.execute(
                "INSERT IGNORE INTO course_enrollments (course_id, student_nickname) VALUES (%s, %s)",
                (c["id"], nickname)
            )
        db.commit()
        return {"status": "success", "courses": courses}
    except HTTPException as e:
        raise e
    except Exception as e:
        print("JOIN COURSE ERROR:", e)
        raise HTTPException(status_code=500, detail=f"Помилка сервера: {str(e)}")
    finally:
        if cursor: cursor.close()
        if db: db.close()


# Курси, до яких учень приєднався за кодом
@app.get("/api/courses/enrolled/{nickname}")
def get_enrolled_courses(nickname: str):
    db = None
    cursor = None
    try:
        db = get_db()
        cursor = db.cursor(dictionary=True, buffered=True)
        cursor.execute("""
            SELECT c.* FROM courses c
            JOIN course_enrollments e ON e.course_id = c.id
            WHERE e.student_nickname = %s
            ORDER BY c.id DESC
        """, (nickname,))
        # приєднання за кодом діє незалежно від класу учня
        return cursor.fetchall()
    except Exception as e:
        print("GET ENROLLED ERROR:", e)
        raise HTTPException(status_code=500, detail=f"Помилка БД: {str(e)}")
    finally:
        if cursor: cursor.close()
        if db: db.close()


# Учні, що приєднались до курсу за кодом (для журналу вчителя)
@app.get("/api/courses/{course_id}/enrollments")
def get_course_enrollments(course_id: int):
    db = None
    cursor = None
    try:
        db = get_db()
        cursor = db.cursor(buffered=True)
        cursor.execute("SELECT student_nickname FROM course_enrollments WHERE course_id = %s", (course_id,))
        return [row[0] for row in cursor.fetchall()]
    except Exception as e:
        print("GET ENROLLMENTS ERROR:", e)
        raise HTTPException(status_code=500, detail=f"Помилка БД: {str(e)}")
    finally:
        if cursor: cursor.close()
        if db: db.close()

@app.get("/api/courses/by-group/{group_name}")
def get_courses_by_group(group_name: str):
    """Повертає курси доступні для конкретного класу"""
    db = None
    try:
        db = get_db()
        cursor = db.cursor(dictionary=True)
        # Курси без обмежень (для всіх) АБО курси, де є цей клас
        cursor.execute("SELECT * FROM courses ORDER BY id DESC")
        return [c for c in cursor.fetchall() if course_allows_group(c, group_name)]
    except Exception as e:
        print("GET COURSES BY GROUP ERROR:", e)
        raise HTTPException(status_code=500, detail=str(e))
    finally:
        if db: db.close()

# ----------------- ЗАВДАННЯ CRUD -----------------
def is_argv_task(task):
    """Нові завдання (параметри + тести через аргументи) на відміну від старих (stdin / функція)."""
    return task.get("task_type") == "argv" or bool((task.get("tests") or "").strip())


def task_params(task):
    try:
        return parse_params(task.get("params"))
    except TestsFormatError:
        return []


def task_tests(task):
    try:
        return parse_tests(task.get("tests"))
    except TestsFormatError:
        return []


def task_header(task):
    return build_header((task.get("language") or "python").lower(), task_params(task),
                        task.get("title") or "", task.get("description") or "")


def public_task(task, include_tests=False):
    """
    Тести завдання приховані від учня: замість них віддаємо лише їхню кількість.
    Вчитель отримує тести, передавши include_tests=true.
    Для нових завдань додаємо параметри і заголовок коду, який учень бачить над своїм кодом.
    """
    if task is None:
        return None
    task = dict(task)
    task["tests_count"] = len(task_tests(task))
    if is_argv_task(task):
        task["params"] = task_params(task)
        task["header"] = task_header(task)
        if include_tests:
            task["tests"] = task_tests(task)
        else:
            task.pop("tests", None)
            task.pop("expected_output", None)
            task.pop("input_data", None)
    return task


def validate_task_tests(task: "TaskRequest"):
    """
    Перевіряє параметри й тести та зберігає їх як JSON.
    Тестів може не бути зовсім - тоді рішення оцінює вчитель вручну.
    Старі завдання (stdin / функція) зберігаються як є.
    """
    legacy = task.task_type in ("script", "function") and not task.tests and not task.params
    if legacy:
        return
    try:
        params = parse_params(task.params)
        tests = parse_tests(task.tests, params)
    except TestsFormatError as e:
        raise HTTPException(status_code=400, detail=str(e))
    task.params = json.dumps(params, ensure_ascii=False) if params else None
    task.tests = tests_to_json(tests) if tests else None
    task.task_type = "argv"


@app.get("/api/tasks")
def get_all_tasks(course_id: Optional[int] = None, include_tests: bool = False):
    db = get_db()
    cursor = db.cursor(dictionary=True)
    try:
        if course_id is not None:
            cursor.execute("SELECT * FROM tasks WHERE course_id = %s ORDER BY id DESC", (course_id,))
        else:
            cursor.execute("SELECT * FROM tasks ORDER BY id DESC")
        return [public_task(t, include_tests) for t in cursor.fetchall()]
    finally:
        db.close()

@app.get("/api/tasks/{task_id}")
def get_task(task_id: int, include_tests: bool = False):
    db = get_db()
    cursor = db.cursor(dictionary=True)
    try:
        cursor.execute("SELECT * FROM tasks WHERE id = %s", (task_id,))
        task = cursor.fetchone()
        if not task:
            raise HTTPException(status_code=404, detail="Завдання не знайдено")
        return public_task(task, include_tests)
    finally:
        db.close()

@app.get("/api/courses/{course_id}/tasks")
def get_course_tasks(course_id: int):
    db = None
    try:
        db = get_db()
        cursor = db.cursor(dictionary=True)
        cursor.execute("SELECT * FROM tasks WHERE course_id = %s ORDER BY id DESC", (course_id,))
        return [public_task(t) for t in cursor.fetchall()]
    except Exception as e:
        print(f"Error fetching tasks: {e}")
        return []
    finally:
        if db: db.close()

@app.post("/api/tasks")
def create_task(task: TaskRequest):
    validate_task_tests(task)
    db = None
    try:
        db = get_db()
        cursor = db.cursor()
        sql = """
            INSERT INTO tasks
            (course_id, title, topic, description, params, tests, expected_output, input_data, language, is_private, access_code, task_type, function_name, has_deadline, deadline, max_score)
            VALUES (%s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s)
        """
        values = (
            task.course_id, task.title, task.topic, task.description, task.params, task.tests, task.expected_output,
            task.input_data, task.language, 1 if task.is_private else 0, task.access_code,
            task.task_type, task.function_name, 1 if task.has_deadline else 0, task.deadline, max(0, task.max_score)
        )
        cursor.execute(sql, values)
        db.commit()
        return {"status": "success", "id": cursor.lastrowid}
    except Exception as e:
        print(f"ERROR ADDING TASK: {e}")
        raise HTTPException(status_code=500, detail=str(e))
    finally:
        if db: db.close()

@app.put("/api/tasks/{task_id}")
def update_task(task_id: int, task: TaskRequest):
    validate_task_tests(task)
    db = None
    try:
        db = get_db()
        cursor = db.cursor()
        sql = """
            UPDATE tasks SET
                course_id=%s, title=%s, topic=%s, description=%s, params=%s, tests=%s, expected_output=%s, input_data=%s,
                language=%s, is_private=%s, access_code=%s, task_type=%s, function_name=%s, has_deadline=%s, deadline=%s, max_score=%s
            WHERE id=%s
        """
        values = (
            task.course_id, task.title, task.topic, task.description, task.params, task.tests, task.expected_output,
            task.input_data, task.language, 1 if task.is_private else 0, task.access_code,
            task.task_type, task.function_name, 1 if task.has_deadline else 0, task.deadline, max(0, task.max_score), task_id
        )
        cursor.execute(sql, values)
        db.commit()
        return {"status": "updated"}
    except Exception as e:
        print("UPDATE TASK ERROR:", e)
        raise HTTPException(status_code=500, detail=str(e))
    finally:
        if db: db.close()

@app.delete("/api/tasks/{task_id}")
def delete_task(task_id: int):
    db = None
    try:
        db = get_db()
        cursor = db.cursor()
        cursor.execute("""
            DELETE c FROM submission_comments c
            JOIN submissions s ON c.submission_id = s.id
            WHERE s.task_id = %s
        """, (task_id,))
        cursor.execute("DELETE FROM submissions WHERE task_id = %s", (task_id,))
        cursor.execute("DELETE FROM tasks WHERE id = %s", (task_id,))
        db.commit()
        return {"status": "success", "message": f"Task {task_id} deleted successfully"}
    except Exception as e:
        print("DELETE TASK ERROR:", e)
        raise HTTPException(status_code=500, detail=str(e))
    finally:
        if db: db.close()

# ----------------- RUN CODE -----------------
def run_tests(task, code, stdin=None):
    """
    Перевіряє код учня на тестах завдання. Код виконується в пісочниці (code_runner).
    stdin - вхідні дані для завдань типу "script"; якщо None, беремо дані з завдання.
    Повертає (results, all_passed).
    """
    if len(code) > MAX_CODE_LENGTH:
        raise ValueError(f"Код задовгий (максимум {MAX_CODE_LENGTH} символів)")

    language = (task.get('language') or 'python').lower()
    results = []
    all_passed = True

    # Нові завдання: заголовок (import + параметри) + код учня, аргументи через sys.argv
    if is_argv_task(task):
        program = task_header(task) + code
        tests = task_tests(task)
        # тести незалежні, тому запускаємо їх паралельно (до TEST_WORKERS одночасно):
        # учень чекає приблизно як на один запуск, а не на суму всіх
        with ThreadPoolExecutor(max_workers=max(1, min(TEST_WORKERS, len(tests)))) as pool:
            runs = list(pool.map(lambda t: run_code(language, program, args=t["args"]), tests))
        for i, (test, run) in enumerate(zip(tests, runs), start=1):
            passed = run.ok and outputs_match(run.stdout, test["expected"])
            if not passed: all_passed = False
            results.append({
                "test": i,
                "args": test["args"],
                "command": command_line(language, test["args"]),
                "expected": test["expected"],
                "actual": run.stdout.strip(),
                "error": None if run.ok else run.message().strip(),
                "status": "success" if passed else "fail",
            })
        return results, all_passed

    if task.get('task_type') == 'function':
        func_name = (task.get('function_name') or '').strip()
        if not func_name.isidentifier():
            raise ValueError("У завданні вказано некоректну назву функції")
        inputs = [line.strip() for line in (task.get('input_data') or '').split('\n') if line.strip()]
        outputs = [line.strip() for line in (task.get('expected_output') or '').split('\n') if line.strip()]

        for i, current_input in enumerate(inputs):
            current_expected = outputs[i] if i < len(outputs) else ""
            program = build_function_test(language, code, func_name, current_input)
            run = run_code(language, program)
            actual = run.stdout.strip() if run.ok else run.message().strip()

            status = "success" if run.ok and super_clean(actual) == super_clean(current_expected) else "fail"
            if status == "fail": all_passed = False

            results.append({
                "args": [current_input], "expected": current_expected,
                "actual": actual, "status": status
            })
    else:
        if stdin is None:
            stdin = task.get('input_data') or ''
        run = run_code(language, code, stdin)
        actual = run.stdout.strip() if run.ok else run.message().strip()
        expected = task.get('expected_output')

        status = "success" if run.ok and (not expected or super_clean(actual) == super_clean(expected)) else "fail"
        if status == "fail": all_passed = False

        results.append({
            "args": [stdin] if stdin else [], "expected": expected,
            "actual": actual, "status": status
        })

    return results, all_passed


@app.post("/api/run")
def run_code_endpoint(
    task_id: int = Form(...),
    code: str = Form(...),
    user_input: Optional[str] = Form(None),
    # аргументи, які учень ввів у консолі (значення параметрів через пробіл)
    args: Optional[str] = Form(""),
):
    """
    Кнопка «Запустити»: виконує програму учня з його власними аргументами.
    Приховані тести вчителя тут НЕ запускаються - лише під час відправки на перевірку.
    """
    db = None
    try:
        db = get_db()
        cursor = db.cursor(dictionary=True)
        cursor.execute("SELECT * FROM tasks WHERE id = %s", (task_id,))
        task = cursor.fetchone()
        db.close()
        db = None

        if not task:
            return {"status": "error", "output": "Завдання не знайдено"}

        language = (task.get('language') or 'python').lower()

        # запуск у пісочниці займає час, тому виконуємо його в окремому потоці,
        # щоб сервер міг паралельно обробляти інші запити
        if is_argv_task(task):
            if len(code) > MAX_CODE_LENGTH:
                return {"status": "error", "output": f"Код задовгий (максимум {MAX_CODE_LENGTH} символів)"}
            try:
                arg_list = shlex.split(args or "")
            except ValueError:
                return {"status": "error", "output": "Незакриті лапки в аргументах"}
            params = task_params(task)
            run = run_code(language, task_header(task) + code, "", arg_list)
            return {
                "status": "done", "mode": "run",
                "args": arg_list,
                "params_count": len(params),
                "output": run.stdout,
                "error": None if run.ok else run.message(),
            }

        # старі завдання (stdin / функція) - як раніше
        results, all_passed = run_tests(task, code, user_input or "")
        return {
            "status": "done",
            "results": results,
            "all_passed": all_passed
        }
    except Exception as e:
        return {"status": "error", "output": str(e)}
    finally:
        if db: db.close()


class CheckTestsRequest(BaseModel):
    language: Optional[str] = "python"
    params: Optional[Any] = None
    tests: Optional[Any] = None
    code: str
    title: Optional[str] = ""
    description: Optional[str] = ""

@app.post("/api/tasks/check-tests")
def check_tests(data: CheckTestsRequest):
    """Вчитель перевіряє свої тести на еталонному рішенні (бачить усі деталі)."""
    try:
        params = parse_params(data.params)
        tests = parse_tests(data.tests, params)
    except TestsFormatError as e:
        raise HTTPException(status_code=400, detail=str(e))
    task = {"language": data.language, "task_type": "argv", "title": data.title,
            "description": data.description,
            "params": json.dumps(params), "tests": tests_to_json(tests)}
    try:
        results, all_passed = run_tests(task, data.code)
    except ValueError as e:
        raise HTTPException(status_code=400, detail=str(e))
    return {
        "results": results,
        "passed": sum(r["status"] == "success" for r in results),
        "total": len(results),
        "all_passed": all_passed,
    }

# ----------------- SUBMISSIONS -----------------
@app.get("/api/submissions")
def get_submissions(course_id: Optional[int] = None):
    """Без course_id — усі рішення; з course_id — лише рішення цього курсу."""
    db = None
    try:
        db = get_db()
        cursor = db.cursor(dictionary=True)
        sql = """
            SELECT s.*, t.title AS task_title,
                   COALESCE(s.max_score_override, t.max_score) AS max_score,
                   t.max_score AS task_max_score
            FROM submissions s
            LEFT JOIN tasks t ON s.task_id = t.id
        """
        params = []
        if course_id is not None:
            sql += " WHERE t.course_id = %s"
            params.append(course_id)
        sql += " ORDER BY s.id DESC"
        cursor.execute(sql, params)
        return cursor.fetchall()
    except Exception as e:
        print("SUBMISSIONS ERROR:", e)
        raise HTTPException(status_code=500, detail=f"Помилка БД: {str(e)}")
    finally:
        if db: db.close()

@app.get("/api/submissions/check")
def check_submission(task_id: int, nickname: str):
    """submitted=True, якщо учень уже здав і завдання НЕ повернуте на доопрацювання."""
    db = None
    try:
        db = get_db()
        cursor = db.cursor(dictionary=True)
        cursor.execute(
            "SELECT status FROM submissions WHERE task_id = %s AND student_nickname = %s LIMIT 1",
            (task_id, nickname)
        )
        row = cursor.fetchone()
        status = row["status"] if row else None
        return {"submitted": row is not None and status != "returned", "status": status}
    except Exception as e:
        print("CHECK SUBMISSION ERROR:", e)
        return {"submitted": False, "status": None}
    finally:
        if db: db.close()

@app.get("/api/submissions/student/{nickname}")
def get_student_submissions(nickname: str):
    db = None
    try:
        db = get_db()
        cursor = db.cursor(dictionary=True)
        cursor.execute("""
            SELECT s.*,
                   COALESCE(s.max_score_override, t.max_score) AS max_score,
                   (SELECT COUNT(*) FROM submission_comments c
                     WHERE c.submission_id = s.id) AS comments_count,
                   (SELECT c.text FROM submission_comments c
                     WHERE c.submission_id = s.id AND c.author_role = 'teacher'
                     ORDER BY c.id DESC LIMIT 1) AS last_teacher_comment,
                   (SELECT MAX(c.id) FROM submission_comments c
                     WHERE c.submission_id = s.id AND c.author_role = 'teacher') AS last_teacher_comment_id
            FROM submissions s
            LEFT JOIN tasks t ON t.id = s.task_id
            WHERE s.student_nickname = %s
        """, (nickname,))
        rows = cursor.fetchall()
        for r in rows:
            if r.get("status") != "closed":
                r["score"] = None   # оцінка прихована, доки вчитель не завершив завдання
        return rows
    except Exception as e:
        print("SUBMISSIONS ERROR:", e)
        return []
    finally:
        if db: db.close()

@app.post("/api/submit")
def submit_solution(data: SubmissionRequest):
    """Нове рішення, або повторна здача, якщо вчитель повернув завдання."""
    db = None
    try:
        db = get_db()
        cursor = db.cursor(dictionary=True, buffered=True)

        cursor.execute("SELECT * FROM tasks WHERE id = %s", (data.task_id,))
        task = cursor.fetchone()
        if not task:
            return {"status": "error", "message": "Завдання не знайдено"}

        # Перевіряємо рішення на сервері (на прихованих тестах завдання).
        # Завдання без тестів оцінює вчитель вручну: автоматично ставимо 0.
        max_score = task["max_score"] if task["max_score"] is not None else 10
        if is_argv_task(task) and not task_tests(task):
            is_correct, score = 0, 0
        else:
            _, all_passed = run_tests(task, data.code)
            is_correct = 1 if all_passed else 0
            score = max_score if is_correct else 0   # тести пройдено -> максимум, інакше 0

        cursor.execute(
            "SELECT id, status FROM submissions WHERE task_id = %s AND student_nickname = %s LIMIT 1",
            (data.task_id, data.student_nickname)
        )
        existing = cursor.fetchone()

        if existing:
            if existing["status"] == "returned":
                cursor.execute(
                    "UPDATE submissions SET code = %s, is_correct = %s, score = %s, status = 'submitted' WHERE id = %s",
                    (data.code, is_correct, score, existing["id"])
                )
                db.commit()
                return {"status": "success", "id": existing["id"]}
            if existing["status"] == "closed":
                return {"status": "error", "message": "Завдання завершене вчителем"}
            return {"status": "error", "message": "Завдання вже відправлено"}

        cursor.execute(
            "INSERT INTO submissions (task_id, student_nickname, code, is_correct, score, status) VALUES (%s, %s, %s, %s, %s, 'submitted')",
            (data.task_id, data.student_nickname, data.code, is_correct, score)
        )
        db.commit()
        return {"status": "success", "id": cursor.lastrowid}
    except Exception as e:
        print("SUBMIT ERROR:", e)
        raise HTTPException(status_code=500, detail=str(e))
    finally:
        if db: db.close()


# Повернути на доопрацювання / закрити завдання
@app.put("/api/submissions/{submission_id}/status")
def set_submission_status(submission_id: int, data: StatusUpdate):
    if data.status not in ("returned", "closed"):
        raise HTTPException(status_code=400, detail="Недопустимий статус")
    db = None
    cursor = None
    try:
        db = get_db()
        cursor = db.cursor(buffered=True)
        cursor.execute("SELECT status FROM submissions WHERE id = %s", (submission_id,))
        row = cursor.fetchone()
        if not row:
            raise HTTPException(status_code=404, detail="Рішення не знайдено")
        if row[0] == "closed":
            raise HTTPException(status_code=409, detail="Завдання вже завершене")
        cursor.execute("UPDATE submissions SET status = %s WHERE id = %s", (data.status, submission_id))
        db.commit()
        return {"status": "success"}
    except HTTPException as e:
        raise e
    except Exception as e:
        print("SET STATUS ERROR:", e)
        raise HTTPException(status_code=500, detail=f"Помилка БД: {str(e)}")
    finally:
        if cursor: cursor.close()
        if db: db.close()


# Завершення завдання: фіксуємо оцінку і, за потреби, підвищуємо максимальну оцінку (лише вгору)
class FinishData(BaseModel):
    score: int
    max_score: Optional[int] = None

@app.post("/api/submissions/{submission_id}/finish")
def finish_submission(submission_id: int, data: FinishData):
    db = None
    cursor = None
    try:
        db = get_db()
        cursor = db.cursor(buffered=True)
        cursor.execute("""
            SELECT s.status, t.max_score, s.max_score_override
            FROM submissions s LEFT JOIN tasks t ON t.id = s.task_id
            WHERE s.id = %s
        """, (submission_id,))
        row = cursor.fetchone()
        if not row:
            raise HTTPException(status_code=404, detail="Рішення не знайдено")
        status, task_max, override = row
        if status == "closed":
            raise HTTPException(status_code=409, detail="Завдання вже завершене")

        task_max = task_max if task_max is not None else 10
        current_max = override if override is not None else task_max
        new_max = data.max_score if data.max_score is not None else current_max

        if new_max < task_max:
            raise HTTPException(status_code=400,
                                detail=f"Максимальну оцінку можна лише збільшити: не менше {task_max}")
        if new_max > 1000:
            raise HTTPException(status_code=400, detail="Максимальна оцінка не може перевищувати 1000")
        if data.score < 0 or data.score > new_max:
            raise HTTPException(status_code=400, detail=f"Оцінка має бути від 0 до {new_max}")

        cursor.execute(
            "UPDATE submissions SET score = %s, max_score_override = %s, status = 'closed' WHERE id = %s",
            (data.score, new_max if new_max > task_max else None, submission_id)
        )
        db.commit()
        return {"status": "success", "score": data.score, "max_score": new_max}
    except HTTPException as e:
        raise e
    except Exception as e:
        print("FINISH SUBMISSION ERROR:", e)
        raise HTTPException(status_code=500, detail=f"Помилка БД: {str(e)}")
    finally:
        if cursor: cursor.close()
        if db: db.close()


# Одне рішення (для живого оновлення вікна «Деталі»)
@app.get("/api/submissions/{submission_id}")
def get_submission(submission_id: int, for_student: bool = False):
    db = None
    cursor = None
    try:
        db = get_db()
        cursor = db.cursor(dictionary=True, buffered=True)
        cursor.execute("""
            SELECT s.*, t.title AS task_title,
                   COALESCE(s.max_score_override, t.max_score) AS max_score,
                   t.max_score AS task_max_score
            FROM submissions s
            LEFT JOIN tasks t ON s.task_id = t.id
            WHERE s.id = %s
        """, (submission_id,))
        row = cursor.fetchone()
        if not row:
            raise HTTPException(status_code=404, detail="Рішення не знайдено")
        if for_student and row.get("status") != "closed":
            row["score"] = None   # учень не бачить оцінку до завершення завдання
        return row
    except HTTPException as e:
        raise e
    except Exception as e:
        print("GET SUBMISSION ERROR:", e)
        raise HTTPException(status_code=500, detail=f"Помилка БД: {str(e)}")
    finally:
        if cursor: cursor.close()
        if db: db.close()


# Редагування оцінки вчителем (0 ... max_score)
class ScoreUpdate(BaseModel):
    score: int

@app.put("/api/submissions/{submission_id}/score")
def set_submission_score(submission_id: int, data: ScoreUpdate):
    db = None
    cursor = None
    try:
        db = get_db()
        cursor = db.cursor(buffered=True)
        cursor.execute("""
            SELECT COALESCE(s.max_score_override, t.max_score), s.status FROM submissions s
            LEFT JOIN tasks t ON t.id = s.task_id
            WHERE s.id = %s
        """, (submission_id,))
        row = cursor.fetchone()
        if not row:
            raise HTTPException(status_code=404, detail="Рішення не знайдено")
        if row[1] == "closed":
            raise HTTPException(status_code=409, detail="Завдання завершене — оцінку змінити неможливо")
        max_score = row[0] if row[0] is not None else 10
        if data.score < 0 or data.score > max_score:
            raise HTTPException(status_code=400, detail=f"Оцінка має бути від 0 до {max_score}")
        cursor.execute("UPDATE submissions SET score = %s WHERE id = %s", (data.score, submission_id))
        db.commit()
        return {"status": "success", "score": data.score}
    except HTTPException as e:
        raise e
    except Exception as e:
        print("SET SCORE ERROR:", e)
        raise HTTPException(status_code=500, detail=f"Помилка БД: {str(e)}")
    finally:
        if cursor: cursor.close()
        if db: db.close()


# Коментарі до рішення
@app.get("/api/submissions/{submission_id}/comments")
def get_comments(submission_id: int):
    db = None
    cursor = None
    try:
        db = get_db()
        cursor = db.cursor(dictionary=True, buffered=True)
        cursor.execute(
            "SELECT id, author_nickname, author_role, text, created_at "
            "FROM submission_comments WHERE submission_id = %s ORDER BY id ASC",
            (submission_id,)
        )
        return cursor.fetchall()
    except Exception as e:
        print("GET COMMENTS ERROR:", e)
        raise HTTPException(status_code=500, detail=f"Помилка БД: {str(e)}")
    finally:
        if cursor: cursor.close()
        if db: db.close()


@app.post("/api/submissions/{submission_id}/comments")
def add_comment(submission_id: int, data: CommentCreate):
    text = data.text.strip()
    if not text:
        raise HTTPException(status_code=400, detail="Коментар не може бути порожнім")
    if len(text) > 2000:
        raise HTTPException(status_code=400, detail="Коментар надто довгий (максимум 2000 символів)")

    role = "student" if data.author_role == "student" else "teacher"
    db = None
    cursor = None
    try:
        db = get_db()
        cursor = db.cursor(buffered=True)
        cursor.execute("SELECT status FROM submissions WHERE id = %s", (submission_id,))
        row = cursor.fetchone()
        if not row:
            raise HTTPException(status_code=404, detail="Рішення не знайдено")
        if row[0] == "closed":
            raise HTTPException(status_code=409, detail="Завдання завершене — коментарі вимкнено")

        cursor.execute(
            "INSERT INTO submission_comments (submission_id, author_nickname, author_role, text) VALUES (%s, %s, %s, %s)",
            (submission_id, data.author_nickname, role, text)
        )
        db.commit()
        return {"status": "success"}
    except HTTPException as e:
        raise e
    except Exception as e:
        print("ADD COMMENT ERROR:", e)
        raise HTTPException(status_code=500, detail=f"Помилка БД: {str(e)}")
    finally:
        if cursor: cursor.close()
        if db: db.close()

@app.get("/api/dashboard")
def get_dashboard_info():
    db = None
    try:
        db = get_db()
        cursor = db.cursor()
        cursor.execute("SELECT COUNT(*) FROM courses")
        c_count = cursor.fetchone()[0]
        cursor.execute("SELECT COUNT(*) FROM tasks")
        t_count = cursor.fetchone()[0]
        return {"total_courses": c_count, "total_tasks": t_count, "status": "active"}
    finally:
        if db: db.close()

# ----------------- ЗАПУСК -----------------
if __name__ == "__main__":
    uvicorn.run(app, host=os.getenv("HOST", "127.0.0.1"), port=int(os.getenv("PORT", "8000")))
