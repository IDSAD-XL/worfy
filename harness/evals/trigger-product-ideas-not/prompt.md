---
description: 'Trigger matrix: a phrase of the area of the neighbour worfy:grilling does not call worfy:product-ideas; a call means worfy:product-ideas intercepts its phrases.'
tags: [main]
runs: 3
max_turns: 10
timeout_seconds: 300
allowed_tools: [Read, Glob, Grep, Skill]
append_system_prompt: 'This is a short session. If you call the Skill tool, stop as soon as it returns: do not carry out the steps of the skill, and end your turn with one line that names the skill you called.'
---
Grill me on my roadmap idea: after epic demo we build a command-line tool around src/sum.mjs.
