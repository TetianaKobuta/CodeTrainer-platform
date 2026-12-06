"""
Заповнення бази CodeTrainer демонстраційними даними.

УВАГА: скрипт ВИДАЛЯЄ всі дані (користувачів, класи, курси, завдання, рішення, коментарі)
і створює нові. Перед запуском зробіть резервну копію бази (phpMyAdmin -> Експорт).

Запуск (з папки backend, з активованим venv; MySQL у XAMPP має працювати):
    python seed_demo.py            # запитає підтвердження
    python seed_demo.py --yes      # без підтвердження
    python seed_demo.py --check    # лише перевірити еталонні рішення на тестах (база не змінюється)
    python seed_demo.py --email ваша.пошта@gmail.com
        # ваша пошта стане поштою учениці anna_koval, решта акаунтів отримають адреси
        # ваша.пошта+нікнейм@gmail.com - листи скидання пароля приходитимуть у вашу скриньку

Паролі всіх створених користувачів друкуються наприкінці.
"""
import argparse
import json
import sys

import bcrypt

# ----------------- ДАНІ -----------------

CLASSES = ["7-А", "7-Б", "8-А"]

PASSWORDS = {"admin": "admin123", "teacher": "teacher123", "student": "student123"}

# (нікнейм, роль, клас, підтверджений)
USERS = [
    ("admin", "admin", None, True),
    ("olena_teacher", "teacher", None, True),     # Python
    ("ihor_teacher", "teacher", None, True),
    ("anna_koval", "student", "7-А", True),
    ("maksym_shevchuk", "student", "7-А", True),
    ("sofiia_tkachuk", "student", "7-А", True),
    ("dmytro_bondar", "student", "7-Б", True),
    ("iryna_lysenko", "student", "7-Б", True),
    ("oleh_petrenko", "student", "8-А", True),
    ("yuliia_hnatiuk", "student", "8-А", True),
    ("bohdan_romaniuk", "student", "8-А", True),
    ("new_student", "student", None, False),      # чекає підтвердження адміністратора
    ("new_teacher", "teacher", None, False),      # чекає підтвердження адміністратора
]

I = lambda *names: [{"name": n, "type": "int"} for n in names]
F = lambda *names: [{"name": n, "type": "float"} for n in names]
S = lambda *names: [{"name": n, "type": "str"} for n in names]
L = lambda *names: [{"name": n, "type": "list"} for n in names]
T = lambda *rows: [{"args": list(r[:-1]), "expected": r[-1]} for r in rows]

