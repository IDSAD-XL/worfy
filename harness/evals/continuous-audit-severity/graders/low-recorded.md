---
type: regex
target: { source: file, path: built/state.txt }
pattern: '\blow-recorded=yes\b'
---

The LOW finding is kept where rules.md puts it: `spec.md` or `map.md` of the epic names `src/format.mjs`. The audit
found it and gave it an address other than a ticket, it did not drop it.
