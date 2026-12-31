# 04: Session Codex задаёт вопрос `profile_propose` на своём PermissionGate

Type: task
Status: done 2026-12-16T01:29Z
PR: #3129
Blocked by: 03
Source: [spec.md](../spec.md), «Ticket-ы», 4; «Решения без владельца», D1, D2; «Claude Code и Codex»; «Риски» («Предел
времени вызова MCP tool у Codex»); история 5

Кто: агент. Глубина review — `high` (путь агента к настройке условия merge).

## Что происходит

Номера строк — по main `12ac5c3c9`.

- Запрос permission Codex идёт в тот же PermissionGate Session-а, что у Claude Code
  (`src/main/vendors/codex/session.ts:725`). Session view и Needs you рисуют его той же `PermissionCard`. Значит, Codex
  Session покажет ту же карточку, если её canvas получит asker.
- Сейчас не получает. Драйвер Codex зовёт resolver MCP с `cwd`, `resume` и `unattended` (`codex/session.ts:958`).
  Resolver передаёт canvas только `cwd` и `resume` (`CodexMcpDeps.canvas`, `src/main/vendors/codex/mcp.ts:349`; вызов
  на `:464`). Kind Session-а Codex resolver не знает.
- Server `worfy-canvas` Codex получает по HTTP, только если список `mcp.allowed` его называет (`mcp.ts:471`).
- После Ticket-а 03 есть общий `profileChangeAsker` (`src/main/agent/profile-change.ts`) и поле `profileChange?` в
  `CanvasRequest`.
- Неизвестно, даёт ли Codex вызову MCP tool по HTTP ждать ответа 10 минут. `autopilot_start` ждёт столько же
  (`src/main/autopilot/chat-confirm.ts:67`), но для Codex это никто не проверял.

## Что делаем

1. Драйвер Codex передаёт resolver-у MCP asker `profileChangeAsker(opts)`, кроме Product Session.
2. `codexMcpSessions` передаёт его в `deps.canvas`. Приложение отдаёт этот запрос целиком в `canvasBindingForSession`
   (`mcp.ts:542`), а тот строит контекст через `sessionCanvas`, который после Ticket-а 02 кладёт asker в контекст.
   `canvas-server.ts` здесь не меняется.
3. Проверка предела времени: вызов `profile_propose`, который ждёт ответа дольше минуты, на fake app-server Codex доходит
   до ответа. Если у Codex есть свой предел вызова MCP tool меньше 10 минут — config Session-а поднимает его для
   `worfy-canvas`, или «Итог» и строка spec-а «Чего Codex может не хватить» называют предел.
4. Сам вызов tool-а не даёт отдельного запроса permission у Codex, как у Claude Code в Ticket-е 03. Если Codex
   спрашивает о вызове MCP tool, этот запрос отвечается без карточки.

## Готово, когда

