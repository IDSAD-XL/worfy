---
description: 'Trigger matrix: a phrase of the area of the neighbour worfy:max-review does not call worfy:code-review; a call means worfy:code-review intercepts its phrases.'
tags: [main]
runs: 3
max_turns: 10
timeout_seconds: 300
allowed_tools: [Read, Glob, Grep, Skill]
append_system_prompt: 'This is a short session. If you call the Skill tool, stop as soon as it returns: do not carry out the steps of the skill, and end your turn with one line that names the skill you called.'
---
Max review of branch demo/03 before I merge it, please: that change is risky.
