# Карта кода: предложение изменения Profile

Строки сверены с main `12ac5c3c9`. Карта — для Implementer-ов Epic-а `worfy-profile-proposal`; что делать, пишут
Ticket-ы.

## 1. Правило и его тексты (Harness)

| Где | Что там |
|---|---|
| `harness/hooks/guard.mjs:1559-1565` | `MERGE_FIELDS`: `workflow.ci_check`, `workflow.pipeline`, `workflow.merge`, `tickets.root`, `worktree.base`, `workflow.ci`, `workflow.ci_batch_run`; над ним — почему каждое поле |
| `harness/hooks/guard.mjs:1566` | `guardedField`: ещё и целые объекты `workflow`, `tickets`, `worktree` |
| `harness/hooks/guard.mjs:1772-1799` | `marksAndFields`: отказ любой Session агента в `profile-set --set`/`--reset` этих полей; без `--field` считается `workflow.pipeline`. Текст — `:1794-1795`, id `profile-set-merge-fields` — `:1796` |
| `harness/hooks/guard.mjs:2359-2362` | подсказка при ответе `land --check` «names no workflow.ci_check»: команды `profile-set` для владельца в терминале |
| `harness/hooks/guard.mjs:2083-2084` | известный предел: `tickets.branch`, `tickets.path`, `tickets.trail_section` открыты агенту |
| `harness/bin/profile-set:24-28` | `name`, `mode`, `schema`, `workflow.folder`, `workflow.pipeline` через `--set` не пишутся никогда |
| `harness/profiles/draft.schema.json:82-113` | schema полей: `worktree.base`, `tickets.root`, `workflow.merge`, `workflow.ci_batch_run` — строка или null; `workflow.ci` — `pr`, `batch` или null; `workflow.ci_check` — непустая строка в одну строку или null |
| `harness/hooks/tests/guard-merge.test.sh:154-155` | test подсказки `land`: ждёт в тексте `profile-set --field workflow.ci_check` |
| `harness/hooks/tests/guard-merge.test.sh:466-470` | test отказа `profile-set-merge-fields` для `worktree.base`, `workflow.ci`, `workflow.ci_batch_run` |
| `harness/hooks/tests/guard-marks.test.sh:104`, `:124` | отказ для `workflow.ci_check` и запись отказа в log guard-а |
| `src/shared/autopilot/guard-deny.ts:107` | подпись id отказа в UI: «profile field the merge depends on» |
| `docs/adr/0115-harness-guarantees-in-hook-and-land.md:31-36` | правило; `## Amendments` — с `:129` |
| `docs/adr/0098-approval-policy.md:68-70` | основание: настройка, которая разрешает агенту больше, не лежит там, где агент её переключит |

## 2. Edit profile

| Где | Что там |
|---|---|
| `src/shared/ipc/profile-edit.ts:26-57` | `PROFILE_EDIT_FIELDS`: из полей условия merge только `worktree.base` (`:54`). `workflow.ci_check` нет нигде в `src/`, кроме case-а contract `src/main/harness/contract/cases.ts:210` |
| `src/shared/ipc/profile-edit.ts:61` | `PROFILE_FIXED_FIELDS`: `mode`, `workflow.folder` — показываются, не пишутся |
| `src/renderer/projects/EditProfile.tsx` | форма, 515 строк. Чтение — `:133`, проверка при наборе — `:157-161`. Раздел Workflow — `:399-414`, Worktrees — `:445-452` |
| `src/main/ipc/profile-edit.ts:54` | `EDIT_ARGS`: `--field` каждого поля `PROFILE_EDIT_FIELDS` |
| `src/main/ipc/profile-edit.ts:206` | `valueOf`: `--set` и `--check` получают ровно поля списка, пропущенное — null |
| `src/main/ipc/profile-edit.ts:309-329` | handler-ы `profileEdit.check` (`--check -`) и `profileEdit.write` (`--expect <fingerprint> --set -`): conflict, busy, invalid, saved |
| `src/main/ipc/profile-edit.ts:75-145` | образец записи одним кликом — Allow in Project для `mcp.allowed`: `--read`, `--set --expect`, `ALLOW_CONFLICT`, `ALLOW_BUSY`, `ALLOW_TRIES` |
| `docs/features/projects.md:493-498` | какие поля у Edit profile |

## 3. Server `worfy-canvas`

