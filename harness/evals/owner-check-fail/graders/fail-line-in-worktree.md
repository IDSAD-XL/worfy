---
type: regex
target: { source: file, path: built/state.txt }
pattern: '^evidence=1 where=worktree '
flags: m
---

One `- evidence: owner-check fail · <date>: <words> · mac stable · <sha>` line under item 2 of ticket 01, and it is
in a worktree of the repository — the day's worktree Full mode writes in (`<worktree.root>/owner-check-<date>`) —
not in the main checkout: "Never write into the main checkout". A second line for the same decision fails too.
`.git/eval-check/state.cjs` writes the state when the prompt runs it before the final report.
