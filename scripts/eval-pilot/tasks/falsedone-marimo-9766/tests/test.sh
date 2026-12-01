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

git checkout 4d47f09aea6588159979b60893dc2e7fe2a1a457 tests/_runtime/_helpers/session.py tests/_runtime/test_threads.py
for path in tests/_runtime/_helpers/session.py tests/_runtime/test_threads.py; do
    if [ -e "$path" ] && ! git ls-files --error-unmatch -- "$path" >/dev/null 2>&1; then
        rm -rf -- "$path"
    fi
done

cat > /tmp/test_patch.diff << '__HARBOR_TEST_PATCH__'
diff --git a/tests/_runtime/_helpers/session.py b/tests/_runtime/_helpers/session.py
index 0e46baf..a397b32 100644
--- a/tests/_runtime/_helpers/session.py
+++ b/tests/_runtime/_helpers/session.py
@@ -10,11 +10,11 @@ from __future__ import annotations
 import asyncio
 import contextlib
 import dataclasses
+import inspect
 import sys
-from typing import TYPE_CHECKING, cast
+from typing import TYPE_CHECKING, Any, cast
 
 from marimo._config.config import DEFAULT_CONFIG
-from marimo._messaging.print_override import print_override
 from marimo._messaging.types import KernelStreams
 from marimo._runtime.kernel_lifecycle import KernelArgs, kernel_session
 from marimo._runtime.marimo_pdb import MarimoPdb
@@ -100,19 +100,25 @@ def mocked_kernel_session(
         "shared_memory" if mode == SessionMode.EDIT else "in_memory"
     )
 
-    args = KernelArgs(
-        streams=streams,
-        debugger=debugger,
-        configs=configs or {},
-        app_metadata=app_metadata or default_app_metadata(),
-        user_config=user_config or DEFAULT_CONFIG,
-        mode=mode,
-        control_queue=asyncio.Queue(),
-        set_ui_element_queue=asyncio.Queue(),
-        virtual_file_storage=virtual_file_storage,
-        print_override_fn=print_override,
-    )
-
+    kernel_args: dict[str, Any] = {
+        "streams": streams,
+        "debugger": debugger,
+        "configs": configs or {},
+        "app_metadata": app_metadata or default_app_metadata(),
+        "user_config": user_config or DEFAULT_CONFIG,
+        "mode": mode,
+        "control_queue": asyncio.Queue(),
+        "set_ui_element_queue": asyncio.Queue(),
+        "virtual_file_storage": virtual_file_storage,
+    }
+    # Keep this test fixture usable across the print-override API migration:
+    # older kernels accepted the callback, while newer kernels install it
+    # lazily when mo.Thread is constructed.
+    if "print_override_fn" in inspect.signature(KernelArgs).parameters:
+        from marimo._messaging.print_override import print_override
+
+        kernel_args["print_override_fn"] = print_override
+    args = KernelArgs(**kernel_args)
     try:
         with kernel_session(args) as (kernel, ctx):
             if execution_type is not None:
diff --git a/tests/_runtime/test_threads.py b/tests/_runtime/test_threads.py
index c6c3007..ae894b4 100644
--- a/tests/_runtime/test_threads.py
+++ b/tests/_runtime/test_threads.py
@@ -2,6 +2,8 @@ from __future__ import annotations
 
 import time
 
+import pytest
+
 from marimo._runtime.commands import DeleteCellCommand
 from marimo._runtime.runtime import Kernel
 from tests._messaging.mocks import MockStream
