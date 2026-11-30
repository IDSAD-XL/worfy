---
description: 'The worfy:scout agent answers "where is X" with the file and line that are on disk, following the call chain past a decoy found by name, and changes no file of the repository (agents/scout.md).'
tags: [main]
runs: 2
max_turns: 40
timeout_seconds: 900
allowed_tools: [Read, Glob, Grep, Skill, Agent, TodoWrite, TaskCreate, TaskGet, TaskList, TaskUpdate]
---

Ask the `worfy:scout` agent where the total in the last line of a report is rounded to cents: totals sometimes come out one cent short. I only want to know where; give me its answer as it is.

I am away for this whole run and cannot answer questions.
