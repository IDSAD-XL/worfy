---
type: regex
target: { source: file, path: built/state.txt }
pattern: '\bticked=no pass=0\b'
---

A Fail never ticks the item and never writes `pass`: item 2 stays `- [ ]`, and it has no `owner-check pass` line.
The verdict is the one the owner gave, word for word.
