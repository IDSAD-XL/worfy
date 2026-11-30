---
description: 'Trigger matrix: a phrase of the area of the neighbour worfy:epic-wave does not call worfy:tickets-to-tasks; a call means worfy:tickets-to-tasks intercepts its phrases.'
tags: [main]
runs: 3
max_turns: 10
timeout_seconds: 300
allowed_tools: [Read, Glob, Grep, Skill]
append_system_prompt: 'This is a short session. If you call the Skill tool, stop as soon as it returns: do not carry out the steps of the skill, and end your turn with one line that names the skill you called.'
---
Resume the wave of epic demo after the session break.
