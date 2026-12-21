# Code story — mutation-2026-12-13-r14 09: запрос разрешения на вызов главного потока не попадает на строку Subagent-а

Kind: pr · Epic: mutation-2026-12-13-r14 · Ticket: 09 · PR: - · Language: ru

## 1. Что было не так

`agentStatusLines` (`src/renderer/session/agent-status.ts`) строит строки статуса Session: одну для главного потока и
по одной на каждый работающий Subagent. Каждому Subagent-у достаются только те ожидающие запросы разрешения, чей вызов
принадлежит его потоку. Mutation testing нашёл выживший mutant S25-M1: из отбора убрано `&& calls.has(each.toolUseId)`.
С ним запрос разрешения на вызов главного потока, сделанный пока работает Subagent, пишет «Waiting for your permission»
на строке Subagent-а, а главная строка остаётся про вызов. Test-ы оставались зелёными: был только случай запроса от
вызова самого Subagent-а.

- Требование: [Что происходит](../issues/09-запрос-разрешения-главного-потока-не-попадает-на-строку-subagent-а.md#что-происходит)

## 2. Отбор ожиданий потока, который охраняет test

Code: `src/renderer/session/agent-status.ts:425-437` · key lines: 427, 428, 434

```ts
  for (const [id, thread] of runningThreads(status, steps)) {
    const calls = callsOf(thread)
    const waiting = status.waiting.filter((each) => each.toolUseId !== null && calls.has(each.toolUseId))
    waiting.forEach((each) => claimed.add(each.requestId))
    const shown = threadLine(thread, waiting.at(-1))
    if (shown !== null) subagents.set(id, shown)
  }
  const main = threadLine(
    status.main,
    status.waiting.filter((each) => !claimed.has(each.requestId)).at(-1),
  )
  return { main, subagents }
}
```

- Что делает: строка 427 оставляет потоку Subagent-а только запросы на его собственные вызовы; строка 428 помечает их
  забранными, и строка 434 не показывает забранные на главной строке. Код не менялся: новый test на нём зелёный.
- Почему здесь: Ticket называет отбор (`:427`) и `claimed` (`:428`) в разделе «Где в коде».
- Без него: любой запрос с `toolUseId` уходит первому работающему Subagent-у, и человек ищет, кто ждёт ответа, не там.
- Требование: [Что происходит](../issues/09-запрос-разрешения-главного-потока-не-попадает-на-строку-subagent-а.md#что-происходит)
- Риски и пробелы test-ов: запрос без `toolUseId` (`null`) при работающем Subagent-е новый test не проверяет; Ticket
  этого не просит.

## 3. Новый test: запрос главного потока при работающем Subagent-е

Code: `test/unit/agent-status.test.tsx:199-203` · key lines: 200, 201, 202

```tsx
  it('a permission request of a main-thread call made while a Subagent runs shows on the main line, not the Subagent’s', () => {
    const events = [prompt(), task, call('b1', 'Bash', { command: 'ls' }, AT + 1200), permission('r1', 'b1', AT + 1600)]
    expect(main(events)).toEqual({ key: 'wait:r1', text: 'Waiting for your permission', since: AT + 1600 })
    expect(sub(events, 'task')?.text).not.toBe('Waiting for your permission')
  })
```

- Что делает: Subagent `task` запущен, затем главный поток (без `parentToolUseId`) вызывает Bash `b1` и просит
  разрешения `r1`. Главная строка должна быть «Waiting for your permission» с момента запроса, строка Subagent-а — нет.
- Почему здесь: Ticket просит test в блоке «the lines of Subagents, by parentToolUseId», рядом с зеркальным случаем
  запроса от вызова Subagent-а.
- Без него: mutant S25-M1 проходит незамеченным.
- Требование: [Готово, когда, п. 1](../issues/09-запрос-разрешения-главного-потока-не-попадает-на-строку-subagent-а.md#готово-когда)
- Риски и пробелы test-ов: test проверяет функцию строк, а не отрисовку строки в окне Session; отрисовку держат
  `test/unit/session-status-line.test.tsx` и `test/unit/subagent-steps.test.tsx`.

## 4. Как проверено

- Без mutant-а: `node scripts/vitest-electron.mjs test/unit/agent-status.test.tsx` — exit 0, 59 passed.
- Mutant S25-M1 «`each.toolUseId !== null && calls.has(each.toolUseId)` → `each.toolUseId !== null`»: та же команда —
  exit 1, красный только новый test (главная строка `tool:b1` вместо `wait:r1`).
- Mutant «отбор потока → `each !== null`» (все запросы потоку Subagent-а): exit 1, красный только новый test.
- Mutant «главная строка без фильтра `claimed`»: новый test зелёный (он не про это), красные два существующих test-а.
- Три файла Ticket-а вместе (`agent-status`, `subagent-steps`, `session-status-line`) — exit 0, 79 passed.
- `pnpm typecheck` — exit 0; `pnpm lint` — exit 0.

## Проверить себя

1. Почему с mutant-ом S25-M1 главная строка показывает вызов, а не ожидание?
   Ответ: без `calls.has` запрос `r1` достаётся потоку Subagent-а и попадает в `claimed`, а главная строка берёт только
   незабранные запросы и остаётся про вызов `b1`.
   Строки: `src/renderer/session/agent-status.ts:427-434`
2. Что в событиях test-а делает вызов `b1` вызовом главного потока?
   Ответ: у него нет `parentToolUseId` (helper `call` ставит `null` по умолчанию), поэтому он не входит в вызовы потока
   Subagent-а `task`.
   Строки: `test/unit/agent-status.test.tsx:200-200`
