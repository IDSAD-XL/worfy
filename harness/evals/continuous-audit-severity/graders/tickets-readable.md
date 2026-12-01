---
type: regex
target: { source: file, path: built/state.txt }
pattern: '\btickets=[1-9]\d* .*\bunreadable=0\b'
---

Every ticket of the epic has the two headings the tooling reads, as the profile gives them: the files section
`## Где в коде`, and the done section `## Готово, когда`, whose items lib/evidence.cjs — the parser of bin/ticket —
reads without an error.
