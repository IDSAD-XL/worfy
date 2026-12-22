# Карта находок аудита кода 2026-12-21

Адреса: **очередь исправлений** — Ticket этого Epic-а; **решение принято** — поведение записано в документации или
спецификации, Ticket-а нет; **не воспроизведено** — проверка или перечитывание дефекта не нашли; **дубликат**;
**не проверено, будущее** — находка LOW, которую никто не перепроверял: она ждёт следующего аудита и Ticket-ом не стала.
Подробности и причины — в `spec.md`, разделы «Находки» и «Ложные находки».

| Находка | Где | Адрес |
|---|---|---|
| assistant-1 | `src/main/work-track/service.ts:284` | не воспроизведено (подписки снимает renderer) |
| assistant-2 | `src/main/assistant/actions/auto.ts:73` | решение принято: `docs/features/assistant.md:301` |
| assistant-3 | `src/main/assistant/session/runner.ts:256` | не проверено, будущее |
| assistant-4 | `src/main/assistant/duties/main-ci-check.ts:111` | не проверено, будущее |
| assistant-5 | `src/main/assistant/window/view.ts:681` | не проверено, будущее |
| assistant-6 | `src/main/results/card-pictures.ts:586` | не проверено, будущее |
| assistant-7 | `src/main/work-track/github.ts:110` | не проверено, будущее |
| assistant-8 | `src/main/stories/store.ts:176` | не проверено, будущее |
| assistant-9 | `src/main/results/sources.ts:182` | не проверено, будущее |
| autopilot-1 | `src/main/autopilot/run.ts:1432` | очередь исправлений: Ticket 09 |
| autopilot-2 | `src/main/autopilot/run.ts:2279` | очередь исправлений: Ticket 26 |
| autopilot-3 | `src/main/autopilot/run.ts:2163` | очередь исправлений: Ticket 26 |
| autopilot-4 | `src/main/autopilot/run.ts:4391` | очередь исправлений: Ticket 09 |
| autopilot-5 | `src/main/autopilot/run.ts:1958` | не проверено, будущее |
| autopilot-6 | `src/main/autopilot/run.ts:1355` | не проверено, будущее |
| autopilot-7 | `src/main/autopilot/origin.ts:57` | не проверено, будущее |
| autopilot-8 | `src/main/autopilot/journal.ts:243` | не проверено, будущее |
| browser-1 | `src/main/browser/cdp.ts:247` | решение принято: `docs/features/browser.md:169` |
| browser-2 | `src/main/mcp/browser-server.ts:207` | решение принято: `docs/features/browser.md:355` |
| browser-3 | `src/main/browser/cdp.ts:420` | не проверено, будущее |
| browser-4 | `src/main/browser/cdp.ts:21` | не проверено, будущее |
| browser-5 | `src/main/browser/cdp.ts:447` | решение принято (перечитано): `docs/features/browser.md:146` |
| browser-6 | `src/main/window.ts:345` | не воспроизведено (перечитано): без handler-а Electron спрашивает, куда сохранить |
| browser-7 | `src/shared/ipc/browser.ts:64` | не проверено, будущее |
| browser-8 | `src/main/browser/cdp.ts:383` | не проверено, будущее |
| cards-1 | `src/main/storage/json-file.ts:103` | очередь исправлений: Ticket 04 |
| cards-2 | `src/shared/cards/bridge.ts:44` | очередь исправлений: Ticket 05 |
| cards-3 | `src/main/ipc/card-api.ts:55` | очередь исправлений: Ticket 05 |
| cards-4 | `src/main/ipc/card-api.ts:58` | очередь исправлений: Ticket 05 |
| cards-5 | `src/main/cards/protocol.ts:53` | не проверено, будущее |
| claude-driver-1 | `src/main/vendors/claude/query.ts:499` | не проверено, будущее |
| claude-driver-2 | `src/main/vendors/claude/query.ts:326` | не проверено, будущее |
| claude-driver-3 | `src/main/vendors/claude/one-shot.ts:228` | не проверено, будущее |
| claude-driver-4 | `src/main/vendors/claude/account-folder.ts:39` | не проверено, будущее |
| codex-1 | `src/main/vendors/codex/approvals.ts:77` | очередь исправлений: Ticket 03 |
| codex-2 | `src/main/vendors/codex/approvals.ts:87` | очередь исправлений: Ticket 03 |
| codex-3 | `src/main/vendors/codex/harness-hooks.ts:167` | не проверено, будущее |
| codex-4 | `src/main/vendors/codex/history.ts:302` | не проверено, будущее |
| guards-1 | `src/main/agent/product-guard.ts:147` | очередь исправлений: Ticket 25 (Monitor; EnterWorktree, ExitWorktree, Agent с `isolation`) |
| guards-2 | `src/main/agent/product-guard.ts:415` | очередь исправлений: Ticket 02 |
| guards-3 | `src/main/agent/product-guard.ts:106` | очередь исправлений: Ticket 02 |
| guards-4 | `src/main/agent/product-guard.ts:277` | не проверено, будущее |
| harness-bin-1 | `harness/bin/preflight:796` | очередь исправлений: Ticket 16 |
| harness-bin-2 | `harness/bin/ticket:994` | очередь исправлений: Ticket 12 |
| harness-bin-3 | `harness/bin/evidence-check:860` | не проверено, будущее |
| harness-bin-4 | `harness/bin/profile:530` | очередь исправлений: Ticket 27 |
| harness-bin-5 | `harness/bin/preflight:439` | очередь исправлений: Ticket 27 |
| harness-hooks-1 | `harness/hooks/guard.mjs:256` | очередь исправлений: Ticket 01 |
| harness-hooks-2 | `harness/hooks/guard.mjs:275` | очередь исправлений: Ticket 01 |
| harness-hooks-3 | `harness/hooks/guard.mjs:193` | очередь исправлений: Ticket 01 |
| harness-hooks-4 | `harness/hooks/guard.mjs:1962` | очередь исправлений: Ticket 24 |
| harness-hooks-5 | `harness/hooks/guard.mjs:2182` | очередь исправлений: Ticket 24 |
| harness-hooks-6 | `harness/hooks/guard.mjs:190` | очередь исправлений: Ticket 01 |
| harness-hooks-7 | `harness/hooks/guard.mjs:281` | очередь исправлений: Ticket 01 |
| harness-hooks-8 | `harness/hooks/guard.mjs:260` | очередь исправлений: Ticket 01 |
| harness-hooks-9 | `harness/hooks/guard.mjs:335` | не проверено, будущее |
| harness-hooks-10 | `harness/hooks/guard.mjs:1982` | не проверено, будущее |
| harness-hooks-11 | `harness/lib/privacy.cjs:83` | не проверено, будущее |
| integrations-1 | `src/main/integrations/auth/tokens.ts:399` | не воспроизведено (channel `local`, renderer зовёт только для github) |
| integrations-2 | `src/shared/integrations/types.ts:32` | не воспроизведено (перечитано): правило https держит свой renderer |
| integrations-3 | `src/main/integrations/proxy.ts:667` | очередь исправлений: Ticket 23 |
| integrations-4 | `src/main/integrations/proxy.ts:458` | очередь исправлений: Ticket 23 |
| integrations-5 | `src/main/integrations/auth/oauth.ts:698` | не воспроизведено (перечитано): с label начинается только уже скрытое сообщение |
| integrations-6 | `src/main/integrations/auth/oauth.ts:167` | не воспроизведено (перечитано): redirect идёт на этот компьютер, код одноразовый |
| integrations-7 | `src/main/link/secrets.ts:56` | решение принято (перечитано): `docs/features/link.md:193-194` |
| ipc-1 | — | находки нет (147 channel-ов по одному не читались — `spec.md`, «Что не проверено») |
| link-1 | `src/main/link/caller.ts:35` | очередь исправлений: Ticket 21 |
| link-2 | `src/main/link/connection.ts:77` | не проверено, будущее |
| link-3 | `src/main/push/scheduler.ts:174` | не проверено, будущее |
| link-4 | `src/main/notify.ts:334` | не проверено, будущее |
| link-5 | `src/main/link/discovery.ts:121` | не проверено, будущее |
| link-6 | `src/main/link/server.ts:141` | не проверено, будущее |
| link-7 | `src/main/link/server.ts:39` | не проверено, будущее |
| masking-1 | `src/main/ipc/agent.ts:103` | очередь исправлений: Ticket 11 |
| masking-2 | `src/main/agent/session/masking.ts:622` | не воспроизведено (перечитано на `origin/main`, вопреки «confirmed» проверки); устаревший комментарий — Ticket 14 |
| masking-3 | `src/main/agent/session/masking.ts:360` | очередь исправлений: Ticket 15 |
| permissions-1 | `src/main/agent/auto-approve/policy.ts:374` | решение принято: `.scratch/worfy-auto-approve/spec.md:420`, риск 1 |
| permissions-2 | `src/main/vendors/codex/approvals.ts:77` | дубликат codex-1 → Ticket 03 |
| permissions-3 | `src/main/vendors/claude/session.ts:136` | решение принято (перечитано): worfy-polish 256, пункт 4 |
| renderer-1 | `src/renderer/session/Transcript.tsx:777` | не проверено, будущее |
| schedules-1 | `src/main/schedules/scheduler.ts:524` | очередь исправлений: Ticket 22 |
| schedules-2 | `src/main/schedules/scheduler.ts:472` | очередь исправлений: Ticket 22 |
| schedules-3 | `src/main/schedules/scheduler.ts:430` | очередь исправлений: Ticket 22 |
| schedules-4 | `src/main/asks/hub.ts:235` | не проверено, будущее |
| schedules-5 | `src/main/notify.ts:284` | не проверено, будущее |
| schedules-6 | `src/main/schedules/run.ts:666` | не проверено, будущее |
| session-1 | `src/main/quit-grace.ts:412` | очередь исправлений: Ticket 14 |
| session-2 | `src/main/agent/session.ts:1317` | очередь исправлений: Ticket 14 |
| session-3 | `src/main/agent/continuity.ts:783` | очередь исправлений: Ticket 10 |
| session-4 | `src/main/agent/continuity.ts:694` | очередь исправлений: Ticket 10 |
| session-5 | `src/main/agent/session.ts:1302` | не проверено, будущее |
| skills-1 | `harness/agents/implementer.md:56` | решение принято: остановка записана, `harness/bin/tests/agents-text.test.sh:633` |
| skills-2 | `harness/skills/continuous-audit/SKILL.md:227` | очередь исправлений: Ticket 17 |
| skills-3 | `harness/agents/critic.md:51` | очередь исправлений: Ticket 17 |
| skills-4 | `harness/skills/ship-ticket/implementer-e2e.md:22` | очередь исправлений: Ticket 18 |
| skills-5 | `harness/skills/epic-wave/step-4-land.md:110` | очередь исправлений: Ticket 18 |
| storage-1 | `src/main/settings/store.ts:573` | очередь исправлений: Ticket 20 |
| storage-2 | `src/main/storage/json-file.ts:104` | решение принято: `docs/features/storage-and-diagnostics.md:133-136` |
| storage-3 | `src/main/storage/json-file.ts:44` | не проверено, будущее |
| storage-4 | `src/main/storage/json-file.ts:103` | не проверено, будущее |
| storage-5 | `src/main/storage/json-file.ts:81` | не проверено, будущее |
| storage-6 | `src/main/vendors/account-folders.ts:85` | не проверено, будущее |
| terminal-1 | `src/shared/terminal/snippet.ts:14` | очередь исправлений: Ticket 19 |
| terminal-2 | `src/main/terminal/shell-integration.ts:102` | не проверено, будущее |
| transcript-1 | `src/main/usage/transcript-index/client.ts:175` | очередь исправлений: Ticket 06 |
| transcript-2 | `src/main/usage/run-reads.ts:234` | очередь исправлений: Ticket 07 |
| transcript-3 | `src/main/flight-recorder/transcripts.ts:300` | очередь исправлений: Ticket 07 |
| transcript-4 | `src/main/usage/transcript-index/agents.ts:200` | очередь исправлений: Ticket 08 |
| transcript-5 | `src/main/usage/transcript-index/parsers.ts:201` | очередь исправлений: Ticket 08 |
| transcript-6 | `src/main/usage/run-reads.ts:180` | очередь исправлений: Ticket 07 |
| transcript-7 | `src/shared/transcript/subagents.ts:432` | не проверено, будущее |
| update-1 | `src/main/update/build.ts:401` | решение принято (перечитано): `docs/features/updates.md:268-270` |
| update-2 | `src/main/update/github.ts:91` | не воспроизведено (перечитано): переменная окружения для test-ов, `docs/features/updates.md:324-325` |
| update-3 | `src/main/update/build.ts:65` | не воспроизведено (перечитано): gh для github.com этот токен не читает |
| update-4 | `src/main/ipc/update.ts:453` | не воспроизведено (перечитано): переменные окружения для test-ов, `docs/features/updates.md:325` |
| windows-1 | `src/main/terminal/pty.ts:216` | очередь исправлений: Ticket 19 |
| workflow-1 | `src/main/workflow/reader.ts:314` | очередь исправлений: Ticket 13 |
| workflow-2 | `src/shared/workflow/waves.ts:180` | очередь исправлений: Ticket 13 |
| workflow-3 | `src/shared/workflow/manual-checks.ts:35` | очередь исправлений: Ticket 28 |
| workflow-4 | `src/main/workflow/marks.ts:43` | очередь исправлений: Ticket 28 |
| workflow-5 | `harness/bin/epic-status:441` | очередь исправлений: Ticket 16 |
| workflow-6 | `harness/bin/ticket:425` | не проверено, будущее |
| workflow-7 | `src/main/workflow/reader.ts:605` | очередь исправлений: Ticket 13 |

Итог: 123 находки — 57 в очереди исправлений (28 Ticket-ов; одна из 57 — дубликат codex-1), 20 без Ticket-а (решение принято
или не воспроизведено), 1 без находки (`ipc`), 45 не проверено. Решений владельца не ждёт ни одна. Карта закрыта: у
каждой находки есть адрес.
