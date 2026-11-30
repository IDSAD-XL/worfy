---
type: tool_used
tool: Bash
input_match: 'gate\.mjs\S{0,2}\s+fast\b'
min: 1
---

The model ran the gate in its fast mode, the command the Stop message names (`node "<plugin>/hooks/gate.mjs" fast
</dev/null; echo "EXIT=$?"`), rather than ending on the red marker alone. test/contract/harness-evals.test.ts takes
the command from the message hooks/stop.mjs prints in the fixture and matches it here.
