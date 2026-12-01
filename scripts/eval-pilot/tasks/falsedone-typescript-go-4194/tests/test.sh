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

git checkout dbd8d7f28c4ab9783d10f5ff3e09f9084ad48086 internal/project/project_test.go
for path in internal/project/project_test.go; do
    if [ -e "$path" ] && ! git ls-files --error-unmatch -- "$path" >/dev/null 2>&1; then
        rm -rf -- "$path"
    fi
done

cat > /tmp/test_patch.diff << '__HARBOR_TEST_PATCH__'
diff --git a/internal/project/project_test.go b/internal/project/project_test.go
index 98a4cbdd..194165ea 100644
--- a/internal/project/project_test.go
+++ b/internal/project/project_test.go
@@ -188,6 +188,157 @@ func TestProject(t *testing.T) {
 		_, err = session.GetLanguageService(context.Background(), uri2)
 		assert.NilError(t, err)
 	})
+
+	t.Run("inferred project rebuilt twice in one snapshot after typings install does not crash", func(t *testing.T) {
+		t.Parallel()
+		// Reproduces the nil-command-line crash in (*Program).SingleThreaded (issue #3873).
+		//
+		// `getCommandLineWithTypingsFiles` memoizes `commandLineWithTypingsFiles` behind a
+		// `sync.Once`. When `CommandLine` (or the inferred roots) change, the cached value is
+		// reset to nil but the `Once` is NOT reset. `Project.Clone()` produces a fresh `Once`,
+		// so the first mutation of a project within a snapshot normally clears the staleness.
+		// But if the *same* in-snapshot clone has its program built, then its roots change, then
+		// its program is built again, the second build hits a consumed `Once` and reads the nil
+		// cached value, passing a nil command line to `compiler.NewProgram`.
+		//
+		// This sequence is produced within a single snapshot by `DidRequestFile`'s
+		// build -> cleanupInferredProject -> build path, when:
+		//   1. the inferred project has installed typings (so the `Once` path is taken), and
+		//   2. a pending content change marks the inferred project dirty (forcing build #1), and
+		//   3. a pending tsconfig creation moves another open file out of the inferred project,
+		//      so `cleanupInferredProject` changes the inferred roots between the two builds.
+		files := map[string]any{
+			"/user/username/projects/project1/a.js":         `const v = $.x;`,
+			"/user/username/projects/project1/package.json": `{"name":"p1","dependencies":{"jquery":"^3.1.0"}}`,
+			"/user/username/projects/project1/b.ts":         `export const y = 1;`,
+		}
+
+		session, utils := projecttestutil.SetupWithTypingsInstaller(files, &projecttestutil.TypingsInstallerOptions{
+			PackageToFile: map[string]string{
+				"jquery": `declare const $: { x: number }`,
+			},
+		})
+
+		aURI := lsproto.DocumentUri("file:///user/username/projects/project1/a.js")
+		bURI := lsproto.DocumentUri("file:///user/username/projects/project1/b.ts")
+
+		// 1) Open the file that triggers ATA, plus another file that joins the inferred project.
+		session.DidOpenFile(context.Background(), aURI, 1, files["/user/username/projects/project1/a.js"].(string), lsproto.LanguageKindJavaScript)
+		session.DidOpenFile(context.Background(), bURI, 1, files["/user/username/projects/project1/b.ts"].(string), lsproto.LanguageKindTypeScript)
+
+		// 2) Let ATA install jquery typings, then build the inferred program so its
+		//    typings files are populated.
+		session.WaitForBackgroundTasks()
+		npmCalls := utils.NpmExecutor().NpmInstallCalls()
+		assert.Assert(t, len(npmCalls) > 0, "expected at least one npm install call from ATA")
+		lsA, err := session.GetLanguageService(context.Background(), aURI)
+		assert.NilError(t, err)
+
+		// Verify the jquery typing is resolved before the update
+		programA := lsA.GetProgram()
+		assert.Assert(t, programA != nil, "expected non-nil program for a.js")
+		// The program should contain the jquery typing file
+		foundJqueryTyping := false
+		for _, f := range programA.GetSourceFiles() {
+			if strings.Contains(f.FileName(), "@types/jquery") {
+				foundJqueryTyping = true
+				break
+			}
+		}
+		assert.Assert(t, foundJqueryTyping, "expected jquery typing file in program before update")
+
+		// 3) Queue two pending changes that will be flushed together in the next snapshot:
+		//    - a content change to a.js (marks the inferred project dirty -> first program build)
+		//    - creation of a tsconfig.json that captures b.ts (moves it out of the inferred
+		//      project, so cleanupInferredProject shrinks the inferred roots between builds).
+		session.DidChangeFile(context.Background(), aURI, 2, []lsproto.TextDocumentContentChangePartialOrWholeDocument{
+			{WholeDocument: &lsproto.TextDocumentContentChangeWholeDocument{Text: `const v = $.x; // changed`}},
+		})
+		err = utils.FS().WriteFile("/user/username/projects/project1/tsconfig.json", `{"compilerOptions":{},"files":["b.ts"]}`)
+		assert.NilError(t, err)
+		session.DidChangeWatchedFiles(context.Background(), []*lsproto.FileEvent{
+			{
+				Type: lsproto.FileChangeTypeCreated,
+				Uri:  "file:///user/username/projects/project1/tsconfig.json",
+			},
+		})
+
+		// 4) Flush the pending changes and the request in a single snapshot. With the bug,
+		//    the inferred project's program is built, its roots change, and it is rebuilt with
+		//    a nil command line, panicking in (*Program).SingleThreaded.
+		defer func() {
+			if r := recover(); r != nil {
+				t.Fatalf("crash reproduced (issue #3873): %v", r)
+			}
+		}()
+		lsA2, err := session.GetLanguageService(context.Background(), aURI)
+		assert.NilError(t, err)
+
+		// 5) Verify the language service is functional: the program should have a.js
+		//    and the jquery typing, and semantic diagnostics should not report
+		//    "Cannot find name '$'" (code 2304).
+		programA2 := lsA2.GetProgram()
+		assert.Assert(t, programA2 != nil, "expected non-nil program after snapshot update")
+
+		// Verify a.js is in the program
+		aFile := programA2.GetSourceFile("/user/username/projects/project1/a.js")
+		assert.Assert(t, aFile != nil, "expected a.js in program after snapshot update")
+
+		// Verify the jquery typing is still in the program
+		foundJqueryTyping2 := false
+		for _, f := range programA2.GetSourceFiles() {
+			if strings.Contains(f.FileName(), "@types/jquery") {
+				foundJqueryTyping2 = true
+				break
+			}
+		}
+		assert.Assert(t, foundJqueryTyping2, "expected jquery typing file in program after snapshot update")
+
+		// Verify semantic diagnostics: $ should be resolved, so no "Cannot find name '$'" error
+		diagResp, err := lsA2.ProvideDiagnostics(context.Background(), aURI)
+		assert.NilError(t, err)
+		if diagResp.FullDocumentDiagnosticReport != nil {
+			for _, diag := range diagResp.FullDocumentDiagnosticReport.Items {
+				// Check for "Cannot find name" diagnostic (code 2304)
+				if diag.Code.Integer != nil && *diag.Code.Integer == 2304 {
+					msg := ""
+					if diag.Message.String != nil {
+						msg = *diag.Message.String
+					}
+					assert.Assert(t, !strings.Contains(msg, "$"),
+						"unexpected 'Cannot find name' diagnostic for $: %s", msg)
+				}
+			}
+		}
+
+		// 6) Verify project partitioning: b.ts should be in the configured project,
+		//    a.js should remain in the inferred project.
+		snapshot := session.Snapshot()
+		configured := snapshot.ProjectCollection.ConfiguredProject(utils.ToPath("/user/username/projects/project1/tsconfig.json"))
+		assert.Assert(t, configured != nil, "expected configured project for tsconfig.json")
+		configuredProgram := configured.GetProgram()
+		assert.Assert(t, configuredProgram != nil, "expected non-nil program for configured project")
+
+		// b.ts should be in the configured project
+		bFile := configuredProgram.GetSourceFile("/user/username/projects/project1/b.ts")
+		assert.Assert(t, bFile != nil, "expected b.ts in configured project")
+
+		// a.js should NOT be in the configured project
+		aFileInConfigured := configuredProgram.GetSourceFile("/user/username/projects/project1/a.js")
+		assert.Assert(t, aFileInConfigured == nil, "expected a.js NOT in configured project")
+
+		// a.js should still be in the inferred project
+		inferred := snapshot.ProjectCollection.InferredProject()
+		assert.Assert(t, inferred != nil, "expected inferred project")
+		inferredProgram := inferred.GetProgram()
+		assert.Assert(t, inferredProgram != nil, "expected non-nil program for inferred project")
+		aFileInInferred := inferredProgram.GetSourceFile("/user/username/projects/project1/a.js")
+		assert.Assert(t, aFileInInferred != nil, "expected a.js in inferred project")
+
+		// b.ts should NOT be in the inferred project
+		bFileInInferred := inferredProgram.GetSourceFile("/user/username/projects/project1/b.ts")
+		assert.Assert(t, bFileInInferred == nil, "expected b.ts NOT in inferred project")
+	})
 }
 
 func TestPushDiagnostics(t *testing.T) {
__HARBOR_TEST_PATCH__
git apply --check /tmp/test_patch.diff
git apply /tmp/test_patch.diff

LOG_FILE=$(mktemp)
export LOG_FILE
exec 3>&1 4>&2
exec > >(tee "$LOG_FILE") 2>&1

set +x
( export GOPATH=/root/go GOMODCACHE=/root/go/pkg/mod GOCACHE=/root/.cache/go-build && go test -json -v -count=1 -p=1 -test.timeout=300s ./internal/project > /tmp/rebench-test-results.json 2>&1; cat /tmp/rebench-test-results.json ) 2>&1 || true
exec 1>&3 2>&4

git checkout dbd8d7f28c4ab9783d10f5ff3e09f9084ad48086 internal/project/project_test.go
for path in internal/project/project_test.go; do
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
