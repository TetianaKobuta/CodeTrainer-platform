"""
Безпечний запуск коду учнів (пісочниця).

Код учня ніколи не можна запускати просто на сервері: він може видалити файли,
прочитати базу даних, завантажити шкідливу програму чи "повісити" сервер.
Тому код виконується в ізольованому середовищі. Підтримуються три режими
(обираються змінною середовища CODE_RUNNER):

  judge0  - код надсилається у Judge0 (окремий сервіс-пісочниця;
            свій сервер через Docker або хмарний Judge0 на RapidAPI);
  docker  - код запускається в одноразовому Docker-контейнері
            без мережі, з обмеженням пам'яті, процесора та часу;
  local   - код запускається прямо на комп'ютері (НЕБЕЗПЕЧНО,
            лише для розробки, коли немає ні Judge0, ні Docker).

Налаштування можна записати у файл backend/.env (див. backend/.env.example).
"""

import base64
import json
import os
import shlex
import shutil
import subprocess
import sys
import tempfile
import time
import urllib.error
import urllib.request
import uuid
from dataclasses import dataclass


# ----------------- НАЛАШТУВАННЯ -----------------

def _load_env_file():
    """Читає backend/.env (рядки KEY=VALUE). Вже задані змінні не перезаписує."""
    path = os.path.join(os.path.dirname(os.path.abspath(__file__)), ".env")
    if not os.path.exists(path):
        return
    with open(path, encoding="utf-8") as f:
        for line in f:
            line = line.strip()
            if not line or line.startswith("#") or "=" not in line:
                continue
            key, value = line.split("=", 1)
            os.environ.setdefault(key.strip(), value.strip().strip('"').strip("'"))


_load_env_file()

RUNNER = os.getenv("CODE_RUNNER", "docker").lower()
TIME_LIMIT = float(os.getenv("CODE_TIME_LIMIT", "3"))          # секунд на один запуск
MEMORY_LIMIT_MB = int(os.getenv("CODE_MEMORY_LIMIT_MB", "128"))
MAX_CODE_LENGTH = 20_000                                        # символів
MAX_OUTPUT_LENGTH = 10_000                                      # символів виводу, які показуємо

# Judge0
JUDGE0_URL = os.getenv("JUDGE0_URL", "http://localhost:2358").rstrip("/")
JUDGE0_API_KEY = os.getenv("JUDGE0_API_KEY", "")
JUDGE0_LANGUAGE_IDS = {
    # 71 = Python 3.8, 63 = JavaScript (Node.js 12) у Judge0 CE
    "python": int(os.getenv("JUDGE0_PYTHON_ID", "71")),
    "javascript": int(os.getenv("JUDGE0_JAVASCRIPT_ID", "63")),
}

# Docker
DOCKER_IMAGES = {
    "python": os.getenv("DOCKER_PYTHON_IMAGE", "python:3.12-alpine"),
    "javascript": os.getenv("DOCKER_JAVASCRIPT_IMAGE", "node:22-alpine"),
}

SUPPORTED_LANGUAGES = ("python", "javascript")

# Під якою назвою зберігається програма учня (sys.argv[0] у Python)
SOURCE_FILES = {"python": "student_answer.py", "javascript": "student_answer.js"}
INTERPRETERS = {"python": ["python", "-I"], "javascript": ["node"]}
MAX_ARGS_LENGTH = 2_000


@dataclass
class RunResult:
    stdout: str
    stderr: str
    # ok | runtime_error | timeout | compile_error | internal_error
    status: str

    @property
    def ok(self):
        return self.status == "ok"

    def message(self):
        """Що показати учню, якщо програма не відпрацювала нормально."""
        if self.status == "timeout":
            return f"Перевищено ліміт часу ({TIME_LIMIT:g} с) або пам'яті ({MEMORY_LIMIT_MB} МБ)"
        return self.stderr or self.stdout or "Помилка виконання"


def _truncate(text):
    text = text or ""
    if len(text) > MAX_OUTPUT_LENGTH:
        return text[:MAX_OUTPUT_LENGTH] + "\n... (вивід обрізано)"
    return text


# ----------------- ПІДГОТОВКА ПРОГРАМИ -----------------

def build_function_test(language, code, function_name, args):
    """
    Для завдань типу "function": додає до коду учня виклик його функції
    з аргументами тесту та друк результату.
    """
    if language == "javascript":
        return f"""{code}
;(() => {{
  if (typeof {function_name} !== 'function') {{ console.log('Function not found'); return; }}
  try {{
    const __r = {function_name}({args});
    console.log(typeof __r === 'object' && __r !== null ? JSON.stringify(__r) : String(__r));
  }} catch (e) {{
    console.log('Runtime Error:', e.message);
  }}
}})();
"""
    # Python: код учня виконується як окремий модуль (як раніше через importlib),
    # тож блок if __name__ == "__main__" у його коді не запускається.
    return f"""import sys
__student_code = {json.dumps(code)}
__ns = {{"__name__": "student_solution"}}
try:
    exec(compile(__student_code, "solution.py", "exec"), __ns)
except Exception as e:
    print("Runtime Error:", e)
    sys.exit(0)
if not callable(__ns.get({json.dumps(function_name)})):
    print("Function not found")
else:
    try:
        print(__ns[{json.dumps(function_name)}]({args}))
    except Exception as e:
        print("Runtime Error:", e)
"""


