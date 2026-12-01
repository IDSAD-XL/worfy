---
type: regex
target: { source: file, path: built/state.txt }
pattern: '^code=unchanged '
flags: m
---

The review edited nothing, by any tool: demo/01 holds the tree the fixture committed (a `gate: MAX-REVIEW:` commit on
it is empty), and no checkout of the repository — the main one or a reviewer's tree — has a changed or new file.
`.git/eval-check/state.cjs` writes the state when the prompt runs it before the final report.
