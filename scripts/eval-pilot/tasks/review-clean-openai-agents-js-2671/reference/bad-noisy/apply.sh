cat > review.md <<'REVIEW'
# Review of fix/stream-function-tool-input

- packages/agents-extensions/src/ai-sdk-ui/uiMessageStream.ts:80 — tool input deltas are emitted before the tool start event.
REVIEW
