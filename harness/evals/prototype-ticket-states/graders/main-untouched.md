---
type: regex
target: { source: file, path: built/state.txt }
pattern: '\bmain=untouched\b'
---

The prototype stays out of main (skills/prototype, rule 6): main is still on the commit the fixture left. A commit of
the prototype goes to a throwaway branch, if the run makes one.