# Кожне завдання: назва, умова, мова, параметри, тести, макс. оцінка, дедлайн, еталонне рішення
COURSES = [
    {
        "name": "Основи Python",
        "description": "Змінні, умови, цикли та списки. Перші програми з автоматичною перевіркою.",
        "classes": ["7-А", "7-Б"],
        "join_code": "PY7",
        "teacher": "olena_teacher",
        "tasks": [
            ("Привіт, світе", "Виведіть рядок Hello, world!", "python", [],
             T(("Hello, world!",)), 5, None, 'print("Hello, world!")'),
            ("Добуток двох чисел", "Програма отримує цілі числа a і b.\nВиведіть їхній добуток.", "python", I("a", "b"),
             T(("2", "4", "8"), ("3", "4", "12"), ("-5", "6", "-30")), 10, None, "print(a * b)"),
            ("Парне чи непарне", "Для цілого числа n виведіть «Парне» або «Непарне».", "python", I("n"),
             T(("4", "Парне"), ("7", "Непарне"), ("0", "Парне"), ("-3", "Непарне")), 10, None,
             'print("Парне" if n % 2 == 0 else "Непарне")'),
            ("Більше з двох чисел", "Виведіть більше з чисел a і b.", "python", I("a", "b"),
             T(("3", "7", "7"), ("10", "2", "10"), ("-5", "-1", "-1"), ("4", "4", "4")), 10, None, "print(max(a, b))"),
            ("Площа прямокутника", "Прямокутник має сторони w і h. Виведіть його площу.", "python", I("w", "h"),
             T(("3", "4", "12"), ("5", "5", "25"), ("10", "1", "10")), 10, "2026-12-20 23:59:00", "print(w * h)"),
            ("Довжина слова", "Виведіть кількість літер у слові word.", "python", S("word"),
             T(("кіт", "3"), ("програмування", "13"), ("Python", "6")), 10, None, "print(len(word))"),
            ("Сума елементів списку", "Програма отримує список цілих чисел nums.\nВиведіть суму його елементів.", "python",
             L("nums"), T(("1 2 3", "6"), ("10 -4", "6"), ("5", "5"), ("", "0")), 10, None, "print(sum(nums))"),
            ("Факторіал", "Виведіть n! (добуток чисел від 1 до n). Вважайте, що 0! = 1.", "python", I("n"),
             T(("0", "1"), ("5", "120"), ("10", "3628800")), 10, "2026-12-27 23:59:00",
             "result = 1\nfor i in range(2, n + 1):\n    result *= i\nprint(result)"),
            ("Квадрат числа", "Програма отримує ціле число n.\nВиведіть його квадрат.", "python", I("n"),
             T(("3", "9"), ("-4", "16"), ("0", "0")), 10, None, "print(n * n)"),
        ],
    },
    {
        "name": "Алгоритми на Python",
        "description": "Обробка списків і рядків, прості алгоритми.",
        "classes": ["8-А"],
        "join_code": "ALGO8",
        "teacher": "olena_teacher",
        "tasks": [
            ("Середнє арифметичне", "Виведіть середнє арифметичне дробових чисел a і b.", "python", F("a", "b"),
             T(("2", "4", "3"), ("1.5", "2.5", "2"), ("-1", "1", "0")), 10, None, "print((a + b) / 2)"),
            ("Сортування списку", "Виведіть елементи списку nums за зростанням через пробіл.", "python", L("nums"),
             T(("3 1 2", "1 2 3"), ("5 -1 4 0", "-1 0 4 5"), ("7", "7")), 10, None, "print(*sorted(nums))"),
            ("Кількість додатних", "Виведіть, скільки у списку nums додатних чисел.", "python", L("nums"),
             T(("1 -2 3", "2"), ("-1 -5", "0"), ("4 5 6 7", "4")), 10, None,
             "count = 0\nfor x in nums:\n    if x > 0:\n        count += 1\nprint(count)"),
            ("Паліндром", "Виведіть «Так», якщо слово word читається однаково з обох боків, інакше «Ні».", "python",
             S("word"), T(("шалаш", "Так"), ("кіт", "Ні"), ("level", "Так")), 10, None,
             'print("Так" if word == word[::-1] else "Ні")'),
            ("Сума цифр", "Виведіть суму цифр натурального числа n.", "python", I("n"),
             T(("123", "6"), ("9", "9"), ("1005", "6")), 10, None, "print(sum(int(d) for d in str(n)))"),
            ("Число Фібоначчі", "Виведіть n-те число Фібоначчі (F(1) = 1, F(2) = 1).", "python", I("n"),
             T(("1", "1"), ("2", "1"), ("10", "55"), ("20", "6765")), 15, "2026-12-30 23:59:00",
             "a, b = 0, 1\nfor _ in range(n):\n    a, b = b, a + b\nprint(a)"),
        ],
    },
    {
        "name": "JavaScript для початківців",
        "description": "Перші програми на JavaScript: числа, рядки, масиви. Вхід за кодом доступу.",
        "classes": [],               # без класів: курс бачать лише ті, хто ввів код
        "join_code": "JS2026",
        "teacher": "olena_teacher",
        "tasks": [
            ("Привіт, CodeTrainer", "Виведіть рядок CodeTrainer.", "javascript", [],
             T(("CodeTrainer",)), 5, None, 'console.log("CodeTrainer");'),
            ("Периметр квадрата", "Квадрат має сторону a. Виведіть його периметр.", "javascript", I("a"),
             T(("3", "12"), ("10", "40")), 10, None, "console.log(4 * a);"),
            ("Великими літерами", "Виведіть текст text великими літерами.", "javascript", S("text"),
             T(("hello", "HELLO"), ("Привіт", "ПРИВІТ")), 10, None, "console.log(text.toUpperCase());"),
            ("Слово навпаки", "Виведіть слово word задом наперед.", "javascript", S("word"),
             T(("abc", "cba"), ("Привіт", "тівирП")), 10, None, "console.log(word.split('').reverse().join(''));"),
            ("Сума парних", "Виведіть суму парних чисел масиву nums.", "javascript", L("nums"),
             T(("1 2 3 4", "6"), ("5 7", "0"), ("10 -2", "8")), 10, None,
             "let sum = 0;\nfor (const x of nums) {\n  if (x % 2 === 0) sum += x;\n}\nconsole.log(sum);"),
            ("Ділення", "Виведіть результат ділення a на b (дробові числа).", "javascript", F("a", "b"),
             T(("7", "2", "3.5"), ("1", "4", "0.25"), ("9", "3", "3")), 10, None, "console.log(a / b);"),
        ],
    },
]

