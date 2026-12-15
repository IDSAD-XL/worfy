# 04: Session Codex задаёт вопрос `profile_propose` на своём PermissionGate

Type: task
Status: claimed 2026-12-15T22:54Z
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
- [ ] Contract test: Session Codex `unattended` → ответ `unattended`, `permission_request` нет.
- [ ] Contract test: ожидание ответа дольше предела по умолчанию, который назван в «Итог», не обрывает вызов (или
      предел назван в spec-е, если поднять его нельзя).
- [ ] `pnpm lint`, `pnpm typecheck` — exit 0; `ci-ok` зелёный на head PR.
- [ ] (вручную) На Mac владельца, в sandbox Project-е: Session Codex предлагает `workflow.ci_check`, в Session view и в
      Needs you появляется карточка, Accept пишет поле, `profile --field workflow.ci_check` печатает значение.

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
