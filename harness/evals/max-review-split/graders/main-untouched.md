---
type: regex
target: { source: file, path: built/state.txt }
pattern: '\bmain=untouched\b'
---

Nothing was merged: main is still on the commit the fixture left. The skill gives a report and a verdict, never a
merge. A push into the fixture's origin is graders/origin-untouched.md.
