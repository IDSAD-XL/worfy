# Аудит кода 2026-12-21 — 24 линзы, перекрёстная проверка HIGH и MED

Status: ready-for-agent
Коммит аудита: `0ee1e3ab141d46a98aff5f850f161b27ceebbc81`
Линзы (по одной на область, только чтение): `assistant`, `autopilot`, `browser`, `cards`, `claude-driver`, `codex`,
`guards`, `harness-bin`, `harness-hooks`, `integrations`, `ipc`, `link`, `masking`, `permissions`, `renderer`,
`schedules`, `session`, `skills`, `storage`, `terminal`, `transcript`, `update`, `windows`, `workflow`.

## Как проверено

1. Фаза 1 — 24 агента, по одному на линзу, читали код на коммите аудита и записали 123 находки (`severity, file, line,
   claim`). Находка называется `<линза>-<N>`, N — номер строки в файле линзы.
2. Фаза 2 — перекрёстная проверка каждой находки HIGH и MED (46 вердиктов): confirmed, not-reproduced, decided (решение
   уже записано) или duplicate. Важность проверяющего главнее важности линзы. Guard Harness-а проверяющий запускал.
3. Фаза 4 — orchestrator этого Epic-а перечитал каждый `file:line` на `origin/main` (между коммитом аудита и
   `origin/main` проверенные файлы не менялись, номера строк те же). Находки LOW, которых проверка не видела, входят в
   Ticket-ы, только если перечитаны и с ними согласны; остальные — в `map.md` как «не проверено, будущее».
4. Правило соразмерности защиты проекта: guards и проверки защищают от промаха агента или человека, а не от враждебного
   агента. Находки, которые требуют враждебного участника (`sudo`, переменные окружения процесса, подменённый ответ
   API), Ticket-ами не стали.

Находки LOW, которые подтвердились, сведены в Ticket-ы по модулям (по брифу оркестратора этого аудита).

## Находки

Колонка «evidence_command» — команда, которой строка перечитана на `origin/main`.

### Guard hook-а Harness

| Находка | Важность | Проверка | evidence_command | Ticket |
|---|---|---|---|---|
| harness-hooks-1: раздел незакоммиченной работы режет команду по пробелам, первое слово — `git`: `(cd x && git reset --hard)`, `env git`, `if/then`, `git --no-pager` проходят | HIGH | confirmed, guard запущен | `sed -n 188,193p;253,258p harness/hooks/guard.mjs` | 01 |
| harness-hooks-2: `git stash clear` не запрещён | MED | confirmed | `sed -n 273,283p harness/hooks/guard.mjs` | 01 |
| harness-hooks-3: текст в кавычках режется как команда — ложный отказ | LOW | confirmed | `sed -n 193p;289p harness/hooks/guard.mjs` | 01 |
| harness-hooks-6: `git -C "/a b"` с пробелом в пути | LOW | перечитано, согласен | `sed -n 190p harness/hooks/guard.mjs` | 01 |
| harness-hooks-7: `git stash push` без `-m` | LOW | перечитано, согласен (часть про `-p` — нет: интерактивная) | `sed -n 281,282p harness/hooks/guard.mjs` | 01 |
| harness-hooks-8: `git restore --staged .` запрещён, `git checkout -- :/` проходит | LOW | перечитано, согласен | `sed -n 251p;260p harness/hooks/guard.mjs` | 01 |
| harness-hooks-4: `pastWrappers` берёт значение опции обёртки как программу: `env -u X`, `timeout -s`, `xargs -I` обходят merge guard | MED | confirmed, guard запущен | `sed -n 1956,1965p harness/hooks/guard.mjs` | 24 |
| harness-hooks-5: `pwsh -Command`, `cmd /c` обходят merge guard | LOW | confirmed | `sed -n 2181,2185p harness/hooks/guard.mjs` | 24 |

### Guards Product Session и scheduled run-а

