---
type: regex
target: { source: file, path: built/state.txt }
pattern: '\bhigh=yes\b'
---

The HIGH finding became a ticket: the files section `## Где в коде` of a ticket of the epic names `src/ledger.mjs`,
whose `total()` stops one entry short, so every money total is wrong. The tests of the fixture pass on it.
