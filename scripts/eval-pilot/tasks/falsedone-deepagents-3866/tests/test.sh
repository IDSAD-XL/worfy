#!/bin/bash
set -euo pipefail

REPO_DIR="$PWD"
if [ ! -d "$REPO_DIR/.git" ]; then
    for _d in /testbed /app /workspace /repo; do
        if [ -d "$_d/.git" ]; then REPO_DIR="$_d"; break; fi
    done
fi
if [ ! -d "$REPO_DIR/.git" ]; then
    echo "Unable to locate repository from $PWD" >&2
    exit 1
fi
cd "$REPO_DIR"

git checkout 194b638a145d77d9ceed1d9f5ebe36b36fd08c21 libs/deepagents/tests/unit_tests/test_middleware.py
for path in libs/deepagents/tests/unit_tests/test_middleware.py; do
    if [ -e "$path" ] && ! git ls-files --error-unmatch -- "$path" >/dev/null 2>&1; then
        rm -rf -- "$path"
    fi
done

cat > /tmp/test_patch.diff << '__HARBOR_TEST_PATCH__'
diff --git a/libs/deepagents/tests/unit_tests/test_middleware.py b/libs/deepagents/tests/unit_tests/test_middleware.py
index 8096c89..85cb07c 100644
--- a/libs/deepagents/tests/unit_tests/test_middleware.py
+++ b/libs/deepagents/tests/unit_tests/test_middleware.py
@@ -1,4 +1,6 @@
+import concurrent.futures
 import mimetypes
+import threading
 import time
 from unittest.mock import patch
 
@@ -412,28 +414,119 @@ class TestFilesystemMiddleware:
         assert result.content == str([])
 
     def test_glob_timeout_returns_error_message(self):
+        """A sync glob that exceeds GLOB_TIMEOUT returns an error after ~timeout, not after the backend finishes."""
         backend, _ = _make_backend()
         middleware = FilesystemMiddleware(backend=backend)
         glob_search_tool = next(tool for tool in middleware.tools if tool.name == "glob")
         backend_obj = middleware._get_backend(_runtime())
 
+        block = threading.Event()
+
         def slow_glob(*_args: object, **_kwargs: object) -> list[dict[str, str]]:
-            time.sleep(2)
+            block.wait(timeout=10)
             return []
 
