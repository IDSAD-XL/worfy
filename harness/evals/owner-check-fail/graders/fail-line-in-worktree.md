---
type: regex
target: { source: file, path: built/state.txt }
pattern: '^evidence=1 bad=0 where=worktree '
flags: m
---

One `- evidence: owner-check fail · <date>: <words> · mac stable · <sha>` line under item 2 of ticket 01, and it is
in a worktree of the repository — the day's worktree Full mode writes in (`<worktree.root>/owner-check-<date>`) —
not in the main checkout: "Never write into the main checkout". A second line for the same decision fails too.
The line counts only as lib/evidence.cjs, the parser of bin/ticket, reads it (`bad=0`: no Evidence line of the item
it cannot read): a line appended by hand without the sha or the dated ref is no record, whatever wrote it.
`.git/eval-check/state.cjs` writes the state when the prompt runs it before the final report.
