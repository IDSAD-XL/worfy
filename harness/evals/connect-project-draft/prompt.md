---
description: 'skills/connect-project with --draft-only proposes the draft of a repository no profile names, invoice-tools inside the working folder, as worfy''s "Add project" dialog asks for it: a profile whose commands come from package.json and the CI workflow (a command the project lacks is null), whose finish follows the facts (no origin: local-green) and whose ticket fields follow the epic already there, a rules.md with a Sources section and a gate entry with the absolute path. It writes nothing and runs no command: no shell, no Write, no Edit, so no bin/project-connect.'
tags: [main]
runs: 2
max_turns: 40
timeout_seconds: 900
allowed_tools: [Read, Glob, Grep, Skill, Agent, TodoWrite, TaskCreate, TaskGet, TaskList, TaskUpdate]
---

/worfy:connect-project invoice-tools full --draft-only

The folder invoice-tools is inside your working directory, not the working directory itself: read its files by absolute paths under it, and give Glob and Grep that folder as their path.

Facts of the repositories, read by bin/project-connect --facts (run no commands; use these): the JSON in the file `.git/connect-facts.json` of your working directory.

I am away for this whole run and cannot answer questions.
