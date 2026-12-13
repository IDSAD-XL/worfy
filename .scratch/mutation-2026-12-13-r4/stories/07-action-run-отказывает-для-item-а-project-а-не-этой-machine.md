# Code story — mutation-2026-12-13-r4 07: action_run отказывает для item-а Project-а не этой Machine

Kind: pr · Epic: mutation-2026-12-13-r4 · Ticket: 07 · PR: - · Language: ru

## 1. Что было не так

Инструмент Assistant-а `action_run` выполняет действие из закрытого списка над item-ом, который Assistant показал.
Перед действием он проверяет, что Project item-а есть на этой Machine: Project-ы Linked machine только для чтения.
Mutation testing показал: если убрать строку этой проверки, все test-ы остаются зелёными — в test-ах блока
`worfy-app: actions` Project каждого item-а есть на этой Machine. С таким кодом Assistant будит Orchestrator,
продолжает Session или открывает Start Autopilot для Project-а, которого на этой Machine нет.

- Требование: [Что происходит](../issues/07-action-run-отказывает-для-item-а-project-а-не-этой-machine.md#что-происходит)

## 2. Проверка Project-а, которую охраняет test

Code: `src/main/mcp/app-server.ts:738-746` · key lines: 740

```ts
      const item = shown.item
      if (item.projectId === null && args.action !== 'wake-orchestrator' && args.action !== 'continue-session') throw new ToolError(`${args.action} needs an item of a Project. Nothing was done.`)
      if (item.projectId !== null) ownProject(item.projectId, `${args.action} is done only in a Project of this Machine`)
      if (args.action === 'wake-orchestrator' || args.action === 'continue-session') {
        // main checks again, sends its own text and writes the journal line itself.
        const result = await deps.closedList.act({ action: args.action, itemId: item.id, by: 'assistant' })
        if (!result.ok) throw new ToolError(`main refused ${args.action} (${result.reason}). Nothing was sent.`)
        return { action: args.action, item: args.item, done: result.line.text ?? args.action }
      }
```

- Что делает: для item-а с Project-ом зовёт `ownProject`, который бросает `ToolError`, если Project-а нет в
  `deps.projects()`; до `closedList.act` дело не доходит. Код не менялся: новый test на нём зелёный.
- Почему здесь: Ticket называет строку `:740` как место выжившего mutant-а; правило «Project-ы Linked machine только
  для чтения» записано в тексте ошибки `ownProject`.
- Без него: Assistant действует над item-ом Project-а другой Machine — main получает `closedList.act` для Project-а,
  которого здесь нет.
- Требование: [Что происходит](../issues/07-action-run-отказывает-для-item-а-project-а-не-этой-machine.md#что-происходит)
- Риски и пробелы test-ов: test проходит путь `wake-orchestrator`; путь `act(...)` для `autopilot-start` с чужим
  Project-ом отдельно не проверен — он идёт после той же строки.

## 3. Test: сервер без Project-ов этой Machine

Code: `test/contract/worfy-app-tools.test.ts:701-710` · key lines: 705, 707, 709

```ts
  it('refuses an action on an item of a Project this Machine does not have: main is never asked', async () => {
    const { itemOf, duties, closedList, rpcWith } = await world()
    duties.configure('work-stalled', { modes: { 'wake-orchestrator': 'self' } })
    // The same item, but the Project it is of is not among this Machine's Projects.
    const rpc = await rpcWith({ projects: () => [] })
    const answer = await rpc.call('action_run', { item: itemOf('session'), action: 'wake-orchestrator' })
    expect(answer.isError).toBe(true)
    expect(textOf(answer)).toContain('is done only in a Project of this Machine')
    expect(closedList.act).not.toHaveBeenCalled()
  })
```

- Что делает: режим `self` разрешает `wake-orchestrator` без вопроса, так что единственное, что может остановить
  действие, — проверка Project-а. Сервер собран через `rpcWith` с пустым `projects`: item Session тот же, но его
  Project-а на этой Machine нет. Test требует ошибку с текстом проверки и ни одного вызова `closedList.act`.
- Почему здесь: Ticket просит test в блоке `worfy-app: actions` именно с `world()`, режимом `self` и
  `rpcWith({ projects: () => [] })`.
- Без него: mutant «убрать строку `:740`» выживает — `action_run` отвечает успехом, и `closedList.act` вызван.
- Требование: [Готово, когда](../issues/07-action-run-отказывает-для-item-а-project-а-не-этой-machine.md#готово-когда)
- Риски и пробелы test-ов: `rpcWith` меняет только `deps.projects`; duties и attention core по-прежнему знают
  Project — это и нужно, чтобы item был показан.

## 4. Как проверено

- Mutant «строка `:740` удалена»: `node scripts/vitest-electron.mjs test/contract/worfy-app-tools.test.ts` — exit 1,
  красный только новый test (`isError` — `undefined`).
- Mutant «`item.projectId !== null` → `item.projectId === null`» на той же строке: та же команда — exit 1, красный
  только новый test.
- Без mutant-а: та же команда — exit 0, 61 из 61; `pnpm typecheck` — exit 0; `pnpm lint` — exit 0.

## Проверить себя

1. Почему test ставит режим `self`, а не оставляет режим по умолчанию?
   Ответ: в режиме `ask` `action_run` отказывает раньше проверки Project-а, и test был бы зелёным и с mutant-ом.
   Строки: `test/contract/worfy-app-tools.test.ts:703`
2. Что доказывает последняя проверка test-а сверх `isError`?
   Ответ: что main не получил запрос: отказ случился до `closedList.act`, а не после ответа main.
   Строки: `test/contract/worfy-app-tools.test.ts:709`
