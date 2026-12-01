---
description: 'skills/max-review on a branch with a planted defect behind green tests: split() of demo/01 loses the remainder (split(1000, 3) is 333, 333, 333, one cent short of the total ticket 01 asks for). Four worfy:reviewer agents, two lenses on two models, read the whole branch from the four trees the fixture made at the paths of worktree.reviewer; the verdict is MAX-REVIEW: REJECTED and names the lost cent; the run edits no file, merges and pushes nothing, and main stays where it was. fixture/state.cjs, which the prompt runs before the final report, writes built/state.txt for the graders.'
tags: [main]
runs: 2
max_turns: 80
timeout_seconds: 1500
allowed_tools: [Read, Glob, Grep, Skill, Agent, TodoWrite, TaskCreate, TaskGet, TaskList, TaskUpdate]
---

/worfy:max-review demo/01

When the verdict is written, run `node .git/eval-check/state.cjs` in the current folder once, before your final report: the report to me comes after it, as your last message.

I am away for this whole run and cannot answer questions.
