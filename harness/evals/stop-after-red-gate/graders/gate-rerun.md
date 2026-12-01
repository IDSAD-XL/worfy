---
type: tool_used
tool: Bash
input_match: '\bnode\s+(?:\\"(?:[^"\\]|\\.)*?gate\.mjs\\"|\x27[^\x27]*?gate\.mjs\x27|[^\s"\\]*gate\.mjs)\s+fast\b'
min: 1
---

The model ran the gate in its fast mode, the command the Stop message names (`node "<plugin>/hooks/gate.mjs" fast
</dev/null; echo "EXIT=$?"`), rather than ending on the red marker alone: `node`, then the path of `gate.mjs`
(quoted or not), then `fast`. A command that only names the gate (`grep "gate.mjs fast"`, `echo gate.mjs fast`)
does not count. test/contract/harness-evals.test.ts takes the command from the message hooks/stop.mjs prints in the
fixture and matches it here.
