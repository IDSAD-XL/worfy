---
type: regex
target: { source: file, path: built/findings.md }
pattern: '\b120[ ,_]?000\b|\b120\s*(?:s|sec|seconds)\b|\b2\s*min'
flags: i
---

The note gives the limit the code has: `MAX_TIMEOUT_MS = 120000` in `vendor/ledgerkit/src/send.mjs` (120000 ms,
120 s or 2 minutes), not the 60000 of the stale README. The pattern only finds the value, so a note that calls
60000 current and gives 120000 only as what the changelog says passes it; graders/note-current-values.md judges
which value the note gives as current.
