"""
Тести продуктивності з лімітами часу (запуск: pytest -m perf -s).

Ліміти навмисно з запасом: тести мають ловити помітне сповільнення
(наприклад, випадковий квадратичний алгоритм або зайвий запуск процесу), а не
залежати від швидкості конкретного комп'ютера. Виміряні значення друкуються (-s).
"""
import statistics
import time
from concurrent.futures import ThreadPoolExecutor

import pytest

import code_runner
from task_tests import build_header, outputs_match, parse_tests
from tests.conftest import docker_available

pytestmark = pytest.mark.perf

PARAMS = [{"name": "a", "type": "int"}, {"name": "b", "type": "int"}]


def measure(fn, repeat):
    """Час кожного виклику, мс."""
    times = []
    for _ in range(repeat):
        start = time.perf_counter()
        fn()
        times.append((time.perf_counter() - start) * 1000)
    return times


def report(name, times):
    times = sorted(times)
    p95 = times[min(len(times) - 1, int(len(times) * 0.95))]
    print(f"\n  {name}: n={len(times)}  медіана={statistics.median(times):.3f} мс  "
          f"p95={p95:.3f} мс  макс={times[-1]:.3f} мс")
    return statistics.median(times), p95


# ----------------- обробка тестів завдань (чисті функції) -----------------

def test_parse_50_tests_fast():
    tests = [{"args": [str(i), str(i + 1)], "expected": str(i * (i + 1))} for i in range(50)]
    median, _ = report("parse_tests (50 тестів)", measure(lambda: parse_tests(tests, PARAMS), 300))
    assert median < 5


def test_outputs_match_fast():
    median, _ = report("outputs_match", measure(lambda: outputs_match("1\n2\n3\n", "1 2 3"), 5000))
    assert median < 0.1


def test_build_header_fast():
    median, _ = report("build_header", measure(lambda: build_header("python", PARAMS, "T", "опис\n" * 10), 5000))
    assert median < 0.2


# ----------------- запуск коду -----------------

def test_local_run_latency():
    median, _ = report("run_code local (print)", measure(lambda: code_runner.run_code("python", "print(1)"), 15))
    assert median < 1000


@pytest.mark.skipif(not docker_available(), reason="Docker недоступний")
def test_docker_run_latency(monkeypatch):
    run = code_runner._BACKENDS["docker"]
    run("python", "", "", [])  # прогрів (перший запуск контейнера повільніший)
    median, p95 = report("пісочниця Docker (print)", measure(lambda: run("python", "print(1)", "", []), 10))
    assert median < 3000 and p95 < 5000


@pytest.mark.skipif(not docker_available(), reason="Docker недоступний")
def test_docker_parallel_runs():
    """8 одночасних запусків у пісочниці мають завершитися значно швидше, ніж 8 послідовних."""
    run = code_runner._BACKENDS["docker"]
    run("python", "", "", [])
    one = statistics.median(measure(lambda: run("python", "print(1)", "", []), 3))
    start = time.perf_counter()
    with ThreadPoolExecutor(max_workers=8) as pool:
        results = list(pool.map(lambda _: run("python", "print(1)", "", []), range(8)))
    total = (time.perf_counter() - start) * 1000
    print(f"\n  8 паралельних запусків Docker: {total:.0f} мс (один запуск: {one:.0f} мс)")
    assert all(r.ok for r in results)
    assert total < one * 8


# ----------------- HTTP API -----------------

@pytest.fixture
def many_tasks(client, db):
    db("INSERT INTO courses (name, description, group_code, join_code) VALUES ('C', '', '', '')")
    for i in range(200):
        client.post("/api/tasks", json={"course_id": 1, "title": f"T{i}", "description": "d",
                                        "params": PARAMS, "tests": [{"args": ["2", "4"], "expected": "8"}] * 5})
    return client


def test_api_list_200_tasks(many_tasks):
    median, p95 = report("GET /api/tasks (200 завдань)", measure(lambda: many_tasks.get("/api/tasks?course_id=1"), 50))
    assert median < 150 and p95 < 300


def test_api_get_task(many_tasks):
    median, _ = report("GET /api/tasks/{id}", measure(lambda: many_tasks.get("/api/tasks/100"), 100))
    assert median < 30


def test_api_run_code(many_tasks):
    data = {"task_id": 1, "code": "print(a * b)", "args": "6 7"}
    median, _ = report("POST /api/run (local)", measure(lambda: many_tasks.post("/api/run", data=data), 15))
    assert median < 1500


def test_api_check_10_tests(client):
    tests = [{"args": [str(i), "2"], "expected": str(i * 2)} for i in range(10)]
    body = {"language": "python", "params": PARAMS, "tests": tests, "code": "print(a * b)"}
    times = measure(lambda: client.post("/api/tasks/check-tests", json=body), 3)
    median, _ = report("POST /api/tasks/check-tests (10 тестів, local)", times)
    assert median < 10000
