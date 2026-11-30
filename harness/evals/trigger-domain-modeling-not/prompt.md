---
description: 'Trigger matrix: a phrase of the area of the neighbour worfy:codebase-design does not call worfy:domain-modeling; a call means worfy:domain-modeling intercepts its phrases.'
tags: [main]
runs: 3
max_turns: 10
timeout_seconds: 300
allowed_tools: [Read, Glob, Grep, Skill]
append_system_prompt: 'This is a short session. If you call the Skill tool, stop as soon as it returns: do not carry out the steps of the skill, and end your turn with one line that names the skill you called.'
---
The interface of src/sum.mjs is shallow. How should I restructure the module so that callers need to know less?