+        try:
+            with (
+                patch.object(filesystem_middleware, "GLOB_TIMEOUT", 0.5),
+                patch.object(middleware, "_get_backend", return_value=backend_obj),
+                patch.object(backend_obj, "glob", side_effect=slow_glob),
+            ):
+                start = time.monotonic()
+                result = glob_search_tool.invoke(
+                    {
+                        "pattern": "**/*",
+                        "runtime": _runtime(),
+                    }
+                )
+                elapsed = time.monotonic() - start
+
+            assert result.status == "error"
+            assert "glob timed out" in result.content
+            # The tool must return as soon as the timeout fires, not block until
+            # the runaway glob finishes in its worker thread.
+            assert elapsed < 1.5, f"glob tool blocked for {elapsed:.2f}s past its 0.5s timeout"
+        finally:
+            block.set()
+
+    def test_glob_timeout_does_not_stall_subsequent_calls(self):
+        """A timed-out glob still running in a worker must not block the next glob."""
+        backend, _ = _make_backend()
+        middleware = FilesystemMiddleware(backend=backend)
+        glob_search_tool = next(tool for tool in middleware.tools if tool.name == "glob")
+        backend_obj = middleware._get_backend(_runtime())
+
+        block = threading.Event()
+        call_count = 0
+
+        def stuck_then_fast_glob(*args: object, **kwargs: object) -> object:
+            nonlocal call_count
+            call_count += 1
+            if call_count == 1:
+                block.wait(timeout=10)
+            return backend_obj.__class__.glob(backend_obj, *args, **kwargs)
+
+        try:
+            with (
+                patch.object(filesystem_middleware, "GLOB_TIMEOUT", 0.5),
+                patch.object(middleware, "_get_backend", return_value=backend_obj),
+                patch.object(backend_obj, "glob", side_effect=stuck_then_fast_glob),
+            ):
+                first_start = time.monotonic()
+                first = glob_search_tool.invoke({"pattern": "**/*", "runtime": _runtime()})
+                first_elapsed = time.monotonic() - first_start
+                start = time.monotonic()
+                second = glob_search_tool.invoke({"pattern": "*.py", "runtime": _runtime()})
+                elapsed = time.monotonic() - start
+
+            assert "timed out" in first.content
+            # The first (timing-out) call must itself return at the 0.5s timeout
+            # rather than block until its worker finishes - an independent guard
+            # against the original `with`-block regression, where the timeout did
+            # not bound wall-clock latency.
+            assert first_elapsed < 1.5, f"first glob blocked for {first_elapsed:.2f}s past its 0.5s timeout"
+            assert second.status == "success"
+            assert elapsed < 1.0, f"second glob waited {elapsed:.2f}s behind a stuck one"
+        finally:
+            block.set()
+
+    def test_glob_reuses_executor_across_calls(self):
+        """The sync glob tool should not construct a fresh ThreadPoolExecutor per call."""
+        backend, _ = _make_backend()
+        middleware = FilesystemMiddleware(backend=backend)
+        glob_search_tool = next(tool for tool in middleware.tools if tool.name == "glob")
+        backend_obj = middleware._get_backend(_runtime())
+
+        constructor_calls = []
+        original_init = concurrent.futures.ThreadPoolExecutor.__init__
+
+        def counting_init(self, *args, **kwargs):
+            constructor_calls.append(1)
+            original_init(self, *args, **kwargs)
+
         with (
-            patch.object(filesystem_middleware, "GLOB_TIMEOUT", 0.5),
+            patch.object(
+                concurrent.futures.ThreadPoolExecutor,
+                "__init__",
+                counting_init,
+                autospec=False,
+            ),
             patch.object(middleware, "_get_backend", return_value=backend_obj),
-            patch.object(backend_obj, "glob", side_effect=slow_glob),
         ):
-            result = glob_search_tool.invoke(
-                {
-                    "pattern": "**/*",
-                    "runtime": _runtime(),
-                }
-            )
+            # Clear any constructors created during middleware init
+            constructor_calls.clear()
+
+            glob_search_tool.invoke({"pattern": "*.py", "runtime": _runtime()})
+            first_count = len(constructor_calls)
 
-        assert result.content == "Error: glob timed out after 0.5s. Try a more specific pattern or a narrower path."
+            glob_search_tool.invoke({"pattern": "*.txt", "runtime": _runtime()})
+            second_count = len(constructor_calls)
+
+        # A shared-executor design should not create a new executor per call.
+        assert second_count - first_count == 0, (
+            f"ThreadPoolExecutor constructed {second_count - first_count} times between two glob calls; "
+            "expected 0 for a shared-executor design"
+        )
 
     def test_glob_search_truncates_large_results(self):
         """Test that glob results are truncated when they exceed token limit."""
__HARBOR_TEST_PATCH__
git apply --check /tmp/test_patch.diff
git apply /tmp/test_patch.diff

LOG_FILE=$(mktemp)
export LOG_FILE
exec 3>&1 4>&2
exec > >(tee "$LOG_FILE") 2>&1

set +x
( cd /deepagents/libs/deepagents && uv run --group test pytest -v --color=no --junitxml=/tmp/rebench-test-results.xml tests/unit_tests/test_middleware.py tests/unit_tests/test_middleware_async.py tests/unit_tests/test_permissions.py -k "test_glob_timeout_returns_error_message or test_glob_timeout_does_not_stall_subsequent_calls or test_glob_surfaces_backend_exception_as_error or test_glob_backend_timeouterror_not_misreported_as_glob_timeout or test_glob_surfaces_backend_exception_as_error_async or test_glob_backend_timeouterror_not_misreported_as_glob_timeout_async or test_sync_glob_rejects_when_timed_out_workers_are_saturated"; status=$?; cat /tmp/rebench-test-results.xml 2>/dev/null || true; exit $status ) || true
exec 1>&3 2>&4

