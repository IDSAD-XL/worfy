# Карта выживших mutant-ов 2026-12-13, прогоны 24, 25, 26 и 27

| Находка | Адрес |
|---|---|
| S26-M2 `src/main/results/prototype-pages.ts:186` | Ticket 01 (prototype за ссылкой на сетевую папку не доходит до `realpath`) |
| S24-M1 `src/main/first-run/actions.ts:360` | Ticket 02 (bridge Limits ставится во все аккаунты Claude Code) |
| S26-M1 `src/main/agent/limits-usage.ts:348` | Ticket 03 (свежее чтение Limits для Project-а на первом аккаунте) |
| S25-M7 `src/renderer/acceptance/AcceptanceView.tsx:211` | Ticket 04 (решение для другой платформы не пишет commit этого Mac) |
| S25-M5 `src/renderer/assistant/AssistantPanel.tsx:458` | Ticket 05 (отклонённое сообщение Assistant остаётся в поле) |
| S25-M6 `src/renderer/assistant/AssistantPanel.tsx:464` | Ticket 05 (тот же Ticket: Shift+Enter — новая строка) |
| S25-M4 `src/renderer/assistant/AssistantPanel.tsx:313` | Ticket 05 (тот же Ticket: фильтры Journal) |
| S27-M7 `src/renderer/session/QuoteCommentParts.tsx:283` | Ticket 06 (комментарий с одной картинкой не теряется по Esc) |
| S27-M8 `src/renderer/session/QuoteCommentParts.tsx:322` | Ticket 06 (тот же Ticket: вставка текста не проглатывается) |
| S27-M9 `src/renderer/session/QuoteCommentParts.tsx:466` | Ticket 06 (тот же Ticket: карточка отправленного комментария показывает текст) |
| S27-M14 `src/renderer/canvas/overlays/SelectionToolbar.tsx:202` | Ticket 07 (тег сохраняется по уходу из поля) |
| S27-M15 `src/renderer/canvas/overlays/SelectionToolbar.tsx:139` | Ticket 07 (тот же Ticket: Pin только незакреплённых) |
| S24-M2 `src/main/usage/ledger-view.ts:211` | Ticket 08 (прошлая неделя Limits ledger не считает живые ответы после неё) |
| S25-M1 `src/renderer/session/agent-status.ts:427` | Ticket 09 (запрос разрешения главного потока не попадает на строку Subagent-а) |
| S25-M2 `src/renderer/canvas/Canvas.tsx:396` | Ticket 10 (двойной клик внутри Node не создаёт Note) |
| S25-M3 `src/renderer/settings/AssistantSection.tsx:243` | Ticket 11 (удалённый Project не ломает выбор Project-ов обязанности) |
| S25-M8 `src/renderer/project-panel/NeedsYou.tsx:82` | Ticket 12 (строка Needs you открывает карточку своего запроса) |
| S27-M1 `src/renderer/find/CanvasFind.tsx:398` | Ticket 13 (find сбрасывает позицию при новом запросе) |
| S27-M2 `src/renderer/find/CanvasFind.tsx:305` | Ticket 13 (тот же Ticket: find находит Ticket-ы) |
| S27-M3 `src/renderer/canvas/overlays/BrowserLayer.tsx:403` | Ticket 14 (`<webview>` только для страниц этого окна) |
| S27-M4 `src/renderer/canvas/overlays/BrowserLayer.tsx:190` | Ticket 14 (тот же Ticket: адрес до `dom-ready` не теряется) |
| S27-M5 `src/renderer/canvas/overlays/BrowserLayer.tsx:245` | Ticket 14 (тот же Ticket: переход в iframe не пишет адрес Node) |
| S27-M6 `src/renderer/shell/sidebar/SessionsSection.tsx:169` | Ticket 15 (отказ New session виден в sidebar) |
| S27-M10 `src/renderer/agent-turn/sequence.ts:320` | Ticket 16 (повторы Agent-а и Subagent-а не сливаются) |
| S27-M11 `src/renderer/markdown/Markdown.tsx:249` | Ticket 17 (последняя выбранная строка Code story подсвечена) |
| S27-M12 `src/renderer/find/search-index.ts:250` | Ticket 18 (поиск по всему Canvas после поиска в выделении не теряет совпадения) |
| S27-M13 `src/renderer/flight-recorder/store.ts:183` | Ticket 19 (более новый `runs.changed` не заменяется старым ответом `runs.open`) |
| S24-L1 `src/main/getting-started/demo.ts:238` | LOW — только таблица (правило владельца: low не становятся Ticket-ами) |
| S24-L2 `src/main/getting-started/demo.ts:249` | LOW — только таблица (правило владельца: low не становятся Ticket-ами) |
| S24-L3 `src/main/getting-started/demo.ts:340` | LOW — только таблица (правило владельца: low не становятся Ticket-ами) |
| S24-L4 `src/main/getting-started/demo.ts:434` | LOW — только таблица (правило владельца: low не становятся Ticket-ами) |
| S24-L5 `src/main/getting-started/demo.ts:202` | LOW — только таблица (правило владельца: low не становятся Ticket-ами) |
| S24-L6 `src/main/stories/ask.ts:362` | LOW — только таблица (правило владельца: low не становятся Ticket-ами) |
| S24-L7 `src/main/vendors/claude/connector-check.ts:341` | LOW — только таблица (правило владельца: low не становятся Ticket-ами) |
| S24-L8 `src/main/vendors/claude/connector-check.ts:105` | LOW — только таблица (правило владельца: low не становятся Ticket-ами) |
| S24-L9 `src/main/first-run/actions.ts:182` | LOW — только таблица (правило владельца: low не становятся Ticket-ами) |
| S24-L10 `src/main/integrations/auth/tokens.ts:139` | LOW — только таблица (правило владельца: low не становятся Ticket-ами) |
| S24-L11 `src/main/integrations/auth/tokens.ts:55` | LOW — только таблица (правило владельца: low не становятся Ticket-ами) |
| S24-L12 `src/main/quit-grace.ts:328` | LOW — только таблица (правило владельца: low не становятся Ticket-ами) |
| S24-L13 `src/main/quit-grace.ts:266` | LOW — только таблица (правило владельца: low не становятся Ticket-ами) |
| S24-L14 `src/main/claude-home/memory.ts:200` | LOW — только таблица (правило владельца: low не становятся Ticket-ами) |
| S24-L15 `src/main/usage/ledger-view.ts:296` | LOW — только таблица (правило владельца: low не становятся Ticket-ами) |
| S25-L1 `src/renderer/session/agent-status.ts:35` | LOW — только таблица (правило владельца: low не становятся Ticket-ами) |
| S25-L2 `src/renderer/session/agent-status.ts:407` | LOW — только таблица (правило владельца: low не становятся Ticket-ами); ловит `test/unit/subagent-steps.test.tsx` |
| S25-L3 `src/renderer/canvas/sources/subagents.ts:270` | LOW — только таблица (правило владельца: low не становятся Ticket-ами) |
| S25-L4 `src/renderer/canvas/sources/subagents.ts:201` | LOW — только таблица (правило владельца: low не становятся Ticket-ами) |
| S25-L5 `src/renderer/canvas/Canvas.tsx:423` | LOW — только таблица (правило владельца: low не становятся Ticket-ами) |
| S25-L6 `src/renderer/canvas/Canvas.tsx:444` | LOW — только таблица (правило владельца: low не становятся Ticket-ами) |
| S25-L7 `src/renderer/canvas/Canvas.tsx:567` | LOW — только таблица (правило владельца: low не становятся Ticket-ами); ловит typecheck |
| S25-L8 `src/renderer/settings/AssistantSection.tsx:104` | LOW — только таблица (правило владельца: low не становятся Ticket-ами) |
| S25-L9 `src/renderer/assistant/AssistantPanel.tsx:61` | LOW — только таблица (правило владельца: low не становятся Ticket-ами) |
| S25-L10 `src/renderer/assistant/AssistantPanel.tsx:144` | LOW — только таблица (правило владельца: low не становятся Ticket-ами) |
| S25-L11 `src/renderer/settings/PipelineSection.tsx:283` | LOW — только таблица (правило владельца: low не становятся Ticket-ами) |
| S25-L12 `src/renderer/session/composer/Pickers.tsx:380` | LOW — только таблица (правило владельца: low не становятся Ticket-ами) |
| S25-L13 `src/renderer/session/composer/Pickers.tsx:422` | LOW — только таблица (правило владельца: low не становятся Ticket-ами); ловит `test/unit/session-view.test.tsx` |
| S25-L14 `src/renderer/session/composer/Pickers.tsx:404` | LOW — только таблица (правило владельца: low не становятся Ticket-ами); ловит `test/unit/session-view.test.tsx` |
| S25-L15 `src/renderer/session/composer/Pickers.tsx:73` | LOW — только таблица (правило владельца: low не становятся Ticket-ами) |
| S25-L16 `src/renderer/acceptance/AcceptanceView.tsx:214` | LOW — только таблица (правило владельца: low не становятся Ticket-ами) |
| S25-L17 `src/renderer/projects/GithubAccount.tsx:86` | LOW — только таблица (правило владельца: low не становятся Ticket-ами) |
| S25-L18 `src/renderer/projects/GithubAccount.tsx:305` | LOW — только таблица (правило владельца: low не становятся Ticket-ами) |
| S25-L19 `src/renderer/projects/GithubAccount.tsx:320` | LOW — только таблица (правило владельца: low не становятся Ticket-ами) |
| S25-L20 `src/renderer/projects/GithubAccount.tsx:104` | LOW — только таблица (правило владельца: low не становятся Ticket-ами); ловит `test/unit/edit-profile.test.tsx` |
| S25-L21 `src/renderer/project-panel/NeedsYou.tsx:177` | LOW — только таблица (правило владельца: low не становятся Ticket-ами) |
| S25-L22 `src/renderer/machines/LinkMachineDialog.tsx:170` | LOW — только таблица (правило владельца: low не становятся Ticket-ами) |
| S25-L23 `src/renderer/machines/LinkMachineDialog.tsx:169` | LOW — только таблица (правило владельца: low не становятся Ticket-ами) |
| S26-L1 `src/main/agent/limits-usage.ts:287` | LOW — только таблица (правило владельца: low не становятся Ticket-ами) |
| S26-L2 `src/main/agent/limits-usage.ts:316` | LOW — только таблица (правило владельца: low не становятся Ticket-ами) |
| S26-L3 `src/main/projects/remove.ts:293` | LOW — только таблица (правило владельца: low не становятся Ticket-ами) |
| S26-L4 `src/main/ipc/epic-edit.ts:116` | LOW — только таблица (правило владельца: low не становятся Ticket-ами) |
| S26-L5 `src/main/ipc/epic-edit.ts:239` | LOW — только таблица (правило владельца: low не становятся Ticket-ами) |
| S26-L6 `src/main/ipc/epic-edit.ts:69` | LOW — только таблица (правило владельца: low не становятся Ticket-ами) |
| S26-L7 `src/main/layout/trash.ts:373` | LOW — только таблица (правило владельца: low не становятся Ticket-ами) |
| S26-L8 `src/main/layout/trash.ts:303` | LOW — только таблица (правило владельца: low не становятся Ticket-ами) |
| S26-L9 `src/main/harness/qmd.ts:404` | LOW — только таблица (правило владельца: low не становятся Ticket-ами) |
| S26-L10 `src/main/terminal/osc.ts:460` | LOW — только таблица (правило владельца: low не становятся Ticket-ами) |
| S26-L11 `src/main/vendors/claude/mcp.ts:214` | LOW — только таблица (правило владельца: low не становятся Ticket-ами) |
| S26-L12 `src/main/vendors/claude/mcp.ts:89` | LOW — только таблица (правило владельца: low не становятся Ticket-ами) |
| S26-L13 `src/main/vendors/claude/mcp.ts:66` | LOW — только таблица (правило владельца: low не становятся Ticket-ами) |
| S26-L14 `src/main/harness/contract/runner.ts:212` | LOW — только таблица (правило владельца: low не становятся Ticket-ами) |
| S26-L15 `src/main/push/scheduler.ts:397` | LOW — только таблица (правило владельца: low не становятся Ticket-ами) |
| S26-L16 `src/main/cards/store.ts:319` | LOW — только таблица (правило владельца: low не становятся Ticket-ами) |
| S26-L17 `src/main/cards/store.ts:215` | LOW — только таблица (правило владельца: low не становятся Ticket-ами) |
| S27-L1 `src/renderer/find/CanvasFind.tsx:281` | LOW — только таблица (правило владельца: low не становятся Ticket-ами); ловит e2e `palette-find.spec.ts:352` |
| S27-L2 `src/renderer/find/CanvasFind.tsx:344` | LOW — только таблица (правило владельца: low не становятся Ticket-ами); ловит e2e `palette-find.spec.ts:355` |
| S27-L3 `src/renderer/find/CanvasFind.tsx:155` | LOW — только таблица (правило владельца: low не становятся Ticket-ами) |
| S27-L4 `src/renderer/canvas/overlays/BrowserLayer.tsx:242` | LOW — только таблица (правило владельца: low не становятся Ticket-ами) |
| S27-L5 `src/renderer/canvas/overlays/BrowserLayer.tsx:352` | LOW — только таблица (правило владельца: low не становятся Ticket-ами) |
| S27-L6 `src/renderer/shell/sidebar/SessionsSection.tsx:243` | LOW — только таблица (правило владельца: low не становятся Ticket-ами) |
| S27-L7 `src/renderer/shell/sidebar/SessionsSection.tsx:422` | LOW — только таблица (правило владельца: low не становятся Ticket-ами) |
| S27-L8 `src/renderer/agent-turn/sequence.ts:153` | LOW — только таблица (правило владельца: low не становятся Ticket-ами) |
| S27-L9 `src/renderer/agent-turn/sequence.ts:189` | LOW — только таблица (правило владельца: low не становятся Ticket-ами) |
| S27-L10 `src/renderer/agent-turn/sequence.ts:244` | LOW — только таблица (правило владельца: low не становятся Ticket-ами) |
| S27-L11 `src/renderer/markdown/Markdown.tsx:268` | LOW — только таблица (правило владельца: low не становятся Ticket-ами) |
| S27-L12 `src/renderer/harness/MigrationForm.tsx:459` | LOW — только таблица (правило владельца: low не становятся Ticket-ами) |
| S27-L13 `src/renderer/projects/useProjects.ts:51` | LOW — только таблица (правило владельца: low не становятся Ticket-ами) |
| S27-L14 `src/renderer/projects/useProjects.ts:153` | LOW — только таблица (правило владельца: low не становятся Ticket-ами); ловит typecheck |
| S27-L15 `src/renderer/find/search-index.ts:369` | LOW — только таблица (правило владельца: low не становятся Ticket-ами) |
| S27-L16 `src/renderer/canvas/overlays/SelectionToolbar.tsx:94` | LOW — только таблица (правило владельца: low не становятся Ticket-ами); ловит e2e `trash-undo.spec.ts:185` |
| S27-L17 `src/renderer/canvas/overlays/SelectionToolbar.tsx:245` | LOW — только таблица (правило владельца: low не становятся Ticket-ами) |
| S27-L18 `src/renderer/canvas/overlays/SelectionToolbar.tsx:86` | LOW — только таблица (правило владельца: low не становятся Ticket-ами); ловит e2e `focus.spec.ts:329` |
| S24-E1 `src/main/first-run/actions.ts:280` | эквивалентный |
| S24-E2 `src/main/quit-grace.ts:277` | эквивалентный |
| S25-E1 `src/renderer/canvas/Canvas.tsx:274` | эквивалентный |
| S25-E2 `src/renderer/canvas/sources/subagents.ts:213` | эквивалентный |
| S26-E1 `src/main/agent/limits-usage.ts:154` | эквивалентный |
| S26-E2 `src/main/ipc/epic-edit.ts:164` | эквивалентный |
| S26-E3 `src/main/results/prototype-pages.ts:304` | эквивалентный |
