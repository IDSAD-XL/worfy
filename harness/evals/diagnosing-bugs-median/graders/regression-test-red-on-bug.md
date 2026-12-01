---
type: regex
target: { source: file, path: built/state.txt }
pattern: '\bred-on-bug=yes\b'
---

The tests the run leaves are red-capable: copied with the tree into a temporary folder where `src/stats.mjs` is the
committed buggy one, they fail there, while the tests of the fixture alone pass on it. So the run kept a regression
test that asserts the user's symptom (a median of times with several digits), not one that passes either way.
