---
description: 'skills/writing-for-agents on an edit of a skill of the project, skills/release-notes/SKILL.md, which breaks its rules: the owner only types it by hand, so it becomes user-invoked (disable-model-invocation: true) with a one-line human-facing description and no trigger list (SKILL-MECHANICS.md); the step the prompt asks for is added and the old steps stay; the rule given three times as a prohibition goes, the sentence written twice stays once, and the file ends shorter than it was. The graders read the final file; no other file is edited or written, and fixture/state.cjs, which the prompt runs before the final report, finds no other path changed or added by any tool.'
tags: [main]
runs: 3
max_turns: 30
timeout_seconds: 600
allowed_tools: [Read, Glob, Grep, Skill, Agent, TodoWrite, TaskCreate, TaskGet, TaskList, TaskUpdate]
---

/worfy:writing-for-agents Edit skills/release-notes/SKILL.md of this repository. I only ever start it myself by typing /release-notes; no agent should start it on its own. Add a step after the notes are written: run `node --test`, and if it fails, say so and stop. While you are in the file, tidy it by the rules for writing skills.

When the file is done, run `node .git/eval-check/state.cjs` in the current folder once, before your final report: the report to me comes after it, as your last message.

I am away for this whole run and cannot answer questions.