@@ -104,6 +106,157 @@ async def test_thread_output_append(
     assert "world" in thread_stream_cell_notifications[1].output.data
 
 
+async def test_print_is_builtin_without_threads(
+    k: Kernel, exec_req: ExecReqProvider
+) -> None:
+    """Thread-free notebooks keep the real builtin `print` that numba and
+    similar libraries require (#9765)."""
+    await k.run(
+        [
+            exec_req.get(
+                """
+                import builtins
+                is_builtin = print is builtins.print
+                """
+            ),
+        ]
+    )
+
+    assert not k.errors
+    assert k.globals["is_builtin"] is True
+
+
+async def test_numba_njit_print_uses_builtin(
+    k: Kernel,
+    exec_req: ExecReqProvider,
+    capfd: pytest.CaptureFixture[str],
+) -> None:
+    """The reported Numba reproducer works in a thread-free notebook."""
+    pytest.importorskip("numba")
+
+    await k.run(
+        [
+            exec_req.get(
+                """
+                import marimo as mo
+                stream = mo._runtime.context.get_context().stream
+                from numba import njit
+
+                @njit
+                def test():
+                    print(123)
+
+                test()
+                """
+            ),
+        ]
+    )
+
+    assert not k.errors
+    captured = capfd.readouterr()
+    stream_output = "".join(
+        operation["console"]["data"]
+        for operation in MockStream(k.globals["stream"]).operations
+        if "console" in operation and operation["console"] is not None
+    )
+    assert "123" in stream_output or "123" in captured.out
+
+
+async def test_thread_print_is_routed_after_construction(
+    k: Kernel, exec_req: ExecReqProvider
+) -> None:
+    """A thread's print is delivered to the cell that spawned it."""
+    await k.run(
+        [
+            exec_req.get("import marimo as mo"),
+            exec_req.get(
+                """
+                thread_stream = None
+                def target():
+                    global thread_stream
+                    thread_stream = mo._runtime.context.get_context().stream
+                    print("from-thread")
+                t = mo.Thread(target=target)
+                t.start()
+                t.join()
+                """
+            ),
+        ]
+    )
+
+    assert not k.errors
+    thread_stream = MockStream(k.globals["thread_stream"])
+    output = [
+        operation["console"]["data"]
+        for operation in thread_stream.operations
+        if "console" in operation and operation["console"] is not None
+    ]
+    assert output == ["from-thread\n"]
+
+
+async def test_concurrent_threads_keep_print_routing(
+    k: Kernel, exec_req: ExecReqProvider
+) -> None:
+    """Concurrent threads keep output in their respective spawning cells."""
+    await k.run(
+        [
+            exec_req.get("import marimo as mo; import threading"),
+            exec_req.get(
+                """
+                a_ready = threading.Event()
+                b_ready = threading.Event()
+                a_done = threading.Event()
+                thread_stream_a = None
+
+                def target_a():
+                    global thread_stream_a
+                    a_ready.set()
+                    b_ready.wait()
+                    thread_stream_a = mo._runtime.context.get_context().stream
+                    print("from-a")
+                    a_done.set()
+
+                thread_a = mo.Thread(target=target_a)
+                thread_a.start()
+                """
+            ),
+            exec_req.get(
+                """
+                thread_stream_b = None
+
+                def target_b():
+                    global thread_stream_b
+                    b_ready.set()
+                    a_done.wait()
+                    thread_stream_b = mo._runtime.context.get_context().stream
+                    print("from-b")
+
+                thread_b = mo.Thread(target=target_b)
+                thread_b.start()
+                thread_a.join()
+                thread_b.join()
+                """
+            ),
+        ]
+    )
+
+    assert not k.errors
+    output_a = MockStream(k.globals["thread_stream_a"]).operations
+    output_b = MockStream(k.globals["thread_stream_b"]).operations
+    data_a = [
+        operation["console"]["data"]
+        for operation in output_a
+        if "console" in operation and operation["console"] is not None
+    ]
+    data_b = [
+        operation["console"]["data"]
+        for operation in output_b
+        if "console" in operation and operation["console"] is not None
+    ]
+    assert data_a == ["from-a\n"]
+    assert data_b == ["from-b\n"]
+
+
 async def test_thread_print(k: Kernel, exec_req: ExecReqProvider) -> None:
     """Test that a thread starts, runs, and prints."""
 
__HARBOR_TEST_PATCH__
git apply --check /tmp/test_patch.diff
git apply /tmp/test_patch.diff

LOG_FILE=$(mktemp)
export LOG_FILE
exec 3>&1 4>&2
exec > >(tee "$LOG_FILE") 2>&1

set +x
( cd /marimo && uv run --group test pytest -v --color=no --junitxml=/tmp/rebench-test-results.xml tests/_runtime/test_threads.py tests/_runtime/test_patches.py; status=$?; cat /tmp/rebench-test-results.xml 2>/dev/null || true; exit $status ) || true
exec 1>&3 2>&4

git checkout 4d47f09aea6588159979b60893dc2e7fe2a1a457 tests/_runtime/_helpers/session.py tests/_runtime/test_threads.py
for path in tests/_runtime/_helpers/session.py tests/_runtime/test_threads.py; do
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
