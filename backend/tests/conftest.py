"""
Спільні налаштування тестів.

- Код учнів у тестах запускається в режимі local (без Docker), щоб тести були швидкими
  і працювали на будь-якому комп'ютері. Тести пісочниці Docker позначені @pytest.mark.docker.
- Замість MySQL використовується тимчасова база SQLite з тією самою структурою:
  функція mysql.connector.connect підміняється на FakeMySQL.
"""
import os
import shutil
import sqlite3
import subprocess
import sys

import pytest

os.environ["CODE_RUNNER"] = "local"
os.environ["DB_POOL_SIZE"] = "0"   # без пулу: у тестах база SQLite
BACKEND = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
sys.path.insert(0, BACKEND)

SCHEMA = """
CREATE TABLE users (id INTEGER PRIMARY KEY AUTOINCREMENT, nickname TEXT UNIQUE, password TEXT, role TEXT,
                    email TEXT, is_approved INTEGER DEFAULT 0, group_name TEXT);
CREATE TABLE `groups` (id INTEGER PRIMARY KEY AUTOINCREMENT, name TEXT UNIQUE);
CREATE TABLE student_groups (id INTEGER PRIMARY KEY AUTOINCREMENT, nickname TEXT, group_code TEXT);
CREATE TABLE courses (id INTEGER PRIMARY KEY AUTOINCREMENT, name TEXT, description TEXT, group_code TEXT,
                      join_code TEXT, teacher_nickname TEXT);
CREATE TABLE tasks (id INTEGER PRIMARY KEY AUTOINCREMENT, course_id INTEGER, title TEXT, topic TEXT,
                    description TEXT, params TEXT, tests TEXT, expected_output TEXT, input_data TEXT,
                    language TEXT, is_private INTEGER DEFAULT 0, access_code TEXT, task_type TEXT,
                    function_name TEXT, has_deadline INTEGER DEFAULT 0, deadline TEXT, max_score INTEGER DEFAULT 10);
CREATE TABLE submissions (id INTEGER PRIMARY KEY AUTOINCREMENT, task_id INTEGER, student_nickname TEXT, code TEXT,
                          is_correct INTEGER, score INTEGER DEFAULT 0, status TEXT DEFAULT 'submitted',
                          max_score_override INTEGER, created_at TEXT DEFAULT CURRENT_TIMESTAMP);
CREATE TABLE course_enrollments (id INTEGER PRIMARY KEY AUTOINCREMENT, course_id INTEGER, student_nickname TEXT,
                                 UNIQUE (course_id, student_nickname));
CREATE TABLE password_resets (id INTEGER PRIMARY KEY AUTOINCREMENT, user_id INTEGER, token_hash TEXT,
                              requested_at TEXT, expires_at TEXT, used INTEGER DEFAULT 0);
CREATE TABLE submission_comments (id INTEGER PRIMARY KEY AUTOINCREMENT, submission_id INTEGER,
                                  author_nickname TEXT, author_role TEXT, text TEXT,
                                  created_at TEXT DEFAULT CURRENT_TIMESTAMP);
"""


class FakeCursor:
    """Курсор mysql.connector поверх SQLite (плейсхолдери %s -> ?)."""

    def __init__(self, conn, dictionary=False):
        self._cur = conn.cursor()
        self._dictionary = dictionary

    def execute(self, sql, params=()):
        sql = sql.replace("%s", "?").replace("INSERT IGNORE", "INSERT OR IGNORE")
        self._cur.execute(sql, tuple(params or ()))

    def _row(self, row):
        if row is None or not self._dictionary:
            return row
        return {d[0]: v for d, v in zip(self._cur.description, row)}

    def fetchone(self):
        return self._row(self._cur.fetchone())

    def fetchall(self):
        return [self._row(r) for r in self._cur.fetchall()]

    @property
    def lastrowid(self):
        return self._cur.lastrowid

    @property
    def rowcount(self):
        return self._cur.rowcount

    def close(self):
        self._cur.close()


class FakeConnection:
    def __init__(self, path):
        self._conn = sqlite3.connect(path)

    def cursor(self, dictionary=False, buffered=False):
        return FakeCursor(self._conn, dictionary)

    def commit(self):
        self._conn.commit()

    def rollback(self):
        self._conn.rollback()

    def close(self):
        self._conn.close()


@pytest.fixture
def db(tmp_path, monkeypatch):
    """Порожня база SQLite; mysql.connector.connect у main.py працює з нею."""
    path = str(tmp_path / "test.db")
    conn = sqlite3.connect(path)
    conn.executescript(SCHEMA)
    conn.commit()
    conn.close()

    import mysql.connector
    monkeypatch.setattr(mysql.connector, "connect", lambda **kw: FakeConnection(path))

    def sql(query, params=()):
        c = sqlite3.connect(path)
        cur = c.execute(query, params)
        rows = cur.fetchall()
        c.commit()
        c.close()
        return rows

    return sql


@pytest.fixture
def client(db):
    """HTTP-клієнт до FastAPI без запуску сервера (міграції під час старту не виконуються)."""
    from fastapi.testclient import TestClient
    import main
    return TestClient(main.app)


def docker_available():
    if not shutil.which("docker"):
        return False
    try:
        return subprocess.run(["docker", "info"], capture_output=True, timeout=10).returncode == 0
    except Exception:
        return False