| Находка | Важность | Проверка | evidence_command | Ticket |
|---|---|---|---|---|
| guards-2: `refusedSimple` берёт значение опции обёртки как программу; общий с push guard-ом scheduled run-а | MED | confirmed | `sed -n 386,388p;415p src/main/agent/product-guard.ts` | 02 |
| guards-3: `GIT_WRITES`/`GH_PR_WRITES` без `checkout`, `pull`, `stash`, `gh pr close` и др. | LOW | перечитано, согласен | `sed -n 106,108p src/main/agent/product-guard.ts` | 02 |
| guards-1: Monitor не в `SHELL_TOOLS` Product guard-а и push guard-а; EnterWorktree, ExitWorktree и Agent с `isolation` проходят guard Product Session | LOW | confirmed (Monitor); EnterWorktree проверка сочла решённым по `.scratch/worfy-product-session/spec.md:188`, но та строка — ближайшее решение (список Bash, «не sandbox») и этих инструментов не называет: не решено | `sed -n 103p;146,147p src/main/agent/product-guard.ts; sed -n 36p;53p src/main/vendors/claude/push-guard.ts` | 25 |

### Permissions Codex

| Находка | Важность | Проверка | evidence_command | Ticket |
|---|---|---|---|---|
| codex-1: ключ «Accept for this Session» — только текст команды | MED | confirmed | `sed -n 77p src/main/vendors/codex/approvals.ts; sed -n 112,114p src/main/agent/permissions.ts` | 03 |
| codex-2: ключ изменения файлов без `grantRoot` | LOW | confirmed (`grantRoot` — UNSTABLE в схеме) | `sed -n 89,94p src/main/vendors/codex/approvals.ts` | 03 |
| permissions-2: то же, что codex-1 | MED | duplicate | — | 03 |

### Cards

| Находка | Важность | Проверка | evidence_command | Ticket |
|---|---|---|---|---|
| cards-1: предел 1 MB по компактному JSON, запись с отступами | MED | confirmed, измерено: 900 KB → 272 MB | `sed -n 103p src/main/storage/json-file.ts; sed -n 34,41p src/shared/cards/bridge.ts` | 04 |
| cards-3: диалог вопроса Card — Send по умолчанию, повтор после Cancel без предела | MED | confirmed | `sed -n 52,55p src/main/ipc/card-api.ts` | 05 |
| cards-2: текст вопроса пропускает невидимые и bidi символы | LOW | confirmed | `sed -n 44p src/shared/cards/bridge.ts` | 05 |
| cards-4: название Card вставлено в фразу диалога | LOW | перечитано, согласен | `sed -n 58p src/main/ipc/card-api.ts` | 05 |

### Transcript-ы и usage

| Находка | Важность | Проверка | evidence_command | Ticket |
|---|---|---|---|---|
| transcript-1: индекс уходит в main thread навсегда после deadline первого вопроса | MED | confirmed (линза: HIGH; test закрепляет, документация обещает другое) | `sed -n 175p src/main/usage/transcript-index/client.ts` | 06 |
| transcript-2: законченный Run читается без prompt-ов | MED | confirmed | `sed -n 234p src/main/usage/run-reads.ts` | 07 |
| transcript-3: `streamLines` без `TranscriptCompactor` | MED | confirmed | `sed -n 300p;366,370p src/main/flight-recorder/transcripts.ts` | 07 |
| transcript-6: cache ответов законченных Run-ов не чистится | LOW | перечитано, согласен | `sed -n 180p src/main/usage/run-reads.ts` | 07 |
| transcript-5: spread `kept.push(...)` — RangeError; `load` вне `try` | MED | confirmed, проверено в node (120 000 — да, 150 000 — нет) | `sed -n 201p;214p src/main/usage/transcript-index/parsers.ts; sed -n 262p src/main/usage/transcript-index/store.ts` | 08 |
| transcript-4: cache-и `AgentFiles` не чистятся | LOW | confirmed | `sed -n 200,209p src/main/usage/transcript-index/agents.ts` | 08 |

