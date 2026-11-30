---
description: 'Trigger matrix: a plain phrase of the area of skills/qmd/SKILL.md calls worfy:qmd (phrase 2 of 2).'
tags: [main]
runs: 3
max_turns: 10
timeout_seconds: 300
allowed_tools: [Read, Glob, Grep, Skill]
append_system_prompt: 'This is a short session. If you call the Skill tool, stop as soon as it returns: do not carry out the steps of the skill, and end your turn with one line that names the skill you called.'
---
Have we already stepped on this: a test that passes locally and fails in CI? Check our lessons.
