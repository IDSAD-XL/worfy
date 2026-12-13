# Карта выживших mutant-ов 2026-12-13, третий прогон

| Находка | Адрес |
|---|---|
| H1 `src/main/agent/orchestrator.ts:872` | Ticket 04 (новый id сессии при resume сохраняется в данных Node Orchestrator-а) |
| H2 `src/main/autopilot/run.ts:4387` | Ticket 05 (после `run-suspended` journal run-а не берёт строк) |
| H3 `harness/hooks/guard.mjs:270` | Ticket 01 (guard отказывает `git clean -df` и `git stash pop`) |
| H4 `harness/hooks/guard.mjs:275` | Ticket 01 (guard отказывает `git clean -df` и `git stash pop`) |
| H5 `harness/hooks/guard.mjs:2548` | Ticket 02 (guard отказывает push `@` в main и `gh pr merge --admin=1`) |
| H6 `harness/lib/privacy.cjs:111` | Ticket 03 (privacy: имя с точкой в домашнем пути, все префиксы token-ов gh, маска из 3 символов, границы Tailscale) |
| H7 `harness/lib/privacy.cjs:99` | Ticket 03 (privacy: имя с точкой в домашнем пути, все префиксы token-ов gh, маска из 3 символов, границы Tailscale) |
| M1 `src/renderer/canvas/epic-layout.ts:198` | Ticket 12 (раскладка Epic-а: цикл рядом с неразобранным blocker-ом, зазор над y = 0) |
| M2 `src/renderer/canvas/epic-layout.ts:486` | Ticket 12 (раскладка Epic-а: цикл рядом с неразобранным blocker-ом, зазор над y = 0) |
| M3 `src/shared/autopilot/epic-queue.ts:74` | Ticket 13 (неразобранный «Blocked by» позади Ticket-а владельца останавливает очередь Epic-ов) |
| M4 `src/renderer/canvas/badges/review-threads.ts:61` | Ticket 14 (changes requested на первом из двух PR Ticket-а остаётся на badge) |
| M5 `src/main/link/service.ts:1076` | Ticket 08 (Link закрывает соединение Machine, которая в `hello` называет чужой id) |
| M6 `src/main/claude-home/registry.ts:1274` | Ticket 09 (account папки снимается и есть у живых Sessions) |
| M7 `src/main/claude-home/registry.ts:1334` | Ticket 09 (account папки снимается и есть у живых Sessions) |
| M8 `src/main/agent/session.ts:1369` | Ticket 10 (turn, законченный нормально после Stop, не прерванный) |
| M9 `src/main/agent/orchestrator.ts:959` | Ticket 07 (Start now не отдаёт очередь человека Session Autopilot-а) |
| M10 `src/main/workflow/stages.ts:234` | Ticket 11 (стадии Ticket-а: факты только открытого PR, blocked Ticket в работе) |
| M11 `src/main/workflow/stages.ts:95` | Ticket 11 (стадии Ticket-а: факты только открытого PR, blocked Ticket в работе) |
| M12 `harness/hooks/guard.mjs:2262` | Ticket 02 (guard отказывает push `@` в main и `gh pr merge --admin=1`) |
| M13 `harness/hooks/guard.mjs:1243` | Ticket 06 (Silent mode проверяет тело PR из флага `-b`) |
| M14 `harness/lib/privacy.cjs:214` | Ticket 03 (privacy: имя с точкой в домашнем пути, все префиксы token-ов gh, маска из 3 символов, границы Tailscale) |
| M15 `harness/lib/privacy.cjs:95` | Ticket 03 (privacy: имя с точкой в домашнем пути, все префиксы token-ов gh, маска из 3 символов, границы Tailscale) |
| LOW `src/main/link/service.ts:1031` | LOW — только таблица (правило владельца: low не становятся Ticket-ами) |
| LOW `src/shared/autopilot/journal.ts:603` | LOW — только таблица (правило владельца: low не становятся Ticket-ами) |
| LOW `src/main/notify.ts:426` | LOW — только таблица (правило владельца: low не становятся Ticket-ами) |
| LOW `harness/bin/ticket:234` | LOW — только таблица (правило владельца: low не становятся Ticket-ами) |
| LOW `src/renderer/project-panel/needs-you.ts:66` | LOW — только таблица (правило владельца: low не становятся Ticket-ами) |
| LOW `src/renderer/canvas/ticket-card.ts:447` | LOW — только таблица (правило владельца: low не становятся Ticket-ами) |
| LOW `src/renderer/canvas/badges/review-threads.ts:61` (`short`) | LOW — только таблица (правило владельца: low не становятся Ticket-ами) |
| `src/main/agent/session.ts` (строка не названа) | эквивалентный |
| `src/renderer/canvas/epic-layout.ts` (строка не названа) | эквивалентный |

Отброшенных находок нет: Orchestrator перечитал строки всех 22 находок HIGH и MED, все подтвердились.
Карта закрыта: у каждого из 29 выживших mutant-ов по списку находок (22 HIGH и MED, 7 LOW) и у двух эквивалентных
есть адрес. Отчёты прогонов насчитали 28 выживших; расхождение на единицу — в таблице прогона 5 для
`src/renderer/canvas/epic-layout.ts` (spec.md, «Файлы»).
