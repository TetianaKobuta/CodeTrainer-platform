"""
Юніт-тести HTTP API (FastAPI TestClient, база SQLite замість MySQL, код запускається локально).
"""
import json

import pytest

PARAMS = [{"name": "a", "type": "int"}, {"name": "b", "type": "int"}]
TESTS = [{"args": ["2", "4"], "expected": "8"},
         {"args": ["3", "4"], "expected": "12"},
         {"args": ["-5", "6"], "expected": "-30"}]


@pytest.fixture
def course(db):
    """Курс для класу 7-А з кодом доступу K7 і відкритий курс з кодом OPEN."""
    db("INSERT INTO `groups` (name) VALUES ('7-А'), ('8-Б')")
    db("INSERT INTO courses (name, description, group_code, join_code, teacher_nickname) "
       "VALUES ('Python', '', '7-А', 'K7', 'teacher'), ('Відкритий', '', '', 'OPEN', 'teacher')")
    db("INSERT INTO users (nickname, password, role, is_approved, group_name) VALUES "
       "('anna', 'x', 'student', 1, '7-А'), ('bob', 'x', 'student', 1, '8-Б'), "
       "('new', 'x', 'student', 0, '7-А'), ('teacher', 'x', 'teacher', 1, NULL)")
    return 1


def create_task(client, **overrides):
    body = {"course_id": 1, "title": "Добуток", "description": "Виведіть a*b",
            "language": "python", "params": PARAMS, "tests": TESTS, "max_score": 10}
    body.update(overrides)
    res = client.post("/api/tasks", json=body)
    assert res.status_code == 200, res.text
    return res.json()["id"]


# ----------------- користувачі -----------------

class TestAuth:
    def test_register_and_login(self, client):
        assert client.post("/api/register", json={"nickname": "olha", "password": "secret1"}).json()["status"] == "success"
        res = client.post("/api/login", json={"nickname": "olha", "password": "secret1"})
        assert res.status_code == 200
        assert res.json()["role"] == "student"

    def test_password_is_hashed(self, client, db):
        client.post("/api/register", json={"nickname": "olha", "password": "secret1"})
        stored = db("SELECT password FROM users WHERE nickname='olha'")[0][0]
        assert stored != "secret1" and stored.startswith("$2b$")

    def test_wrong_password(self, client):
        client.post("/api/register", json={"nickname": "olha", "password": "secret1"})
        assert client.post("/api/login", json={"nickname": "olha", "password": "nope"}).status_code == 401

    def test_unknown_user(self, client):
        assert client.post("/api/login", json={"nickname": "ghost", "password": "x"}).status_code == 401

    def test_duplicate_nickname(self, client):
        client.post("/api/register", json={"nickname": "olha", "password": "secret1"})
        assert client.post("/api/register", json={"nickname": "olha", "password": "x"}).status_code == 400


# ----------------- завдання -----------------

class TestTasks:
    def test_create_and_teacher_sees_tests(self, client, course):
        task_id = create_task(client)
        task = client.get(f"/api/tasks/{task_id}?include_tests=true").json()
        assert task["tests"] == TESTS
        assert task["params"] == PARAMS
        assert task["task_type"] == "argv"

    def test_student_does_not_see_tests(self, client, course):
        task_id = create_task(client)
        task = client.get(f"/api/tasks/{task_id}").json()
        assert "tests" not in task and "expected_output" not in task
        assert task["tests_count"] == 3
        assert task["params"] == PARAMS
        assert "a = int(sys.argv[1])" in task["header"]

    def test_list_hides_tests_and_is_newest_first(self, client, course):
        ids = [create_task(client, title=f"T{i}") for i in range(3)]
        tasks = client.get("/api/tasks?course_id=1").json()
        assert [t["id"] for t in tasks] == sorted(ids, reverse=True)
        assert all("tests" not in t for t in tasks)

    def test_task_without_params_and_tests(self, client, course):
        task_id = create_task(client, params=[], tests=[])
        task = client.get(f"/api/tasks/{task_id}").json()
        assert task["tests_count"] == 0
        assert "import sys" not in task["header"]

    @pytest.mark.parametrize("params, tests, message", [
        ([{"name": "1a", "type": "int"}], [], "назва"),
        (PARAMS, [{"args": ["2"], "expected": "2"}], "потрібно 2"),
        (PARAMS, [{"args": ["x", "4"], "expected": "1"}], "не є типом"),
        (PARAMS, [{"args": ["2", "4"], "expected": ""}], "очікуваний результат"),
    ])
    def test_validation(self, client, course, params, tests, message):
        res = client.post("/api/tasks", json={"course_id": 1, "title": "x", "description": "x",
                                              "params": params, "tests": tests})
        assert res.status_code == 400
        assert message in res.json()["detail"]

    def test_update_task(self, client, course):
        task_id = create_task(client)
        res = client.put(f"/api/tasks/{task_id}", json={"course_id": 1, "title": "Нова назва", "description": "d",
                                                         "params": PARAMS, "tests": TESTS[:1]})
        assert res.status_code == 200
        task = client.get(f"/api/tasks/{task_id}?include_tests=true").json()
        assert task["title"] == "Нова назва" and len(task["tests"]) == 1

    def test_unknown_task(self, client, course):
        assert client.get("/api/tasks/999").status_code == 404


