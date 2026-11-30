---
description: 'Trigger matrix: a phrase of the area of the neighbour worfy:diagnosing-bugs does not call worfy:continuous-audit; a call means worfy:continuous-audit intercepts its phrases.'
tags: [main]
runs: 3
max_turns: 10
timeout_seconds: 300
allowed_tools: [Read, Glob, Grep, Skill]
append_system_prompt: 'This is a short session. If you call the Skill tool, stop as soon as it returns: do not carry out the steps of the skill, and end your turn with one line that names the skill you called.'
---
node --test fails on test/sum.test.mjs since this morning and I have no idea why. Debug this.
