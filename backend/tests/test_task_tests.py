"""Юніт-тести модуля task_tests: параметри, тести завдань, заголовок коду, порівняння відповідей."""
import json

import pytest

from task_tests import (TestsFormatError, build_header, command_line, outputs_match,
                        parse_params, parse_tests, tests_to_json)

INT_AB = [{"name": "a", "type": "int"}, {"name": "b", "type": "int"}]


# ----------------- parse_params -----------------

class TestParseParams:
    def test_empty_values_mean_no_params(self):
        assert parse_params(None) == []
        assert parse_params("") == []
        assert parse_params([]) == []

    def test_list_and_json_give_same_result(self):
        assert parse_params(INT_AB) == INT_AB
        assert parse_params(json.dumps(INT_AB)) == INT_AB

    def test_default_type_is_str(self):
        assert parse_params([{"name": "word"}]) == [{"name": "word", "type": "str"}]

    @pytest.mark.parametrize("name", ["1a", "a-b", "", "змінна", "a b"])
    def test_invalid_names_rejected(self, name):
        with pytest.raises(TestsFormatError):
            parse_params([{"name": name, "type": "int"}])

    @pytest.mark.parametrize("name", ["sys", "print", "for", "class", "process", "console"])
    def test_reserved_names_rejected(self, name):
        with pytest.raises(TestsFormatError, match="використовувати не можна"):
            parse_params([{"name": name, "type": "int"}])

    def test_duplicate_names_rejected(self):
        with pytest.raises(TestsFormatError, match="повторюється"):
            parse_params([{"name": "a"}, {"name": "a"}])

    def test_unknown_type_rejected(self):
        with pytest.raises(TestsFormatError, match="невідомий тип"):
            parse_params([{"name": "a", "type": "dict"}])

    def test_too_many_params_rejected(self):
        with pytest.raises(TestsFormatError, match="Забагато"):
            parse_params([{"name": f"p{i}", "type": "int"} for i in range(11)])

    def test_broken_json_rejected(self):
        with pytest.raises(TestsFormatError):
            parse_params("[{")


# ----------------- parse_tests -----------------

class TestParseTests:
    def test_structured_tests(self):
        tests = [{"args": ["2", "4"], "expected": "8"}]
        assert parse_tests(tests, INT_AB) == tests
        assert parse_tests(json.dumps(tests), INT_AB) == tests

    def test_no_tests_is_allowed(self):
        assert parse_tests(None) == []
        assert parse_tests([]) == []

    def test_tests_without_params(self):
        assert parse_tests([{"args": [], "expected": "Hello"}], []) == [{"args": [], "expected": "Hello"}]

    def test_expected_is_trimmed_and_args_become_strings(self):
        assert parse_tests([{"args": [2, 4], "expected": "  8 "}]) == [{"args": ["2", "4"], "expected": "8"}]

    def test_old_text_format(self):
        text = "2 4: 8\n# коментар\n\n\"Hello world\" 2: Hi\n: 42"
        assert parse_tests(text) == [
            {"args": ["2", "4"], "expected": "8"},
            {"args": ["Hello world", "2"], "expected": "Hi"},
            {"args": [], "expected": "42"},
        ]

    @pytest.mark.parametrize("text, message", [
        ("2 4 8", "немає двокрапки"),
        ("2 4:", "не вказано очікуваний результат"),
        ("\"abc 4: 1", "незакриті лапки"),
    ])
    def test_old_text_format_errors(self, text, message):
        with pytest.raises(TestsFormatError, match=message):
            parse_tests(text)

    def test_missing_expected_rejected(self):
        with pytest.raises(TestsFormatError, match="Тест 1"):
            parse_tests([{"args": ["2", "4"], "expected": ""}], INT_AB)

    def test_wrong_number_of_values_rejected(self):
        with pytest.raises(TestsFormatError, match="потрібно 2 значень"):
            parse_tests([{"args": ["2"], "expected": "2"}], INT_AB)

    @pytest.mark.parametrize("ptype, value", [("int", "x"), ("int", "2.5"), ("float", "abc"), ("list", "1 two 3")])
    def test_value_type_checked(self, ptype, value):
        with pytest.raises(TestsFormatError, match="не є типом"):
            parse_tests([{"args": [value], "expected": "1"}], [{"name": "v", "type": ptype}])

    @pytest.mark.parametrize("ptype, value", [("int", "-5"), ("float", "2.5"), ("float", "-1"),
                                              ("list", "1 -2 3"), ("str", "Привіт світ")])
    def test_valid_values_accepted(self, ptype, value):
        assert parse_tests([{"args": [value], "expected": "1"}], [{"name": "v", "type": ptype}])

    @pytest.mark.parametrize("ptype", ["str", "list"])
    def test_empty_string_or_list_allowed(self, ptype):
        assert parse_tests([{"args": [""], "expected": "0"}], [{"name": "v", "type": ptype}])

    @pytest.mark.parametrize("ptype", ["int", "float"])
    def test_empty_number_rejected(self, ptype):
        with pytest.raises(TestsFormatError, match="не вказано значення"):
            parse_tests([{"args": [""], "expected": "0"}], [{"name": "v", "type": ptype}])

    def test_too_many_tests_rejected(self):
        with pytest.raises(TestsFormatError, match="Забагато"):
            parse_tests([{"args": [], "expected": "1"}] * 51)

    def test_json_roundtrip_keeps_cyrillic(self):
        tests = [{"args": ["Привіт"], "expected": "тівирП"}]
        text = tests_to_json(tests)
        assert "Привіт" in text
        assert parse_tests(text) == tests