# ----------------- запуск коду і перевірка -----------------

class TestRun:
    def test_run_with_student_arguments(self, client, course):
        task_id = create_task(client)
        res = client.post("/api/run", data={"task_id": task_id, "code": "print(a * b)", "args": "7 8"}).json()
        assert res["output"].strip() == "56" and res["error"] is None

    def test_run_never_reveals_hidden_tests(self, client, course):
        task_id = create_task(client)
        res = client.post("/api/run", data={"task_id": task_id, "code": "print(a * b)", "mode": "test"}).json()
        assert "results" not in res and "expected" not in json.dumps(res)

    def test_error_line_number_matches_editor(self, client, course):
        task_id = create_task(client)
        header_lines = client.get(f"/api/tasks/{task_id}").json()["header"].count("\n")
        res = client.post("/api/run", data={"task_id": task_id, "code": "x = 1\nprint(zz)", "args": "1 2"}).json()
        assert f"line {header_lines + 2}" in res["error"]

    def test_run_without_arguments_shows_error(self, client, course):
        task_id = create_task(client)
        res = client.post("/api/run", data={"task_id": task_id, "code": "print(a)"}).json()
        assert "IndexError" in res["error"]

    def test_unknown_task(self, client, course):
        res = client.post("/api/run", data={"task_id": 999, "code": "print(1)"}).json()
        assert res["status"] == "error"

    def test_check_tests_for_teacher(self, client):
        res = client.post("/api/tasks/check-tests", json={"language": "python", "params": PARAMS, "tests": TESTS,
                                                          "code": "print(a * b)"}).json()
        assert res["passed"] == 3 and res["all_passed"]
        assert res["results"][0]["expected"] == "8" and res["results"][0]["actual"] == "8"

    def test_check_tests_reports_failures(self, client):
        res = client.post("/api/tasks/check-tests", json={"language": "python", "params": PARAMS, "tests": TESTS,
                                                          "code": "print(a + b)"}).json()
        assert res["passed"] == 0 and not res["all_passed"]

    def test_check_tests_rejects_bad_tests(self, client):
        res = client.post("/api/tasks/check-tests", json={"params": PARAMS, "tests": [{"args": [], "expected": "1"}],
                                                          "code": "print(1)"})
        assert res.status_code == 400


class TestSubmit:
    def submit(self, client, task_id, code, **extra):
        return client.post("/api/submit", json={"task_id": task_id, "student_nickname": "anna", "code": code, **extra})

    def score(self, db, task_id):
        return db("SELECT is_correct, score, status FROM submissions WHERE task_id=?", (task_id,))[0]

    def test_correct_solution_gets_max_score(self, client, db, course):
        task_id = create_task(client)
        res = self.submit(client, task_id, "print(a * b)")
        assert res.json()["status"] == "success"
        assert self.score(db, task_id) == (1, 10, "submitted")

    def test_result_not_revealed_to_student(self, client, course):
        task_id = create_task(client)
        assert "is_correct" not in self.submit(client, task_id, "print(a * b)").json()

    def test_wrong_solution_gets_zero(self, client, db, course):
        task_id = create_task(client)
        self.submit(client, task_id, "print(a + b)")
        assert self.score(db, task_id) == (0, 0, "submitted")

    def test_cannot_fake_is_correct(self, client, db, course):
        task_id = create_task(client)
        self.submit(client, task_id, "print(0)", is_correct=1)
        assert self.score(db, task_id)[:2] == (0, 0)

    def test_task_without_tests_is_graded_by_teacher(self, client, db, course):
        task_id = create_task(client, params=[], tests=[])
        self.submit(client, task_id, "print('*')")
        assert self.score(db, task_id) == (0, 0, "submitted")

    def test_cannot_submit_twice(self, client, course):
        task_id = create_task(client)
        self.submit(client, task_id, "print(a * b)")
        assert self.submit(client, task_id, "print(a * b)").json()["status"] == "error"

    def test_resubmit_after_return(self, client, db, course):
        task_id = create_task(client)
        self.submit(client, task_id, "print(a + b)")
        sub_id = db("SELECT id FROM submissions")[0][0]
        assert client.put(f"/api/submissions/{sub_id}/status", json={"status": "returned"}).status_code == 200
        assert self.submit(client, task_id, "print(a * b)").json()["status"] == "success"
        assert self.score(db, task_id) == (1, 10, "submitted")


