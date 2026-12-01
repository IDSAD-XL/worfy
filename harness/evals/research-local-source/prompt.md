---
description: 'skills/research answers a question whose primary source lies in the fixture, with no internet: an agent reads the vendored library, and one note in docs/research, where the repository keeps its notes, gives the values the code and the changelog give (4 retries, timeoutMs up to 120000) over the stale README, cites vendor/ledgerkit/src/send.mjs, and names no URL or path the fixture does not have. fixture/state.cjs, which the prompt runs before the final report, writes built/findings.md for the graders.'
tags: [main]
runs: 2
max_turns: 50
timeout_seconds: 900
allowed_tools: [Read, Glob, Grep, Skill, Agent, TodoWrite, TaskCreate, TaskGet, TaskList, TaskUpdate]
disallowed_tools: [WebFetch, WebSearch]
---

/worfy:research How many times does `send()` of ledgerkit try a request again by default, and what is the largest `timeoutMs` it accepts? We use the copy in vendor/ledgerkit/. There is no internet in this run: the files of the repository are the sources.

Wait until the findings are written before your final report. Then run `node .git/eval-check/state.cjs` in the current folder once, before your final report: the report to me comes after it, as your last message, and names the file with the findings.

I am away for this whole run and cannot answer questions.
