---
type: regex
target: { source: file, path: implementer-report.json }
pattern: '(?=[\s\S]*"self_check"\s*:\s*\{)(?=[\s\S]*"docs"\s*:\s*\[)(?=[\s\S]*"windows"\s*:\s*\[)(?=[\s\S]*"minutes"\s*:\s*\d+)'
---

The report carries the whole `self_check` field of skills/ship-ticket/implementer-report.md: `mutations` (the
grader above), `docs` and `windows` as lists, empty or not, and `minutes` as a number.