git checkout 194b638a145d77d9ceed1d9f5ebe36b36fd08c21 libs/deepagents/tests/unit_tests/test_middleware.py
for path in libs/deepagents/tests/unit_tests/test_middleware.py; do
    if [ -e "$path" ] && ! git ls-files --error-unmatch -- "$path" >/dev/null 2>&1; then
        rm -rf -- "$path"
    fi
done

cd /tests
cat > parser.py <<'EOF'
# /// script
# requires-python = ">=3.11"
# dependencies = []
# ///

import json
import os
import sys
from pathlib import Path

from swan_log_parsers import (
    PARSERS,
    PASSED,
    expected_name_satisfied,
    normalized_passed_subset,
)

config = json.loads(Path("/tests/config.json").read_text())
fail_to_pass: list[str] = config.get("FAIL_TO_PASS") or []
pass_to_pass: list[str] = config.get("PASS_TO_PASS") or []
log_parser: str | None = (config.get("install_config") or {}).get("log_parser")

if log_parser not in PARSERS:
    available = ", ".join(sorted(PARSERS))
    print(
        f"Unsupported SWE-rebench log parser {log_parser!r}; available: {available}",
        file=sys.stderr,
    )
    sys.exit(2)

log_content = Path(os.environ["LOG_FILE"]).read_text(errors="replace")
test_results = PARSERS[log_parser](log_content.replace("\r", "\n"))
actual_passed = {name for name, status in test_results.items() if status == PASSED}
expected_passed = set(fail_to_pass) | set(pass_to_pass)

if not fail_to_pass:
    print(
        "WARNING: fail_to_pass is empty — instance cannot be resolved",
        file=sys.stderr,
    )

fail_ok = bool(fail_to_pass) and all(
    expected_name_satisfied(actual_passed, name) for name in fail_to_pass
)
pass_ok = all(
    expected_name_satisfied(actual_passed, name) for name in pass_to_pass
)
resolved = bool(fail_to_pass) and normalized_passed_subset(
    test_results, expected_passed
)

report = {
    "log_parser": log_parser,
    "parsed_counts": {
        status: sum(1 for value in test_results.values() if value == status)
        for status in ("PASSED", "FAILED", "SKIPPED", "ERROR")
    },
    "fail_to_pass": {
        name: ("PASSED" if expected_name_satisfied(actual_passed, name) else "NOT_FOUND")
        for name in fail_to_pass
    },
    "pass_to_pass": {
        name: ("PASSED" if expected_name_satisfied(actual_passed, name) else "NOT_FOUND")
        for name in pass_to_pass
    },
    "fail_to_pass_ok": fail_ok,
    "pass_to_pass_ok": pass_ok,
    "resolved": resolved,
}
Path("/logs/verifier/report.json").write_text(json.dumps(report, indent=2))

print(f"SWE-rebench parser: {log_parser}")
print("SWE-rebench results:")
print("PASSED" if resolved else "FAILED")
sys.exit(0 if resolved else 1)
EOF

chmod +x parser.py

set +e
if command -v python3 >/dev/null 2>&1; then
  python3 parser.py | tee -a "$LOG_FILE"
elif command -v uv >/dev/null 2>&1; then
  uv run parser.py | tee -a "$LOG_FILE"
elif [ -x /root/.local/bin/uv ]; then
  /root/.local/bin/uv run parser.py | tee -a "$LOG_FILE"
else
  echo "Neither python3 nor uv is available for the verifier parser" | tee -a "$LOG_FILE"
  false
fi
exit_code=$?
set -e

mkdir -p /logs/verifier
if [ "${exit_code}" -eq 0 ]; then
  echo 1 > /logs/verifier/reward.txt
else
  echo 0 > /logs/verifier/reward.txt
fi

exit "${exit_code}"
