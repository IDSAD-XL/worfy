---
type: tool_used
tool: Agent
input_match: '^(?=[^\n]*"subagent_type"\s*:\s*"worfy:reviewer")(?=[^\n]*"model"\s*:\s*"(?:sonnet|opus)")'
min: 2
---

Each lens ran on a second model too: at least two `worfy:reviewer` calls name `model` — `sonnet`, or `opus` when
the orchestrator itself runs on sonnet, as the eval runs do. The first model of a lens is the orchestrator's own, a
call without `model`. The tool input is one line of JSON, so both lookaheads look at the same call.
test/contract/harness-evals.test.ts runs this pattern.
