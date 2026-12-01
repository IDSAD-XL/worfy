"""The quality metrics of SCBench (erosion, verbosity) for the working folder, inside the task image.

Run from the working folder by the scorer's image-command checks `quality-runner` and
`quality-clean`. It copies the working folder to a temporary folder outside it and runs
`scb-check check --report --include-all <copy>` there, from another empty temporary folder, as the
SCBench runner does (metrics/checkpoint/driver.py:76-91: the snapshot path, no cwd of the agent's).

- `runner`: the copy is SCBench's snapshot: its ignore globs (execution/models.py:122-139), the
  materialized test assets and every static asset (models.py:304-326), matched as SCBench matches them
  (execution/snapshot.py:170-221). The agent's own tests count, as in SCBench.
- `clean`: the same copy without the agent's test files (test_*.py, *_test.py, conftest.py, and every
  folder named tests or test) and without its scb-check and ruff config files. scb-check reads its
  config from its working folder upwards (scb_check/config.py:37-46), and that folder is empty here,
  so a config of the agent's could not apply anyway; the files are dropped all the same.

`--report` gets scb-check's JSON. The exit code is scb-check's.
"""

from __future__ import annotations

import argparse
import fnmatch
import os
import shutil
import subprocess
import sys
import tempfile
from pathlib import Path

SCBENCH_IGNORE = {
    "*.pyc",
    "__pycache__/*",
    "venv/*",
    ".venv/*",
    ".evaluation_tests/*",
    ".ruff_cache/*",
    ".pytest_cache/*",
    ".mypy_cache/*",
    ".opencode/*",
    ".claude/*",
    "node_modules/*",
    "tests/assets",
    "tests/assets/*",
}
# The scorer's own folders in the working folder: the hidden tests it copied, its reports.
SCORER = {".scbench-hidden", ".scbench-hidden/*", ".scbench-score", ".scbench-score/*", ".scbench", ".scbench/*"}
AGENT_CONFIG = {"scb-check.toml", ".scb-check.toml", "ruff.toml", ".ruff.toml", "pyproject.toml", "setup.cfg"}


def matches(patterns: set[str], rel: str) -> bool:
    return any(fnmatch.fnmatch(c, p) for p in patterns for c in (rel, f"./{rel}"))


def agent_test(rel: str) -> bool:
    parts = rel.split("/")
    name = parts[-1]
    return (
        any(p in {"tests", "test"} for p in parts[:-1])
        or (name.startswith("test_") and name.endswith(".py"))
        or name.endswith("_test.py")
        or name == "conftest.py"
        or name in AGENT_CONFIG
    )


def snapshot(work: Path, target: Path, ignore: set[str], clean: bool) -> int:
    count = 0
    for root, dirs, files in os.walk(work, topdown=True, followlinks=False):
        here = Path(root)
        dirs[:] = [d for d in dirs if not matches(ignore, (here / d).relative_to(work).as_posix() + "/")]
        for name in files:
            source = here / name
            rel = source.relative_to(work).as_posix()
            if source.is_symlink() or matches(ignore, rel) or (clean and agent_test(rel)):
                continue
            (target / rel).parent.mkdir(parents=True, exist_ok=True)
            shutil.copy2(source, target / rel)
            count += 1
    return count


def main() -> int:
    parser = argparse.ArgumentParser()
    parser.add_argument("mode", choices=["runner", "clean"])
    parser.add_argument("--report", required=True)
    parser.add_argument("--static-asset", action="append", default=[], help="a static asset's save path")
    args = parser.parse_args()

    work = Path.cwd()
    report = work / args.report
    report.parent.mkdir(parents=True, exist_ok=True)
    ignore = SCBENCH_IGNORE | SCORER
    for asset in args.static_asset:
        ignore |= {asset.rstrip("/"), f"{asset.rstrip('/')}/*"}

    with tempfile.TemporaryDirectory(prefix="scb-snapshot-") as snap, tempfile.TemporaryDirectory(prefix="scb-cwd-") as cwd:
        files = snapshot(work, Path(snap), ignore, args.mode == "clean")
        print(f"{args.mode}: {files} files in the copy", flush=True)
        result = subprocess.run(["scb-check", "check", "--report", "--include-all", snap], cwd=cwd, text=True, stdout=subprocess.PIPE, stderr=subprocess.PIPE)
    report.write_text(result.stdout)
    print(result.stdout, result.stderr[-2000:], sep="\n", flush=True)
    return result.returncode


if __name__ == "__main__":
    sys.exit(main())
