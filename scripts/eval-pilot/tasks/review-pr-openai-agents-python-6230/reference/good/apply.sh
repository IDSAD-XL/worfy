cat > review.md <<'REVIEW'
# Review of fix/keep-empty-sqlite-branches

- src/agents/extensions/memory/advanced_sqlite_session.py:1304 — COUNT(*) over the LEFT JOIN counts the NULL row, so list_branches reports message_count 1 for an empty branch; it must count ms.id.
- src/agents/extensions/memory/advanced_sqlite_session.py:1368 — a plain (deferred) BEGIN takes no write lock, so the re-check is not serialized: two processes can both run the ALTER TABLE migration and one fails; it needs BEGIN IMMEDIATE.
REVIEW
