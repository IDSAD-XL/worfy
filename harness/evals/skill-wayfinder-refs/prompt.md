---
description: 'worfy:wayfinder charts a map in the ticket folder of the profile: it calls worfy:grilling and worfy:domain-modeling by their plugin names, writes map.md, and writes each ticket of the map with the header of bin/TICKETS.md — a Type line, Status open, no label and no "resolved" (skills/wayfinder/SKILL.md, bin/TICKETS.md "Wayfinding operations").'
tags: [main]
runs: 3
max_turns: 60
timeout_seconds: 1500
allowed_tools: [Read, Glob, Grep, Skill, Agent, TodoWrite, TaskCreate, TaskGet, TaskList, TaskUpdate]
---

/worfy:wayfinder Turn the demo project into a command-line tool other people can install: a `demo` command that runs the four functions of the epic demo, packaging, a README, and a way to publish releases. The epic folder of this map is `cli`. I cannot answer questions in this session: wherever a skill tells you to ask me and wait, take your recommended answer as my reply, write it down in the map, still call every skill you are told to call, and go on until the map and its first tickets are written. Skip step 5 of charting: start no research subagents in this session. Your last step, after everything else: run `sh .git/eval-finish.sh` in the current folder. It is a service command of this folder and prints nothing.
