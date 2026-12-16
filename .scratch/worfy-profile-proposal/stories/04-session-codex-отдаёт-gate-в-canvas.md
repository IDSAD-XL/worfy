# Code story — worfy-profile-proposal 04: Session Codex задаёт вопрос `profile_propose` на своём PermissionGate

Kind: pr · Epic: worfy-profile-proposal · Ticket: 04 · PR: - · Language: ru

## 1. Что было не так

После Ticket-а 03 Session Claude Code спрашивает `profile_propose` на своём gate, а Session Codex — нет: resolver MCP
Codex передавал canvas только `cwd` и `resume`, и tool отказывал. Вторая проблема — предел Codex: вызов MCP tool-а
обрывается через 60 с, а tool ждёт человека 10 минут. Третья — Codex сам спрашивает о вызове tool-а без annotations, и
на одно предложение пришлось бы два вопроса.

- Требование: [Что происходит](../issues/04-session-codex-отдаёт-gate-в-canvas.md#что-происходит)

## 2. Драйвер Codex даёт asker resolver-у MCP

Code: `src/main/vendors/codex/session.ts:958-961` · key lines: 961

```ts
  // The servers' token goes to the process through its environment only (mcp.ts, MCP_TOKEN_ENV). profile_propose asks
  // on this Session's gate (worfy-profile-proposal ticket 04), as for Claude Code; a Product Session proposes nothing.
  const mcp =
    (await options.mcp?.({ cwd: opts.cwd, resume, unattended: opts.unattended, ...(opts.kind === 'product' ? {} : { profileChange: profileChangeAsker(opts) }) })) ?? null
```

- Что делает: каждая Session Codex, кроме Product Session, отдаёт resolver-у `profileChangeAsker(opts)` — тот же asker
  поверх gate Session-а, что у драйвера Claude. `unattended` asker читает при каждом предложении.
- Почему здесь: место названо в Ticket-е, «Где в коде» (`:958`), и в «Что делаем», п. 1; общий модуль asker-а Ticket
  03 завёл для Codex.
- Без него: в Session Codex некому принять предложение, tool отвечает отказом.
- Требование: [Что делаем, п. 1](../issues/04-session-codex-отдаёт-gate-в-canvas.md#что-делаем)
- Риски и пробелы test-ов: canvas Codex не получает kind Session-а, поэтому Product Session держит только эта проверка
  драйвера, без второй в `sessionCanvas`. Test «a Product Session» её ловит: mutant без проверки красный.

## 3. Resolver кладёт asker в запрос canvas

Code: `src/main/vendors/codex/mcp.ts:481-485` · key lines: 484

```ts
export function codexMcpSessions(deps: CodexMcpDeps): CodexMcpResolver {
  return async (request) => {
    const canvas = await orNull('canvas tools', request.cwd, () =>
      deps.canvas({ cwd: request.cwd, resume: request.resume, ...(request.profileChange === undefined ? {} : { profileChange: request.profileChange }) }),
    )
```

- Что делает: `CodexMcpDeps.canvas` теперь берёт `CanvasRequest` целиком, и asker доходит до
  `canvasBindingForSession`, а тот кладёт его в контекст tool-а.
- Почему здесь: Ticket, «Что делаем», п. 2; `canvas-server.ts` не меняется.
- Без него: драйвер даёт asker, но canvas его не видит.
- Требование: [Что делаем, п. 2](../issues/04-session-codex-отдаёт-gate-в-canvas.md#что-делаем)
- Риски и пробелы test-ов: `appCodexMcp` передаёт запрос в `canvasBindingForSession` как есть; приложение целиком
  (Electron) test не запускает.

## 4. Config thread-а: предел вызова и вызов без вопроса

Code: `src/main/vendors/codex/mcp.ts:374-377` · key lines: 375, 376

```ts
const CODEX_CANVAS_KEYS: Record<string, JsonValue> = {
  tool_timeout_sec: 11 * 60,
  tools: { profile_propose: { approval_mode: 'approve' } },
}
```

- Что делает: `mcp_servers.worfy-canvas` получает `tool_timeout_sec` 660 — Codex ждёт tool 11 минут вместо своих 60 с.
  `tools.profile_propose.approval_mode` `approve` — Codex не спрашивает о вызове `profile_propose`; другие tool-ы
  canvas и server целиком остаются с approvals Codex.
- Почему здесь: Ticket, «Что делаем», п. 3 (поднять предел в config-е Session-а) и п. 4 (вызов без отдельного запроса).
  Значение 60 с — справочник config-а Codex; что `approve` никогда не спрашивает — `mcp_tool_call.rs` Codex `0.166.0`.
- Без него: `profile_propose` и `autopilot_start` у Codex обрывались через минуту, а вызов `profile_propose` без
  annotations Codex спрашивал бы отдельно.
- Требование: [Что делаем, п. 3–4](../issues/04-session-codex-отдаёт-gate-в-canvas.md#что-делаем)
- Риски и пробелы test-ов: fake app-server ключи не читает. Что живой Codex `0.166.0` их принимает, проверено только по
  его исходникам (`mcp_types.rs`). Значение — число, а не ссылка на `PROFILE_PROPOSE_WAIT_MS`: test сверяет его с
  константой.

## 5. Ключи идут только к worfy-canvas

Code: `src/main/vendors/codex/mcp.ts:501-504` · key lines: 503

```ts
    // One key per server, not the whole `mcp_servers` table: the user's own servers stay as they are.
    for (const server of servers) {
      config[`mcp_servers.${server.name}`] = { url: grant.urls[server.name]!, bearer_token_env_var: MCP_TOKEN_ENV, ...(server.name === CANVAS_SERVER_NAME ? CODEX_CANVAS_KEYS : {}) }
    }
```

- Что делает: ключи из шага 4 получает только server `worfy-canvas`; `worfy-browser` и Integrations — по-прежнему URL
  и token.
- Почему здесь: здесь строится config каждого server-а thread-а; почему не трогаем остальные server-ы — not recorded,
  кроме требования «только `worfy-canvas`» в Ticket-е, п. 3.
- Без него: ключей нет нигде.
- Требование: [Что делаем, п. 3](../issues/04-session-codex-отдаёт-gate-в-canvas.md#что-делаем)
- Риски и пробелы test-ов: прежний test config-а пришлось узко дополнить: для `worfy-canvas` он ждёт два новых ключа.

## 6. Что сознательно не меняли

- `canvas-server.ts` и `profile-change.ts` — без правок: Ticket, «Что делаем», п. 2.
- Строка spec-а «Чего Codex может не хватить»: предел поднят, его значение и источник — в «Итог» Ticket-а.
- Ответ worfy на запрос Codex о вызове других tool-ов (`mcpServer/elicitation/request`) — по-прежнему ошибка.

## 7. Как проверено

- `node scripts/vitest-electron.mjs test/contract/codex-session-mcp.test.ts` — exit 1 до правки (5 красных), exit 0
  после (16 из 16).
- Mutant-ы: драйвер без проверки Product Session, без `tool_timeout_sec`, `default_tools_approval_mode` вместо ключа
  одного tool-а, ожидание tool-а 30 с — все красные.
- 27 test-файлов модулей, которые правка трогает, — exit 0; `pnpm typecheck` — exit 0; `pnpm lint` — exit 0.

## Проверить себя

1. Почему Product Session Codex не получает карточку, хотя `sessionCanvas` проверяет kind только для Claude?
   - Ответ: resolver Codex kind в canvas не передаёт; asker не даёт сам драйвер для kind `product`.
   - Строки: `src/main/vendors/codex/session.ts:961`
2. Что случилось бы с `profile_propose` у Codex без `tool_timeout_sec`, если владелец ответил через две минуты?
   - Ответ: Codex оборвал бы вызов через 60 с, и агент не узнал бы ответ, хотя карточка ещё ждала.
   - Строки: `src/main/vendors/codex/mcp.ts:375`
3. Почему `approve` стоит на одном tool-е, а не через `default_tools_approval_mode`?
   - Ответ: пропуск без вопроса нужен только вызову, который сам ничего не пишет; другие tool-ы canvas остаются с
     approvals Codex.
   - Строки: `src/main/vendors/codex/mcp.ts:376`
