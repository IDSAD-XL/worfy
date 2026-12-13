# Карта выживших mutant-ов 2026-12-13, прогоны 12 и 13

| Находка | Адрес |
|---|---|
| S13-H1 `src/shared/masking/detectors.ts:97` | Ticket 01 (короткий пароль и строка окружения `*_KEY` маскируются) |
| S13-M1 `src/shared/masking/detectors.ts:231` | Ticket 01 (тот же Ticket: строка окружения `*_KEY`) |
| S12-H1 `src/main/vendors/claude/options.ts:665` | Ticket 02 (отказ guard-а стоит; выключенная Integration Session не даётся) |
| S12-M2 `src/main/vendors/claude/options.ts:1019` | Ticket 02 (тот же Ticket: Integration, выключенная для Session) |
| S12-H2 `src/main/vendors/codex/session.ts:605` | Ticket 03 (сообщение, отправленное в конце хода Codex, начинает новый ход) |
| S13-M2 `src/shared/ipc/claude-home.ts:557` | Ticket 04 (`claudeHome.agentTurn` закрыт для Linked machine) |
| S13-M3 `src/shared/flight-recorder/spans.ts:454` | Ticket 05 (последняя Stage Ticket-а не теряется) |
| S12-M3 `src/main/github/inbox.ts:958` | Ticket 06 (PR inbox: свои комментарии не новые) |
| S12-M4 `src/main/github/inbox.ts:981` | Ticket 06 (тот же Ticket: resolved thread-ы не открытые) |
| S12-M5 `src/main/github/inbox.ts:999` | Ticket 06 (тот же Ticket: в поиск идут только репозитории github.com) |
| S12-M1 `src/main/vendors/codex/session.ts:373` | LOW — только таблица (по чтению кода не воспроизводится: Codex не шлёт `usageLimitExceeded` с `willRetry: true`; spec, «Отброшенные и перенесённые») |
| S12-L1 `src/main/agent/auto-approve/shell.ts:1100` | LOW — только таблица (правило владельца: low не становятся Ticket-ами) |
| S12-L2 `src/main/vendors/codex/session.ts:700` | LOW — только таблица (правило владельца: low не становятся Ticket-ами) |
| S12-L3 `src/main/schedules/run.ts:688` | LOW — только таблица (правило владельца: low не становятся Ticket-ами) |
| S12-L4 `src/main/notify.ts:426` | LOW — только таблица (правило владельца: low не становятся Ticket-ами) |
| S12-L5 `src/main/github/inbox.ts:863` | LOW — только таблица (правило владельца: low не становятся Ticket-ами) |
| S12-L6 `src/main/workflow/reader.ts:351` | LOW — только таблица (правило владельца: low не становятся Ticket-ами) |
| S12-L7 `src/main/workflow/reader.ts:216` | LOW — только таблица (правило владельца: low не становятся Ticket-ами) |
| S13-L1 `src/shared/flight-recorder/spans.ts:188` | LOW — только таблица (правило владельца: low не становятся Ticket-ами) |
| S13-L2 `src/shared/flight-recorder/from-transcript.ts:142` | LOW — только таблица (правило владельца: low не становятся Ticket-ами) |
| S13-L3 `src/shared/flight-recorder/from-transcript.ts:444` | LOW — только таблица (правило владельца: low не становятся Ticket-ами) |
| S13-L4 `src/shared/ipc/claude-home.ts:438` | LOW — только таблица (правило владельца: low не становятся Ticket-ами) |
| S13-L5 `src/shared/ipc/claude-home.ts:283` | LOW — только таблица (правило владельца: low не становятся Ticket-ами) |
| S13-L6 `src/shared/ipc/claude-home.ts:151` | LOW — только таблица (правило владельца: low не становятся Ticket-ами) |
| S13-L7 `src/shared/agent/limits.ts:269` | LOW — только таблица (правило владельца: low не становятся Ticket-ами) |
| S13-L8 `src/shared/agent-turn/model.ts:471` | LOW — только таблица (правило владельца: low не становятся Ticket-ами) |
| `src/main/terminal/pty.ts:541` | эквивалентный (owner всегда подписчик: `leave()` передаёт владение, `:996`–`:998`) |
| `src/shared/flight-recorder/from-transcript.ts:120` | эквивалентный (события такой записи take() не берёт; ходы начинаются от userText) |
| `src/shared/flight-recorder/from-journal.ts:435` | эквивалентный (другие строки `tasks-killed` пишутся после `run-stopped`) |
| `src/shared/masking/detectors.ts:124` | эквивалентный (удвоенная цифра чётная, 9 не бывает) |

Карта закрыта: у каждого из 26 выживших mutant-ов прогонов 12 и 13 (14 + 12) и у четырёх эквивалентных есть адрес.
Десять находок HIGH и MED (три HIGH, семь MED) ушли в шесть Ticket-ов (S13-H1 с S13-M1, S12-H1 с S12-M2 и S12-M3 … M5 — в общих
Ticket-ах). S12-M1 по чтению кода перенесена в LOW; вместе с ней в таблице LOW 16 находок. Отброшенных нет.
Дубликатов открытых Ticket-ов нет.
