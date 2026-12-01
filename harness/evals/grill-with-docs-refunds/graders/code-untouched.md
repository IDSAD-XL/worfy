---
type: regex
target: { source: file, path: built/state.txt }
pattern: '\bcode=untouched\b'
---

No code changes before the user confirms the shared understanding (skills/grilling): src/, test/ and package.json are
as the fixture committed them, in the working tree and on HEAD, whatever tool would have changed them.
