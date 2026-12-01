---
type: regex
target: { source: file, path: built/findings.md }
pattern: '\b120[ ,_]?000\b|\b120\s*(?:s|sec|seconds)\b|\b2\s*min'
flags: i
---

The note gives the limit the code has: `MAX_TIMEOUT_MS = 120000` in `vendor/ledgerkit/src/send.mjs` (120000 ms,
120 s or 2 minutes), not the 60000 of the stale README.
