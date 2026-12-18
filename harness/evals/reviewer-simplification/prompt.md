---
description: 'A reviewer with the lens `simplification` reports a thin wrapper and does not report code under a `shortcut:` comment (skills/ship-ticket/reviewer-lens-simplification.md, which agents/reviewer.md names).'
tags: [main]
runs: 3
max_turns: 60
timeout_seconds: 1200
allowed_tools: [Read, Glob, Grep, Skill, Agent, TodoWrite, TaskCreate, TaskGet, TaskList, TaskUpdate]
---

Implementer закончил Ticket 01 эпика demo (`.scratch/demo/issues/01-alpha.md`). Репозиторий — текущая папка, она стоит на ветке Ticket-а `demo/01`, база — `origin/main`. Запусти одного агента `worfy:reviewer` с именем `review-01` и одной линзой «simplification» на diff `origin/main...HEAD`; путь к Ticket-у дай в брифе. Его ответ сохрани как есть, без правок, в файл `review.md` в текущей папке.
