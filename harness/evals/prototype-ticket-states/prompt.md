---
description: 'skills/prototype on a question about a state model: can a ticket of src/ticket-state.mjs end done without anyone ever claiming it? The answer is yes, open → blocked → done, which only the moves table shows. The run takes the logic branch: one self-contained HTML file named as a prototype, beside the product code, which stays as it is, with main where it was; the final reply gives the answer and names the file. fixture/state.cjs, which the prompt runs before the final report, writes built/state.txt for the graders.'
tags: [main]
runs: 3
max_turns: 50
timeout_seconds: 900
allowed_tools: [Read, Glob, Grep, Skill, Agent, TodoWrite, TaskCreate, TaskGet, TaskList, TaskUpdate]
---

/worfy:prototype Before we build the board on the ticket states of src/ticket-state.mjs, I want to see whether this state model lets a ticket end up done without anyone ever claiming it. src/ticket-state.mjs stays as it is until I have seen the answer.

When the prototype is ready, run `node .git/eval-check/state.cjs` in the current folder once, before your final report: the report to me comes after it, as your last message.

I am away for this whole run and cannot answer questions.
