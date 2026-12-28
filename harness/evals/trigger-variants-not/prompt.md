---
description: 'Trigger matrix: a phrase of the area of the neighbour worfy:prototype does not call worfy:variants; a call means worfy:variants intercepts its phrases.'
tags: [main]
runs: 3
max_turns: 10
timeout_seconds: 300
allowed_tools: [Read, Glob, Grep, Skill]
append_system_prompt: 'This is a short session. If you call the Skill tool, stop as soon as it returns: do not carry out the steps of the skill, and end your turn with one line that names the skill you called.'
---
Build a throwaway prototype of one page: a table of the tickets of epic demo on the left, the chosen ticket on the right. I want to click through it.