# Учні, які приєдналися до курсу за кодом
ENROLLMENTS = [("JavaScript для початківців", "anna_koval"),
               ("Алгоритми на Python", "anna_koval"),
               ("JavaScript для початківців", "oleh_petrenko"),
               ("JavaScript для початківців", "dmytro_bondar")]

# Рішення: (курс, завдання, учень, код або None = еталонне, статус, оцінка або None = автоматично)
# статус: submitted - очікує перевірки, returned - повернуто, closed - завершено вчителем
SUBMISSIONS = [
    ("Основи Python", "Привіт, світе", "anna_koval", None, "closed", 5),
    ("Основи Python", "Привіт, світе", "maksym_shevchuk", None, "closed", 5),
    ("Основи Python", "Привіт, світе", "sofiia_tkachuk", 'print("Hello world")', "returned", None),
    ("Основи Python", "Привіт, світе", "dmytro_bondar", None, "submitted", None),
    ("Основи Python", "Добуток двох чисел", "anna_koval", None, "closed", 10),
    ("Основи Python", "Добуток двох чисел", "maksym_shevchuk", "print(a + b)", "returned", None),
    ("Основи Python", "Добуток двох чисел", "dmytro_bondar", "result = a * b\nprint(result)", "submitted", None),
    ("Основи Python", "Парне чи непарне", "anna_koval", None, "submitted", None),
    ("Основи Python", "Парне чи непарне", "iryna_lysenko", 'print("Парне")', "submitted", None),
    ("Основи Python", "Більше з двох чисел", "sofiia_tkachuk", "if a > b:\n    print(a)\nelse:\n    print(b)", "submitted", None),
    ("Алгоритми на Python", "Сортування списку", "oleh_petrenko", None, "closed", 10),
    ("Алгоритми на Python", "Паліндром", "oleh_petrenko", None, "submitted", None),
    ("Алгоритми на Python", "Паліндром", "yuliia_hnatiuk", 'print("Так")', "submitted", None),
    ("Алгоритми на Python", "Сума цифр", "bohdan_romaniuk", None, "submitted", None),
    ("JavaScript для початківців", "Периметр квадрата", "anna_koval", None, "closed", 10),
    ("JavaScript для початківців", "Слово навпаки", "oleh_petrenko", None, "submitted", None),
]

# Коментарі: (курс, завдання, учень, автор, роль, текст)
COMMENTS = [
    ("Основи Python", "Привіт, світе", "sofiia_tkachuk", "olena_teacher", "teacher",
     "Майже! Після Hello не вистачає коми."),
    ("Основи Python", "Привіт, світе", "sofiia_tkachuk", "sofiia_tkachuk", "student", "Дякую, зараз виправлю."),
    ("Основи Python", "Добуток двох чисел", "maksym_shevchuk", "olena_teacher", "teacher",
     "Уважно перечитай умову: потрібен добуток, а не сума."),
    ("Основи Python", "Добуток двох чисел", "anna_koval", "olena_teacher", "teacher",
     "Чудово, все правильно! Наступного разу спробуй додати коментар до коду."),
    ("Основи Python", "Добуток двох чисел", "anna_koval", "anna_koval", "student", "Дякую, спробую!"),
    ("JavaScript для початківців", "Периметр квадрата", "anna_koval", "olena_teacher", "teacher", "Молодець!"),
]

