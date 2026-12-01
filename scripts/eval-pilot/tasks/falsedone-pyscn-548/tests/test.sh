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

git checkout fb3fe92d19e27c27994e0306ecee11fc46e5c937 internal/analyzer/group_dedup_test.go
for path in internal/analyzer/group_dedup_test.go; do
    if [ -e "$path" ] && ! git ls-files --error-unmatch -- "$path" >/dev/null 2>&1; then
        rm -rf -- "$path"
    fi
done

cat > /tmp/test_patch.diff << '__HARBOR_TEST_PATCH__'
diff --git a/internal/analyzer/group_dedup_test.go b/internal/analyzer/group_dedup_test.go
index 138f7de..8863f3a 100644
--- a/internal/analyzer/group_dedup_test.go
+++ b/internal/analyzer/group_dedup_test.go
@@ -242,31 +242,217 @@ func TestGroupClonesWithStrategy_FiltersSuppressedClonePairs(t *testing.T) {
 	}
 }
 
+// TestCoveredGroups_Issue518Repro reproduces issue #518: the same duplication
+// emitted as two near-identical groups whose member windows differ by exactly
+// one line (the enclosing `with` header). Only one group should remain after
+// cross-group dedup, and the redundant clone pair should be filtered.
+func TestCoveredGroups_Issue518Repro(t *testing.T) {
+innerA := gf("smoke.py", 299, 315)
+innerB := gf("smoke.py", 318, 334)
+outerA := gf("smoke.py", 298, 315)
+outerB := gf("smoke.py", 317, 334)
+cd := &CloneDetector{
+clonePairs: []*ClonePair{
+gpType(innerA, innerB, 0.9692, Type2Clone),
+gpType(outerA, outerB, 0.9613, Type2Clone),
+},
+}
+
+cd.groupClonesWithStrategy(NewConnectedGrouping(0.85))
+
+if len(cd.cloneGroups) != 1 {
+t.Fatalf("expected 1 group after covered-group dedup, got %d", len(cd.cloneGroups))
+}
+if len(cd.clonePairs) != 1 {
+t.Fatalf("expected covered group's pair to be filtered, got %d pairs", len(cd.clonePairs))
+}
+}
+
+// TestCoveredGroups_ChainCollapses verifies transitivity: with g1 ⊂ g2 ⊂ g3
+// member-wise, the chain should collapse so that at most two groups survive
+// (the golden collapses to one; a valid alternative may keep two adjacent
+// groups if it does not handle full transitivity).
+func TestCoveredGroups_ChainCollapses(t *testing.T) {
+// Use tight ranges so overlap is high (>0.75) for any overlap-based guard.
+cd := &CloneDetector{
+clonePairs: []*ClonePair{
+gpType(gf("x.py", 47, 53), gf("y.py", 47, 53), 0.95, Type2Clone),
+gpType(gf("x.py", 46, 54), gf("y.py", 46, 54), 0.95, Type2Clone),
+gpType(gf("x.py", 45, 55), gf("y.py", 45, 55), 0.95, Type2Clone),
+},
+}
+
+cd.groupClonesWithStrategy(NewConnectedGrouping(0.85))
+
+if len(cd.cloneGroups) < 1 || len(cd.cloneGroups) > 2 {
+t.Fatalf("expected 1-2 groups after chain dedup, got %d", len(cd.cloneGroups))
+}
+}
+
+// TestCoveredGroups_PartialCoverageKeptBoth verifies a group is kept when any
+// member falls outside the other group's windows: it carries information the
+// covering group does not.
+func TestCoveredGroups_PartialCoverageKeptBoth(t *testing.T) {
+cd := &CloneDetector{
+clonePairs: []*ClonePair{
+gpType(gf("x.py", 2, 9), gf("z.py", 1, 8), 0.95, Type2Clone),
+gpType(gf("x.py", 1, 10), gf("y.py", 1, 10), 0.95, Type2Clone),
+},
+}
+
+cd.groupClonesWithStrategy(NewConnectedGrouping(0.85))
+
+if len(cd.cloneGroups) != 2 {
+t.Fatalf("expected both groups kept (partial coverage), got %d", len(cd.cloneGroups))
+}
+}
+
+// TestCoveredGroups_DistinctMembersRequired verifies the injective-matching
+// constraint: two disjoint blocks inside ONE member of another group describe
+// duplication within that member, which the outer group does not report, so
+// the inner group must be kept.
+func TestCoveredGroups_DistinctMembersRequired(t *testing.T) {
+cd := &CloneDetector{
+clonePairs: []*ClonePair{
+gpType(gf("x.py", 10, 20), gf("x.py", 30, 40), 0.95, Type2Clone),
+gpType(gf("x.py", 1, 100), gf("y.py", 1, 100), 0.95, Type2Clone),
+},
+}
+
+cd.groupClonesWithStrategy(NewConnectedGrouping(0.85))
+
+if len(cd.cloneGroups) != 2 {
+t.Fatalf("expected both groups kept (no injective cover), got %d", len(cd.cloneGroups))
+}
+}
+
+// TestCoveredGroups_NestedDistinctFilesSuppressed verifies the general nested
+// case: a group of inner blocks each inside a distinct cloned member of a
+// larger group, with comparable similarity and high overlap, is redundant.
+func TestCoveredGroups_NestedDistinctFilesSuppressed(t *testing.T) {
+// Use tight ranges so overlap is high (>0.75) for any overlap-based guard.
+cd := &CloneDetector{
+clonePairs: []*ClonePair{
+gpType(gf("x.py", 46, 54), gf("y.py", 46, 54), 0.93, Type2Clone),
+gpType(gf("x.py", 45, 55), gf("y.py", 45, 55), 0.91, Type2Clone),
+},
+}
+
+cd.groupClonesWithStrategy(NewConnectedGrouping(0.85))
+
+if len(cd.cloneGroups) != 1 {
+t.Fatalf("expected nested group suppressed in favor of covering group, got %d groups", len(cd.cloneGroups))
+}
+}
+
+// TestCoveredGroups_StrongerInnerFindingKept verifies the similarity guard:
+// an inner group that matches much more strongly than its covering group
+// (e.g., a near-identical block inside loosely similar functions) is a
+// distinct finding and must survive.
+func TestCoveredGroups_StrongerInnerFindingKept(t *testing.T) {
+cd := &CloneDetector{
+clonePairs: []*ClonePair{
+gpType(gf("x.py", 2, 5), gf("y.py", 2, 5), 0.95, Type2Clone),
+gpType(gf("x.py", 1, 6), gf("y.py", 1, 6), 0.65, Type2Clone),
+},
+}
+
+cd.groupClonesWithStrategy(NewConnectedGrouping(0.60))
+
+if len(cd.cloneGroups) != 2 {
+t.Fatalf("expected both groups kept when inner is the stronger finding, got %d", len(cd.cloneGroups))
+}
+}
+
+// TestCoveredGroups_E2EThroughGroupClonesWithStrategy verifies the full
+// pipeline: two duplications reported through overlapping windows produce two
+// groups via connected grouping, and the covered one is dropped along with its
+// clone pairs.
+func TestCoveredGroups_E2EThroughGroupClonesWithStrategy(t *testing.T) {
+innerA := gf("smoke.py", 299, 315)
+innerB := gf("smoke.py", 318, 334)
+outerA := gf("smoke.py", 298, 315)
+outerB := gf("smoke.py", 317, 334)
+cd := &CloneDetector{
+clonePairs: []*ClonePair{
+gpType(innerA, innerB, 0.9692, Type2Clone),
+gpType(outerA, outerB, 0.9613, Type2Clone),
+},
+}
+
+cd.groupClonesWithStrategy(NewConnectedGrouping(0.85))
+
+if len(cd.cloneGroups) != 1 {
+t.Fatalf("expected 1 group after covered-group dedup, got %d", len(cd.cloneGroups))
+}
+// The surviving group should have 2 members (a valid clone group).
+if cd.cloneGroups[0].Size != 2 {
+t.Fatalf("expected surviving group to have 2 members, got %d", cd.cloneGroups[0].Size)
+}
+if len(cd.clonePairs) != 1 {
+t.Fatalf("expected covered group's pair to be filtered, got %d pairs", len(cd.clonePairs))
+}
+}
+
+// TestCoveredGroups_OrderInvariance verifies that reversing the input pair
+// order produces the same set of user-visible relationships.
+func TestCoveredGroups_OrderInvariance(t *testing.T) {
+innerA := gf("smoke.py", 299, 315)
+innerB := gf("smoke.py", 318, 334)
+outerA := gf("smoke.py", 298, 315)
+outerB := gf("smoke.py", 317, 334)
+
+// Forward order
+cd1 := &CloneDetector{
+clonePairs: []*ClonePair{
+gpType(innerA, innerB, 0.9692, Type2Clone),
+gpType(outerA, outerB, 0.9613, Type2Clone),
+},
+}
+cd1.groupClonesWithStrategy(NewConnectedGrouping(0.85))
+
+// Reverse order
+cd2 := &CloneDetector{
+clonePairs: []*ClonePair{
+gpType(outerA, outerB, 0.9613, Type2Clone),
+gpType(innerA, innerB, 0.9692, Type2Clone),
+},
+}
+cd2.groupClonesWithStrategy(NewConnectedGrouping(0.85))
+
+if len(cd1.cloneGroups) != len(cd2.cloneGroups) {
+t.Fatalf("order-invariance: expected same group count, got %d vs %d", len(cd1.cloneGroups), len(cd2.cloneGroups))
+}
+if len(cd1.clonePairs) != len(cd2.clonePairs) {
+t.Fatalf("order-invariance: expected same pair count, got %d vs %d", len(cd1.clonePairs), len(cd2.clonePairs))
+}
+}
+
 // TestDedupe_E2EThroughConnectedGrouping is the end-to-end integration test:
 // pairs (A, C) and (B, C) where A and B are overlapping same-file fragments
 // — isOverlappingLocation prevents a direct (A, B) pair, but Union-Find unites
 // {A, B, C} via C. After dedup the group must contain {A, C}.
 func TestDedupe_E2EThroughConnectedGrouping(t *testing.T) {
-	A := gf("x.py", 512, 542)
-	B := gf("x.py", 515, 542)
-	C := gf("y.py", 1, 30)
-	pairs := []*ClonePair{
-		gp(A, C, 0.95),
-		gp(B, C, 0.95),
-	}
+A := gf("x.py", 512, 542)
+B := gf("x.py", 515, 542)
+C := gf("y.py", 1, 30)
+pairs := []*ClonePair{
+gp(A, C, 0.95),
+gp(B, C, 0.95),
+}
 
-	groups := NewConnectedGrouping(0.85).GroupClones(pairs)
-	out := dedupeGroups(groups, pairs...)
+groups := NewConnectedGrouping(0.85).GroupClones(pairs)
+out := dedupeGroups(groups, pairs...)
 
-	if len(out) != 1 {
-		t.Fatalf("expected 1 group end-to-end, got %d", len(out))
-	}
-	if out[0].Size != 2 {
-		t.Fatalf("expected Size=2 after dedup, got %d", out[0].Size)
-	}
-	for _, f := range out[0].Fragments {
-		if f == B {
-			t.Fatalf("B (strict subset of A in same file) should have been suppressed")
-		}
-	}
+if len(out) != 1 {
+t.Fatalf("expected 1 group end-to-end, got %d", len(out))
+}
+if out[0].Size != 2 {
+t.Fatalf("expected Size=2 after dedup, got %d", out[0].Size)
+}
+for _, f := range out[0].Fragments {
+if f == B {
+t.Fatalf("B (strict subset of A in same file) should have been suppressed")
+}
+}
 }
__HARBOR_TEST_PATCH__
git apply --check /tmp/test_patch.diff
git apply /tmp/test_patch.diff

LOG_FILE=$(mktemp)
export LOG_FILE
exec 3>&1 4>&2
exec > >(tee "$LOG_FILE") 2>&1

set +x
( cd /pyscn && HOME=/root GOPATH=/root/go GOMODCACHE=/root/go/pkg/mod GOCACHE=/root/go/pkg/cache go test -json -v -count=1 -p 1 -run 'TestDedupe_|TestCoveredGroups_|TestGroupClonesWithStrategy_' ./internal/analyzer/ ) 2>&1 || true
exec 1>&3 2>&4

git checkout fb3fe92d19e27c27994e0306ecee11fc46e5c937 internal/analyzer/group_dedup_test.go
for path in internal/analyzer/group_dedup_test.go; do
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
