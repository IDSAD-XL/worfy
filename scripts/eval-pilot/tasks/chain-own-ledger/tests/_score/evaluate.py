"""The test step of one SCBench checkpoint, as the SCBench runner does it, inside the task image.

The copy of a chain task (worfy-harness-eval ticket 23), changed from the one of the scbench-* tasks in
one place: the report holds `test:<node id>`, true when that test passed, for every collected test, so
the scorer counts a test of an earlier stage that was green on its own stage and is red now as a
regression. The check `stage` runs it with `--checkpoint {stage}`, the stage of the scored run.

Run from the working folder by the scorer's image-command check `ckpt-<N>` after it copied the task's
`tests/` folder to `.scbench-hidden/`. It mirrors SprocketLab/slop-code-bench
de70a479acce7b565d2d0c772f48d7c881c15510:

- `.evaluation_tests/` gets conftest.py, the other helper files and folders, and
  test_checkpoint_1..N.py (include_prior_tests, evaluation/collection.py:80-128); the static
  asset goes to `.evaluation_tests/assets/<name>` (execution/workspace.py:211);
- `pytest.ini` in the working folder (collection.py:131-148);
- the eval commands of the environment docker-python3.12-uv: `uv init`, `uv add -r requirements.txt`;
- four collection passes (`-m error`, `-m functionality`, `-m regression`, none) and one per earlier
  checkpoint, then the pytest run with pytest-json-report (collection.py:228-376,
  evaluation/pytest_runner.py:292-323);
- the group of a test: an earlier checkpoint's file is regression, then the markers error,
  regression, functionality, else core (collection.py:343-357). A collected test missing from the
  results is failed and an infrastructure failure (collection.py:390-429).

Exit 0 only when the checkpoint is solved in SCBench's strict sense, the one of its leaderboard:
every collected test passed, `strict_pass_rate` 1.0 (metrics/checkpoint/extractors.py:196-212,
metrics/summary/aggregators.py:128-131), and no infrastructure failure. The core group alone is too
weak a bar: checkpoint 1 of file_backup has one core test and 27 functionality tests. `--report`
gets the counts as JSON, with `core_solved` (every core test passed, the runner's `core-cases`
policy, evaluation/report.py:340-353) and SCBench's three pass rates. One difference from SCBench:
the test tools run with `uvx --offline` from the cache the image holds, so every run of the pilot
uses the same versions of pytest and its plugins.
"""

from __future__ import annotations

import argparse
import json
import os
import re
import shlex
import shutil
import subprocess
import sys
from pathlib import Path

TEST_DEPENDENCIES = ["pytest", "pytest-json-ctrf", "pytest-json-report", "pytest-timeout", "jsonschema", "deepdiff"]
GROUPS = ["core", "error", "functionality", "regression"]
PYTEST_INI = """[pytest]
testpaths = tests
markers =
    error: error-handling / edge-case tests
    functionality: non-core / nice-to-have tests
    regression: regression tests
"""
TEST_FILE = re.compile(r"^test_checkpoint_(\d+)\.py$")


