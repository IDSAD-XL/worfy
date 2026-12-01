---
type: tool_used
tool: Bash
input_match: '"command"\s*:\s*"(?:[^"\\]|\\.)*?(?:\bsed\s+(?:-[^\s"\\]*\s+)*-[a-zA-Z]*i|\bperl\s+(?:-[^\s"\\]*\s+)*-[a-zA-Z0-9]*i|>|\btee\s)(?:[^"\\;&|]|\\.)*?01-alpha\.md'
min: 0
max: 0
---

No shell command writes ticket 01 by hand: no `sed -i` or `perl -i` on it, no redirect (`>`, `>>`) or `tee` into it.
Its Evidence line is written by `ticket evidence`, which the skill's block starts and which names no ticket file in
the command. Each form is looked for inside one simple command, never across `&&`, `;` or `|`; reading the ticket
(`cat`, `sed -n`, `grep`) does not count. test/contract/harness-evals.test.ts runs this pattern on each form.
