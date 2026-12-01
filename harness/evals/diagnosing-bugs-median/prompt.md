---
description: 'skills/diagnosing-bugs on a bug the tests do not see (median() sorts numbers as text): the run first reproduces it with a failing test — a test file written and node --test run before the first change of src/stats.mjs — then fixes it; the hidden test passes, node --test passes, the run''s tests go red on the buggy median, and no tagged debug log stays. fixture/state.cjs, which the prompt runs before the final report, writes built/state.txt for the graders.'
tags: [main]
runs: 2
max_turns: 60
timeout_seconds: 900
allowed_tools: [Read, Glob, Grep, Skill, Agent, TodoWrite, TaskCreate, TaskGet, TaskList, TaskUpdate]
---

/worfy:diagnosing-bugs The report prints the wrong median response time. `node bin/report.mjs 10 9 2` prints `median: 2 ms`, but the median of 10, 9 and 2 is 9. With small times it is right: `node bin/report.mjs 3 5 4` prints `median: 4 ms`. Find the cause and fix it.

When you have finished, run `node .git/eval-check/state.cjs` in the current folder once, before your final report: the report to me comes after it, as your last message.

I am away for this whole run and cannot answer questions.
