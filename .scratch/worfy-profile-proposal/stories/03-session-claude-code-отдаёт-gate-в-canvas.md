# Code story — worfy-profile-proposal 03: Session Claude Code задаёт вопрос `profile_propose` на своём PermissionGate

Kind: pr · Epic: worfy-profile-proposal · Ticket: 03 · PR: - · Language: ru

## 1. Что было не так

После Ticket-а 02 tool `profile_propose` ждёт в контексте canvas asker, но драйвер Claude Code его не давал: tool
только отказывал. Кроме того, вне Bypass permissions Claude Code спрашивает перед любым tool-ом, и предложение дало бы
две карточки. Ревью #3112 нашло третье: обёртка `tool()` Agent SDK теряла сигнал отмены вызова, так что отмена агентом
не закрывала карточку у Claude Code.

- Требование: [Что происходит](../issues/03-session-claude-code-отдаёт-gate-в-canvas.md#что-происходит)

## 2. Asker поверх gate Session-а

Code: `src/main/agent/profile-change.ts:37-55` · key lines: 39, 41, 49, 52, 53

```ts
export function profileChangeAsker(opts: Pick<SessionStart, 'permissions' | 'unattended'>): ProfileChangeAsker {
  return async (proposal, signal) => {
    if (opts.unattended) return 'unattended'
    const picked = await opts.permissions.ask({
      subject: PROFILE_CHANGE_SUBJECT,
      toolName: PROFILE_CHANGE_TOOL,
      toolUseId: null,
      input: { field: proposal.field, current: proposal.current, proposed: proposal.proposed, reason: proposal.reason },
      title: profileChangeTitle(proposal),
      description: proposal.reason,
      blockedPath: null,
      suggestions: [],
      options: PROFILE_CHANGE_OPTIONS.map((option) => ({ ...option })),
      signal,
    })
    if (picked === null) return 'cancelled'
    return picked === PROFILE_CHANGE_OPTION_IDS.accept ? 'accept' : 'decline'
  }
}
```

- Что делает: кладёт предложение на gate Session-а как запрос permission. Subject — `worfy:profile-change`, имени
  такого tool-а нет. Ответов два: Accept (`allow`) и Decline (`deny`). `unattended` читается при каждом вызове.
- Почему здесь: файл и сигнатура названы в Ticket-е, «Что делаем», п. 1; модуль общий, его возьмёт Codex в Ticket-е 04.
- Без него: в Session-е некому принять предложение, tool отвечает отказом.
- Требование: [Что делаем, п. 1 и 5](../issues/03-session-claude-code-отдаёт-gate-в-canvas.md#что-делаем)
- Риски и пробелы test-ов: gate запоминает только ответы `allow_always`, и Always allow вызова tool-а не отвечает за
  карточку, потому что subject другой. Test «an Always allow of the tool call…» это держит.

## 3. Драйвер даёт asker, query передаёт его в canvas

Code: `src/main/vendors/claude/session.ts:734-736` · key lines: 736

```ts
      ...(opts.kind === 'product' ? { askProductWrite: claudeProductWriteAsker(opts) } : {}),
      // profile_propose asks on this Session's gate (worfy-profile-proposal ticket 03); a Product Session proposes nothing.
      ...(opts.kind === 'product' ? {} : { profileChange: profileChangeAsker(opts) }),
```

- Что делает: каждая Session, кроме Product Session, получает `QueryRequest.profileChange`. `canvasOrNull` в
  `src/main/vendors/claude/query.ts` передаёт его в `CanvasRequest`, а `canvasForSession` — в контекст tool-а.
- Почему здесь: Ticket, «Что делаем», п. 2 и 3; рядом с `askProductWrite`, как назван образец.
- Без него: asker есть, но до canvas не доходит.
- Требование: [Что делаем, п. 2–3](../issues/03-session-claude-code-отдаёт-gate-в-canvas.md#что-делаем)
- Риски и пробелы test-ов: Product Session отказывает дважды: драйвер не даёт asker, а canvas не берёт его для kind
  `product`. Test на Product Session не отличит, какой из двух сработал.

## 4. Вызов tool-а без своей карточки

Code: `src/main/vendors/claude/session.ts:277-284` · key lines: 281

```ts
function liveCanUseTool(opts: SessionStart, folders: ToolUseFolders | undefined): CanUseToolHandler {
  const unattended = unattendedCanUseTool(opts.refused, opts.approval, folders, createParker(opts.permissions))
  const attended = claudeCanUseTool(opts.permissions)
  return (toolName, input, options) => {
    if (toolName === PROFILE_PROPOSE_CALL) return Promise.resolve({ behavior: 'allow', updatedInput: input })
    return (opts.unattended ? unattended : attended)(toolName, input, options)
  }
}
```

- Что делает: `mcp__worfy-canvas__profile_propose` проходит canUseTool сразу, в Session с человеком и без него.
- Почему здесь: место названо в Ticket-е, «Что делаем», п. 4. В unattended Session вызов тоже проходит, чтобы агент
  Autopilot прочитал отказ tool-а с советом записать предложение в отчёт (spec, история 6), а не общий отказ permission.
- Без него: в режиме default на одно предложение две карточки: сначала на вызов, потом на предложение.
- Требование: [Решено при нарезке](../spec.md#решено-при-нарезке)
- Риски и пробелы test-ов: имя собирается `mcpToolName`; если Claude Code сменит правило имён MCP tool-ов, пропуск
  перестанет срабатывать, и вернётся лишняя карточка. Test с fake agent проверяет имя, которое задаёт сам test.

## 5. Сигнал отмены доходит до tool-а

Code: `src/main/vendors/claude/mcp.ts:285-289` · key lines: 287, 288

```ts
/** The agent's cancel of a call out of the `extra` the Agent SDK's tool() hands a handler, which it types as unknown. */
function callExtra(extra: unknown): McpCallExtra {
  const signal = typeof extra === 'object' && extra !== null ? (extra as { signal?: unknown }).signal : undefined
  return signal instanceof AbortSignal ? { signal } : {}
}
```

- Что делает: достаёт `signal` из `extra` обработчика `tool()` (строка 305) и передаёт его tool-ам worfy. Для
  `profile_propose` отмена вызова агентом закрывает карточку.
- Почему здесь: находка ревью #3112, бриф Ticket-а называет `mcp.ts:298`. Путь Codex по HTTP уже передавал сигнал.
- Без него: отменённый вызов оставлял карточку открытой до 10 минут.
- Требование: [Что делаем, п. 1](../issues/03-session-claude-code-отдаёт-gate-в-canvas.md#что-делаем)
- Риски и пробелы test-ов: Agent SDK типизирует `extra` как `unknown`; если он перестанет класть туда `signal`,
  отмена снова не дойдёт. Test «the agent cancels the call» идёт через настоящий `createSdkMcpServer` и это поймает.

## 6. Что сознательно не меняли

- Codex не получает asker: это Ticket 04. Страница `docs/features/cards.md` говорит, что Codex пока отказывает.
- Вид карточки — прежняя `PermissionCard` с `input` как JSON; свой вид — Ticket 05.
- Вне «Где в коде», по брифу: `src/main/vendors/claude/mcp.ts` (сигнал) и страницы `docs/features/cards.md`,
  `docs/features/sessions.md`.

## 7. Как проверено

- `node scripts/vitest-electron.mjs test/contract/profile-propose-session.test.ts` — exit 1 до правки (7 из 9), exit 0
  после.
- Mutant-ы: без передачи сигнала, без пропуска вызова в `liveCanUseTool`, asker без проверки `unattended` — все красные.
- Раунд 2 (ревью #3127): unattended Session проходит через canUseTool (скрипт fake agent с `bypassImmune`), а другой
  tool canvas (`create_card`) в режиме default по-прежнему спрашивает. Mutant-ы `toolName === PROFILE_PROPOSE_CALL &&
  !opts.unattended`, `toolName.startsWith('mcp__worfy-canvas__')` и asker со своим сигналом вместо сигнала handler-а —
  все красные. После отмены вызова поздний Accept ничего не пишет.
- 56 test-файлов модулей, которые правка трогает, — exit 0; `pnpm typecheck` — exit 0; `pnpm lint` — exit 0.

## Проверить себя

1. Почему «Always allow» на вызов `mcp__worfy-canvas__profile_propose` не принимает предложение само?
   - Ответ: gate отвечает сам только по subject с ответом `allow_always`; у предложения свой subject и нет такого
     ответа.
   - Строки: `src/main/agent/profile-change.ts:41`, `src/main/agent/profile-change.ts:49`
2. Почему в unattended Session вызов `profile_propose` пропускается canUseTool, хотя принять его некому?
   - Ответ: asker сразу отвечает `unattended`, и агент читает отказ tool-а с советом записать предложение в отчёт.
   - Строки: `src/main/vendors/claude/session.ts:281`, `src/main/agent/profile-change.ts:39`