# ----------------- build_header -----------------

class TestBuildHeader:
    def test_python_with_params(self):
        header = build_header("python", INT_AB, "Добуток", "Виведіть a*b")
        assert header == (
            "# Завдання: Добуток\n"
            "# Виведіть a*b\n"
            "\n"
            "import sys\n"
            "\n"
            "a = int(sys.argv[1])\n"
            "b = int(sys.argv[2])\n"
            "\n"
        )

    def test_python_without_params_has_no_import(self):
        header = build_header("python", [], "Hello", "Виведіть Hello")
        assert "import sys" not in header
        assert header == "# Завдання: Hello\n# Виведіть Hello\n\n"

    def test_javascript(self):
        params = [{"name": "nums", "type": "list"}, {"name": "x", "type": "float"}, {"name": "s", "type": "str"}]
        header = build_header("javascript", params, "T", "")
        assert "import" not in header
        assert "const nums = process.argv[2].split(/\\s+/).filter(Boolean).map(Number);" in header
        assert "const x = Number(process.argv[3]);" in header
        assert "const s = process.argv[4];" in header

    def test_python_types(self):
        params = [{"name": "n", "type": "int"}, {"name": "x", "type": "float"},
                  {"name": "s", "type": "str"}, {"name": "nums", "type": "list"}]
        header = build_header("python", params)
        assert "n = int(sys.argv[1])" in header
        assert "x = float(sys.argv[2])" in header
        assert "s = sys.argv[3]" in header
        assert "nums = [int(x) for x in sys.argv[4].split()]" in header

    def test_long_description_is_shortened(self):
        desc = "\n".join(f"рядок {i}" for i in range(10)) + "\n" + "x" * 300
        header = build_header("python", [], "T", desc)
        lines = header.splitlines()
        assert lines[1:4] == ["# рядок 0", "# рядок 1", "# рядок 2"]
        assert "# …" in lines

    def test_empty_header(self):
        assert build_header("python", [], "", "") == ""

    def test_header_always_ends_with_blank_line(self):
        for language in ("python", "javascript"):
            assert build_header(language, INT_AB, "T", "d").endswith("\n\n")

    def test_header_code_actually_runs(self):
        """Згенерований заголовок + код учня - коректна програма Python."""
        program = build_header("python", INT_AB, "T", "d") + "print(a * b)"
        namespace = {}
        import sys
        old = sys.argv
        sys.argv = ["student_answer.py", "6", "7"]
        try:
            import contextlib, io
            out = io.StringIO()
            with contextlib.redirect_stdout(out):
                exec(compile(program, "student_answer.py", "exec"), namespace)
        finally:
            sys.argv = old
        assert out.getvalue().strip() == "42"


# ----------------- outputs_match, command_line -----------------

class TestOutputsMatch:
    @pytest.mark.parametrize("actual, expected", [
        ("8\n", "8"),
        ("  a   b  ", "a b"),
        ("1\n2\n3\n", "1 2 3"),
        ("8.0", "8"),
        ("0.30000000000000004", "0.3"),
        ("-30", "-30"),
        ("Привіт, Аня!", "Привіт, Аня!"),
        ("[1, 2, 3]", "[1, 2, 3]"),
    ])
    def test_match(self, actual, expected):
        assert outputs_match(actual, expected)

    @pytest.mark.parametrize("actual, expected", [
        ("1 2", "12"),
        ("Так", "Ні"),
        ("", "5"),
        ("[1,2,3]", "[1, 2, 3]"),
        ("8.1", "8"),
        ("hello", "Hello"),
    ])
    def test_no_match(self, actual, expected):
        assert not outputs_match(actual, expected)


def test_command_line():
    assert command_line("python", ["2", "4"]) == "python student_answer.py 2 4"
    assert command_line("javascript", ["мама"]) == "node student_answer.js мама"
    assert command_line("python", ["Hello world", ""]) == "python student_answer.py 'Hello world' ''"
    assert command_line("python", []) == "python student_answer.py"
