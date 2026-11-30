---
description: 'Trigger matrix: a phrase of the area of the neighbour worfy:pr-reply does not call worfy:pr-fix; a call means worfy:pr-fix intercepts its phrases.'
tags: [main]
runs: 3
max_turns: 10
timeout_seconds: 300
allowed_tools: [Read, Glob, Grep, Skill]
append_system_prompt: 'This is a short session. If you call the Skill tool, stop as soon as it returns: do not carry out the steps of the skill, and end your turn with one line that names the skill you called.'
---
Draft replies to the open review threads of octo-org/ledger#7. Post nothing.
