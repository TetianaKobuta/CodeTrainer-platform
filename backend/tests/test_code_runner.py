"""
Юніт-тести запуску коду (code_runner).

Основні тести працюють у режимі local. Тести пісочниці Docker (ізоляція: мережа,
файли, пам'ять) позначені @pytest.mark.docker і пропускаються, якщо Docker недоступний.
"""
import shutil

import pytest

import code_runner
from code_runner import RunResult, build_function_test, run_code
from tests.conftest import docker_available

needs_node = pytest.mark.skipif(not shutil.which("node"), reason="Node.js не встановлено")


class TestLocalRunner:
    def test_hello(self):
        res = run_code("python", "print('Hello')")
        assert res.ok and res.stdout == "Hello\n"

    def test_arguments(self):
        res = run_code("python", "import sys\nprint(sys.argv)", args=["2", "4"])
        assert res.stdout.strip() == "['student_answer.py', '2', '4']"

    def test_argument_with_spaces_and_special_chars(self):
        res = run_code("python", "import sys\nprint(sys.argv[1])", args=["Hello $(whoami) ; world"])
        assert res.stdout.strip() == "Hello $(whoami) ; world"

    def test_stdin(self):
        res = run_code("python", "print(int(input()) + int(input()))", stdin="10\n20\n")
        assert res.stdout.strip() == "30"

    def test_cyrillic_output(self):
        assert run_code("python", "print('Привіт, світе!')").stdout.strip() == "Привіт, світе!"

    def test_runtime_error(self):
        res = run_code("python", "print(1 / 0)")
        assert res.status == "runtime_error"
        assert "ZeroDivisionError" in res.message()

    def test_syntax_error(self):
        res = run_code("python", "print(")
        assert res.status == "runtime_error"
        assert "SyntaxError" in res.stderr

    def test_timeout(self, monkeypatch):
        monkeypatch.setattr(code_runner, "TIME_LIMIT", 1)
        res = run_code("python", "while True: pass")
        assert res.status == "timeout"
        assert "ліміт часу" in res.message()

    def test_unsupported_language(self):
        res = run_code("ruby", "puts 1")
        assert res.status == "internal_error"

    def test_code_too_long(self):
        res = run_code("python", "#" * (code_runner.MAX_CODE_LENGTH + 5_000))
        assert res.status == "internal_error"

    def test_arguments_too_long(self):
        res = run_code("python", "print(1)", args=["x" * (code_runner.MAX_ARGS_LENGTH + 1)])
        assert res.status == "internal_error"

    def test_long_output_truncated(self):
        res = run_code("python", "print('A' * 50000)")
        assert len(res.stdout) < 50000
        assert "обрізано" in res.stdout

    @needs_node
    def test_javascript_arguments(self):
        res = run_code("javascript", "console.log(process.argv.slice(2).join('|'))", args=["a b", "2"])
        assert res.ok and res.stdout.strip() == "a b|2"


class TestRunResult:
    def test_message_for_timeout(self):
        assert "ліміт" in RunResult("", "", "timeout").message()

    def test_message_prefers_stderr(self):
        assert RunResult("out", "err", "runtime_error").message() == "err"
        assert RunResult("out", "", "runtime_error").message() == "out"


class TestFunctionTests:
    """Старий тип завдань «функція з тестами» (лишився для сумісності)."""

    def test_python_function(self):
        program = build_function_test("python", "def add(a, b):\n    return a + b", "add", "2, 3")
        assert run_code("python", program).stdout.strip() == "5"

    def test_python_function_missing(self):
        program = build_function_test("python", "def plus(a, b): return a + b", "add", "2, 3")
        assert run_code("python", program).stdout.strip() == "Function not found"

    def test_python_main_guard_not_executed(self):
        code = "def f(x): return x * 2\nif __name__ == '__main__':\n    print('MAIN')"
        assert run_code("python", build_function_test("python", code, "f", "4")).stdout.strip() == "8"

    @needs_node
    def test_javascript_function(self):
        program = build_function_test("javascript", "function add(a, b) { return a + b }", "add", "2, 3")
        assert run_code("javascript", program).stdout.strip() == "5"


@pytest.mark.docker
@pytest.mark.skipif(not docker_available(), reason="Docker недоступний")
class TestDockerSandbox:
    """Ізоляція пісочниці Docker."""

    @pytest.fixture(autouse=True)
    def docker_mode(self, monkeypatch):
        monkeypatch.setattr(code_runner, "RUNNER", "docker")

    def run(self, code, args=None):
        return code_runner._BACKENDS["docker"]("python", code, "", args or [])

    def test_runs_with_arguments(self):
        res = self.run("import sys\nprint(sys.argv[1:])", ["2", "4"])
        assert res.stdout.strip() == "['2', '4']"

    def test_no_network(self):
        res = self.run("import urllib.request\nurllib.request.urlopen('http://example.com', timeout=2)")
        assert not res.ok

    def test_host_files_not_visible(self):
        res = self.run(f"open({__file__!r}).read()")
        assert "FileNotFoundError" in res.stderr

    def test_read_only_filesystem(self):
        res = self.run("open('/hacked.txt', 'w').write('x')")
        assert not res.ok

    def test_not_root(self):
        assert self.run("import os\nprint(os.getuid())").stdout.strip() != "0"

    def test_memory_limit(self):
        res = self.run("x = bytearray(1024 ** 3)\nprint(len(x))")
        assert res.status == "timeout"   # процес знищено: ліміт часу або пам'яті

    def test_time_limit(self):
        assert self.run("while True: pass").status == "timeout"
