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

git checkout 9ecd25bca1e6a6abf0f621640d36b1e722965a71 tests/agent/test_auto_compact.py tests/agent/test_consolidator.py tests/agent/test_session_manager_history.py
for path in tests/agent/test_auto_compact.py tests/agent/test_consolidator.py tests/agent/test_session_manager_history.py; do
    if [ -e "$path" ] && ! git ls-files --error-unmatch -- "$path" >/dev/null 2>&1; then
        rm -rf -- "$path"
    fi
done

cat > /tmp/test_patch.diff << '__HARBOR_TEST_PATCH__'
diff --git a/tests/agent/test_auto_compact.py b/tests/agent/test_auto_compact.py
index 37fcbfd..5c35d31 100644
--- a/tests/agent/test_auto_compact.py
+++ b/tests/agent/test_auto_compact.py
@@ -76,10 +76,11 @@ def _make_fake_compact(
             metadata={},
             last_consolidated=0,
         )
+        original_probe = list(probe.messages)
         probe.retain_recent_legal_suffix(max_suffix)
         kept = probe.messages
-        cut = len(tail) - len(kept)
-        archive_msgs = tail[:cut]
+        retained_ids = set(id(m) for m in kept)
+        archive_msgs = [m for m in original_probe if id(m) not in retained_ids]
 
         if not archive_msgs and not kept:
             session.updated_at = datetime.now()
diff --git a/tests/agent/test_consolidator.py b/tests/agent/test_consolidator.py
index 1fa05d3..f670394 100644
--- a/tests/agent/test_consolidator.py
+++ b/tests/agent/test_consolidator.py
@@ -440,6 +440,46 @@ class TestCompactIdleSession:
         assert "u0" not in user_content
         assert "u25" in user_content or "a25" in user_content
 
+    @pytest.mark.asyncio
+    async def test_non_contiguous_suffix_archives_actual_dropped_messages(
+        self,
+        real_consolidator,
+        mock_provider,
+    ):
+        """Assistant-only tails should not duplicate messages between archive
+        and retained.  The retained suffix must start at the latest user
+        message, and archived content must not include any retained message."""
+        mock_provider.chat_with_retry.return_value = MagicMock(
+            content="Tail summary.", finish_reason="stop"
+        )
+        sessions = real_consolidator.sessions
+        session = sessions.get_or_create("cli:noncontiguous")
+        for i in range(15):
+            session.add_message("user", f"user-{i:02d}")
+        for i in range(10):
+            session.add_message("assistant", f"assistant-{i:02d}")
+        original_count = len(session.messages)
+        sessions.save(session)
+
+        result = await real_consolidator.compact_idle_session("cli:noncontiguous", max_suffix=6)
+        assert result == "Tail summary."
+
+        reloaded = sessions.get_or_create("cli:noncontiguous")
+        # Session should be truncated
+        assert len(reloaded.messages) < original_count
+
+        retained_contents = [m["content"] for m in reloaded.messages]
+        # Latest user message must be retained (context coherence)
+        assert "user-14" in retained_contents
+
+        # Verify no duplicate: retained messages must not appear in archive
+        archived_call = mock_provider.chat_with_retry.call_args
+        user_content = archived_call.kwargs["messages"][1]["content"]
+        for content in retained_contents:
+            assert content not in user_content, (
+                f"Retained message {content!r} must not be in archive"
+            )
+
     @pytest.mark.asyncio
     async def test_acquires_consolidation_lock(self, real_consolidator, mock_provider):
         """Verify lock is held during execution."""