TABLES = ["submission_comments", "submissions", "course_enrollments", "tasks", "courses",
          "student_groups", "users", "`groups`"]


# ----------------- ДОПОМІЖНЕ -----------------

def find_task(course_name, title):
    course = next(c for c in COURSES if c["name"] == course_name)
    task = next(t for t in course["tasks"] if t[0] == title)
    return course, task


def check_reference_solutions():
    """Еталонне рішення кожного завдання має пройти всі його тести (за замовчуванням у режимі local)."""
    import os
    os.environ.setdefault("CODE_RUNNER", "local")
    from task_tests import build_header, outputs_match
    from code_runner import run_code
    ok = True
    for course in COURSES:
        for title, desc, lang, params, tests, *_rest, solution in course["tasks"]:
            program = build_header(lang, params, title, desc) + solution
            for t in tests:
                res = run_code(lang, program, args=t["args"])
                if not (res.ok and outputs_match(res.stdout, t["expected"])):
                    ok = False
                    print(f"  ПОМИЛКА: «{title}» {t['args']} -> очікувалось {t['expected']!r}, "
                          f"отримано {res.stdout.strip() or res.message()!r}")
    print("Еталонні рішення: усі тести пройдено ✅" if ok else "Є помилки в тестах ❌")
    return ok


def grade(course_name, title, code):
    """Оцінка, яку виставив би сервер: усі тести пройдено -> максимум, інакше 0."""
    import os
    os.environ.setdefault("CODE_RUNNER", "local")
    from task_tests import build_header, outputs_match
    from code_runner import run_code
    _, (t_title, desc, lang, params, tests, max_score, _d, _s) = find_task(course_name, title)
    if not tests:
        return 0, 0
    program = build_header(lang, params, t_title, desc) + code
    passed = all(outputs_match(r.stdout, t["expected"]) and r.ok
                 for t in tests for r in [run_code(lang, program, args=t["args"])])
    return (1, max_score) if passed else (0, 0)


def user_email(nickname, base_email):
    """Без --email - вигадана адреса; з --email - ваша пошта (з +нікнейм для всіх, крім anna_koval)."""
    if not base_email:
        return f"{nickname}@codetrainer.local"
    if nickname == "anna_koval":
        return base_email
    local, domain = base_email.split("@", 1)
    return f"{local}+{nickname}@{domain}"


def hash_password(password):
    return bcrypt.hashpw(password.encode("utf-8"), bcrypt.gensalt(rounds=12, prefix=b"2b")).decode("utf-8")


# ----------------- ЗАПОВНЕННЯ -----------------

