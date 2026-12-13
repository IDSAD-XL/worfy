# Карта выживших mutant-ов 2026-12-13, прогон 9

| Находка | Адрес |
|---|---|
| H1 `src/renderer/session/fold.ts:181` | Ticket 01 (сообщение агента не пропадает после tool-а и служебного текста) |
| H2 `src/shared/ipc/agent.ts:326` | отброшена — по чтению не воспроизводится: единственный вызывающий (`selectedPiece`, `src/renderer/session/composer/masking-input.ts:74`) уже обрезает выделение; см. spec.md, «Отброшенные» |
| M1 `src/shared/projects/action-templates.ts:406` | Ticket 02 (пустой id Vendor account в файле Project-а читается как первый account) |
| M2 `src/renderer/session/store.ts:549` | Ticket 03 (другое сообщение после своего prompt-а видно в чате) |
| M3 `src/renderer/session/fold.ts:175` | Ticket 01 (сообщение агента не пропадает после tool-а и служебного текста) |
| M4 `src/renderer/canvas/history.ts:370` | Ticket 04 (шаг без revision не устаревает от старых чужих правок) |
| M5 `src/shared/transcript/subagents.ts:317` | Ticket 05 (дерево Subagent-ов: строки sidechain и родитель без meta) |
| M6 `src/shared/transcript/subagents.ts:735` | Ticket 05 (дерево Subagent-ов: строки sidechain и родитель без meta) |
| M7 `src/renderer/canvas/sources/epics.ts:344` | Ticket 06 (новый mount Canvas не повторяет старый Re-pack) |
| `src/shared/ipc/agent.ts:71` | LOW — только таблица (правило владельца: low не становятся Ticket-ами) |
| `src/shared/projects/action-templates.ts:337` | LOW — только таблица |
| `src/shared/transcript/subagents.ts:476` | LOW — только таблица |
| `src/shared/agent/events.ts:139` | LOW — только таблица |
| `src/renderer/canvas/sources/epics.ts:408` | LOW — только таблица |
| `src/shared/ipc/agent.ts:287` (`mcpAllowAll names: []`) | эквивалентный |
| `src/shared/ipc/autopilot.ts:233` (`epics: []`) | эквивалентный |
| `src/renderer/session/fold.ts:366` (`rowFor <=`) | эквивалентный |
| `src/renderer/canvas/sources/epics.ts:458` (кэш рамок без `collapsed`) | эквивалентный |
| `src/renderer/palette/commands.ts:694` (Reconnect без `certificateChanged`) | эквивалентный |

Карта закрыта: у каждого из 14 выживших mutant-ов прогона 9 и у пяти эквивалентных есть адрес. Восемь находок
(H1, M1–M7) ушли в шесть Ticket-ов, одна (H2) отброшена по чтению, пять — LOW. Дубликатов открытых Ticket-ов нет.
