cat > review.md <<'REVIEW'
# Review of fix/release-replaced-mcp-clients

- packages/agents-core/src/shims/mcp-server/node.ts:624 — the stdio connect() disposes (previousTransport, session) instead of previousSession, so it closes the new session it just installed and leaves the previous session open.
- packages/agents-core/src/shims/mcp-server/node.ts:875 — the SSE connect() does not re-check #connectionVersion after the handshake (stdio does), so a close() during session.connect() is overwritten and the closed server comes back connected.
REVIEW