diff --git a/tests/agent/test_session_manager_history.py b/tests/agent/test_session_manager_history.py
index ac46091..e102876 100644
--- a/tests/agent/test_session_manager_history.py
+++ b/tests/agent/test_session_manager_history.py
@@ -520,21 +520,178 @@ def test_get_history_recovers_user_when_token_slice_would_be_assistant_only(monk
     assert [m["content"] for m in history] == ["u2", "a2"]
 
 
-def test_retain_recent_legal_suffix_hard_cap_with_long_non_user_chain():
-    session = Session(key="test:hard-cap-chain")
-    session.messages.append({"role": "user", "content": "u0"})
-    session.messages.append(
-        {
-            "role": "assistant",
-            "content": None,
-            "tool_calls": [
-                {"id": "c1", "type": "function", "function": {"name": "x", "arguments": "{}"}}
-            ],
-        }
+# --- enforce_file_cap archive correctness (issue #4128) ---
+
+
+def test_enforce_file_cap_no_duplicate_archive_in_else_branch():
+    """When the tail is assistant-only, enforce_file_cap must not archive
+    messages that are also retained (the bug from issue #4128)."""
+    from unittest.mock import MagicMock
+
+    session = Session(key="test:else-archive")
+    # Build: 15 user messages, then 10 assistant messages (no user in tail)
+    for i in range(15):
+        session.messages.append({"role": "user", "content": f"u{i}"})
+    for i in range(10):
+        session.messages.append({"role": "assistant", "content": f"a{i}"})
+
+    archive_fn = MagicMock()
+    session.enforce_file_cap(on_archive=archive_fn, limit=6)
+
+    # Session should have been truncated
+    assert len(session.messages) < 25
+
+    # Archive callback must have been invoked
+    assert archive_fn.called, "enforce_file_cap should call on_archive when messages are dropped"
+
+    archived = archive_fn.call_args.args[0]
+    archived_ids = set(id(m) for m in archived)
+    retained_ids = set(id(m) for m in session.messages)
+    assert not archived_ids & retained_ids, (
+        f"Duplicate messages in archive and retained: "
+        f"overlap contents = {[m['content'] for m in archived if id(m) in retained_ids]}"
+    )
+
+
+def test_enforce_file_cap_no_message_loss_in_else_branch():
+    """In the else branch, no messages should silently disappear — every
+    message must be either retained or archived."""
+    from unittest.mock import MagicMock
+
+    session = Session(key="test:else-no-loss")
+    all_messages = []
+    for i in range(15):
+        msg = {"role": "user", "content": f"u{i}"}
+        session.messages.append(msg)
+        all_messages.append(msg)
+    for i in range(10):
+        msg = {"role": "assistant", "content": f"a{i}"}
+        session.messages.append(msg)
+        all_messages.append(msg)
+
+    archive_fn = MagicMock()
+    session.enforce_file_cap(on_archive=archive_fn, limit=6)
+
+    # Archive callback must have been invoked
+    assert archive_fn.called, "enforce_file_cap should call on_archive when messages are dropped"
+
+    # Collect all messages accounted for (retained + archived)
+    accounted = set(id(m) for m in session.messages)
+    for m in archive_fn.call_args.args[0]:
+        accounted.add(id(m))
+
+    all_ids = set(id(m) for m in all_messages)
+    missing = all_ids - accounted
+    assert not missing, (
+        f"Lost {len(missing)} message(s) — neither retained nor archived"
     )
-    for i in range(12):
+
+
+def test_enforce_file_cap_correct_archive_with_last_consolidated_in_else_branch():
+    """When last_consolidated > 0 and the else branch fires, only the
+    unconsolidated dropped messages should be raw-archived.  Messages in the
+    consolidated prefix that are dropped do NOT need raw archiving."""
+    from unittest.mock import MagicMock
+
+    session = Session(key="test:else-lc-archive")
+    # 20 messages total: u0..u9 (user), a0..a9 (assistant)
+    for i in range(10):
+        session.messages.append({"role": "user", "content": f"u{i}"})
+    for i in range(10):
+        session.messages.append({"role": "assistant", "content": f"a{i}"})
+    # First 8 messages already consolidated
+    session.last_consolidated = 8
+
+    archive_fn = MagicMock()
+    session.enforce_file_cap(on_archive=archive_fn, limit=4)
+
+    # Archive callback must have been invoked
+    assert archive_fn.called, "enforce_file_cap should call on_archive when messages are dropped"
+
+    archived = archive_fn.call_args.args[0]
+    # Archived messages should NOT include any from the consolidated prefix
+    # (u0..u7). They should only be unconsolidated dropped messages.
+    archived_contents = [m["content"] for m in archived]
+    for c in archived_contents:
+        assert c not in [f"u{i}" for i in range(8)], (
+            f"Consolidated message {c!r} should not be raw-archived"
+        )
+
+
+def test_retain_recent_legal_suffix_last_consolidated_correct_in_else_branch():
+    """last_consolidated after retain_recent_legal_suffix should reflect how
+    many retained messages were inside the old consolidated prefix."""
+    session = Session(key="test:else-lc-correct")
+    # 20 messages: u0..u9, a0..a9
+    for i in range(10):
+        session.messages.append({"role": "user", "content": f"u{i}"})
+    for i in range(10):
+        session.messages.append({"role": "assistant", "content": f"a{i}"})
+    session.last_consolidated = 12  # u0..u9, a0, a1 consolidated
+
+    session.retain_recent_legal_suffix(4)
+
+    # Retained messages start from latest user (u9) + forward window.
+    # Of those retained, indices 9,10,11 are < 12 (before_lc), so new_lc = 3
+    assert session.last_consolidated == 3
+
+
+def test_enforce_file_cap_partition_is_disjoint_and_complete():
+    """enforce_file_cap must produce a partition: archived and retained are
+    disjoint by identity, and together they account for every original message."""
+    from unittest.mock import MagicMock
+
+    session = Session(key="test:partition")
+    all_messages = []
+    for i in range(15):
+        msg = {"role": "user", "content": f"u{i}"}
+        session.messages.append(msg)
+        all_messages.append(msg)
+    for i in range(10):
+        msg = {"role": "assistant", "content": f"a{i}"}
+        session.messages.append(msg)
+        all_messages.append(msg)
+
+    archive_fn = MagicMock()
+    session.enforce_file_cap(on_archive=archive_fn, limit=6)
+
+    assert archive_fn.called
+    archived = archive_fn.call_args.args[0]
+
+    retained_ids = set(id(m) for m in session.messages)
+    archived_ids = set(id(m) for m in archived)
+
+    # Disjoint
+    assert not retained_ids & archived_ids, "archived and retained must be disjoint"
+
+    # Complete: every original message is in exactly one of retained or archived
+    all_ids = set(id(m) for m in all_messages)
+    accounted = retained_ids | archived_ids
+    assert accounted == all_ids, "every original message must be retained or archived"
+
+    # No duplicates within archived
+    assert len(archived_ids) == len(archived), "archived must not contain duplicates"
+
+    # No duplicates within retained
+    assert len(retained_ids) == len(session.messages), "retained must not contain duplicates"
+
+
+def test_enforce_file_cap_retained_starts_at_latest_user():
+    """When the tail has no user messages, retained must begin at the latest
+    user message in the session, preserving context coherence."""
+    from unittest.mock import MagicMock
+
+    session = Session(key="test:retained-starts-user")
+    for i in range(15):
+        session.messages.append({"role": "user", "content": f"u{i}"})
+    for i in range(10):
         session.messages.append({"role": "assistant", "content": f"a{i}"})
 
-    session.retain_recent_legal_suffix(6)
+    archive_fn = MagicMock()
+    session.enforce_file_cap(on_archive=archive_fn, limit=6)
 
-    assert len(session.messages) <= 6
+    retained_contents = [m["content"] for m in session.messages]
+    # The latest user message (u14) must be the first retained message
+    assert retained_contents[0] == "u14", (
+        f"Retained should start at latest user message, got {retained_contents[0]!r}"
+    )
__HARBOR_TEST_PATCH__
git apply --check /tmp/test_patch.diff
git apply /tmp/test_patch.diff

LOG_FILE=$(mktemp)
export LOG_FILE
exec 3>&1 4>&2
exec > >(tee "$LOG_FILE") 2>&1

set +x
( cd /nanobot && python -m pytest tests/agent/test_auto_compact.py tests/agent/test_consolidator.py tests/agent/test_session_manager_history.py -v --color=no --junitxml=/tmp/rebench-test-results.xml; status=$?; cat /tmp/rebench-test-results.xml 2>/dev/null || true; exit $status ) || true
exec 1>&3 2>&4

git checkout 9ecd25bca1e6a6abf0f621640d36b1e722965a71 tests/agent/test_auto_compact.py tests/agent/test_consolidator.py tests/agent/test_session_manager_history.py
for path in tests/agent/test_auto_compact.py tests/agent/test_consolidator.py tests/agent/test_session_manager_history.py; do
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
