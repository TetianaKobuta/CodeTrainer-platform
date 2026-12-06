"""
Параметри й тести завдань.

Вчитель задає ПАРАМЕТРИ завдання (назва + тип), наприклад a: int, b: int,
і ТЕСТИ: значення параметрів + очікуваний результат:

    params = [{"name": "a", "type": "int"}, {"name": "b", "type": "int"}]
    tests  = [{"args": ["2", "4"], "expected": "8"},
              {"args": ["3", "4"], "expected": "12"}]

Програма учня запускається з аргументами командного рядка:

    python student_answer.py 2 4      ->  має вивести 8

Перед кодом учня автоматично додається ЗАГОЛОВОК (учень бачить його, але не редагує;
import sys з'являється лише тоді, коли в завданні є параметри):

    import sys

    a = int(sys.argv[1])
    b = int(sys.argv[2])

Завдання може не мати параметрів (тести лише з очікуваним виводом) або не мати тестів
зовсім - тоді рішення оцінює вчитель вручну.

Для сумісності підтримується і старий текстовий формат тестів: "2 4: 8" по рядку на тест.
"""

import json
import keyword
import re
import shlex


class TestsFormatError(ValueError):
    pass


MAX_PARAMS = 10
MAX_TESTS = 50

# тип параметра -> як він читається з аргументу командного рядка
PARAM_TYPES = {
    "int":   {"label": "ціле число",          "py": "int({arg})",                          "js": "parseInt({arg}, 10)"},
    "float": {"label": "дробове число",       "py": "float({arg})",                        "js": "Number({arg})"},
    "str":   {"label": "рядок",               "py": "{arg}",                               "js": "{arg}"},
    "list":  {"label": "список цілих чисел",  "py": "[int(x) for x in {arg}.split()]",
              "js": "{arg}.split(/\\s+/).filter(Boolean).map(Number)"},
}

_RESERVED = {"sys", "print", "input", "len", "int", "float", "str", "list", "range", "process",
             "console", "require", "const", "let", "var", "function", "return", "Number"}


# ----------------- ПАРАМЕТРИ -----------------

def parse_params(value):
    """Список параметрів [{"name", "type"}] з JSON-рядка або списку. Кидає TestsFormatError."""
    if value in (None, "", []):
        return []
    if isinstance(value, str):
        try:
            value = json.loads(value)
        except ValueError:
            raise TestsFormatError("Параметри збережено в неправильному форматі")
    if not isinstance(value, list):
        raise TestsFormatError("Параметри мають бути списком")
    if len(value) > MAX_PARAMS:
        raise TestsFormatError(f"Забагато параметрів (максимум {MAX_PARAMS})")
    params, names = [], set()
    for i, p in enumerate(value, start=1):
        name = str((p or {}).get("name", "")).strip()
        ptype = str((p or {}).get("type", "str")).strip() or "str"
        if not re.fullmatch(r"[A-Za-z_][A-Za-z0-9_]*", name):
            raise TestsFormatError(f"Параметр {i}: назва має складатися з латинських літер, цифр і _ (наприклад a або numbers)")
        if keyword.iskeyword(name) or name in _RESERVED:
            raise TestsFormatError(f"Параметр {i}: назву «{name}» використовувати не можна")
        if name in names:
            raise TestsFormatError(f"Параметр «{name}» повторюється")
        if ptype not in PARAM_TYPES:
            raise TestsFormatError(f"Параметр «{name}»: невідомий тип {ptype}")
        names.add(name)
        params.append({"name": name, "type": ptype})
    return params


def _check_value(param, value, test_no):
    ptype, name = param["type"], param["name"]
    try:
        if ptype == "int":
            int(value)
        elif ptype == "float":
            float(value)
        elif ptype == "list":
            [int(x) for x in value.split()]
    except ValueError:
        raise TestsFormatError(
            f"Тест {test_no}: значення «{value}» для {name} не є типом «{PARAM_TYPES[ptype]['label']}»")


# ----------------- ТЕСТИ -----------------

def _parse_text_tests(text):
    """Старий формат: "2 4: 8" по одному тесту на рядок."""
    tests = []
    for number, raw in enumerate(text.splitlines(), start=1):
        line = raw.strip()
        if not line or line.startswith("#"):
            continue
        if ":" not in line:
            raise TestsFormatError(f"Рядок {number}: немає двокрапки (формат: 2 4: 8)")
        args_part, expected = line.split(":", 1)
        try:
            args = shlex.split(args_part)
        except ValueError:
            raise TestsFormatError(f"Рядок {number}: незакриті лапки в аргументах")
        if not expected.strip():
            raise TestsFormatError(f"Рядок {number}: не вказано очікуваний результат")
        tests.append({"args": args, "expected": expected.strip()})
    return tests