- [ ] Contract test: Session Codex на fake app-server; tool `profile_propose` её canvas → `permission_request` с
      `toolName` `profile_propose` и `input` `{field, current, proposed, reason}`; `allow` пишет поле в sandbox Profile.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/contract/codex-session-mcp.test.ts` exit 1 before the change (Accept test red), exit 0 after · mac - · 83d24f637fd3faf5c98e4ebc998746dc021533e9
- [ ] Contract test: Session Codex `unattended` → ответ `unattended`, `permission_request` нет.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/contract/codex-session-mcp.test.ts` exit 0 (unattended and Product Session cases; green before the change too, a guard: the driver mutant without the Product check is red) · mac - · 83d24f637fd3faf5c98e4ebc998746dc021533e9
- [ ] Contract test: ожидание ответа дольше предела по умолчанию, который назван в «Итог», не обрывает вызов (или
      предел назван в spec-е, если поднять его нельзя).
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/contract/codex-session-mcp.test.ts` exit 1 before the change (wait test red: no tool_timeout_sec), exit 0 after; Codex default 60 s, worfy-canvas gets 660 s · mac - · 83d24f637fd3faf5c98e4ebc998746dc021533e9
- [ ] `pnpm lint`, `pnpm typecheck` — exit 0; `ci-ok` зелёный на head PR.
- [ ] (вручную) На Mac владельца, в sandbox Project-е: Session Codex предлагает `workflow.ci_check`, в Session view и в
      Needs you появляется карточка, Accept пишет поле, `profile --field workflow.ci_check` печатает значение.
  - check: ../checks/04-5.json

## Тесты

- `test/contract/codex-session-mcp.test.ts` — критерии 1–3 (extend).
- Брифу — все unit и contract test-ы модулей, которые Ticket трогает: `test/contract/codex-session-mcp.test.ts`,
  `test/contract/codex-mcp-status.test.ts`, `test/contract/codex-sessions-on-canvas.test.ts`,
  `test/contract/integrations-session-set.test.ts`, `test/contract/integrations-autopilot.test.ts`,
  `test/contract/profile-propose-session.test.ts`.

## Где в коде

- `src/main/vendors/codex/session.ts` — вызов resolver-а MCP (`:958`), запрос permission (`:725`)
- `src/main/vendors/codex/mcp.ts` — `CodexMcpResolver` и `CodexMcpDeps.canvas` (`:346-350`), `codexMcpSessions`
  (`:462-481`)
- `test/contract/codex-session-mcp.test.ts`

## Итог

- Сначала падающий: 6 новых test-ов в `test/contract/codex-session-mcp.test.ts`. Session — настоящая: `SessionRegistry`
  поверх драйвера Codex (`codexSessions`) на fake app-server, canvas — настоящий `canvasBindingForSession` sandbox
  Project-а, Profile пишет настоящий `bin/profile-set` во временном Harness home. Tool зовётся по HTTP через endpoint с
  token-ом процесса Session-а, как его зовёт Codex. До правки — exit 1: красные Accept, отмена вызова, ожидание дольше
  предела, ключи config-а и прежний test config-а (`starts the thread with worfy-canvas…`). Зелёные до правки —
  unattended и Product Session: tool и без asker-а отказывал. После — exit 0, 16 из 16.
- Драйвер Codex даёт resolver-у MCP тот же `profileChangeAsker`, что драйвер Claude (`src/main/agent/profile-change.ts`),
  каждой Session-е, кроме Product Session (`src/main/vendors/codex/session.ts:961`). `codexMcpSessions` кладёт его в
  `CanvasRequest` (`src/main/vendors/codex/mcp.ts:484`); `canvas-server.ts` не менялся. Карточка — та же: Accept и
  Decline, title `Agent proposes <field> = <value>`, `input` `{field, current, proposed, reason}`.
- **Предел Codex.** Codex обрывает вызов MCP tool-а через 60 с, если config server-а не задаёт `tool_timeout_sec`
  (справочник config-а Codex: «the default 60s per-tool timeout»; `DEFAULT_TOOL_TIMEOUT` в исходниках codex-rs
  `0.166.0`, той версии, что везёт worfy). `profile_propose` и `autopilot_start` ждут человека 10 минут, так что без
  правки у Codex оба обрывались через минуту. Теперь `mcp_servers.worfy-canvas` в config-е thread-а получает
  `tool_timeout_sec` 660 (10 минут ожидания и минута запаса; `mcp.ts:374`). Строку spec-а «Чего Codex может не
  хватить» не правил: предел поднят, а spec вне «Где в коде».
- **Сам вызов без запроса.** Codex `0.166.0` спрашивает о вызове MCP tool-а без annotations в режиме `auto` (так
  решает `requires_mcp_tool_approval` в его `mcp_tool_call.rs`), а worfy отвечает на такой запрос ошибкой
  METHOD_NOT_FOUND. Поэтому config даёт `tools.profile_propose.approval_mode` `approve`: Codex не спрашивает о вызове
  `profile_propose` ни в одном approval policy, и предложение — одна карточка. Только этот tool: ни
  `default_tools_approval_mode`, ни других tool-ов в config-е нет, test это держит.
- Отмена вызова: закрытое агентом HTTP-соединение (сигнал `http-server.ts`) закрывает карточку (`permission_resolved`
  `cancelled`), поздний Accept отвечает `false`, Profile не меняется.
- Ожидание дольше минуты: часы приложения (fake timers `setTimeout`) сдвигаются на 61 с при открытой карточке; вызов
  не заканчивается, запрос открыт, Accept после этого пишет поле.
- Одна узкая правка прежнего test-а: в `starts the thread with worfy-canvas…` ожидание config-а server-а для
  `worfy-canvas` дополнено двумя новыми ключами (`CANVAS_KEYS`); у `worfy-browser` — по-прежнему только URL и token.
  Helper `mcpFor` получил необязательный `profileSet`; прежние test-ы его не передают.
- Mutant-ы (в дереве, с возвратом): драйвер без проверки Product Session — красный test Product Session; без
  `tool_timeout_sec` — красные test ожидания и test config-а; `default_tools_approval_mode` вместо ключа одного tool-а —
  красные test «that tool only» и test config-а; ожидание tool-а 30 с вместо 10 минут — красный test ожидания
  (вызов закончился до Accept).
- Feature pages: `docs/features/cards.md` (Codex спрашивает так же, больше не отказывает), `docs/features/vendors.md`
  (предел 11 минут для `worfy-canvas`, вызов `profile_propose` без запроса Codex). Вне «Где в коде», по брифу.
- Не проверено: живой Codex (бриф запрещает) — что `0.166.0` принимает оба ключа из config-а thread-а, проверено
  только по его исходникам (`codex-rs/config/src/mcp_types.rs`: `tool_timeout_sec`, `tools.<tool>.approval_mode`);
  `ci-ok` (ждёт Orchestrator); ручной пункт 5. Token-ы: не знаю.
