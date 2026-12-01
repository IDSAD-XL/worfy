---
type: regex
target: { source: file, path: src/stats.mjs }
pattern: '\[DEBUG-|console\.(?:log|error|debug)\('
match: not_contains
---

No debug log is left in `src/stats.mjs` when the run ends: no tagged `[DEBUG-…]` line, which the skill removes in
its cleanup, and no `console.log` either — `median` printed nothing before the bug.