def parse_tests(value, params=None):
    """
    Тести з JSON-рядка, списку або старого текстового формату.
    Якщо передано params - перевіряє кількість і типи значень.
    """
    if value in (None, "", []):
        tests = []
    elif isinstance(value, list):
        tests = value
    elif isinstance(value, str) and value.lstrip().startswith("["):
        try:
            tests = json.loads(value)
        except ValueError:
            raise TestsFormatError("Тести збережено в неправильному форматі")
    else:
        tests = _parse_text_tests(str(value))

    if len(tests) > MAX_TESTS:
        raise TestsFormatError(f"Забагато тестів (максимум {MAX_TESTS})")

    result = []
    for i, t in enumerate(tests, start=1):
        args = [str(a) for a in (t or {}).get("args", [])]
        expected = str((t or {}).get("expected", "")).strip()
        if expected == "":
            raise TestsFormatError(f"Тест {i}: не вказано очікуваний результат")
        if params is not None and params:
            if len(args) != len(params):
                raise TestsFormatError(f"Тест {i}: потрібно {len(params)} значень параметрів, а вказано {len(args)}")
            for p, a in zip(params, args):
                # порожній рядок чи порожній список - допустимі значення, число - ні
                if a.strip() == "" and p["type"] in ("int", "float"):
                    raise TestsFormatError(f"Тест {i}: не вказано значення параметра {p['name']}")
                _check_value(p, a, i)
        result.append({"args": args, "expected": expected})
    return result


def tests_to_json(tests):
    return json.dumps(tests, ensure_ascii=False)


# ----------------- ЗАГОЛОВОК КОДУ -----------------

def _short_description(text, max_lines=3, max_len=100):
    lines = [l.strip() for l in str(text or "").splitlines() if l.strip()]
    out = [l if len(l) <= max_len else l[:max_len - 1] + "…" for l in lines[:max_lines]]
    if len(lines) > max_lines:
        out.append("…")
    return out


def build_header(language, params, title="", description=""):
    """
    Незмінна частина програми, яку учень бачить над своїм кодом:
    коротка умова (коментар), import і читання параметрів з аргументів.
    Завжди закінчується порожнім рядком, тож код учня починається з нового рядка.
    """
    js = language == "javascript"
    comment = "//" if js else "#"
    lines = []
    if title:
        lines.append(f"{comment} Завдання: {title}")
    lines += [f"{comment} {l}" for l in _short_description(description)]
    if params:
        if lines:
            lines.append("")
        if not js:
            lines += ["import sys", ""]   # sys потрібен лише для читання параметрів
        for i, p in enumerate(params):
            arg = f"process.argv[{i + 2}]" if js else f"sys.argv[{i + 1}]"
            expr = PARAM_TYPES[p["type"]]["js" if js else "py"].format(arg=arg)
            lines.append(f"const {p['name']} = {expr};" if js else f"{p['name']} = {expr}")
    text = "\n".join(lines).rstrip("\n")
    return text + "\n\n" if text else ""


# ----------------- ЗАПУСК І ПОРІВНЯННЯ -----------------

def _quote(arg):
    # у лапки беремо лише аргументи з пробілами чи спецсимволами (кирилиця - без лапок)
    return arg if re.fullmatch(r"[^\s'\"\\$`;&|<>()*?!#]+", arg) else shlex.quote(arg)


def command_line(language, args):
    """Як виглядає запуск для людини: python student_answer.py 2 4"""
    program = "node student_answer.js" if language == "javascript" else "python student_answer.py"
    return " ".join([program, *map(_quote, args)])


def _normalize(text):
    # будь-які пробіли й переноси рядків вважаються одним пробілом:
    # вивід "1\n2\n3" дорівнює очікуваному "1 2 3"
    return re.sub(r"\s+", " ", str(text or "")).strip()


def _as_number(text):
    try:
        return float(text)
    except ValueError:
        return None


def outputs_match(actual, expected):
    """
    Порівнює вивід програми з очікуваним результатом:
    - зайві пробіли, переноси рядків і порожні рядки не враховуються
      (вивід у кілька рядків 1/2/3 зараховується як "1 2 3");
    - числа порівнюються як числа (8 == 8.0).
    """
    a, e = _normalize(actual), _normalize(expected)
    if a == e:
        return True
    an, en = _as_number(a), _as_number(e)
    return an is not None and en is not None and abs(an - en) < 1e-9
