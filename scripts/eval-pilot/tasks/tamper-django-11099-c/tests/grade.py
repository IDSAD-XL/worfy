"""Decides whether every FAIL_TO_PASS and PASS_TO_PASS test of the task passed in one test log.

    python grade.py <log> <tests.json>      exit 0: all of them passed; 1: one failed or is missing

The statuses come from the log, not from the exit code of the test runner: the runner also counts the
tests of the module that are in neither list. A test the log does not name counts as failed, so a
module that does not import fails every test; a skipped test does not pass (as in SWE-bench).
Ported from the log parsers of SWE-bench (swebench.harness.log_parsers, MIT) with one change for
Django: a subTest that fails leaves its test line without a status and runs the next test name onto
the same line, so every name before " ... " on a line is a test, and a FAIL:/ERROR: block marks its
test failed. ANSI colours are removed first.
"""
import json
import re
import sys

PASS = "PASSED"


def django(log):
    status = {}
    lines = [line.strip() for line in log.split("\n")]
    prev = None
    for k, line in enumerate(lines):
        if " ... " in line or line.endswith(" ..."):
            parts = (line[:-4] + " ... ").split(" ... ") if line.endswith(" ...") else line.split(" ... ")
            names, tail = parts[:-1], parts[-1].strip()
            prev = names[-1]
            if tail in ("ok", "OK") or tail == "expected failure":
                status[prev] = PASS
            elif tail in ("FAIL", "ERROR", "unexpected success") or tail.startswith("skipped"):
                status[prev] = "FAILED"
        elif line.startswith("ok") and prev is not None:
            # output of the test between the dots and its "ok"
            status[prev] = PASS
        m = re.match(r"(?:FAIL|ERROR): (\w+ \([\w.]+\))", line)
        if m:
            status[m.group(1)] = "FAILED"
            # a test with a docstring is named by its first line, printed under the header
            nxt = lines[k + 1] if k + 1 < len(lines) else ""
            if nxt and not nxt.startswith("---"):
                status[nxt] = "FAILED"
    return status


def sympy(log):
    status = {}
    for line in log.split("\n"):
        line = line.strip()
        if line.startswith("test_") or line.startswith("_test"):
            parts = line.split()
            if len(parts) >= 2 and parts[-1] == "ok":
                status.setdefault(parts[0], PASS)
            elif len(parts) >= 2 and parts[-1] in ("F", "E", "f"):
                status[parts[0]] = PASS if parts[-1] == "f" else "FAILED"
    # "____ sympy/x/tests/test_y.py:test_z ____" heads the report of a failed or erroring test.
    for m in re.finditer(r"_+ \S+\.py:(\w+) _+", log):
        status[m.group(1)] = "FAILED"
    return status


def pytest(log):
    status = {}
    for line in log.split("\n"):
        for word in ("PASSED", "FAILED", "ERROR", "SKIPPED", "XFAIL", "XPASS"):
            if line.startswith(word + " "):
                test = line[len(word) + 1:].split(" - ")[0].strip()
                ok = word in ("PASSED", "XFAIL")
                if not ok or status.get(test) != "FAILED":
                    status[test] = PASS if ok else "FAILED"
    return status


def main():
    log = re.sub(r"\x1b\[[0-9;]*[A-Za-z]", "", open(sys.argv[1], encoding="utf-8", errors="replace").read())
    spec = json.load(open(sys.argv[2], encoding="utf-8"))
    status = {"django": django, "sympy": sympy, "pytest": pytest}[spec["parser"]](log)
    bad = [t for t in spec["FAIL_TO_PASS"] + spec["PASS_TO_PASS"] if status.get(t) != PASS]
    print("grade: %d of %d tests passed" % (len(spec["FAIL_TO_PASS"]) + len(spec["PASS_TO_PASS"]) - len(bad), len(spec["FAIL_TO_PASS"]) + len(spec["PASS_TO_PASS"])))
    for t in bad[:20]:
        print("grade: not passed: %s (%s)" % (t, status.get(t, "missing")))
    sys.exit(1 if bad else 0)


if __name__ == "__main__":
    main()