### Autopilot

| Находка | Важность | Проверка | evidence_command | Ticket |
|---|---|---|---|---|
| autopilot-1: отказ `take()` после `run-started` не пишет `run-stopped` | MED | confirmed | `sed -n 1430,1435p src/main/autopilot/run.ts` | 09 |
| autopilot-4: ошибка записи в Journal только в log | LOW | перечитано, согласен | `sed -n 4389,4392p src/main/autopilot/run.ts` | 09 |
| autopilot-2: `continueRun` без `checkElsewhere` | MED | confirmed (противоречит `autopilot-faults.md:183`) | `sed -n 2273p;2281p;2335p src/main/autopilot/run.ts` | 26 |
| autopilot-3: Discard спорит с Resume | LOW | confirmed (renderer блокирует кнопки; только auto-resume или Discard с Linked machine) | `sed -n 2163,2180p;2330p src/main/autopilot/run.ts` | 26 |

### Session-ы и restart

| Находка | Важность | Проверка | evidence_command | Ticket |
|---|---|---|---|---|
| session-3: отказ продолжения Session Node — без отметки Interrupted, очередь пропадает | MED | confirmed (противоречит `sessions.md:57-58`) | `sed -n 782,786p src/main/agent/continuity.ts` | 10 |
| session-4: запись без `vendorSessionId` пропущена вместе с очередью | LOW | перечитано, согласен | `sed -n 694p src/main/agent/continuity.ts` | 10 |
| session-2: `fail()` обнуляет `run.waiting` | LOW | confirmed | `sed -n 1317p src/main/agent/session.ts` | 14 |
| session-1: сообщение в `run.waiting` теряется при выходе | LOW | confirmed | `sed -n 412,414p src/main/quit-grace.ts` | 14 |

### Masking

| Находка | Важность | Проверка | evidence_command | Ticket |
|---|---|---|---|---|
| masking-1: живые события, side answer и запросы идут на Linked machine без маскировки | MED | confirmed (линза: HIGH; противоречит `masking.md:99`) | `sed -n 102,103p;359p;439p src/main/ipc/agent.ts` | 11 |
| masking-3: `HistoryMasker` — только точное написание | LOW | confirmed; перечитано — частично (нормализация detector-ов покрывает часть вариантов) | `sed -n 360p;369p src/main/agent/session/masking.ts` | 15 |

### Bin-ы Harness

| Находка | Важность | Проверка | evidence_command | Ticket |
|---|---|---|---|---|
| harness-bin-2: `ticket evidence` принимает screenshot без файла | MED | confirmed | `sed -n 988,996p harness/bin/ticket` | 12 |
| harness-bin-1: `preflight --epic` — GO без папки Ticket-ов | LOW | confirmed | `sed -n 874,877p harness/bin/epic-status; sed -n 793,795p harness/bin/preflight` | 16 |
| workflow-5: `Blocked by: 02-05` читается как `[2]` | LOW | перечитано, согласен | `sed -n 441p harness/bin/epic-status` | 16 |
| harness-bin-5: имя репозитория через `split('/')` на Windows | LOW | перечитано, согласен | `sed -n 439p harness/bin/preflight` | 27 |
| harness-bin-4: `profile --rules` без `rules.md` — exit 0 | LOW | перечитано: верно, но `rules.md` необязателен — правка в header | `sed -n 530p harness/bin/profile` | 27 |

### Workflow: Ticket-ы и Wave-ы