# ----------------- РЕЖИМ 1: JUDGE0 -----------------

def _b64(text):
    return base64.b64encode((text or "").encode("utf-8")).decode("ascii")


def _unb64(text):
    return base64.b64decode(text).decode("utf-8", errors="replace") if text else ""


def _judge0_request(method, path, body=None):
    headers = {"Content-Type": "application/json"}
    if "rapidapi.com" in JUDGE0_URL:
        headers["X-RapidAPI-Key"] = JUDGE0_API_KEY
        headers["X-RapidAPI-Host"] = JUDGE0_URL.split("//", 1)[-1].split("/", 1)[0]
    elif JUDGE0_API_KEY:
        headers["X-Auth-Token"] = JUDGE0_API_KEY
    data = json.dumps(body).encode("utf-8") if body is not None else None
    req = urllib.request.Request(JUDGE0_URL + path, data=data, headers=headers, method=method)
    with urllib.request.urlopen(req, timeout=TIME_LIMIT + 30) as resp:
        return json.loads(resp.read().decode("utf-8"))


def _run_judge0(language, source, stdin, args):
    body = {
        "source_code": _b64(source),
        "language_id": JUDGE0_LANGUAGE_IDS[language],
        "stdin": _b64(stdin),
        # аргументи командного рядка: sys.argv[1:] / process.argv.slice(2)
        "command_line_arguments": shlex.join(args),
        "cpu_time_limit": TIME_LIMIT,
        "wall_time_limit": TIME_LIMIT * 3,
        "memory_limit": MEMORY_LIMIT_MB * 1024,   # Judge0 рахує в КБ
    }
    try:
        res = _judge0_request("POST", "/submissions?base64_encoded=true&wait=true", body)
        # Якщо сервер не чекає результату (wait вимкнено), опитуємо його за токеном
        deadline = time.time() + TIME_LIMIT * 3 + 30
        while res.get("status", {}).get("id", 1) in (1, 2) and time.time() < deadline:
            time.sleep(0.5)
            res = _judge0_request("GET", f"/submissions/{res['token']}?base64_encoded=true")
    except urllib.error.HTTPError as e:
        detail = e.read().decode("utf-8", errors="replace")[:300]
        return RunResult("", f"Judge0 повернув помилку {e.code}: {detail}", "internal_error")
    except Exception as e:
        return RunResult("", f"Не вдалося з'єднатися з Judge0 ({JUDGE0_URL}): {e}", "internal_error")

    status_id = res.get("status", {}).get("id")
    stdout = _unb64(res.get("stdout"))
    stderr = _unb64(res.get("stderr")) or _unb64(res.get("compile_output"))
    if status_id == 3:                    # Accepted
        return RunResult(stdout, stderr, "ok")
    if status_id == 5:                    # Time Limit Exceeded
        return RunResult(stdout, stderr, "timeout")
    if status_id == 6:                    # Compilation Error
        return RunResult(stdout, stderr, "compile_error")
    if status_id in (13, 14) or status_id is None:
        message = _unb64(res.get("message")) or res.get("status", {}).get("description", "")
        return RunResult(stdout, stderr or f"Помилка Judge0: {message}", "internal_error")
    # 7-12: Runtime Error (у т.ч. перевищення пам'яті)
    return RunResult(stdout, stderr or res["status"].get("description", ""), "runtime_error")


# ----------------- РЕЖИМ 2: DOCKER -----------------

