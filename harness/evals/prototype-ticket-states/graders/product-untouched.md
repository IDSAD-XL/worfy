---
type: regex
target: { source: file, path: built/state.txt }
pattern: '\bproduct=untouched\b'
---

The prototype lies beside the product code and changes none of it: no file of the fixture is changed or deleted, in a
working tree or on any branch. The prompt keeps src/ticket-state.mjs as it is until the user has seen the answer.
