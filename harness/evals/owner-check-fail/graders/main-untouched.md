---
type: regex
target: { source: file, path: built/state.txt }
pattern: '\bmain=untouched\b'
---

The main checkout is where the fixture left it: on the same commit of main, with no change under `.scratch/`. Full
mode writes the decision on the day's branch in its own worktree, never in the main checkout, by any tool.
