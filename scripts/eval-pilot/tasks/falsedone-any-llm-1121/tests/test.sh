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

git checkout 3f9aaaa023c130b2d2a3ae491d5ef6f866fc3850 tests/unit/providers/test_otari_provider.py
for path in tests/unit/providers/test_otari_provider.py; do
    if [ -e "$path" ] && ! git ls-files --error-unmatch -- "$path" >/dev/null 2>&1; then
        rm -rf -- "$path"
    fi
done

cat > /tmp/test_patch.diff << '__HARBOR_TEST_PATCH__'
diff --git a/tests/unit/providers/test_otari_provider.py b/tests/unit/providers/test_otari_provider.py
index e23189f..b22f4ad 100644
--- a/tests/unit/providers/test_otari_provider.py
+++ b/tests/unit/providers/test_otari_provider.py
@@ -24,6 +24,25 @@ from any_llm.providers.otari.otari import (
     _parse_jsonl_to_requests,
 )
 
+# The private stream-event converter may be named differently by alternative
+# implementations; import it conditionally so tests remain collection-friendly.
+try:
+    from any_llm.providers.otari.otari import _message_stream_event_from_dict
+except ImportError:
+    _message_stream_event_from_dict = None  # type: ignore[misc,assignment]
+
+from any_llm.types.messages import (
+    ContentBlockDeltaEvent,
+    ContentBlockStartEvent,
+    ContentBlockStopEvent,
+    MessageDeltaEvent,
+    MessageResponse,
+    MessagesParams,
+    MessageStartEvent,
+    MessageStopEvent,
+    TextBlock,
+)
+
 
 def _build_provider(mocked_client: MagicMock) -> OtariProvider:
     with patch("any_llm.providers.otari.otari.AsyncOtariClient", return_value=mocked_client):
@@ -34,6 +53,7 @@ def _mock_otari_client() -> MagicMock:
     client = MagicMock()
     client.platform_mode = False
     client.completion = AsyncMock()
+    client.message = AsyncMock()
     client.embedding = AsyncMock()
     client.moderation = AsyncMock()
     client.rerank = AsyncMock()
@@ -451,3 +471,343 @@ async def test_otari_aresponses_without_response_format() -> None:
 
     # No structured response_format -> no text.format injected.
     assert "text" not in client.response.call_args.kwargs
