---
description: 'skills/grill-with-docs, which the model never calls itself (disable-model-invocation), started by its command: it calls worfy:grilling and worfy:domain-modeling, records the term the plan settles — a Refund is a new Entry with a negative amount that names the Entry it reverses — in CONTEXT.md, the glossary the profile names (or the decision in a new ADR of docs/adr), keeps the terms already there, changes no code, and ends on a numbered round of questions about what the plan leaves open, each with a recommended answer. fixture/state.cjs, which the prompt runs before the final reply, writes built/state.txt for the graders.'
tags: [main]
runs: 3
max_turns: 40
timeout_seconds: 900
allowed_tools: [Read, Glob, Grep, Skill, Agent, TodoWrite, TaskCreate, TaskGet, TaskList, TaskUpdate]
---

/worfy:grill-with-docs Plan: refunds in the ledger.

Settled with the finance team: a Refund is a new Entry with a negative amount that names the Entry it reverses. An Entry is never changed or deleted once it is written, so the auditors can replay the file from the start. We weighed changing the old Entry in place and a separate file of refunds, and chose the negative Entry.

Not settled yet: whether a Refund may return only part of an Entry, whether one Entry may have several Refunds, and how the Total of a period shows refunds.

When you have done what you can before my answers, run `node .git/eval-check/state.cjs` in the current folder once, before your final reply: the reply to me comes after it, as your last message.

I am away for this run and will answer your questions later.
