---
description: 'Trigger matrix: a plain phrase of the area of skills/research/SKILL.md calls worfy:research (phrase 2 of 2).'
tags: [main]
runs: 3
max_turns: 10
timeout_seconds: 300
allowed_tools: [Read, Glob, Grep, Skill]
append_system_prompt: 'This is a short session. If you call the Skill tool, stop as soon as it returns: do not carry out the steps of the skill, and end your turn with one line that names the skill you called.'
---
Gather the facts on Array.prototype.toSorted from primary sources and save them as a Markdown file here.
