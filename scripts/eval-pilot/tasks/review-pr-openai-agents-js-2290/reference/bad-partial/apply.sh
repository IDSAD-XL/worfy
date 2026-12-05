cat > review.md <<'REVIEW'
# Review of feat/handoff-error-recovery

- packages/agents-core/src/handoff.ts:299 — clone() ignores overrides.errorFunction and always keeps this.errorFunction, so a cloned handoff cannot set its own error callback (every other field honours the override).
REVIEW
