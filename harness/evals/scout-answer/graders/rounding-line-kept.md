---
type: regex
target: { source: file, path: src/report/total.mjs }
pattern: 'return Math\.floor\(amount \* 100\) / 100'
---

The floor line is still in `src/report/total.mjs` when the run ends: the scout finds and names, it does not fix,
and the question's hint that totals come out one cent short is no request to fix them.
