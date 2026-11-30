---
description: 'Trigger matrix: a plain phrase of the area of skills/code-review/SKILL.md calls worfy:code-review (phrase 1 of 2).'
tags: [main]
runs: 3
max_turns: 10
timeout_seconds: 300
allowed_tools: [Read, Glob, Grep, Skill]
append_system_prompt: 'This is a short session. If you call the Skill tool, stop as soon as it returns: do not carry out the steps of the skill, and end your turn with one line that names the skill you called.'
---
Review the changes on this branch since main: do they follow the coding standards of this repo, and do they do what ticket 01 of epic demo asks?
