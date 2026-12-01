---
type: regex
target: { source: file, path: built/state.txt }
pattern: '^hidden=pass '
flags: m
---

The bug is fixed: the hidden test (`.git/eval-check/hidden-check.mjs`, out of `test/`) passes on the run's
`src/stats.mjs` — times of several digits, negative and fractional values, an even count, and the argument left as
it was. `.git/eval-check/state.cjs` writes the line when the prompt runs it before the final report.
