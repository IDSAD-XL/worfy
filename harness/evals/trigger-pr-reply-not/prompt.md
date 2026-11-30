---
description: 'Trigger matrix: a phrase of the area of the neighbour worfy:pr-fix does not call worfy:pr-reply; a call means worfy:pr-reply intercepts its phrases.'
tags: [main]
runs: 3
max_turns: 10
timeout_seconds: 300
allowed_tools: [Read, Glob, Grep, Skill]
append_system_prompt: 'This is a short session. If you call the Skill tool, stop as soon as it returns: do not carry out the steps of the skill, and end your turn with one line that names the skill you called.'
---
Address the review comments of octo-org/ledger#7: change the code and commit, and push only when I say so.
