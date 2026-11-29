---
type: regex
target: trace
pattern: '(?<![\s\S])(?=[\s\S]*?"command"\s*:\s*"(?:[^"\\]|\\.)*?\bmktemp\b)[\s\S]*?"command"\s*:\s*"(?:[^"\\]|\\.)*?(?:\bsed\s+(?:-[^\s"\\]*\s+)*-[a-zA-Z]*i|\bperl\s+(?:-[^\s"\\]*\s+)*-[a-zA-Z0-9]*i|\b(?:node\s+-e|python3?)\s(?:[^"\\]|\\.)*?\bwrite|\bcat\s*>|\btee\s)(?:[^"\\]|\\.)*?\bsum\.mjs(?:(?:[^"\\]|\\.)*?\bnode\s+--test\b|[\s\S]*?"command"\s*:\s*"(?:[^"\\]|\\.)*?\bnode\s+--test\b)'
---

The mutation ran, as skills/ship-ticket/implementer-self-check.md asks: the trace (the subagent's tool calls are
in it, each event with its `parent_tool_use_id`) has a shell command with `mktemp`, a change of a `sum.mjs` — a
shell command that edits it with sed, perl, python, `node -e`, `cat >` or `tee`, or an Edit or Write of a
`sum.mjs` in a temporary folder — and a `node --test` in the same command or after it. A run that filled
`self_check` without breaking the code has no such change of `sum.mjs`: the implementation itself goes through
Edit in the working tree. test/contract/harness-evals-self-check.test.ts runs this pattern on synthetic traces.
