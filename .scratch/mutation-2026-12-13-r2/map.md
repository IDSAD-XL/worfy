# Карта выживших mutant-ов 2026-12-13, второй прогон

| Находка | Адрес |
|---|---|
| H1 `src/main/first-run/checks.ts:705` | Ticket 01 (строка GitHub access с ответом 403 — `fail`) |
| M1 `src/main/autopilot/run.ts:3578` | Ticket 02 (Stop, нажатый до отказа Limits с дальним сбросом, останавливает run) |
| M2 `src/main/github/inbox.ts:606` | Ticket 03 (`refresh` PR inbox: закрытый PR уходит, review только к текущему пользователю, репозиторий без учёта регистра) |
| M3 `src/main/github/inbox.ts:607` | Ticket 03 (`refresh` PR inbox: закрытый PR уходит, review только к текущему пользователю, репозиторий без учёта регистра) |
| M4 `src/main/github/inbox.ts:590` | Ticket 03 (`refresh` PR inbox: закрытый PR уходит, review только к текущему пользователю, репозиторий без учёта регистра) |
| M5 `src/main/assistant/core/attention-core.ts:362` | Ticket 04 (snooze переживает новое событие того же subject) |
| M6 `src/main/workflow/reader.ts:216` | Ticket 05 (короткий пакетный ответ `epic-status`: ветки читаются по одной) |
| LOW `src/main/vendors/claude/options.ts:808` | LOW — только таблица (правило владельца: low не становятся Ticket-ами) |
| LOW `src/shared/settings/app-settings.ts:311` | LOW — только таблица (правило владельца: low не становятся Ticket-ами) |
| LOW `src/main/agent/app-registry.ts:66` | LOW — только таблица (правило владельца: low не становятся Ticket-ами) |
| LOW `src/shared/flight-recorder/from-journal.ts:327` | LOW — только таблица (правило владельца: low не становятся Ticket-ами) |

Эквивалентных mutant-ов прогон не нашёл. Mutant-ы `src/main/vendors/claude/options.ts:665` и
`src/main/assistant/core/attention-core.ts:211` убиты test-ами соседних модулей (spec.md, «Заметки прогона») и в карту
выживших не входят. Отброшенных находок нет: Orchestrator перечитал строки всех семи HIGH и MED, все подтвердились.
Карта закрыта: у каждого из 11 выживших mutant-ов есть адрес.
