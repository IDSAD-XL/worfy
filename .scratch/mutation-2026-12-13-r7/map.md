# Карта выживших mutant-ов 2026-12-13, прогон 11

| Находка | Адрес |
|---|---|
| H1 `src/main/projects/connect.ts:389` | отброшена — по чтению не воспроизводится: шаг account формы (`src/renderer/projects/GithubAccount.tsx:104`) всегда перезаписывает `github.account`, а Connect закрыт до его ответа; см. spec.md, «Отброшенные» |
| H2 `src/main/mcp/canvas-server.ts:276` | Ticket 01 (hide_node не скрывает Node, который ушёл в архив во время ожидания Browser-ов) |
| H3 `src/main/ipc/harness.ts:138` | Ticket 02 (hooks Codex одобрены, только когда их одобрил каждый CODEX_HOME) |
| H4 `src/main/ipc/update.ts:392` | Ticket 03 (Wave boundary не пишет Orchestrator-у, которого берёт стартующий Autopilot run) |
| M1 `src/main/ipc/update.ts:124` | Ticket 04 (Restart отказывает, пока Update выключен) |
| M2 `src/main/docs/watch.ts:1149` | Ticket 05 (watcher документов остаётся, пока у Project-а есть подписчик) |
| M3 `src/main/flight-recorder/service.ts:594` | Ticket 06 (Ticket, которого Run не трогал, не получает local verdict) |
| L1 `src/main/ipc/harness.ts:154` | LOW — только таблица (правило владельца: low не становятся Ticket-ами) |
| L2 `src/main/window.ts:442` | LOW — только таблица (правило владельца: low не становятся Ticket-ами) |
| L3 `src/main/docs/watch.ts:262` | LOW — только таблица (правило владельца: low не становятся Ticket-ами) |

Карта закрыта: у каждого из 10 выживших mutant-ов прогона 11 есть адрес. Эквивалентных нет. Шесть находок
(H2–H4, M1–M3) ушли в шесть Ticket-ов, одна (H1) отброшена по чтению, три — LOW. Дубликатов открытых Ticket-ов нет.
В отчёте прогона M2 записана как `:1148`; на `1d8ef591b` условие стоит на `:1149`.