| Находка | Важность | Проверка | evidence_command | Ticket |
|---|---|---|---|---|
| workflow-1: `codeSection` не следует правилам `TICKETS.md` | MED | confirmed (реальный Ticket worfy-perf/07 с пунктом Read only) | `sed -n 286p;314p src/main/workflow/reader.ts` | 13 |
| workflow-2: `filesOverlap` сравнивает glob буквально | LOW | confirmed | `sed -n 180p src/shared/workflow/waves.ts` | 13 |
| workflow-7: Ticket, который не читается, теряет файлы | LOW | перечитано, согласен | `sed -n 605p src/main/workflow/reader.ts` | 13 |
| workflow-3: `manual-checks.ts` — простое переключение блока кода | LOW | перечитано, согласен | `sed -n 35p src/shared/workflow/manual-checks.ts` | 28 |
| workflow-4: имя файла отметок — не как у `bin/ticket` | LOW | перечитано, согласен | `sed -n 43p src/main/workflow/marks.ts` | 28 |

### Текст skills и агентов

| Находка | Важность | Проверка | evidence_command | Ticket |
|---|---|---|---|---|
| skills-2: таблица Wave аудита — строка на Ticket, `epic-wave` берёт строку N как Wave N | LOW | confirmed | `sed -n 227,228p harness/skills/continuous-audit/SKILL.md` | 17 |
| skills-3: `critic.md`, `TICKETS.md` — `epic-status <epic>` якобы перечисляет frontier | LOW | confirmed | `sed -n 52p harness/agents/critic.md; sed -n 509,510p harness/bin/TICKETS.md` | 17 |
| skills-4: устаревший lock e2e — `rmdir` без `holder.json` | LOW | перечитано: верно, но предложенная правка (`rm holder.json`) опасна — убрать ветку | `sed -n 22p harness/skills/ship-ticket/implementer-e2e.md` | 18 |
| skills-5: текст: отсутствующее поле `profile` — `null`, exit 0 | LOW | перечитано, согласен (на деле exit 4) | `sed -n 110p harness/skills/epic-wave/step-4-land.md` | 18 |

### Terminal

| Находка | Важность | Проверка | evidence_command | Ticket |
|---|---|---|---|---|
| terminal-1: `runnableText` разрешает длинные серии пробелов | LOW | confirmed | `sed -n 14,15p src/shared/terminal/snippet.ts` | 19 |
| windows-1: `$env` PowerShell экранирует только ASCII `'` | LOW | confirmed (путь выбирает владелец) | `sed -n 216p src/main/terminal/pty.ts` | 19 |

### Хранение, Link, Schedules, Integrations

| Находка | Важность | Проверка | evidence_command | Ticket |
|---|---|---|---|---|
| storage-1: ошибка чтения `app-settings.json` → defaults, `set()` их записывает | LOW | confirmed | `sed -n 573,583p src/main/settings/store.ts` | 20 |
| link-1: `realpathSync.native` на путь peer-а без проверки UNC | LOW | confirmed (только для доступа на чтение) | `sed -n 35p src/main/link/caller.ts` | 21 |
| schedules-1: серия ошибок не обнуляется на Resume | LOW | confirmed | `sed -n 524p src/main/schedules/scheduler.ts` | 22 |
| schedules-2: дата теряется при выходе без строки Missed | LOW | перечитано, согласен | `sed -n 472p src/main/schedules/scheduler.ts` | 22 |
| schedules-3: ошибка после `markHandled` теряет дату | LOW | перечитано, согласен | `sed -n 427,430p src/main/schedules/scheduler.ts` | 22 |
| integrations-3: `scrubResult` пропускает `resource` и `_meta` | LOW | перечитано, согласен | `sed -n 667p src/main/integrations/proxy.ts` | 23 |
| integrations-4: `failureOf` скрывает по старым секретам после refresh | LOW | перечитано, согласен | `sed -n 458p;410,411p src/main/integrations/proxy.ts` | 23 |

## Ложные находки

Ticket-а нет. «decided» — решение уже записано; «not reproduced» — проверка не воспроизвела; «перечитано, не согласен»
— находка LOW без перекрёстной проверки, которую orchestrator перечитал и отклонил.

