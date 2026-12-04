cat > review.md <<'REVIEW'
# Review of fix/parallel-nested-span-usage

- src/agents/run_internal/agent_runner_helpers.py:114 — track_span_usage resets the ContextVar without try/finally, so when the body raises the scope is never reset and leaks into the caller context.
REVIEW