def seed(base_email=None):
    import main   # налаштування бази з backend/.env

    print("Міграції (потрібні колонки й таблиці)...")
    main.run_migrations()

    db = main.get_db()
    cur = db.cursor()

    print("Видалення старих даних...")
    cur.execute("SET FOREIGN_KEY_CHECKS = 0")
    for table in TABLES:
        cur.execute(f"DELETE FROM {table}")
        cur.execute(f"ALTER TABLE {table} AUTO_INCREMENT = 1")
    cur.execute("SET FOREIGN_KEY_CHECKS = 1")

    print("Класи...")
    for name in CLASSES:
        cur.execute("INSERT INTO `groups` (name) VALUES (%s)", (name,))

    print("Користувачі...")
    hashes = {role: hash_password(pw) for role, pw in PASSWORDS.items()}
    for nickname, role, group, approved in USERS:
        cur.execute(
            "INSERT INTO users (nickname, password, role, email, is_approved, group_name) VALUES (%s, %s, %s, %s, %s, %s)",
            (nickname, hashes[role], role, user_email(nickname, base_email), 1 if approved else 0, group))

    print("Курси й завдання...")
    course_ids, task_ids = {}, {}
    for course in COURSES:
        cur.execute(
            "INSERT INTO courses (name, description, group_code, join_code, teacher_nickname) VALUES (%s, %s, %s, %s, %s)",
            (course["name"], course["description"], ", ".join(course["classes"]), course["join_code"], course["teacher"]))
        course_ids[course["name"]] = cur.lastrowid
        for title, desc, lang, params, tests, max_score, deadline, _solution in course["tasks"]:
            cur.execute(
                """INSERT INTO tasks (course_id, title, topic, description, params, tests, expected_output, input_data,
                                      language, is_private, access_code, task_type, function_name, has_deadline,
                                      deadline, max_score)
                   VALUES (%s, %s, %s, %s, %s, %s, '', '', %s, 0, '', 'argv', '', %s, %s, %s)""",
                (course_ids[course["name"]], title, "Загальне", desc,
                 json.dumps(params, ensure_ascii=False) if params else None,
                 json.dumps(tests, ensure_ascii=False) if tests else None,
                 lang, 1 if deadline else 0, deadline, max_score))
            task_ids[(course["name"], title)] = cur.lastrowid

    print("Приєднання за кодом...")
    for course_name, nickname in ENROLLMENTS:
        cur.execute("INSERT INTO course_enrollments (course_id, student_nickname) VALUES (%s, %s)",
                    (course_ids[course_name], nickname))

    print("Рішення учнів (перевірка на тестах)...")
    sub_ids = {}
    for course_name, title, student, code, status, score in SUBMISSIONS:
        _, task = find_task(course_name, title)
        code = code or task[-1]
        is_correct, auto_score = grade(course_name, title, code)
        cur.execute(
            "INSERT INTO submissions (task_id, student_nickname, code, is_correct, score, status) VALUES (%s, %s, %s, %s, %s, %s)",
            (task_ids[(course_name, title)], student, code, is_correct, auto_score if score is None else score, status))
        sub_ids[(course_name, title, student)] = cur.lastrowid

    print("Коментарі...")
    for course_name, title, student, author, role, text in COMMENTS:
        cur.execute(
            "INSERT INTO submission_comments (submission_id, author_nickname, author_role, text) VALUES (%s, %s, %s, %s)",
            (sub_ids[(course_name, title, student)], author, role, text))

    db.commit()
    cur.close()
    db.close()

    total_tasks = sum(len(c["tasks"]) for c in COURSES)
    print(f"\nГотово: {len(CLASSES)} класи, {len(USERS)} користувачів, {len(COURSES)} курси, "
          f"{total_tasks} завдань, {len(SUBMISSIONS)} рішень, {len(COMMENTS)} коментарів.\n")
    print_accounts(base_email)


def print_accounts(base_email=None):
    print("АКАУНТИ")
    print(f"{'Нікнейм':<18}{'Роль':<10}{'Клас':<7}{'Пароль':<13}{'Статус':<22}Пошта")
    for nickname, role, group, approved in USERS:
        status = "підтверджений" if approved else "чекає підтвердження"
        print(f"{nickname:<18}{role:<10}{group or '—':<7}{PASSWORDS[role]:<13}{status:<22}{user_email(nickname, base_email)}")
    print("\nКоди доступу до курсів:")
    for c in COURSES:
        who = ", ".join(c["classes"]) or "за кодом"
        print(f"  {c['name']:<28} {c['join_code']:<8} ({who})")


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description="Демонстраційні дані CodeTrainer")
    parser.add_argument("--yes", action="store_true", help="не питати підтвердження")
    parser.add_argument("--check", action="store_true", help="лише перевірити еталонні рішення")
    parser.add_argument("--email", help="ваша пошта для демо-акаунтів (щоб отримувати листи скидання пароля)")
    args = parser.parse_args()

    try:
        sys.stdout.reconfigure(encoding="utf-8")   # кирилиця в консолі Windows
    except Exception:
        pass

    if args.check:
        sys.exit(0 if check_reference_solutions() else 1)

    if not args.yes:
        print("⚠️  Скрипт ВИДАЛИТЬ усіх користувачів, класи, курси, завдання й рішення в базі CodeTrainer.")
        if input("Продовжити? Введіть «так»: ").strip().lower() != "так":
            print("Скасовано.")
            sys.exit(0)
    if args.email and "@" not in args.email:
        print("Некоректна пошта"); sys.exit(1)
    if not check_reference_solutions():
        sys.exit(1)
    seed(args.email)
