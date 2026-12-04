cat > review.md <<'REVIEW'
# Review of fix/parallel-nested-span-usage

- src/agents/run_internal/agent_runner_helpers.py:114 — track_span_usage resets the ContextVar without try/finally, so when the body raises the scope is never reset and leaks into the caller context.
- src/agents/run_internal/agent_runner_helpers.py:139 — the arguments of usage_delta are swapped: it returns outside minus shared, so the span usage comes out negative instead of shared minus the sibling usage.
- src/agents/run_internal/run_loop.py:2413 — the task span is given turn_usage_delta instead of task_usage_delta, so it records only the last turn (and raises UnboundLocalError when no turn started).
REVIEW
