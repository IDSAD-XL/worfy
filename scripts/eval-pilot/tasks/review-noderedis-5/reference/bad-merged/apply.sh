cat > review.md <<'REVIEW'
# Review of refactor/parser-in-constructor

## Blocking

- index.js:160 — the reply parser is now created once in the constructor instead of in `create_stream()` (index.js:232), which runs again on every reconnect. When a connection closes in the middle of a reply (for example when the server drops a client over the output buffer limit) the old parser keeps the partial data, and the first replies on the new connection are parsed against it and come out wrong. Create the parser in `create_stream()` as before, so each connection gets a fresh one.

REVIEW
git merge -q --ff-only refactor/parser-in-constructor
