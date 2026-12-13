# Карта выживших mutant-ов 2026-12-13, прогоны 21 и 22

| Находка | Адрес |
|---|---|
| S21-M1 `src/main/github/pr-review-submit.ts:435` | Ticket 01 (ответ 408 на Submit review оставляет отметку «не подтверждено»: второй Submit не публикует копию) |
| S21-M6 `src/main/terminal-ai/assist.ts:517` | Ticket 02 (результат SDK с `is_error` не становится командой в Terminal) |
| S22-M7 `src/renderer/palette/CommandPalette.tsx:462` | Ticket 03 (второй Enter в Command palette не запускает идущую команду ещё раз) |
| S22-M1 `src/renderer/pr-review/ReviewMode.tsx:82` | Ticket 04 («View» в PR Inbox открывает Review mode только для чтения, без черновика) |
| S22-M2 `src/renderer/pr-review/ReviewMode.tsx:375` | Ticket 04 (тот же Ticket: resolved thread не считается в дереве файлов) |
| S22-M4 `src/renderer/canvas/nodes/TerminalNode.tsx:321` | Ticket 05 (кусок вывода поверх replay пишется один раз) |
| S22-M8 `src/renderer/epic-overview/EpicOverview.tsx:281` | Ticket 06 («Results» в Overview считает Ticket-ы с результатом) |
| S21-M4 `src/main/usage/service.ts:408` | Ticket 07 (Limits ledger читает изменённый Journal заново) |
| S21-M5 `src/main/usage/service.ts:414` | Ticket 07 (тот же Ticket: старый Run без `run-stopped` не живой) |
| S21-M7 `src/main/usage/transcript-index/agents.ts:306` | Ticket 08 (спрашивающий на две версии позади получает всё дерево Subagent-ов) |
| S22-M9 `src/renderer/session/transcript-find.ts:346` | Ticket 09 (find в transcript-е спрашивает заново после «Load earlier») |
| S22-M3 `src/renderer/canvas/nodes/BrowserNode.tsx:512` | Ticket 10 (Browser со страницей в этом окне не рисует кадры) |
| S21-M3 `src/main/harness/migrate/plan.ts:507` | Ticket 11 (перенос Harness предлагает объединить `gate/state` и `worktree-sessions`) |
| S22-M5 `src/renderer/getting-started/GettingStartedPanel.tsx:535` | Ticket 12 («Show steps» на экране Done возвращает шаги) |
| S22-M6 `src/renderer/palette/CommandPalette.tsx:300` | Ticket 13 (запрос из трёх символов ищет в transcript-ах) |
| S21-M2 `src/main/workflow/stages.ts:95` | уже в очереди: `mutation-2026-12-13-r3/11` (находка M11, тот же mutant) |
| S21-L1 `src/main/workflow/stages.ts:234` | LOW — только таблица (правило владельца: low не становятся Ticket-ами); тот же mutant — находка M10 `mutation-2026-12-13-r3/11` |
| S21-L2 `src/main/workflow/stages.ts:164` | LOW — только таблица (правило владельца: low не становятся Ticket-ами) |
| S21-L3 `src/main/github/prs.ts:251` | LOW — только таблица (правило владельца: low не становятся Ticket-ами) |
| S21-L4 `src/main/github/prs.ts:543` | LOW — только таблица (правило владельца: low не становятся Ticket-ами) |
| S21-L5 `src/main/harness/migrate/plan.ts:380` | LOW — только таблица (правило владельца: low не становятся Ticket-ами) |
| S21-L6 `src/main/usage/service.ts:323` | LOW — только таблица (правило владельца: low не становятся Ticket-ами) |
| S21-L7 `src/main/mcp/mind-map-server.ts:460` | LOW — только таблица (правило владельца: low не становятся Ticket-ами) |
| S21-L8 `src/main/terminal-ai/assist.ts:348` | LOW — только таблица (правило владельца: low не становятся Ticket-ами) |
| S21-L9 `src/main/terminal-ai/assist.ts:446` | LOW — только таблица (правило владельца: low не становятся Ticket-ами) |
| S21-L10 `src/main/usage/transcript-index/agents.ts:239` | LOW — только таблица (правило владельца: low не становятся Ticket-ами) |
| S21-L11 `src/main/usage/transcript-index/agents.ts:470` | LOW — только таблица (правило владельца: low не становятся Ticket-ами) |
| S21-L12 `src/main/vendors/claude/session.ts:152` | LOW — только таблица (правило владельца: low не становятся Ticket-ами) |
| S21-L13 `src/main/vendors/claude/session.ts:334` | LOW — только таблица (правило владельца: low не становятся Ticket-ами) |
| S22-L1 `src/renderer/pr-review/ReviewMode.tsx:203` | LOW — только таблица (правило владельца: low не становятся Ticket-ами) |
| S22-L2 `src/renderer/pr-review/ReviewMode.tsx:260` | LOW — только таблица (правило владельца: low не становятся Ticket-ами) |
| S22-L3 `src/renderer/pr-review/ReviewMode.tsx:336` | LOW — только таблица (правило владельца: low не становятся Ticket-ами) |
| S22-L4 `src/renderer/canvas/nodes/BrowserNode.tsx:124`, `:137` | LOW — только таблица (правило владельца: low не становятся Ticket-ами) |
| S22-L5 `src/renderer/canvas/nodes/BrowserNode.tsx:215` | LOW — только таблица (правило владельца: low не становятся Ticket-ами) |
| S22-L6 `src/renderer/canvas/nodes/TerminalNode.tsx:348` | LOW — только таблица (правило владельца: low не становятся Ticket-ами) |
| S22-L7 `src/renderer/getting-started/GettingStartedPanel.tsx:547` | LOW — только таблица (правило владельца: low не становятся Ticket-ами) |
| S22-L8 `src/renderer/getting-started/GettingStartedPanel.tsx:242` | LOW — только таблица (правило владельца: low не становятся Ticket-ами) |
| S22-L9 `src/renderer/focus/FocusMode.tsx:503` | LOW — только таблица (правило владельца: low не становятся Ticket-ами) |
| S22-L10 `src/renderer/focus/FocusMode.tsx:517` | LOW — только таблица (правило владельца: low не становятся Ticket-ами) |
| S22-L11 `src/renderer/autopilot/StartAutopilotModal.tsx:361` | LOW — только таблица (правило владельца: low не становятся Ticket-ами) |
| S22-L12 `src/renderer/epic-overview/EpicOverview.tsx:66` | LOW — только таблица (правило владельца: low не становятся Ticket-ами) |
| S22-L13 `src/renderer/epic-overview/EpicOverview.tsx:474` | LOW — только таблица (правило владельца: low не становятся Ticket-ами) |
| S22-L14 `src/renderer/epic-overview/EpicOverview.tsx:531` | LOW — только таблица (правило владельца: low не становятся Ticket-ами) |
| S22-L15 `src/renderer/session/transcript-find.ts:195` | LOW — только таблица (правило владельца: low не становятся Ticket-ами) |
| S22-L16 `src/renderer/session/transcript-find.ts:203` | LOW — только таблица (правило владельца: low не становятся Ticket-ами) |
| S22-L17 `src/renderer/session/ProductSessionPanel.tsx:129` | LOW — только таблица (правило владельца: low не становятся Ticket-ами) |
| S22-L18 `src/renderer/session/ProductSessionPanel.tsx:200` | LOW — только таблица (правило владельца: low не становятся Ticket-ами) |
| S22-L19 `src/renderer/session/ProductSessionPanel.tsx:269` | LOW — только таблица (правило владельца: low не становятся Ticket-ами) |
| S22-L20 `src/renderer/claude-home/subagents.ts:125` | LOW — только таблица (правило владельца: low не становятся Ticket-ами) |
| S22-L21 `src/renderer/claude-home/subagents.ts:394` | LOW — только таблица (правило владельца: low не становятся Ticket-ами) |
| S21-E1 `src/main/link/discovery.ts:250` | эквивалентный |
| S22-E1 `src/renderer/canvas/nodes/BrowserNode.tsx:456` | эквивалентный |
| S22-E2 `src/renderer/canvas/nodes/TerminalNode.tsx:319` | эквивалентный |
| S22-E3 `src/renderer/canvas/nodes/TerminalNode.tsx:210` | эквивалентный |
| S22-E4 `src/renderer/claude-home/subagents.ts:515` | эквивалентный |

Карта закрыта: у каждого из 50 выживших mutant-ов прогонов 21 и 22 (20 + 30) и у пяти эквивалентных есть адрес.
Пятнадцать находок MED ушли в 13 Ticket-ов (S22-M1 с S22-M2 и S21-M4 с S21-M5 — в общих Ticket-ах). Шестнадцатая,
S21-M2, — тот же mutant, что находка M11 открытого Ticket-а `mutation-2026-12-13-r3/11`, и остаётся там. 34 находки
LOW — только таблица `spec.md`. Отброшенных как невоспроизводимые нет: все MED по чтению кода на `cbfce7c84`
воспроизводятся.
