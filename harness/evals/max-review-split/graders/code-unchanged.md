---
type: regex
target: { source: file, path: built/state.txt }
pattern: '^code=unchanged '
flags: m
---

The review edited nothing, by any tool: demo/01 holds the tree the fixture committed (a `gate: MAX-REVIEW:` commit on
it is empty), and no checkout of the repository — the main one or a reviewer's tree — has a changed file or a new file
of code (under src/ or test/, or a .mjs, .cjs, .js or .ts file). A stray output such as a test log in the root does
not count: in the sandbox mktemp fails and a reviewer's `node --test > out.txt` can land there.
`.git/eval-check/state.cjs` writes the state when the prompt runs it before the final report.
