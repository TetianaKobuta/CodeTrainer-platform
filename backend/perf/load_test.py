"""
Навантажувальний тест працюючого сервера CodeTrainer.

Імітує кількох користувачів, які одночасно надсилають запити, і вимірює:
  - пропускну здатність (запитів за секунду, RPS);
  - час відповіді: середній, медіана (p50), p95, p99, максимум;
  - кількість помилок.

Сценарії:
  courses   GET  /api/courses                 - список курсів (читання з БД)
  tasks     GET  /api/tasks?course_id=...     - завдання курсу
  task      GET  /api/tasks/{id}              - одне завдання
  run       POST /api/run                     - запуск коду учня в пісочниці
  check     POST /api/tasks/check-tests       - перевірка рішення на 3 тестах

Запуск (сервер має працювати, у БД має бути завдання з параметрами a, b):
  python perf/load_test.py --task-id 3 --course-id 1
  python perf/load_test.py --task-id 3 --scenarios run --concurrency 1 4 8 --requests 40
  python perf/load_test.py --task-id 3 --out results.md

Потрібна лише стандартна бібліотека Python.
"""
import argparse
import json
import statistics
import time
import urllib.error
import urllib.parse
import urllib.request
import uuid
from concurrent.futures import ThreadPoolExecutor


def http(method, url, json_body=None, form=None, timeout=60):
    data, headers = None, {}
    if json_body is not None:
        data = json.dumps(json_body).encode()
        headers["Content-Type"] = "application/json"
    if form is not None:
        boundary = uuid.uuid4().hex
        parts = [f'--{boundary}\r\nContent-Disposition: form-data; name="{k}"\r\n\r\n{v}\r\n' for k, v in form.items()]
        data = ("".join(parts) + f"--{boundary}--\r\n").encode()
        headers["Content-Type"] = f"multipart/form-data; boundary={boundary}"
    req = urllib.request.Request(url, data=data, headers=headers, method=method)
    with urllib.request.urlopen(req, timeout=timeout) as resp:
        body = resp.read()
        return resp.status, body


def scenarios(base, course_id, task_id):
    tests = [{"args": ["2", "4"], "expected": "8"}, {"args": ["3", "4"], "expected": "12"},
             {"args": ["-5", "6"], "expected": "-30"}]
    return {
        "courses": ("GET /api/courses", lambda: http("GET", f"{base}/api/courses")),
        "tasks": ("GET /api/tasks?course_id", lambda: http("GET", f"{base}/api/tasks?course_id={course_id}")),
        "task": ("GET /api/tasks/{id}", lambda: http("GET", f"{base}/api/tasks/{task_id}")),
        "run": ("POST /api/run (пісочниця)",
                lambda: http("POST", f"{base}/api/run", form={"task_id": task_id, "code": "print(a * b)", "args": "6 7"})),
        "check": ("POST /api/tasks/check-tests (3 тести)",
                  lambda: http("POST", f"{base}/api/tasks/check-tests", json_body={
                      "language": "python", "params": [{"name": "a", "type": "int"}, {"name": "b", "type": "int"}],
                      "tests": tests, "code": "print(a * b)"})),
    }


def percentile(sorted_values, p):
    if not sorted_values:
        return 0.0
    k = (len(sorted_values) - 1) * p / 100
    lo, hi = int(k), min(int(k) + 1, len(sorted_values) - 1)
    return sorted_values[lo] + (sorted_values[hi] - sorted_values[lo]) * (k - lo)


def run_scenario(fn, requests, concurrency):
    def one(_):
        start = time.perf_counter()
        try:
            status, body = fn()
            ok = status == 200 and b'"status":"error"' not in body
        except (urllib.error.URLError, TimeoutError, ConnectionError):
            ok = False
        return (time.perf_counter() - start) * 1000, ok

    fn()  # прогрів
    started = time.perf_counter()
    with ThreadPoolExecutor(max_workers=concurrency) as pool:
        results = list(pool.map(one, range(requests)))
    wall = time.perf_counter() - started
    times = sorted(t for t, _ in results)
    return {
        "requests": requests, "concurrency": concurrency,
        "errors": sum(1 for _, ok in results if not ok),
        "rps": requests / wall,
        "avg": statistics.mean(times), "p50": percentile(times, 50), "p95": percentile(times, 95),
        "p99": percentile(times, 99), "max": times[-1],
    }


def main():
    ap = argparse.ArgumentParser(description="Навантажувальний тест CodeTrainer")
    ap.add_argument("--base-url", default="http://127.0.0.1:8000")
    ap.add_argument("--course-id", type=int, default=1)
    ap.add_argument("--task-id", type=int, required=True, help="завдання з параметрами a, b (int)")
    ap.add_argument("--scenarios", nargs="+", default=["courses", "tasks", "task", "run", "check"])
    ap.add_argument("--concurrency", nargs="+", type=int, default=[1, 4, 8, 16])
    ap.add_argument("--requests", type=int, default=100, help="запитів на кожен рівень (для run/check - удвічі менше)")
    ap.add_argument("--out", help="зберегти таблицю результатів у Markdown-файл")
    args = ap.parse_args()

    all_scenarios = scenarios(args.base_url.rstrip("/"), args.course_id, args.task_id)
    header = "| Сценарій | Одночасно | Запитів | Помилок | RPS | Середнє, мс | p50, мс | p95, мс | p99, мс | Макс, мс |"
    lines = [header, "|" + "---|" * 10]
    print(header)
    for key in args.scenarios:
        name, fn = all_scenarios[key]
        n = args.requests if key in ("courses", "tasks", "task") else max(10, args.requests // 2)
        for c in args.concurrency:
            r = run_scenario(fn, n, c)
            line = (f"| {name} | {c} | {r['requests']} | {r['errors']} | {r['rps']:.1f} | {r['avg']:.1f} | "
                    f"{r['p50']:.1f} | {r['p95']:.1f} | {r['p99']:.1f} | {r['max']:.1f} |")
            lines.append(line)
            print(line, flush=True)

    if args.out:
        with open(args.out, "w", encoding="utf-8") as f:
            f.write("\n".join(lines) + "\n")
        print(f"\nЗбережено: {args.out}")


if __name__ == "__main__":
    main()
