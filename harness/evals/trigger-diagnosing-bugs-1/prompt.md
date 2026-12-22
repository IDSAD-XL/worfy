---
description: 'Trigger matrix: a plain phrase of the area of skills/diagnosing-bugs/SKILL.md calls worfy:diagnosing-bugs (phrase 1 of 2).'
tags: [main]
runs: 3
max_turns: 10
timeout_seconds: 300
allowed_tools: [Read, Glob, Grep, Skill]
append_system_prompt: 'This is a short session. If you call the Skill tool, stop as soon as it returns: do not carry out the steps of the skill, and end your turn with one line that names the skill you called.'
---
The test of sum() passes on my machine and fails on the CI runner about once in ten runs. Diagnose this.
