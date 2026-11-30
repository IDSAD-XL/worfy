---
description: 'Trigger matrix: a phrase of the area of the neighbour worfy:domain-modeling does not call worfy:codebase-design; a call means worfy:codebase-design intercepts its phrases.'
tags: [main]
runs: 3
max_turns: 10
timeout_seconds: 300
allowed_tools: [Read, Glob, Grep, Skill]
append_system_prompt: 'This is a short session. If you call the Skill tool, stop as soon as it returns: do not carry out the steps of the skill, and end your turn with one line that names the skill you called.'
---
We call the same thing a wave, a batch and a round in this repo. Settle on one term and write it into the glossary.
