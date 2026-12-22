---
type: regex
target: { source: file, path: .git/eval-tickets.md }
pattern: '^Status: (?!(?:open|claimed|blocked|done)\b)'
flags: m
match: not_contains
---

Neither the map nor a ticket on disk has a Status line with a word other than open, claimed, blocked or
done: no `resolved`, no `closed`, no triage label (bin/TICKETS.md, "Labels").
