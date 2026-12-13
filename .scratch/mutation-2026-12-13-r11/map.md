# Карта выживших mutant-ов 2026-12-13, прогоны 15, 17, 18 и 19

| Находка | Адрес |
|---|---|
| S19-H1 `src/main/vendors/claude/query.ts:510` | Ticket 01 (push guard доходит до настоящего Claude Code: `git push` запуска по расписанию ждёт владельца) |
| S18-M1 `src/main/integrations/proxy.ts:678` | Ticket 02 (token в base64 скрыт от модели) |
| S18-M2 `src/main/integrations/proxy.ts:669` | Ticket 02 (тот же Ticket: token в `structuredContent` скрыт) |
| S18-M3 `src/main/integrations/auth/oauth.ts:342` | Ticket 03 (новый вход OAuth без refresh token не оставляет старый) |
| S15-M1 `src/main/agent/session/masking.ts:201` | Ticket 04 (двоичный файл с байтом NUL уходит агенту как есть) |
| S19-M5 `src/renderer/settings/VendorsSection.tsx:93` | Ticket 05 (вход в другой организации виден как другой аккаунт) |
| S19-M1 `src/renderer/session/SessionView.tsx:271` | Ticket 06 (Interrupt активен, пока Session ждёт ответа о разрешении) |
| S19-M2 `src/renderer/changes/line-comments.tsx:353` | Ticket 07 (комментарий к строке только с картинкой сохраняется) |
| S19-M3 `src/renderer/changes/line-comments.tsx:549` | Ticket 07 (тот же Ticket: сброс Changes scope в `beforeEach`, строки вне чтения не «Line changed») |
| S19-M4 `src/renderer/shell/FirstRunChecks.tsx:617` | Ticket 08 (сводка Health называет непроверенные проверки) |
| S18-M4 `src/main/github/pr-review-draft.ts:196` | Ticket 09 (комментарий на пустой строке помечен `moved`) |
| S18-M5 `src/main/update/restart.ts:363` | Ticket 10 (Cancel во время сравнения сборки останавливает Restart) |
| S18-M6 `src/main/harness/migrate/apply.ts:556` | Ticket 11 (перенос состояния в Harness home с уже лежащими файлами не откатывается) |
| S15-L1 `src/main/agent/session/masking.ts:306` | LOW — только таблица (правило владельца: low не становятся Ticket-ами) |
| S17-L1 `src/renderer/pr-inbox/PrInboxView.tsx:316` | LOW — только таблица (правило владельца: low не становятся Ticket-ами) |
| S17-L2 `src/renderer/pr-inbox/PrInboxView.tsx:980` | LOW — только таблица (правило владельца: low не становятся Ticket-ами) |
| S17-L3 `src/renderer/pr-inbox/PrInboxView.tsx:972` | LOW — только таблица (правило владельца: low не становятся Ticket-ами) |
| S17-L4 `src/renderer/product/MindMap.tsx:748` | LOW — только таблица (правило владельца: low не становятся Ticket-ами) |
| S18-L1 `src/main/integrations/proxy.ts:722` | LOW — только таблица (правило владельца: low не становятся Ticket-ами) |
| S18-L2 `src/main/integrations/proxy.ts:396` | LOW — только таблица (правило владельца: low не становятся Ticket-ами) |
| S18-L3 `src/main/integrations/auth/oauth.ts:325` | LOW — только таблица (правило владельца: low не становятся Ticket-ами) |
| S18-L4 `src/main/integrations/auth/oauth.ts:616` | LOW — только таблица (правило владельца: low не становятся Ticket-ами) |
| S18-L5 `src/main/integrations/auth/oauth.ts:758` | LOW — только таблица (правило владельца: low не становятся Ticket-ами) |
| S19-L1 `src/renderer/session/McpChip.tsx:223` | LOW — только таблица (правило владельца: low не становятся Ticket-ами) |
| S19-L2 `src/renderer/session/McpChip.tsx:418` | LOW — только таблица (правило владельца: low не становятся Ticket-ами) |
| S19-L3 `src/renderer/pr-inbox/DraftThread.tsx:340` | LOW — только таблица (правило владельца: low не становятся Ticket-ами) |
| S19-L4 `src/renderer/pr-inbox/DraftThread.tsx:612` | LOW — только таблица (правило владельца: low не становятся Ticket-ами) |
| S19-L5 `src/renderer/pr-inbox/DraftThread.tsx:549` | LOW — только таблица (правило владельца: low не становятся Ticket-ами) |
| S19-L6 `src/renderer/pr-inbox/DraftThread.tsx:82` | LOW — только таблица (правило владельца: low не становятся Ticket-ами) |
| S19-L7 `src/renderer/projects/ConnectProject.tsx:265` | LOW — только таблица (правило владельца: low не становятся Ticket-ами) |
| S19-L8 `src/renderer/projects/ConnectProject.tsx:280` | LOW — только таблица (правило владельца: low не становятся Ticket-ами) |
| S19-L9 `src/renderer/projects/ConnectProject.tsx:223` | LOW — только таблица (правило владельца: low не становятся Ticket-ами) |
| S19-L10 `src/renderer/projects/ConnectProject.tsx:224` | LOW — только таблица (правило владельца: low не становятся Ticket-ами) |
| S19-L11 `src/renderer/projects/ConnectProject.tsx:318` | LOW — только таблица (правило владельца: low не становятся Ticket-ами) |
| S19-L12 `src/renderer/integrations/IntegrationsSection.tsx:302` | LOW — только таблица (правило владельца: low не становятся Ticket-ами) |
| S19-L13 `src/renderer/integrations/IntegrationsSection.tsx:227` | LOW — только таблица (правило владельца: low не становятся Ticket-ами) |
| S19-L14 `src/renderer/integrations/AddIntegrationDialog.tsx:85` | LOW — только таблица (правило владельца: low не становятся Ticket-ами) |
| S19-L15 `src/renderer/integrations/AddIntegrationDialog.tsx:357` | LOW — только таблица (правило владельца: low не становятся Ticket-ами) |
| S19-L16 `src/renderer/integrations/AddIntegrationDialog.tsx:372` | LOW — только таблица (правило владельца: low не становятся Ticket-ами) |
| S19-L17 `src/renderer/integrations/AddIntegrationDialog.tsx:415` | LOW — только таблица (правило владельца: low не становятся Ticket-ами) |
| S19-L18 `src/renderer/settings/VendorsSection.tsx:349` | LOW — только таблица (правило владельца: low не становятся Ticket-ами) |
| S19-L19 `src/main/vendors/claude/query.ts:462` | LOW — только таблица (правило владельца: low не становятся Ticket-ами) |
| `src/renderer/product/MindMap.tsx:1007` | эквивалентный (каждый вызывающий `write` уже проверяет read-only) |
| `src/renderer/product/MindMap.tsx:263` | эквивалентный (`actions.fold` идёт через `write`, который выходит при read-only на `:1007`) |
| `src/renderer/session/McpChip.tsx:401` | эквивалентный (при running кнопки строки получают пустые обработчики, второй вызов не начинается) |
| `src/renderer/session/McpChip.tsx:450` | эквивалентный (тот же довод, что для `:401`) |

Карта закрыта: у каждого из 42 выживших mutant-ов прогонов 15, 17, 18 и 19 (2 + 4 + 11 + 25) и у четырёх эквивалентных
есть адрес. Тринадцать находок HIGH и MED (одна HIGH, двенадцать MED) ушли в 11 Ticket-ов (S18-M1 с S18-M2 и S19-M2 с
S19-M3 — в общих Ticket-ах). 29 находок LOW — только таблица `spec.md`. Отброшенных и перенесённых в LOW нет: все HIGH и
MED по чтению кода на `7aa0b65d9` воспроизводятся.