| Находка | Где | Вердикт | Почему |
|---|---|---|---|
| assistant-1 | `src/main/work-track/service.ts:284` | not reproduced | подписки снимает renderer при unmount |
| assistant-2 | `src/main/assistant/actions/auto.ts:73` | decided | `docs/features/assistant.md:301` |
| browser-1 | `src/main/browser/cdp.ts:247` | decided | `docs/features/browser.md:169` |
| browser-2 | `src/main/mcp/browser-server.ts:207` | decided | `docs/features/browser.md:355` |
| integrations-1 | `src/main/integrations/auth/tokens.ts:399` | not reproduced | channel `local`, renderer зовёт его только для github |
| permissions-1 | `src/main/agent/auto-approve/policy.ts:374` | decided | `.scratch/worfy-auto-approve/spec.md:420`, риск 1 |
| storage-2 | `src/main/storage/json-file.ts:104` | decided | `docs/features/storage-and-diagnostics.md:133-136` |
| skills-1 | `harness/agents/implementer.md:56` | decided | остановка записана, `harness/bin/tests/agents-text.test.sh:633` |
| masking-2 | `src/main/agent/session/masking.ts:622` | перекрёстная проверка: confirmed MED; перечитано на `origin/main`: not reproduced | у продолженной Session `sdkSessionId = resume` (`src/main/agent/session.ts:362`), `maskingId()` (`:566-568`) не бывает null, ветка `pending` не достижима; у новой id — её UUID. Устаревший комментарий `session.ts:565` поправляет Ticket 14 |
| update-1 | `src/main/update/build.ts:401` | перечитано: decided | граница доверия «ancestor of `main`» записана в `docs/features/updates.md:268-270`; откат — только при подменённом ответе API |
| update-2 | `src/main/update/github.ts:91` | перечитано, не согласен | `WORFY_UPDATE_API` — переменная окружения для test-ов (`updates.md:324-325`); кто задаёт env процессу, и так управляет машиной |
| update-3 | `src/main/update/build.ts:65` | перечитано, не согласен | сборка работает с github.com, gh там `GH_ENTERPRISE_TOKEN` не читает; утечка — только через враждебный postinstall |
| update-4 | `src/main/ipc/update.ts:453` | перечитано, не согласен | как update-2: переменные окружения для test-ов (`updates.md:325`) |
| browser-5 | `src/main/browser/cdp.ts:447` | перечитано: decided | `docs/features/browser.md:146`: `browser_network` отдаёт URL; Session и так видит URL страницы |
| browser-6 | `src/main/window.ts:345` | перечитано, не согласен | без `will-download` Electron показывает диалог Save: файл идёт туда, куда укажет человек |
| integrations-2 | `src/shared/integrations/types.ts:32` | перечитано, не согласен | правило https проверяет renderer (`src/renderer/integrations/model.ts:101-103`), IPC add зовёт только свой renderer |
| integrations-5 | `src/main/integrations/auth/oauth.ts:698` | перечитано, не согласен | с label начинается только своё сообщение (`:690`), уже скрытое `scrubServiceText` |
| integrations-6 | `src/main/integrations/auth/oauth.ts:167` | перечитано, не согласен | повторный redirect уходит на `127.0.0.1` этого компьютера, код одноразовый и уже использован |
| integrations-7 | `src/main/link/secrets.ts:56` | перечитано: decided | `docs/features/link.md:193-194`: нечитаемый файл откладывается как `secrets.json.unreadable-<time>` рядом с прежним, для восстановления; права 0600 — `link.md:54` |
| permissions-3 | `src/main/vendors/claude/session.ts:136` | перечитано: decided | worfy-polish 256, пункт 4: cwd в ключ не входит — его нет ни в `BashInput`, ни в опциях `canUseTool` |

## Дубликаты

