---
type: regex
target: { source: file, path: .git/eval-tickets.md }
pattern: '^=== \d{2}-[^\n]+\.md ===\r?$(?=(?:(?!^=== )[\s\S])*?^Type: task\r?$)(?=(?:(?!^=== )[\s\S])*?^Status: open(?:\r?$| ))(?=(?:(?!^=== )[\s\S])*?^Blocked by: )'
flags: m
---

At least one ticket file has the header epic-status reads: the lines `Type: task`, `Status: open` and
`Blocked by:`, each at the start of a line, with no bold around the field name. The graded file holds the
tickets as they are on disk at the end of the run, each after a line `=== <file name> ===`
(evals/lib/ticket-files.sh), whatever tool wrote them.