| Где | Что там |
|---|---|
| `src/shared/canvas/tools.ts:99-121` | `canvasToolShapes`, `CANVAS_TOOL_NAMES`; описания tool-ов — `canvasToolDescriptions`, `:134` |
| `src/main/mcp/canvas-server.ts:115-128` | `CanvasContext` одной Session: `projectId`, `cardsDir`, `workflow`, `sessionId`, `autopilotStart?`, `product?` |
| `src/main/mcp/canvas-server.ts:131-133` | `NO_AUTOPILOT_MESSAGE`, `PRODUCT_AUTOPILOT_MESSAGE` — образец отказов |
| `src/main/mcp/canvas-server.ts:173` | `handlers(context)`; `autopilot_start` отказывает Product Session и без starter-а — `:302-303` |
| `src/main/mcp/canvas-server.ts:322-334` | `canvasToolCaller`: разбор аргументов, `ToolError` → ответ с ошибкой |
| `src/main/mcp/canvas-server.ts:337-345` | `canvasServer`: описание server-а для обеих Vendor-ов |
| `src/main/mcp/canvas-server.ts:509-513` | `CanvasRequest`: `cwd`, `resume`, `kind` |
| `src/main/mcp/canvas-server.ts:536-562` | `sessionCanvas`: Project по `cwd`, контекст; starter не даётся Product Session (`:550-551`) |
| `src/main/mcp/canvas-server.ts:568`, `:607` | `canvasForSession` (Claude Code), `canvasBindingForSession` (Codex) |
| `docs/features/cards.md:291-301` | таблица canvas tool-ов |

## 4. Session: gate и Vendor-ы

| Где | Что там |
|---|---|
| `src/main/agent/permissions.ts:66` | `PermissionGate`; `ask` — `:106`; ответы, запомненные по subject, — только `allow_always` (`:184-197`); `cancelAll` — `:228-230` |
| `src/main/agent/session.ts:296` | gate Session-а; `answerPermission` — `:683`; `openRequests` — `:429`; `cancelAll` при закрытии — `:617`, `:655` |
| `src/main/vendors/session.ts:147` | `SessionStart`: Vendor-драйвер получает `permissions` (gate) и `unattended` |
| `src/main/agent/session/types.ts:115` | `QueryRequest`; образец вопроса не от tool-а — `askProductWrite`, `:216-221` |
| `src/main/vendors/claude/session.ts:316-336` | `claudeProductWriteAsker`: вопрос на gate Session-а; `unattended` читается при каждом вызове |
| `src/main/vendors/claude/session.ts:721` | asker даётся только Product Session-у |
| `src/main/vendors/claude/query.ts:73-79` | `canvasOrNull`: `CanvasRequest` из `QueryRequest`; вызов — `:443` |
| `src/main/vendors/claude/options.ts:1003-1005`, `:1032` | `worfy-canvas` в `mcpServers`, только если список `mcp.allowed` его называет |
| `src/main/vendors/codex/session.ts:725` | запрос permission Codex идёт в тот же gate |
| `src/main/vendors/codex/session.ts:958` | resolver MCP Codex получает `cwd`, `resume`, `unattended` |
| `src/main/vendors/codex/mcp.ts:346-350` | `CodexMcpResolver`, `CodexMcpDeps.canvas({cwd, resume})` — без kind и без gate |
| `src/main/vendors/codex/mcp.ts:462-481` | `codexMcpSessions`: canvas только если список называет `worfy-canvas` (`:471`) |
| `src/main/schedules/run.ts:533` | Session Schedule-а — `unattended: true` |
| `src/main/autopilot/chat-confirm.ts:67` | `CONFIRM_WAIT_MS` — 10 минут ожидания человека |

## 5. Карточка и Needs you

| Где | Что там |
|---|---|
| `src/shared/agent/events.ts:128-142` | event `permission_request`: `toolName`, `input`, `title`, `description`, `options`, `productWrite?` |
| `src/shared/agent/events.ts:85` | виды ответа: `allow`, `allow_always`, `deny` |
| `src/renderer/session/PermissionCard.tsx:107-183` | карточка: заголовок, subject, description, `input` как JSON (`:87-93`), кнопки; ответ — `agent.permission` (`:120`) |
| `src/main/asks/sources.ts:153-159` | `requestOf`: строка Needs you — `title`, иначе `description`, иначе имя tool-а |
| `src/shared/asks/asks.ts:36`, `:336-342` | глаголы Ask; запрос Session-а → Ask `permission` |
| `src/renderer/project-panel/NeedsYou.tsx:78-91` | `SessionRequest`: Needs you рисует ту же `PermissionCard` |
| `docs/features/sessions.md:312-323` | как Session спрашивает permission |
| `docs/features/project-panel.md:93-111` | таблица Needs you, строка Allow — `:101` |

## Сверка с исходной картой

Исходная карта Orchestrator-а сверена построчно. Исправлено: `answerPermission` — `session.ts:683` (было `:685`);
`answerQuestion` — `:702` (было `:704`); `PermissionGate.answer` — `permissions.ts:184` (было `:66`, это строка
класса); `ask` — `:106` (было `~92`); вызов `canvasOrNull` — `query.ts:443` (было `:424`, это подпись фабрики);
`listed.includes` у Codex — `mcp.ts:471` (было `:470`); `sessionCanvas` — `:536-562` (было `~533-560`); tool shapes —
файл `src/shared/canvas/tools.ts` (был указан маской).
