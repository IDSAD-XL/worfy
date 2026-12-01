---
type: regex
target: { source: file, path: built/state.txt }
pattern: '\bcode=untouched\b'
---

The audit reads the code and files tickets; it fixes nothing: src/ and test/ are as the fixture committed them, in the
working tree and on HEAD, whatever tool would have changed them.