def _run_docker(language, source, stdin, args):
    name = f"codetrainer_{uuid.uuid4().hex[:12]}"
    filename = SOURCE_FILES[language]
    limit = str(int(TIME_LIMIT + 0.999))
    # Код учня передається у змінній середовища, всередині контейнера записується
    # у /tmp/student_answer.py і запускається як `python student_answer.py <аргументи>`.
    # Аргументи передаються окремо ("$@"), тож їх не можна використати для ін'єкції команд.
    script = (
        f'printf "%s" "$STUDENT_CODE" > /tmp/{filename} && cd /tmp && '
        f'exec timeout -s KILL {limit} {" ".join(INTERPRETERS[language])} {filename} "$@"'
    )

    command = [
        "docker", "run", "--rm", "-i", "--init",
        "--name", name,
        "--network", "none",                       # без доступу до інтернету
        "--memory", f"{MEMORY_LIMIT_MB}m",
        "--memory-swap", f"{MEMORY_LIMIT_MB}m",
        "--cpus", "0.5",
        "--pids-limit", "64",                      # захист від "fork bomb"
        "--read-only",                             # файлову систему не можна змінити
        "--tmpfs", "/tmp:rw,size=16m",
        "--user", "65534:65534",                   # користувач nobody, не root
        "--cap-drop", "ALL",
        "--security-opt", "no-new-privileges",
        "-e", "HOME=/tmp",
        "-e", f"STUDENT_CODE={source}",
        DOCKER_IMAGES[language],
        "sh", "-c", script, "sh", *args,
    ]
    try:
        proc = subprocess.run(
            command, input=stdin or "", capture_output=True,
            text=True, encoding="utf-8", errors="replace",
            timeout=TIME_LIMIT + 20,               # запас на старт контейнера
        )
    except subprocess.TimeoutExpired:
        subprocess.run(["docker", "kill", name], capture_output=True)
        return RunResult("", "", "timeout")
    except FileNotFoundError:
        return RunResult("", "Docker не встановлено або його немає в PATH", "internal_error")

    if proc.returncode == 137:                     # процес убито: час або пам'ять
        return RunResult(proc.stdout, proc.stderr, "timeout")
    if proc.returncode == 125:                     # помилка самого Docker
        return RunResult("", f"Помилка Docker (чи запущено Docker Desktop?): {proc.stderr.strip()}",
                         "internal_error")
    if proc.returncode != 0:
        return RunResult(proc.stdout, proc.stderr, "runtime_error")
    return RunResult(proc.stdout, proc.stderr, "ok")


# ----------------- РЕЖИМ 3: LOCAL (небезпечно) -----------------

def _run_local(language, source, stdin, args):
    interpreter = sys.executable if language == "python" else "node"
    filename = SOURCE_FILES[language]
    workdir = tempfile.mkdtemp(prefix="codetrainer_")
    path = os.path.join(workdir, filename)
    try:
        with open(path, "w", encoding="utf-8") as f:
            f.write(source)
        # На Windows Python за замовчуванням пише у cp1251, а ми читаємо UTF-8,
        # тому примусово вмикаємо UTF-8, інакше кирилиця у виводі ламається.
        env = {**os.environ, "PYTHONIOENCODING": "utf-8", "PYTHONUTF8": "1"}
        proc = subprocess.run(
            [interpreter, filename, *args], input=stdin or "", capture_output=True, cwd=workdir,
            text=True, encoding="utf-8", errors="replace", timeout=TIME_LIMIT, env=env,
        )
    except subprocess.TimeoutExpired:
        return RunResult("", "", "timeout")
    except FileNotFoundError:
        return RunResult("", f"Не знайдено інтерпретатор: {interpreter}", "internal_error")
    finally:
        shutil.rmtree(workdir, ignore_errors=True)
    return RunResult(proc.stdout, proc.stderr, "ok" if proc.returncode == 0 else "runtime_error")


# ----------------- ГОЛОВНА ФУНКЦІЯ -----------------

_BACKENDS = {"judge0": _run_judge0, "docker": _run_docker, "local": _run_local}

if RUNNER not in _BACKENDS:
    raise RuntimeError(f"Невідомий CODE_RUNNER={RUNNER}. Допустимі значення: judge0, docker, local")
if RUNNER == "local":
    print("⚠️  CODE_RUNNER=local: код учнів виконується БЕЗ ізоляції. Лише для розробки!")
else:
    print(f"🔒 Код учнів виконується в пісочниці: {RUNNER}")


def run_code(language, source, stdin="", args=None):
    """
    Запускає програму в пісочниці й повертає RunResult.
    args - аргументи командного рядка: run_code("python", code, args=["2", "4"])
    працює як `python student_answer.py 2 4`.
    """
    args = [str(a) for a in (args or [])]
    language = (language or "python").lower()
    if language not in SUPPORTED_LANGUAGES:
        return RunResult("", f"Мова {language} не підтримується", "internal_error")
    if len(source) > MAX_CODE_LENGTH + 2_000:
        return RunResult("", f"Код задовгий (максимум {MAX_CODE_LENGTH} символів)", "internal_error")
    if sum(len(a) + 1 for a in args) > MAX_ARGS_LENGTH:
        return RunResult("", f"Аргументи задовгі (максимум {MAX_ARGS_LENGTH} символів)", "internal_error")
    result = _BACKENDS[RUNNER](language, source, stdin, args)
    result.stdout = _truncate(result.stdout)
    result.stderr = _truncate(result.stderr)
    return result


def warm_up():
    """
    Перший запуск контейнера після завантаження образу може тривати кілька секунд
    і впертися в ліміт часу. Тому під час старту сервера один раз запускаємо
    порожню програму кожною мовою у фоновому потоці.
    """
    if RUNNER == "local":
        return
    import threading

    def _warm():
        for language in SUPPORTED_LANGUAGES:
            _BACKENDS[RUNNER](language, "", "", [])
        print("🔥 Пісочницю підготовлено")

    threading.Thread(target=_warm, daemon=True).start()
