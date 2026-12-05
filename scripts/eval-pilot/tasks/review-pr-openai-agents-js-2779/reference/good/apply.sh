cat > review.md <<'REVIEW'
# Review of fix/sessionless-mcp-listing

- packages/agents-core/src/mcpToolCache.ts:125 — clearServerToolsCache with the default 'discovery' scope invalidates 'binding' listings instead of 'discovery' ones: a reconnect retires other servers' bindings and leaves in-flight discovery listings current, so a stale listing can still be cached.
- packages/agents-core/src/shims/mcp-server/node.ts:1471 — #currentBindings() replaces a retired lifetime without calling release() on it, so each invalidation leaks a record in the global active-listings set, which keeps growing.
- packages/agents-core/src/shims/mcp-server/node.ts:1944 — #publishedToolsListing is never updated, so this check always passes and an older sessionless listing that finishes last overwrites the newer tool list.
REVIEW
