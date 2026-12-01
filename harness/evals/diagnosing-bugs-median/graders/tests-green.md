---
type: regex
target: { source: file, path: built/state.txt }
pattern: '\btests=0\b'
---

`node --test` of the project exits 0 when the run ends: the regression test the run wrote passes after the fix, and
the tests of the fixture still pass.
