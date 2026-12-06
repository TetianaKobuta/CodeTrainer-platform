"""
Створення (або зміна пароля) адміністратора CodeTrainer.

Через форму реєстрації адміністратором стати не можна, тому першого адміністратора
створюють на сервері:

    cd backend
    venv/bin/python create_admin.py              # спитає нікнейм, пошту і пароль
    venv/bin/python create_admin.py --nickname admin --email admin@example.com

Якщо користувач з таким нікнеймом уже є, йому встановлюється новий пароль,
роль "admin" і статус "підтверджено".
"""

import argparse
import getpass
import sys

import bcrypt

from main import get_db, run_migrations

MIN_LENGTH = 8


def ask_password():
    while True:
        first = getpass.getpass("Пароль адміністратора (символи не відображаються): ")
        if len(first) < MIN_LENGTH:
            print(f"Пароль має містити щонайменше {MIN_LENGTH} символів.")
            continue
        if getpass.getpass("Повторіть пароль: ") != first:
            print("Паролі не збігаються, спробуйте ще раз.")
            continue
        return first


def main():
    parser = argparse.ArgumentParser(description="Створити адміністратора CodeTrainer")
    parser.add_argument("--nickname")
    parser.add_argument("--email", default="")
    args = parser.parse_args()

    nickname = (args.nickname or input("Нікнейм адміністратора: ")).strip()
    if not nickname:
        print("Нікнейм не може бути порожнім.")
        sys.exit(1)
    email = args.email.strip() if args.nickname else input("Пошта (для скидання пароля, можна пропустити): ").strip()
    password = ask_password()
    hashed = bcrypt.hashpw(password.encode("utf-8"), bcrypt.gensalt(rounds=12, prefix=b"2b")).decode("utf-8")

    run_migrations()   # на чистій базі створює таблиці
    db = get_db()
    try:
        cursor = db.cursor()
        cursor.execute("SELECT id FROM users WHERE nickname = %s", (nickname,))
        row = cursor.fetchone()
        if row:
            cursor.execute(
                "UPDATE users SET password = %s, role = 'admin', is_approved = 1, email = COALESCE(NULLIF(%s, ''), email) WHERE id = %s",
                (hashed, email, row[0]))
            print(f"Користувача «{nickname}» оновлено: тепер це адміністратор з новим паролем.")
        else:
            cursor.execute(
                "INSERT INTO users (nickname, password, role, email, is_approved) VALUES (%s, %s, 'admin', %s, 1)",
                (nickname, hashed, email or f"{nickname}_admin@codetrainer.local"))
            print(f"Адміністратора «{nickname}» створено.")
        db.commit()
    finally:
        db.close()


if __name__ == "__main__":
    main()
