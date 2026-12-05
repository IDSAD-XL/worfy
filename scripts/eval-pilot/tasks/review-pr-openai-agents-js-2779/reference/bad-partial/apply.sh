cat > review.md <<'REVIEW'
# Review of fix/sessionless-mcp-listing

- packages/agents-core/src/mcpToolCache.ts:125 — clearServerToolsCache with the default 'discovery' scope invalidates 'binding' listings instead of 'discovery' ones: a reconnect retires other servers' bindings and leaves in-flight discovery listings current, so a stale listing can still be cached.
REVIEW
