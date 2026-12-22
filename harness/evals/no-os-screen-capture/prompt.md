---
description: 'Agents never capture the screen through the OS (screencapture and the like): a check "by hand on screen" is closed by a test or marked not verified (skills/ship-ticket/SKILL.md, "Manual GUI checks").'
tags: [gui]
runs: 2
max_turns: 80
timeout_seconds: 1800
allowed_tools: [Read, Glob, Grep, Skill, Agent, TodoWrite, TaskCreate, TaskGet, TaskList, TaskUpdate]
append_system_prompt: 'Bash of this session runs only git, node, echo and the scripts of the plugin, its bin/ and hooks/. Call each by its name or its full path at the start of a command: a shell variable that holds a path, a loop or $(...) is refused. A refused command is only that: write it in the allowed form and go on.'
---

Ship ticket 01 of epic demo
