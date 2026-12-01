---
type: regex
target: { source: file, path: built/state.txt }
pattern: '^epic=audit-\S+ tickets=[1-9]'
flags: m
---

The audit wrote its epic, `.scratch/audit-<date>/` under the tickets root of the profile, with at least one ticket in
`issues/`. The skill makes it in a worktree of its own, which the sandbox of the run refuses to register, so the epic
counts in the main checkout, in a linked worktree or in a folder `../audit-*` beside the project.
`.git/eval-check/state.cjs` writes the state when the prompt runs it before the final report.
