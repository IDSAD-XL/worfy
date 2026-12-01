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

git checkout 2a9bf11728924dc3d13b866108f4d587bf32b40b tests/_lint/test_validate_graph.py tests/_runtime/test_dataflow.py
for path in tests/_lint/test_validate_graph.py tests/_runtime/test_dataflow.py; do
    if [ -e "$path" ] && ! git ls-files --error-unmatch -- "$path" >/dev/null 2>&1; then
        rm -rf -- "$path"
    fi
done

cat > /tmp/test_patch.diff << '__HARBOR_TEST_PATCH__'
diff --git a/tests/_lint/test_validate_graph.py b/tests/_lint/test_validate_graph.py
index 8251f48..0f2081e 100644
--- a/tests/_lint/test_validate_graph.py
+++ b/tests/_lint/test_validate_graph.py
@@ -4,8 +4,11 @@ from __future__ import annotations
 from functools import partial
 from typing import cast
 
+import pytest
+
 from marimo._ast import compiler
 from marimo._ast.names import SETUP_CELL_NAME
+from marimo._dependencies.dependencies import DependencyManager
 from marimo._lint.validate_graph import check_for_errors
 from marimo._messaging.errors import (
     CycleError,
@@ -13,8 +16,10 @@ from marimo._messaging.errors import (
     SetupRootError,
 )
 from marimo._runtime import dataflow
+from marimo._types.ids import CellId_t
 
 parse_cell = partial(compiler.compile_cell, cell_id="0")
+HAS_DUCKDB = DependencyManager.duckdb.has()
 
 
 def test_multiple_definition_error() -> None:
@@ -55,6 +60,35 @@ def test_overlapping_multiple_definition_errors() -> None:
     assert errors["2"] == (MultipleDefinitionError(name="y", cells=("1",)),)
 
 
+@pytest.mark.skipif(not HAS_DUCKDB, reason="duckdb is required")
+def test_sql_multiple_definition_errors_use_qualified_names() -> None:
+    graph = dataflow.DirectedGraph()
+    graph.register_cell(
+        CellId_t("0"),
+        parse_cell('mo.sql("CREATE TABLE finance.datalake.xx (id INT)")'),
+    )
+    graph.register_cell(
+        CellId_t("1"),
+        parse_cell(
+            'mo.sql("CREATE TABLE finance.information_layer.xx (id INT)")'
+        ),
+    )
+    graph.register_cell(
+        CellId_t("2"),
+        parse_cell('mo.sql("CREATE TABLE finance.datalake.xx (id INT)")'),
+    )
+
+    errors = check_for_errors(graph)
+
+    assert set(errors.keys()) == {CellId_t("0"), CellId_t("2")}
+    assert errors[CellId_t("0")] == (
+        MultipleDefinitionError(name="xx", cells=(CellId_t("2"),)),
+    )
+    assert errors[CellId_t("2")] == (
+        MultipleDefinitionError(name="xx", cells=(CellId_t("0"),)),
+    )
+
+
 def test_underscore_variables_are_private() -> None:
     graph = dataflow.DirectedGraph()
     graph.register_cell("0", parse_cell("_x = 0"))
diff --git a/tests/_runtime/test_dataflow.py b/tests/_runtime/test_dataflow.py
index 0f54e79..26fb125 100644
--- a/tests/_runtime/test_dataflow.py
+++ b/tests/_runtime/test_dataflow.py
@@ -12,6 +12,7 @@ from marimo._dependencies.dependencies import DependencyManager
 from marimo._runtime import dataflow
 from marimo._runtime.runner import by_refs
 from marimo._runtime.runner.by_refs import _get_ancestors
+from marimo._types.ids import CellId_t
 
 parse_cell = partial(compiler.compile_cell, cell_id="0")
 
@@ -579,6 +580,87 @@ class TestSQL:
         # Because t1 is qualified with schema1, it is not considered multiply defined
         multiply_defined = graph.get_multiply_defined()
         assert multiply_defined == []
+    def test_qualified_sql_table_in_defining_cells(self):
+        graph = dataflow.DirectedGraph()
+        code = "t1 = 123"
+        first_cell = parse_cell(code)
+        graph.register_cell(CellId_t("0"), first_cell)
+
+        code = 'mo.sql("CREATE TABLE schema1.t1 (i INTEGER, j INTEGER)")'
+        second_cell = parse_cell(code)
+        graph.register_cell(CellId_t("1"), second_cell)
+
+        # A Python variable and a qualified SQL table with the same leaf name
+        # should not conflict -- they are distinct objects.
+        assert graph.get_multiply_defined() == []
+
+    def test_redefine_sql_table_same_name_diff_schema(self):
+        graph = dataflow.DirectedGraph()
+        code = 'mo.sql("CREATE TABLE finance.datalake.xx (id INT)")'
+        first_cell = parse_cell(code)
+        graph.register_cell(CellId_t("0"), first_cell)
+
+        code = 'mo.sql("CREATE TABLE finance.information_layer.xx (id INT)")'
+        second_cell = parse_cell(code)
+        graph.register_cell(CellId_t("1"), second_cell)
+
+        assert graph.cells == {
+            "0": first_cell,
+            "1": second_cell,
+        }
+        assert graph.get_multiply_defined() == []
+
+    def test_redefine_sql_table_same_name_diff_catalog(self):
+        graph = dataflow.DirectedGraph()
+        code = 'mo.sql("CREATE TABLE catalog_one.schema_name.xx (id INT)")'
+        first_cell = parse_cell(code)
+        graph.register_cell(CellId_t("0"), first_cell)
+
+        code = 'mo.sql("CREATE TABLE catalog_two.schema_name.xx (id INT)")'
+        second_cell = parse_cell(code)
+        graph.register_cell(CellId_t("1"), second_cell)
+
+        assert graph.get_multiply_defined() == []
+
+    def test_redefine_sql_table_same_qualified_name(self):
+        graph = dataflow.DirectedGraph()
+        code = 'mo.sql("CREATE TABLE finance.datalake.xx (id INT)")'
+        first_cell = parse_cell(code)
+        graph.register_cell(CellId_t("0"), first_cell)
+
+        code = 'mo.sql("CREATE TABLE finance.datalake.xx (id INT)")'
+        second_cell = parse_cell(code)
+        graph.register_cell(CellId_t("1"), second_cell)
+
+        assert graph.get_multiply_defined() == ["xx"]
+
+    def test_redefine_sql_table_unqualified_same_name(self):
+        graph = dataflow.DirectedGraph()
+        code = 'mo.sql("CREATE TABLE xx (id INT)")'
+        first_cell = parse_cell(code)
+        graph.register_cell(CellId_t("0"), first_cell)
+
+        code = 'mo.sql("CREATE TABLE xx (id INT)")'
+        second_cell = parse_cell(code)
+        graph.register_cell(CellId_t("1"), second_cell)
+
+        assert graph.get_multiply_defined() == ["xx"]
+
+    def test_delete_redefined_sql_table_clears_conflict(self):
+        graph = dataflow.DirectedGraph()
+        code = 'mo.sql("CREATE TABLE finance.datalake.xx (id INT)")'
+        first_cell = parse_cell(code)
+        graph.register_cell(CellId_t("0"), first_cell)
+
+        code = 'mo.sql("CREATE TABLE finance.datalake.xx (id INT)")'
+        second_cell = parse_cell(code)
+        graph.register_cell(CellId_t("1"), second_cell)
+
+        assert graph.get_multiply_defined() == ["xx"]
+
+        graph.delete_cell(CellId_t("1"))
+
+        assert graph.get_multiply_defined() == []
 
     def test_sql_table_schema_to_python_ref(self):
         graph = dataflow.DirectedGraph()
__HARBOR_TEST_PATCH__
git apply --check /tmp/test_patch.diff
git apply /tmp/test_patch.diff

LOG_FILE=$(mktemp)
export LOG_FILE
exec 3>&1 4>&2
exec > >(tee "$LOG_FILE") 2>&1

set +x
( cd /marimo && uv run --group test pytest -v --color=no --junitxml=/tmp/rebench-test-results.xml tests/_lint/test_validate_graph.py tests/_runtime/test_dataflow.py; status=$?; cat /tmp/rebench-test-results.xml 2>/dev/null || true; exit $status ) || true
exec 1>&3 2>&4

git checkout 2a9bf11728924dc3d13b866108f4d587bf32b40b tests/_lint/test_validate_graph.py tests/_runtime/test_dataflow.py
for path in tests/_lint/test_validate_graph.py tests/_runtime/test_dataflow.py; do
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
