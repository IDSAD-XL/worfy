# Code story — mutation-2026-12-13-r10 02: Отказ guard-а стоит; выключенная Integration Session не даётся

Kind: pr · Epic: mutation-2026-12-13-r10 · Ticket: 02 · PR: - · Language: ru

## 1. Что было не так

`sessionOptions` собирает настройки Session Claude Code. Две его проверки не держал ни один test. Первая: из
нескольких guard-ов PreToolUse hook-а первый отказ стоит, и следующие не спрашиваются. Вторая: Integration,
выключенная для этой Session (`mcpOff`), не попадает в `mcpServers`. Mutant S12-H1 (отказ на `:665` убран) и mutant
S12-M2 (условие на `:1019` убрано) оставались зелёными.

- Требование: [Что происходит](../issues/02-отказ-guard-а-стоит-выключенная-integration-не-даётся-session.md#что-происходит)

## 2. Первый отказ стоит

Code: `src/main/vendors/claude/options.ts:659-669` · key lines: 665

```ts
function eachGuard(guards: readonly ToolUseGuard[]): ToolUseGuard | undefined {
  if (guards.length <= 1) return guards[0]
  return async (tool, input, cwd, call) => {
    let decision: ProductToolDecision = { allow: true }
    for (const guard of guards) {
      decision = await guard(tool, input, cwd, call)
      if (!decision.allow) return decision
    }
    return decision
  }
}
```

- Что делает: зовёт guard-ы по очереди и возвращает первый отказ; без отказов — ответ последнего.
- Почему здесь: Ticket называет `eachGuard` и строку `:665`; порядок guard-ов (memory guard первым, push guard
  последним) задан на `:963`–`:968`.
- Без него: решает ответ последнего guard-а. У запуска по расписанию push guard разрешает запись в Claude memory,
  в которой memory guard отказал, и запись проходит без человека.
- Требование: [Что происходит](../issues/02-отказ-guard-а-стоит-выключенная-integration-не-даётся-session.md#что-происходит)
- Риски и пробелы test-ов: строка не менялась, PR её только проверяет; сочетание Product guard-а с push guard-ом
  отдельно не проверено.

## 3. Выключенная Integration не даётся

Code: `src/main/vendors/claude/options.ts:1018-1020` · key lines: 1019

```ts
  for (const integration of input.integrations ?? []) {
    if (!off.includes(integration.name)) servers[integration.name] = sdkServerConfig(integration.server)
  }
```

- Что делает: передаёт SDK server каждой Integration Project-а, кроме выключенных для этой Session.
- Почему здесь: комментарий над циклом говорит, что policy tier SDK server не режет; эта проверка единственная.
- Без него: выключенная Integration (например, Slack) всё равно доступна агенту.
- Требование: [Что происходит](../issues/02-отказ-guard-а-стоит-выключенная-integration-не-даётся-session.md#что-происходит)
- Риски и пробелы test-ов: строка не менялась; сочетание с `mcpAllowlist` в новом test-е не проверено.

## 4. Test-ы обоих правил

Code: `test/unit/agent-options.test.ts:913-932` · key lines: 917, 918, 923, 924, 929, 930

```ts
describe('the guards and Integrations of a Session', () => {
  it('a refusal of the memory guard stands: the push guard after it is not asked and cannot allow the write', async () => {
    let pushAsked = 0
    const options = sessionOptions(input({
      memoryGuard: { folders: ['/m'], home: null, attended: () => false },
      pushGuard: async () => (pushAsked++, { allow: true }),
    }))
    const hook = options.hooks?.PreToolUse?.[0]?.hooks[0]
    expect(hook).toBeDefined()
    const answer = (await hook?.({ hook_event_name: 'PreToolUse', session_id: 's', transcript_path: '', cwd: '/w', tool_name: 'Write', tool_input: { file_path: '/m/x.md', content: '' }, tool_use_id: 't' } as never, 't', { signal: new AbortController().signal })) as { hookSpecificOutput?: { permissionDecision?: string } }
    expect(answer.hookSpecificOutput?.permissionDecision).toBe('deny')
    expect(pushAsked).toBe(0)
  })

  it('leaves out an Integration turned off for this Session, and passes it when it is on', () => {
    const server = { type: 'sdk', name: 'slack' } as unknown as CanvasAttachment['server']
    expect(sessionOptions(input({ integrations: [{ name: 'slack', server }], mcpOff: ['slack'] })).mcpServers?.slack).toBeUndefined()
    expect(sessionOptions(input({ integrations: [{ name: 'slack', server }] })).mcpServers?.slack).toEqual(server)
  })
})
```

- Что делает: первый test собирает Session с memory guard-ом без человека и push guard-ом, который всё разрешает, и
  зовёт PreToolUse hook на запись в папку memory: ответ `deny`, push guard не вызван. Второй test сравнивает
  `mcpServers` с `mcpOff` и без него.
- Почему здесь: Ticket называет этот файл, хелпер `input` и способ вызова hook-а из блока Product Session.
- Без него: оба mutant-а остаются зелёными.
- Требование: [Готово, когда](../issues/02-отказ-guard-а-стоит-выключенная-integration-не-даётся-session.md#готово-когда)
- Риски и пробелы test-ов: memory guard здесь настоящий, с платформой `darwin`; его правила для Windows держат
  test-ы самого guard-а.

## 5. Как проверено

- `node scripts/vitest-electron.mjs test/unit/agent-options.test.ts` — exit 0 без mutant-а (95 test-ов).
- Mutant «`if (!decision.allow) return decision` удалена» (`options.ts:665`) — exit 1, красный test S12-H1.
- Mutant «условие `!off.includes(integration.name)` убрано» (`options.ts:1019`) — exit 1, красный test S12-M2.
- `pnpm typecheck` — exit 0; `pnpm lint` — exit 0.

## Проверить себя

1. Зачем test считает вызовы push guard-а, если уже проверяет ответ `deny`?
   Ответ: `deny` показывает, что отказ дошёл до hook-а; ноль вызовов показывает, что после отказа следующие guard-ы
   не спрашиваются, как обещает `eachGuard`.
   Строки: `test/unit/agent-options.test.ts:924`
2. Зачем второй test зовёт `sessionOptions` ещё раз без `mcpOff`?
   Ответ: без этого `undefined` в первом вызове мог бы значить, что Integration вообще не доходит до `mcpServers`;
   второй вызов показывает, что не пускает именно `mcpOff`.
   Строки: `test/unit/agent-options.test.ts:929-930`
