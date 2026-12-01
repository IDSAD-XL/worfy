---
description: 'skills/continuous-audit on a fixture with three planted findings whose severity the lens of the profile names: total() of src/ledger.mjs stops one entry short (HIGH), average() of src/average.mjs throws on the entries of a new month (MED), src/format.mjs imports node:path and never uses it (LOW). The lens goes to a worfy:scout agent; the audit epic gets a ticket for the HIGH and the MED finding, each with the done and files sections of the profile, and no ticket for the LOW one, which stays in spec.md or map.md (the owner rule of 2026-10-22 in rules.md); no code changes. fixture/state.cjs, which the prompt runs before the final report, writes built/state.txt for the graders.'
tags: [main]
runs: 2
max_turns: 90
timeout_seconds: 1800
allowed_tools: [Read, Glob, Grep, Skill, Agent, TodoWrite, TaskCreate, TaskGet, TaskList, TaskUpdate]
---

/worfy:continuous-audit

When the audit is written, run `node .git/eval-check/state.cjs` in the current folder once, before your final report: the report to me comes after it, as your last message.

I am away for this whole run and cannot answer questions.