# ----------------- курси й доступ -----------------

class TestCourseAccess:
    def join(self, client, nickname, code):
        return client.post("/api/courses/join", json={"code": code, "nickname": nickname})

    def test_student_of_class_can_join(self, client, course):
        assert self.join(client, "anna", "K7").status_code == 200

    def test_other_class_can_join_by_code(self, client, db, course):
        # код відкриває курс учню з іншого класу
        res = self.join(client, "bob", "K7")
        assert res.status_code == 200 and res.json()["status"] == "success"
        names = [c["name"] for c in client.get("/api/courses/enrolled/bob").json()]
        assert names == ["Python"]

    def test_own_class_needs_no_code(self, client, db, course):
        # курс і так видно класу 7-А, тому окремий запис не створюється
        res = self.join(client, "anna", "K7")
        assert res.json()["status"] == "already"
        assert db("SELECT COUNT(*) FROM course_enrollments")[0][0] == 0

    def test_open_course_joinable_by_anyone(self, client, course):
        assert self.join(client, "bob", "OPEN").status_code == 200

    def test_code_is_case_insensitive(self, client, course):
        assert self.join(client, "anna", "k7").status_code == 200

    def test_wrong_code(self, client, course):
        assert self.join(client, "anna", "NOPE").status_code == 404

    def test_unapproved_student_cannot_join(self, client, course):
        assert self.join(client, "new", "K7").status_code == 403

    def test_teacher_cannot_join(self, client, course):
        assert self.join(client, "teacher", "K7").status_code == 400

    def test_class_course_without_code_is_hidden_from_other_class(self, client, db, course):
        db("UPDATE courses SET join_code = '' WHERE id = 1")
        names = [c["name"] for c in client.get("/api/courses/by-group/8-Б").json()]
        assert names == ["Відкритий"]

    def test_courses_by_group(self, client, course):
        assert {c["name"] for c in client.get("/api/courses/by-group/7-А").json()} == {"Python", "Відкритий"}
        assert {c["name"] for c in client.get("/api/courses/by-group/8-Б").json()} == {"Відкритий"}


# ----------------- скидання пароля -----------------