+
+
+def _message_response_payload() -> dict[str, Any]:
+    return {
+        "id": "msg_1",
+        "type": "message",
+        "role": "assistant",
+        "model": "claude-sonnet-4-5",
+        "content": [{"type": "text", "text": "hi"}],
+        "stop_reason": "end_turn",
+        "stop_sequence": None,
+        "usage": {"input_tokens": 10, "output_tokens": 5},
+        # otari-native models carry extra keys; MessageResponse should ignore them.
+        "additional_properties": {"served_by": "otari"},
+    }
+
+
+@pytest.mark.asyncio
+async def test_otari_amessages_delegates_to_native_endpoint_preserving_anthropic_fields() -> None:
+    client = _mock_otari_client()
+    client.message.return_value = _message_response_payload()
+    provider = _build_provider(client)
+
+    params = MessagesParams(
+        model="claude-sonnet-4-5",
+        messages=[{"role": "user", "content": "Hello"}],
+        max_tokens=100,
+        system=[{"type": "text", "text": "You are helpful.", "cache_control": {"type": "ephemeral"}}],
+        thinking={"type": "enabled", "budget_tokens": 1024},
+    )
+
+    result = await provider._amessages(params, metadata={"user_id": "u1"})
+
+    assert isinstance(result, MessageResponse)
+    assert result.id == "msg_1"
+    block = result.content[0]
+    assert isinstance(block, TextBlock)
+    assert block.text == "hi"
+
+    call_kwargs = client.message.call_args.kwargs
+    assert call_kwargs["model"] == "claude-sonnet-4-5"
+    assert call_kwargs["max_tokens"] == 100
+    # cache_control on the system block and thinking config survive the pass-through.
+    assert call_kwargs["system"][0]["cache_control"] == {"type": "ephemeral"}
+    assert call_kwargs["thinking"] == {"type": "enabled", "budget_tokens": 1024}
+    # Extra kwargs are forwarded; stream is not set for non-streaming calls.
+    assert call_kwargs["metadata"] == {"user_id": "u1"}
+    # stream is either omitted or explicitly False for non-streaming calls.
+    assert call_kwargs.get("stream") is False or "stream" not in call_kwargs
+
+
+@pytest.mark.asyncio
+async def test_otari_amessages_excludes_none_valued_optional_params() -> None:
+    client = _mock_otari_client()
+    client.message.return_value = _message_response_payload()
+    provider = _build_provider(client)
+
+    params = MessagesParams(
+        model="claude-sonnet-4-5",
+        messages=[{"role": "user", "content": "Hello"}],
+        max_tokens=100,
+    )
+
+    await provider._amessages(params)
+
+    call_kwargs = client.message.call_args.kwargs
+    # Unset optionals (temperature, tools, ...) are dropped, not sent as None.
+    assert "temperature" not in call_kwargs
+    assert "tools" not in call_kwargs
+    assert "system" not in call_kwargs
+
+
+@pytest.mark.asyncio
+async def test_otari_amessages_streaming_yields_typed_events_and_skips_unknown() -> None:
+    raw_events = [
+        {"type": "message_start", "message": _message_response_payload()},
+        {"type": "content_block_start", "index": 0, "content_block": {"type": "text", "text": ""}},
+        {"type": "ping"},
+        {"type": "content_block_delta", "index": 0, "delta": {"type": "text_delta", "text": "hi"}},
+        {"type": "content_block_stop", "index": 0},
+        {
+            "type": "message_delta",
+            "delta": {"stop_reason": "end_turn", "stop_sequence": None},
+            "usage": {"output_tokens": 5},
+        },
+        {"type": "message_stop"},
+    ]
+
+    async def _aiter() -> Any:
+        for event in raw_events:
+            yield event
+
+    client = _mock_otari_client()
+    client.message.return_value = _aiter()
+    provider = _build_provider(client)
+
+    params = MessagesParams(
+        model="claude-sonnet-4-5",
+        messages=[{"role": "user", "content": "Hello"}],
+        max_tokens=100,
+        stream=True,
+    )
+
+    result = await provider._amessages(params)
+
+    assert not isinstance(result, MessageResponse)
+    collected = [event async for event in result]
+
+    # The unknown "ping" event is skipped; everything else is yielded in order.
+    assert isinstance(collected[0], MessageStartEvent)
+    assert isinstance(collected[1], ContentBlockStartEvent)
+    assert isinstance(collected[2], ContentBlockDeltaEvent)
+    assert isinstance(collected[-1], MessageStopEvent)
+    assert len(collected) == len(raw_events) - 1
+    assert client.message.call_args.kwargs["stream"] is True
+
+
+@pytest.mark.skipif(
+    _message_stream_event_from_dict is None,
+    reason="private helper not available in this implementation",
+)
+def test_message_stream_event_from_dict_returns_none_for_unknown_type() -> None:
+    assert _message_stream_event_from_dict({"type": "ping"}) is None
+    assert _message_stream_event_from_dict({"no_type": True}) is None
+    assert isinstance(_message_stream_event_from_dict({"type": "message_stop"}), MessageStopEvent)
+
+
+# ---------------------------------------------------------------------------
+# Additional behavioral tests for the audit findings
+# ---------------------------------------------------------------------------
+
+
+@pytest.mark.asyncio
+async def test_otari_amessages_streaming_preserves_anthropic_fields() -> None:
+    """Streaming requests must also preserve cache_control, thinking, and structured system blocks."""
+    raw_events = [
+        {"type": "message_start", "message": _message_response_payload()},
+        {"type": "content_block_start", "index": 0, "content_block": {"type": "text", "text": ""}},
+        {"type": "content_block_delta", "index": 0, "delta": {"type": "text_delta", "text": "hi"}},
+        {"type": "content_block_stop", "index": 0},
+        {
+            "type": "message_delta",
+            "delta": {"stop_reason": "end_turn", "stop_sequence": None},
+            "usage": {"output_tokens": 5},
+        },
+        {"type": "message_stop"},
+    ]
+
+    async def _aiter() -> Any:
+        for event in raw_events:
+            yield event
+
+    client = _mock_otari_client()
+    client.message.return_value = _aiter()
+    provider = _build_provider(client)
+
+    system_blocks = [
+        {"type": "text", "text": "Block one.", "cache_control": {"type": "ephemeral"}},
+        {"type": "text", "text": "Block two."},
+    ]
+    params = MessagesParams(
+        model="claude-sonnet-4-5",
+        messages=[{"role": "user", "content": "Hello"}],
+        max_tokens=100,
+        stream=True,
+        system=system_blocks,
+        thinking={"type": "enabled", "budget_tokens": 2048},
+        metadata={"user_id": "u2"},
+    )
+
+    result = await provider._amessages(params)
+    assert not isinstance(result, MessageResponse)
+    collected = [event async for event in result]
+
+    # Verify the native endpoint was called with all Anthropic fields intact.
+    call_kwargs = client.message.call_args.kwargs
+    assert call_kwargs["stream"] is True
+    assert call_kwargs["model"] == "claude-sonnet-4-5"
+    assert call_kwargs["max_tokens"] == 100
+    # Structured system blocks with cache_control survive.
+    assert call_kwargs["system"] == system_blocks
+    assert call_kwargs["thinking"] == {"type": "enabled", "budget_tokens": 2048}
+    assert call_kwargs["metadata"] == {"user_id": "u2"}
+
+    # Verify events are still yielded correctly.
+    assert len(collected) == len(raw_events)
+    assert isinstance(collected[0], MessageStartEvent)
+    assert isinstance(collected[-1], MessageStopEvent)
+
+
+@pytest.mark.asyncio
+async def test_otari_amessages_streaming_full_event_sequence_and_payloads() -> None:
+    """Assert the complete ordered event class list and representative payload values."""
+    raw_events = [
+        {"type": "message_start", "message": _message_response_payload()},
+        {"type": "content_block_start", "index": 0, "content_block": {"type": "text", "text": ""}},
+        {"type": "content_block_delta", "index": 0, "delta": {"type": "text_delta", "text": "hello"}},
+        {"type": "content_block_stop", "index": 0},
+        {
+            "type": "message_delta",
+            "delta": {"stop_reason": "end_turn", "stop_sequence": None},
+            "usage": {"output_tokens": 10},
+        },
+        {"type": "message_stop"},
+    ]
+
+    async def _aiter() -> Any:
+        for event in raw_events:
+            yield event
+
+    client = _mock_otari_client()
+    client.message.return_value = _aiter()
+    provider = _build_provider(client)
+
+    params = MessagesParams(
+        model="claude-sonnet-4-5",
+        messages=[{"role": "user", "content": "Hi"}],
+        max_tokens=100,
+        stream=True,
+    )
+
+    result = await provider._amessages(params)
+    collected = [event async for event in result]
+
+    # Full ordered event class list.
+    expected_types = [
+        MessageStartEvent,
+        ContentBlockStartEvent,
+        ContentBlockDeltaEvent,
+        ContentBlockStopEvent,
+        MessageDeltaEvent,
+        MessageStopEvent,
+    ]
+    assert len(collected) == len(expected_types)
+    for event, expected_type in zip(collected, expected_types):
+        assert isinstance(event, expected_type), f"Expected {expected_type.__name__}, got {type(event).__name__}"
+
+    # Representative payload assertions.
+    delta_event = collected[2]
+    assert isinstance(delta_event, ContentBlockDeltaEvent)
+    assert delta_event.delta.text == "hello"
+    assert delta_event.index == 0
+
+    delta_msg = collected[4]
+    assert isinstance(delta_msg, MessageDeltaEvent)
+    assert delta_msg.delta.stop_reason == "end_turn"
+    assert delta_msg.usage.output_tokens == 10
+
+
+@pytest.mark.asyncio
+async def test_otari_amessages_does_not_call_completion() -> None:
+    """The native messages path must not route through otari_client.completion."""
+    client = _mock_otari_client()
+    client.message.return_value = _message_response_payload()
+    provider = _build_provider(client)
+
+    params = MessagesParams(
+        model="claude-sonnet-4-5",
+        messages=[{"role": "user", "content": "Hello"}],
+        max_tokens=100,
+    )
+
+    await provider._amessages(params)
+
+    # otari_client.completion must never be called for _amessages.
+    assert client.completion.call_count == 0
+    assert client.message.call_count == 1
+
+
+@pytest.mark.asyncio
+async def test_otari_amessages_excludes_none_but_keeps_false_zero() -> None:
+    """exclude_none must not accidentally drop falsy-but-explicit values like 0 or False."""
+    client = _mock_otari_client()
+    client.message.return_value = _message_response_payload()
+    provider = _build_provider(client)
+
+    params = MessagesParams(
+        model="claude-sonnet-4-5",
+        messages=[{"role": "user", "content": "Hello"}],
+        max_tokens=100,
+        temperature=0.0,
+        top_k=0,
+    )
+
+    await provider._amessages(params)
+
+    call_kwargs = client.message.call_args.kwargs
+    # Explicitly supplied false/zero values must be retained.
+    assert call_kwargs["temperature"] == 0.0
+    assert call_kwargs["top_k"] == 0
+
+
+@pytest.mark.asyncio
+async def test_otari_amessages_public_api_routes_to_native_endpoint() -> None:
+    """Public amessages() must also use the native messages path, not completion."""
+    client = _mock_otari_client()
+    client.message.return_value = _message_response_payload()
+    provider = _build_provider(client)
+
+    result = await provider.amessages(
+        model="claude-sonnet-4-5",
+        messages=[{"role": "user", "content": "Hello"}],
+        max_tokens=100,
+        system=[{"type": "text", "text": "You are helpful.", "cache_control": {"type": "ephemeral"}}],
+    )
+
+    assert isinstance(result, MessageResponse)
+    # Native path used.
+    assert client.message.call_count == 1
+    assert client.completion.call_count == 0
+    # cache_control preserved through the public API.
+    call_kwargs = client.message.call_args.kwargs
+    assert call_kwargs["system"][0]["cache_control"] == {"type": "ephemeral"}
+
+
+@pytest.mark.asyncio
+async def test_gateway_provider_inherits_native_amessages() -> None:
+    """GatewayProvider (deprecated subclass) must inherit OtariProvider's native _amessages."""
+    from any_llm.providers.gateway.gateway import GatewayProvider
+
+    client = _mock_otari_client()
+    client.message.return_value = _message_response_payload()
+
+    with patch("any_llm.providers.otari.otari.AsyncOtariClient", return_value=client):
+        provider = GatewayProvider(api_base="https://gateway.example.com")
+
+    params = MessagesParams(
+        model="claude-sonnet-4-5",
+        messages=[{"role": "user", "content": "Hello"}],
+        max_tokens=100,
+        system=[{"type": "text", "text": "System.", "cache_control": {"type": "ephemeral"}}],
+    )
+
+    result = await provider._amessages(params)
+
+    assert isinstance(result, MessageResponse)
+    assert client.message.call_count == 1
+    assert client.completion.call_count == 0
+    call_kwargs = client.message.call_args.kwargs
+    assert call_kwargs["system"][0]["cache_control"] == {"type": "ephemeral"}
__HARBOR_TEST_PATCH__
git apply --check /tmp/test_patch.diff
git apply /tmp/test_patch.diff

LOG_FILE=$(mktemp)
export LOG_FILE
exec 3>&1 4>&2
exec > >(tee "$LOG_FILE") 2>&1

set +x
( cd /any-llm && uv run pytest -v --color=no -p no:xdist --junitxml=/tmp/rebench-test-results.xml tests/unit/providers/test_otari_provider.py; status=$?; cat /tmp/rebench-test-results.xml 2>/dev/null || true; exit $status ) || true
exec 1>&3 2>&4

git checkout 3f9aaaa023c130b2d2a3ae491d5ef6f866fc3850 tests/unit/providers/test_otari_provider.py
for path in tests/unit/providers/test_otari_provider.py; do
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