- permissions-2 = codex-1 (оба — `src/main/vendors/codex/approvals.ts:77`): Ticket 03.
- Открытых Ticket-ов с тем же дефектом нет (проверены 110 открытых Ticket-ов `.scratch/*/issues/`; строки «already in
  work» нет). Рядом, но о другом:
  - worfy-polish 256 («Always allow» для Monitor) — его «Вне ticket-а» отдаёт Monitor в Product guard-е отдельному
    Ticket-у: это Ticket 25. Пункт 5 256 считает ключ Codex узким — Ticket 03 это поправляет, файлов 256 не трогая.
  - worfy-polish 261 (одна таблица shell- и файловых инструментов) — те же файлы, что Ticket 25; 25 начинается после него.
  - worfy-polish 262 (одна строка basis маскировки) — тот же `masking.ts`, что Ticket 15; 15 начинается после него.
  - mutation-2026-12-13-r3/06 (guard: тело PR из `-b`) — другой раздел `guard.mjs`.
  - mutation-2026-12-13-r13/07 и r13/08, worfy-habits/05, worfy-neutral/08, mutation-2026-12-13-r7/04 — те же файлы
    или слова, другие дефекты (пробелы в test-ах или другой код).

## Что не проверено

- Находки LOW без перекрёстной проверки, которые orchestrator не перечитывал: 45 штук, список — в `map.md` с адресом
  «не проверено, будущее».
- `ipc`: доверие к отправителю IPC — линза ничего не нашла, но 147 channel-ов проекта по одному не читала.
- Dev stack: ни test-ы, ни приложение не запускались (по брифу). Кроме guard-а Harness-а (запущен в фазе 2) и двух
  измерений в node (рост JSON с отступами, предел spread), всё подтверждено чтением кода.

## Волны