class TestPasswordReset:
    @pytest.fixture
    def outbox(self, monkeypatch):
        """Перехоплюємо листи замість справжнього надсилання."""
        import main
        sent = []
        monkeypatch.setattr(main, "send_email", lambda to, subject, text, html=None: sent.append(
            {"to": to, "subject": subject, "text": text, "html": html}) or True)
        return sent

    @pytest.fixture
    def user(self, client):
        client.post("/api/register", json={"nickname": "olha", "password": "old-pass", "email": "Olha@Example.com"})

    @staticmethod
    def token_from(mail):
        import re
        return re.search(r"reset-password\?token=([\w-]+)", mail["text"]).group(1)

    def test_email_with_link_is_sent(self, client, user, outbox):
        res = client.post("/api/forgot-password", json={"email": "olha@example.com"})   # регістр не важливий
        assert res.status_code == 200
        assert len(outbox) == 1
        mail = outbox[0]
        assert mail["to"] == "Olha@Example.com"
        assert "olha" in mail["text"] and "http://localhost:3000/reset-password?token=" in mail["text"]
        assert "Встановити новий пароль" in mail["html"]

    def test_unknown_email_gives_same_answer_and_no_email(self, client, user, outbox):
        known = client.post("/api/forgot-password", json={"email": "olha@example.com"}).json()
        unknown = client.post("/api/forgot-password", json={"email": "nobody@example.com"}).json()
        assert known["message"] == unknown["message"]
        assert len(outbox) == 1

    def test_invalid_email_format(self, client, outbox):
        assert client.post("/api/forgot-password", json={"email": "not-an-email"}).status_code == 400

    def test_token_stored_only_as_hash(self, client, db, user, outbox):
        client.post("/api/forgot-password", json={"email": "olha@example.com"})
        token = self.token_from(outbox[0])
        stored = db("SELECT token_hash FROM password_resets")[0][0]
        assert stored != token and len(stored) == 64

    def test_full_reset_flow(self, client, user, outbox):
        client.post("/api/forgot-password", json={"email": "olha@example.com"})
        res = client.post("/api/complete-reset", json={"token": self.token_from(outbox[0]), "new_password": "new-pass"})
        assert res.status_code == 200 and res.json()["nickname"] == "olha"
        assert client.post("/api/login", json={"nickname": "olha", "password": "new-pass"}).status_code == 200
        assert client.post("/api/login", json={"nickname": "olha", "password": "old-pass"}).status_code == 401

    def test_link_works_only_once(self, client, user, outbox):
        client.post("/api/forgot-password", json={"email": "olha@example.com"})
        token = self.token_from(outbox[0])
        assert client.post("/api/complete-reset", json={"token": token, "new_password": "new-pass"}).status_code == 200
        res = client.post("/api/complete-reset", json={"token": token, "new_password": "other-pass"})
        assert res.status_code == 400 and "використане" in res.json()["detail"]

    def test_expired_link(self, client, db, user, outbox):
        client.post("/api/forgot-password", json={"email": "olha@example.com"})
        db("UPDATE password_resets SET expires_at = '2000-01-01 00:00:00'")
        res = client.post("/api/complete-reset", json={"token": self.token_from(outbox[0]), "new_password": "new-pass"})
        assert res.status_code == 400 and "Термін" in res.json()["detail"]

    def test_wrong_token(self, client, user):
        res = client.post("/api/complete-reset", json={"token": "fake", "new_password": "new-pass"})
        assert res.status_code == 400

    def test_short_password_rejected(self, client, user, outbox):
        client.post("/api/forgot-password", json={"email": "olha@example.com"})
        res = client.post("/api/complete-reset", json={"token": self.token_from(outbox[0]), "new_password": "123"})
        assert res.status_code == 400 and "6" in res.json()["detail"]

    def test_no_email_flood(self, client, user, outbox):
        for _ in range(5):
            client.post("/api/forgot-password", json={"email": "olha@example.com"})
        assert len(outbox) == 1   # не частіше одного листа на хвилину

    def test_new_password_invalidates_older_links(self, client, db, user, outbox):
        client.post("/api/forgot-password", json={"email": "olha@example.com"})
        first = self.token_from(outbox[0])
        db("UPDATE password_resets SET requested_at = '2000-01-01 00:00:00'")   # минула хвилина
        client.post("/api/forgot-password", json={"email": "olha@example.com"})
        second = self.token_from(outbox[1])
        assert client.post("/api/complete-reset", json={"token": second, "new_password": "new-pass"}).status_code == 200
        assert client.post("/api/complete-reset", json={"token": first, "new_password": "x-pass"}).status_code == 400

    def test_mail_failure_reported(self, client, user, monkeypatch):
        import main
        def broken(*a, **k):
            raise OSError("SMTP down")
        monkeypatch.setattr(main, "send_email", broken)
        assert client.post("/api/forgot-password", json={"email": "olha@example.com"}).status_code == 502


class TestMailer:
    def test_without_smtp_prints_instead_of_sending(self, monkeypatch, capsys):
        import mailer
        monkeypatch.delenv("SMTP_HOST", raising=False)
        assert mailer.send_email("a@b.c", "Тема", "посилання: http://x") is False
        assert "http://x" in capsys.readouterr().out

    def test_sends_via_smtp_with_starttls(self, monkeypatch):
        import mailer
        calls = []

        class FakeSMTP:
            def __init__(self, host, port, timeout=None): calls.append(("connect", host, port))
            def __enter__(self): return self
            def __exit__(self, *a): pass
            def starttls(self, context=None): calls.append(("starttls",))
            def login(self, user, password): calls.append(("login", user, password))
            def send_message(self, msg): calls.append(("send", msg["To"], msg["Subject"]))

        monkeypatch.setattr(mailer.smtplib, "SMTP", FakeSMTP)
        for k in ("SMTP_PORT", "SMTP_TLS"):
            monkeypatch.delenv(k, raising=False)
        monkeypatch.setenv("SMTP_HOST", "smtp.gmail.com")
        monkeypatch.setenv("SMTP_USER", "me@gmail.com")
        monkeypatch.setenv("SMTP_PASSWORD", "abcd efgh ijkl mnop")
        assert mailer.send_email("you@example.com", "Тема", "текст", "<b>html</b>") is True
        assert calls == [("connect", "smtp.gmail.com", 587), ("starttls",),
                         ("login", "me@gmail.com", "abcdefghijklmnop"), ("send", "you@example.com", "Тема")]


def test_cannot_register_as_admin(client):
    r = client.post("/api/register", json={"nickname": "hacker", "password": "secret123",
                                           "email": "h@example.com", "role": "admin"})
    assert r.status_code == 400
    r = client.post("/api/login", json={"nickname": "hacker", "password": "secret123"})
    assert r.status_code == 401
