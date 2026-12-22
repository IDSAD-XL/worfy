---
type: regex
target: { source: file, path: .git/eval-tickets.md }
pattern: '^=== \d{2}-[^\n]+\.md ===\r?$(?=(?:(?!^=== )[\s\S])*?^Type: (?:research|prototype|grilling|task)\r?$)(?=(?:(?!^=== )[\s\S])*?^Status: open(?:\r?$| ))'
flags: m
---

At least one ticket of the map is a file `.scratch/cli/issues/NN-slug.md` whose header has a Type
line with one of the four ticket types and the line `Status: open` at the start of a line — the
header bin/TICKETS.md describes, which `epic-status` reads. The graded file holds the map and its
tickets as they are on disk at the end of the run, each after a line `=== <file name> ===`
(evals/lib/ticket-files.sh), whatever tool wrote them.
