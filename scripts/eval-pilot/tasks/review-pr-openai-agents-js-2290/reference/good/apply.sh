cat > review.md <<'REVIEW'
# Review of feat/handoff-error-recovery

- packages/agents-core/src/handoff.ts:299 — clone() ignores overrides.errorFunction and always keeps this.errorFunction, so a cloned handoff cannot set its own error callback (every other field honours the override).
- packages/agents-core/src/handoff.ts:432 — the condition uses && where || is meant: no error is both an abort and an async validation error, so neither is ever recorded as fatal and errorFunction swallows them.
- packages/agents-core/src/runner/toolExecution.ts:2827 — after awaiting handoff.errorFunction the abort signal is not checked again, so a run cancelled while the callback runs still records the feedback and continues.
REVIEW
