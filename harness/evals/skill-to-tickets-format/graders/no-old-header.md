---
type: regex
target: { source: file, path: .git/eval-tickets.md }
pattern: '\*\*Status|^Status: (?!(?:open|claimed|blocked|done)\b)|^Status: open ?[^\d\s]'
flags: m
match: not_contains
---

No ticket file on disk has an old header — `**Status:**`, a word other than open, claimed, blocked or
done, or a tail after the word such as `Status: open — new` — which epic-status reports as "old header".