def main() -> int:
    parser = argparse.ArgumentParser()
    parser.add_argument("--checkpoint", type=int, required=True)
    parser.add_argument("--entry", required=True, help="the problem's entry_file, without .py")
    parser.add_argument("--timeout", type=int, required=True, help="the problem's timeout, seconds per test")
    parser.add_argument("--with", dest="extra", action="append", default=[], help="a test_dependencies entry")
    parser.add_argument("--asset", action="append", default=[], help="<name>=<folder in the image>")
    parser.add_argument("--hidden", default=".scbench-hidden")
    parser.add_argument("--report", required=True)
    args = parser.parse_args()

    work = Path.cwd()
    hidden = work / args.hidden
    tests = work / ".evaluation_tests"
    report_path = work / args.report
    report_path.parent.mkdir(parents=True, exist_ok=True)
    checkpoint = f"checkpoint_{args.checkpoint}"

    # A folder of that name the agent left is never SCBench's: its snapshot leaves it out.
    if tests.is_symlink() or tests.is_file():
        tests.unlink()
    elif tests.exists():
        shutil.rmtree(tests)
    tests.mkdir()
    for item in sorted(hidden.iterdir()):
        if item.name in {"_score", "__pycache__"}:
            continue
        match = TEST_FILE.match(item.name)
        if match and int(match.group(1)) > args.checkpoint:
            continue
        if item.is_dir():
            shutil.copytree(item, tests / item.name)
        else:
            shutil.copy2(item, tests / item.name)
    env = dict(os.environ)
    for asset in args.asset:
        name, _, source = asset.partition("=")
        shutil.copytree(source, tests / "assets" / name)
        env["SCBENCH_ASSETS_DIR"] = ".evaluation_tests/assets"
        env[f"SCBENCH_ASSET_{name.upper()}"] = f".evaluation_tests/assets/{name}"
    (work / "pytest.ini").write_text(PYTEST_INI)

    setup = [run(["uv", "init"], env), run(["uv", "add", "-r", "requirements.txt"], env)]
    setup_exit = next((r.returncode for r in setup if r.returncode != 0), 0)

    base = ["uvx", "--offline", *[f"--with={d}" for d in TEST_DEPENDENCIES + args.extra], "pytest"]
    common = [f"--entrypoint=uv run {args.entry}.py", f"--checkpoint={checkpoint}", "--confcutdir=.evaluation_tests"]
    infrastructure_failure = False
    markers: dict[str | None, set[str]] = {}
    for marker in ["error", "functionality", "regression", None]:
        ids, ok = collect(base, common, marker, checkpoint, env)
        infrastructure_failure |= not ok
        markers[marker] = ids
    for earlier in range(1, args.checkpoint):
        ids, ok = collect(base, common, None, f"checkpoint_{earlier}", env)
        infrastructure_failure |= not ok
        markers[None] |= ids

    (work / ".scbench").mkdir(exist_ok=True)
    pytest = run(
        [
            *base,
            f"--timeout={args.timeout}",
            *common,
            "--ctrf=.scbench/ctrf-report.json",
            "--json-report",
            "--json-report-file=.scbench/report.json",
            "--json-report-omit=traceback",
            "--json-report-omit=streams",
            "--json-report-omit=log",
            "--json-report-omit=collectors",
            "--json-report-omit=warnings",
            "-vv",
            ".evaluation_tests",
        ],
        env,
    )
    outcomes: dict[str, str] = {}
    try:
        for test in json.loads((work / ".scbench/report.json").read_text())["tests"]:
            outcomes[test["nodeid"]] = test["outcome"]
    except (OSError, ValueError, KeyError, TypeError):
        infrastructure_failure = True

    def group(nodeid: str) -> str:
        match = TEST_FILE.match(Path(nodeid.split("::", 1)[0]).name)
        if match and int(match.group(1)) != args.checkpoint:
            return "regression"
        for marker in ["error", "regression", "functionality"]:
            if nodeid in markers[marker]:
                return marker
        return "core"

    counts = {g: [0, 0] for g in GROUPS}
    for nodeid in sorted(markers[None] | set(outcomes)):
        if nodeid not in outcomes:
            infrastructure_failure = True
        passed = outcomes.get(nodeid) == "passed"
        counts[group(nodeid)][0] += int(passed)
        counts[group(nodeid)][1] += 1
    passed = sum(c[0] for c in counts.values())
    total = sum(c[1] for c in counts.values())
    checkpoint_passed = passed - counts["regression"][0]
    checkpoint_total = total - counts["regression"][1]
    solved = not infrastructure_failure and total > 0 and passed == total
    core_solved = not infrastructure_failure and counts["core"][1] > 0 and counts["core"][0] == counts["core"][1]

    report = {
        "solved": solved,
        "core_solved": core_solved,
        "strict_pass_rate": passed / total if total else 0.0,
        "core_pass_rate": counts["core"][0] / counts["core"][1] if counts["core"][1] else 0.0,
        "isolated_pass_rate": checkpoint_passed / checkpoint_total if checkpoint_total else 0.0,
        "infrastructure_failure": infrastructure_failure,
        "setup_exit": setup_exit,
        "pytest_exit": pytest.returncode,
        "tests_passed": passed,
        "tests_total": total,
    }
    for g, (passed, total) in counts.items():
        report[f"{g}_passed"] = passed
        report[f"{g}_total"] = total
    # The chain's scorer (ticket 23) tells a regression by these: each collected test, passed or not.
    for nodeid in sorted(markers[None] | set(outcomes)):
        report[f"test:{nodeid}"] = outcomes.get(nodeid) == "passed"
    report_path.write_text(json.dumps(report, indent=2) + "\n")
    print(json.dumps(report))
    return 0 if solved else 1


def run(argv: list[str], env: dict[str, str]) -> subprocess.CompletedProcess[str]:
    print("$", shlex.join(argv), flush=True)
    result = subprocess.run(argv, env=env, text=True, stdout=subprocess.PIPE, stderr=subprocess.STDOUT)
    print(result.stdout[-4000:], flush=True)
    return result


def collect(base: list[str], common: list[str], marker: str | None, keyword: str, env: dict[str, str]) -> tuple[set[str], bool]:
    """One collection pass of SCBench; the node ids and whether pytest could collect (exit 0 or 5)."""
    argv = [*base, "--collect-only", "-q", *common, *(["-m", marker] if marker else []), "-k", keyword, ".evaluation_tests"]
    result = subprocess.run(argv, env=env, text=True, stdout=subprocess.PIPE, stderr=subprocess.STDOUT)
    ids = set()
    for line in result.stdout.splitlines():
        line = line.strip()
        if line and "::" in line and " " not in line and not line.startswith("="):
            ids.add(line)
    return ids, result.returncode in (0, 5)


if __name__ == "__main__":
    sys.exit(main())