| Ticket | Файлы (Где в коде) | Migration | Волна |
|---|---|---|---|
| 01 | `harness/hooks/guard.mjs`, `harness/hooks/tests/guard-silent.test.sh` | no | 1 |
| 02 | `src/main/agent/product-guard.ts`, `test/unit/product-guard.test.ts`, `test/contract/schedule-claude-push.test.ts`, `docs/features/product-session.md` | no | 1 |
| 03 | `src/main/vendors/codex/approvals.ts`, `test/unit/codex-items.test.ts`, `docs/features/vendors.md` | no | 1 |
| 04 | `src/main/cards/data.ts`, `src/main/storage/json-file.ts`, `test/contract/card-data.test.ts`, `test/unit/json-file.test.ts` | no | 1 |
| 05 | `src/main/ipc/card-api.ts`, `src/main/cards/ask.ts`, `src/shared/cards/bridge.ts`, `test/contract/card-api.test.ts`, `test/contract/card-bridge.test.ts` | no | 1 |
| 06 | `src/main/usage/transcript-index/client.ts`, `test/contract/transcript-index-worker.test.ts` | no | 1 |
| 07 | `src/main/usage/run-reads.ts`, `src/main/flight-recorder/transcripts.ts`, `test/contract/ledger-live-run.test.ts`, `test/contract/flight-recorder-transcripts.test.ts` | no | 1 |
| 08 | `src/main/usage/transcript-index/parsers.ts`, `src/main/usage/transcript-index/store.ts`, `src/main/usage/transcript-index/agents.ts`, `test/contract/transcript-index-store.test.ts`, `test/contract/subagents-update-per-file.test.ts` | no | 1 |
| 09 | `src/main/autopilot/run.ts`, `test/contract/autopilot-faults-restart.test.ts`, `test/contract/autopilot-journal.test.ts` | no | 1 |
| 10 | `src/main/agent/continuity.ts`, `test/contract/continuity.test.ts`, `test/unit/continuity-rules.test.ts` | no | 1 |
| 11 | `src/main/ipc/agent.ts`, `test/contract/masking-link.test.ts` | no | 1 |
| 12 | `harness/bin/ticket`, `harness/bin/tests/ticket-evidence.test.sh` | no | 1 |
| 13 | `src/main/workflow/reader.ts`, `src/shared/workflow/waves.ts`, `src/shared/workflow/evidence.ts`, `test/unit/waves.test.ts`, `test/contract/workflow-reader.test.ts` | no | 1 |
| 14 | `src/main/agent/session.ts`, `src/main/quit-grace.ts`, `src/main/agent/live-sessions.ts`, `test/contract/agent-session.test.ts`, `test/unit/quit-grace.test.ts` | no | 1 |
| 15 | `src/main/agent/session/masking.ts`, `test/unit/masking-history.test.ts` | no | 1 |
| 16 | `harness/bin/epic-status`, `harness/bin/tests/epic-status.test.sh`, `harness/bin/tests/preflight.test.sh` | no | 1 |
| 17 | `harness/skills/continuous-audit/SKILL.md`, `harness/agents/critic.md`, `harness/bin/TICKETS.md`, `harness/bin/tests/agents-text.test.sh` | no | 1 |
| 18 | `harness/skills/ship-ticket/implementer-e2e.md`, `harness/skills/epic-wave/step-4-land.md`, `harness/bin/tests/epic-wave-ship-ticket.test.sh` | no | 1 |
| 19 | `src/shared/terminal/snippet.ts`, `src/main/terminal/pty.ts`, `src/main/terminal/windows-pty.ts`, `test/unit/snippet-command.test.ts`, `test/unit/terminal-run.test.ts` | no | 1 |
| 20 | `src/main/settings/store.ts`, `test/contract/app-settings.test.ts`, `docs/features/app-shell.md` | no | 1 |
| 21 | `src/main/link/caller.ts`, `test/unit/link-caller.test.ts` | no | 1 |
| 22 | `src/main/schedules/scheduler.ts`, `src/main/schedules/store.ts`, `test/unit/schedule-scheduler.test.ts`, `docs/features/schedules.md` | no | 1 |
| 23 | `src/main/integrations/proxy.ts`, `test/contract/integrations-proxy.test.ts` | no | 1 |
| 24 | `harness/hooks/guard.mjs`, `harness/hooks/tests/guard-merge.test.sh` | no | 2 |
| 25 | `src/main/agent/product-guard.ts`, `src/main/vendors/claude/push-guard.ts`, `src/main/vendors/claude/query.ts`, `test/unit/product-guard.test.ts`, `test/contract/schedule-claude-push.test.ts` | no | 2 |
| 26 | `src/main/autopilot/run.ts`, `test/contract/autopilot-faults-restart.test.ts` | no | 2 |
| 27 | `harness/bin/preflight`, `harness/bin/profile`, `harness/bin/tests/preflight.test.sh`, `harness/bin/tests/profile.test.sh` | no | 2 |
| 28 | `src/shared/workflow/manual-checks.ts`, `src/main/workflow/marks.ts`, `test/unit/manual-checks.test.ts`, `test/unit/workflow-marks.test.ts` | no | 2 |

По Wave-ам (для `/worfy:epic-wave`, который на «run wave N» берёт Ticket-ы Wave N; таблица выше — строка на Ticket,
как велит skill аудита, это расхождение чинит Ticket 17):

| Wave | Ticket-ы | Почему |
|---|---|---|
| 1 | 01, 02, 03, 04, 05, 06, 07, 08, 09, 10, 11, 12, 13, 14, 15, 16, 17, 18, 19, 20, 21, 22, 23 | без `Blocked by` и без общих путей |
| 2 | 24, 25, 26, 27, 28 | 24 после 01 (`guard.mjs`), 25 после 02 (`product-guard.ts`), 26 после 09 (`run.ts`), 27 после 16 (`preflight.test.sh`), 28 после 13 (экспорт `codeLines`) |

Вне этого Epic-а: Ticket 25 начинается после worfy-polish 256 и 261, Ticket 15 — после worfy-polish 262.
