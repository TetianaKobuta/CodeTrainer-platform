"""
Надсилання листів (скидання пароля) через SMTP.

Налаштування в backend/.env (див. .env.example):
    SMTP_HOST=smtp.gmail.com
    SMTP_PORT=587
    SMTP_USER=ваша.пошта@gmail.com
    SMTP_PASSWORD=пароль застосунку Gmail (16 символів, без пробілів)
    SMTP_FROM=CodeTrainer <ваша.пошта@gmail.com>     (необов'язково)
    SMTP_TLS=starttls        (starttls - порт 587, ssl - порт 465, none - локальний тестовий сервер)
    FRONTEND_URL=http://localhost:3000

Якщо SMTP не налаштовано, лист не надсилається, а його текст (з посиланням)
друкується в терміналі сервера — зручно для розробки.
"""
import os
import smtplib
import ssl
from email.message import EmailMessage
from email.utils import formataddr


def smtp_configured():
    return bool(os.getenv("SMTP_HOST"))


def send_email(to, subject, text, html=None):
    """Надсилає лист. Повертає True, якщо лист відправлено через SMTP."""
    if not smtp_configured():
        print("\n📧 SMTP не налаштовано — лист НЕ надіслано. Його текст:")
        print(f"   Кому: {to}\n   Тема: {subject}\n" + "\n".join("   " + l for l in text.splitlines()) + "\n")
        return False

    user = os.getenv("SMTP_USER", "")
    msg = EmailMessage()
    msg["Subject"] = subject
    msg["From"] = os.getenv("SMTP_FROM") or formataddr(("CodeTrainer", user or "codetrainer@localhost"))
    msg["To"] = to
    msg.set_content(text)
    if html:
        msg.add_alternative(html, subtype="html")

    host = os.getenv("SMTP_HOST")
    port = int(os.getenv("SMTP_PORT", "587"))
    password = os.getenv("SMTP_PASSWORD", "").replace(" ", "")   # Gmail показує пароль групами з пробілами
    mode = os.getenv("SMTP_TLS", "ssl" if port == 465 else "starttls").lower()
    context = ssl.create_default_context()

    smtp_class = smtplib.SMTP_SSL if mode == "ssl" else smtplib.SMTP
    kwargs = {"context": context} if mode == "ssl" else {}
    with smtp_class(host, port, timeout=20, **kwargs) as smtp:
        if mode == "starttls":
            smtp.starttls(context=context)
        if user and password:
            smtp.login(user, password)
        smtp.send_message(msg)
    return True


def reset_email(nickname, link, minutes):
    """Текст і HTML листа для скидання пароля."""
    text = (
        f"Вітаємо, {nickname}!\n\n"
        f"Ви (або хтось інший) попросили скинути пароль до акаунта «{nickname}» у CodeTrainer.\n"
        f"Щоб встановити новий пароль, перейдіть за посиланням (діє {minutes} хвилин):\n\n"
        f"{link}\n\n"
        "Якщо ви не просили скидання пароля, просто проігноруйте цей лист — пароль не зміниться.\n\n"
        "— CodeTrainer"
    )
    html = f"""\
<div style="font-family:Arial,sans-serif;max-width:520px;margin:0 auto;padding:24px;color:#0f172a">
  <h2 style="color:#d97706;margin:0 0 16px">CodeTrainer</h2>
  <p>Вітаємо, <b>{nickname}</b>!</p>
  <p>Ви (або хтось інший) попросили скинути пароль до акаунта <b>{nickname}</b>.</p>
  <p style="margin:28px 0">
    <a href="{link}" style="background:#f59e0b;color:#0f172a;padding:12px 22px;border-radius:10px;
       text-decoration:none;font-weight:bold">Встановити новий пароль</a>
  </p>
  <p style="color:#475569;font-size:13px">Посилання діє {minutes} хвилин і спрацює лише один раз.<br>
  Якщо кнопка не працює, скопіюйте адресу: <br><a href="{link}">{link}</a></p>
  <p style="color:#475569;font-size:13px">Якщо ви не просили скидання пароля, просто проігноруйте цей лист.</p>
</div>"""
    return text, html
