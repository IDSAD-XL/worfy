# Code story — worfy-agent-activity 07: Разбивка контекста в событии `context`: части по токенам из того же ответа `getContextUsage`

Kind: pr · Epic: worfy-agent-activity · Ticket: 07 · PR: - · Language: ru

## 1. Что было не так

`contextUsageOf` брал из ответа `getContextUsage` пять чисел, а разбивку окна по частям отбрасывал, хотя SDK её
отдаёт. Context meter знал только процент, и Context Map (Ticket 08) было не из чего строить.

- Требование: [Что происходит](../issues/07-разбивка-контекста-в-событии-context.md#что-происходит)

## 2. Одно необязательное поле в схеме события

Code: `src/shared/agent/events.ts:64-77` · key lines: 67, 76

```ts
 * numbers of `/context` (worfy-polish ticket 23). `windowTokens` is the window the percentage is
 * measured against: the autocompact window, which on a 1M model may be smaller than the model's
 * own. `autoCompactThreshold`: the tokens at which Claude Code compacts; null when it does not say.
 * `breakdown`: what the window is made of, from the same answer; absent when the answer has none
 * and for Codex, whose adapter gets only the total (worfy-agent-activity ticket 07).
 */
export const contextUsageSchema = z.object({
  percentage: z.number(),
  totalTokens: z.number(),
  windowTokens: z.number(),
  autoCompactThreshold: z.number().nullable(),
  autoCompactEnabled: z.boolean(),
  breakdown: contextBreakdownSchema.optional(),
})
```

- Что делает: событие `context` несёт `breakdown` — части окна с токенами и элементами и свободное место. Поле
  необязательное: где разбивки нет, пять чисел приходят как раньше.
- Почему здесь: Ticket называет `contextUsageSchema` в «Где в коде» и требует «одно поле в схеме события». Почему
  поле необязательное, а не `null`: так Codex и все места, которые строят `ContextUsage` сами, не меняются — это выбор
  этого Ticket-а, записан в «Итог».
- Без него: renderer не получил бы разбивку, а разбор `agentEvent` отбросил бы незнакомый ключ.
- Требование: [Что строить](../issues/07-разбивка-контекста-в-событии-context.md#что-строить), пункты 1 и 3
- Риски и пробелы test-ов: схема не ограничивает длину списков; предел в пять элементов держит только разбор.

## 3. Разбивка из того же ответа: части по `kind` и имени, постоянный порядок

Code: `src/shared/vendors/claude/events.ts:583-617` · key lines: 588, 590, 594, 595, 615, 616

```ts
function contextBreakdownOf(answer: unknown): ContextBreakdown | undefined {
  const parsed = sdkContextBreakdown.safeParse(answer)
  if (!parsed.success) return undefined
  const m = parsed.data
  const parts: ContextPart[] = m.categories
    .filter((category) => category.kind === 'used')
    .map((category) => {
      const part = PART_OF_CATEGORY.get(category.name.trim().toLowerCase()) ?? 'other'
      return { part, name: category.name, tokens: category.tokens, items: itemsOf(part, m) }
    })
  // A stable sort: two parts Claude Code gives the same place keep its order.
  parts.sort((a, b) => CONTEXT_PARTS.indexOf(a.part) - CONTEXT_PARTS.indexOf(b.part))
  const free = m.categories.filter((category) => category.kind === 'free')
  return { parts, freeTokens: free.length === 0 ? null : free.reduce((sum, category) => sum + category.tokens, 0) }
}

/**
 * The context usage in a getContextUsage() answer (SDKControlGetContextUsageResponse); null when
 * the answer lacks the numbers. The window is `rawMaxTokens`, the one `percentage` is measured
 * against (the autocompact window), not `maxTokens`. The breakdown comes from the same answer.
 */
export function contextUsageOf(answer: unknown): ContextUsage | null {
  const parsed = sdkContextUsage.safeParse(answer)
  if (!parsed.success) return null
  const m = parsed.data
  const usage: ContextUsage = {
    percentage: m.percentage,
    totalTokens: m.totalTokens,
    windowTokens: m.rawMaxTokens,
    autoCompactThreshold: orNull(m.autoCompactThreshold),
    autoCompactEnabled: m.isAutoCompactEnabled,
  }
  const breakdown = contextBreakdownOf(answer)
  return breakdown === undefined ? usage : { ...usage, breakdown }
}
```

- Что делает: частью становится только строка `kind: 'used'`; строка `free` даёт `freeTokens`, запас autocompact и
  отложенные tool-ы частями не считаются. Какая это часть, решает имя категории (по `Map`, без учёта регистра),
  незнакомое имя — `other`. Части идут в порядке `CONTEXT_PARTS`, а не по размеру. Разбивка разбирается отдельно от
  пяти чисел: незнакомая форма теряет только разбивку.
- Почему здесь: Ticket называет `contextUsageOf` в «Где в коде» и требует данные «из того же вызова». Постоянный
  порядок нужен Ticket-у 08: цвет привязан к части, не к месту по размеру. Почему часть узнаётся по имени: `kind` у SDK
  говорит только «занято, свободно, запас, отложено», какая это часть — нет (`sdk.d.ts`, тип
  `SDKControlGetContextUsageResponse`).
- Без него: Context Map получил бы части в порядке SDK и запас autocompact как занятое место.
- Требование: [Что строить](../issues/07-разбивка-контекста-в-событии-context.md#что-строить), пункты 1, 2 и 4
- Риски и пробелы test-ов: имена категорий взяты из `/context` и прототипа; test-ы идут на fixture, а не на ответе
  настоящего Claude Code. Если Claude Code переименует часть, она станет `other` со своим именем — без ошибки, но без
  своего цвета.

## 4. MCP: server-ы по загруженным tool-ам

Code: `src/shared/vendors/claude/events.ts:551-563` · key lines: 559, 562, 563

```ts
    case 'system_tools':
      return largest((m.systemTools ?? []).map((tool) => leaf(tool.name, tool.tokens)))
    case 'memory_files':
      return largest((m.memoryFiles ?? []).map((file) => leaf(file.path, file.tokens)))
    case 'mcp_tools': {
      // A tool that is not loaded (deferred) is not in the window: its server counts only loaded ones.
      const servers = new Map<string, ContextItem[]>()
      for (const tool of m.mcpTools ?? []) {
        if (tool.isLoaded === false) continue
        servers.set(tool.serverName, [...(servers.get(tool.serverName) ?? []), leaf(tool.name, tool.tokens)])
      }
      return largest(
        [...servers].map(([name, tools]) => ({ name, tokens: tools.reduce((sum, tool) => sum + tool.tokens, 0), items: largest(tools) })),
```

- Что делает: элементы части MCP tools — server-ы с суммой токенов своих загруженных tool-ов, внутри до пяти
  tool-ов; у остальных частей элементы — свой список ответа, до пяти самых больших.
- Почему здесь: Ticket требует «MCP servers и tools». Почему tool с `isLoaded: false` не считается: отложенные
  tool-ы SDK выносит в отдельную строку `deferred`, вне окна (комментарий к `kind` в `sdk.d.ts`).
- Без него: server с отложенными tool-ами выглядел бы больше, чем он занимает в окне.
- Требование: [Что строить](../issues/07-разбивка-контекста-в-событии-context.md#что-строить), пункт 1
- Риски и пробелы test-ов: сумма элементов не обязана равняться токенам части — это оценки SDK; остаток сверх пяти
  элементов разбор не отдаёт.

## 5. Новое событие, только если что-то изменилось

Code: `src/shared/agent/events.ts:468-480` · key lines: 477, 478

```ts
/** Whether two context usages are the same numbers and the same breakdown; null is "no data". */
export function sameContextUsage(a: ContextUsage | null, b: ContextUsage | null): boolean {
  if (a === null || b === null) return a === b
  return (
    a.percentage === b.percentage &&
    a.totalTokens === b.totalTokens &&
    a.windowTokens === b.windowTokens &&
    a.autoCompactThreshold === b.autoCompactThreshold &&
    a.autoCompactEnabled === b.autoCompactEnabled &&
    // Both breakdowns come from contextUsageOf, which builds them in one fixed key order.
    JSON.stringify(a.breakdown) === JSON.stringify(b.breakdown)
  )
}
```

- Что делает: main шлёт `context` только когда он отличается от прошлого; теперь отличием считается и другая
  разбивка при тех же пяти числах.
- Почему здесь: функция лежит в файле из «Где в коде»; правило «шлётся только при отличии» —
  `src/main/agent/session.ts`, не менялось.
- Без него: Context Map мог бы показывать разбивку прошлого ответа.
- Требование: [Что строить](../issues/07-разбивка-контекста-в-событии-context.md#что-строить), пункт 1
- Риски и пробелы test-ов: сравнение через `JSON.stringify` зависит от порядка ключей; обе стороны строит
  `contextUsageOf`, поэтому порядок один.

## 6. Число вызовов не выросло

Code: `test/contract/agent-context-usage.test.ts:115-133` · key lines: 126, 129, 131

```ts
  it('the breakdown costs no extra ask: one summary ask per result and one per compaction (worfy-agent-activity ticket 07)', async () => {
    const { session, ofType, asks, releases, turn } = harness('context')
    await vi.waitFor(() => expect(session.state).toBe('idle'))
    await turn('one')
    await turn('two')
    await vi.waitFor(() => expect(ofType('context')).toHaveLength(2))
    expect(asks).toHaveLength(2)

    // The third turn compacts: one ask for the compaction, then one for its result.
    session.send('three')
    await vi.waitFor(() => expect(ofType('context')).toHaveLength(3))
    expect(asks).toHaveLength(3)
    releases.release('compacted')
    await vi.waitFor(() => expect(ofType('result')).toHaveLength(3))
    await vi.waitFor(() => expect(asks).toHaveLength(4))
    await new Promise((done) => setTimeout(done, 50))
    expect(asks).toEqual([{ detail: 'summary' }, { detail: 'summary' }, { detail: 'summary' }, { detail: 'summary' }])
    expect(ofType('context').every((event) => event.usage?.breakdown?.parts[0]?.part === 'messages')).toBe(true)
  })
```

- Что делает: на fake agent считает вызовы `getContextUsage`: один на каждый ответ и один на compaction, все с
  `detail: 'summary'`, и разбивка приходит в каждом событии.
- Почему здесь: файл назван в «Где в коде», проверка — пункт «Готово, когда».
- Без него: лишний вызов или переход на `detail: 'full'` (тот обращается к token-count API) прошёл бы незамеченным.
- Требование: [Готово, когда](../issues/07-разбивка-контекста-в-событии-context.md#готово-когда), пункт 2
- Риски и пробелы test-ов: test идёт на fake agent, а не на настоящем Claude Code.

## 7. Как проверено

- Новые test-ы до правки: 5 упали (3 unit в `claude-events.test.ts`, 2 contract), exit 1; после — 94 test-а трёх
  файлов, exit 0. Test на имя `constructor` до замены объекта на `Map` упал, exit 1; после — exit 0.
- Шесть mutant-ов, каждый поодиночке, все красные: без предела в пять элементов; с отложенными MCP tool-ами; без
  сортировки частей; `sameContextUsage` без разбивки; `buffer` и `deferred` как части; поле `breakdown` всегда.
- Все unit и contract test-ы затронутых модулей — 122 файла, 3924 test-а, exit 0.
- `pnpm lint`, `pnpm typecheck` — exit 0. Gate fast не запускался по брифу.

## Проверить себя

1. Почему часть узнаётся по имени категории, хотя SDK советует классифицировать по `kind`?
   - Ответ: `kind` различает только «занято, свободно, запас, отложено»; какая из семи частей, он не говорит. По `kind`
     отбираются занятые строки, по имени — часть.
   - Строки: `src/shared/vendors/claude/events.ts:588`, `src/shared/vendors/claude/events.ts:590`
2. Что получит renderer, если Claude Code пришлёт разбивку в незнакомой форме?
   - Ответ: пять прежних чисел без поля `breakdown`: разбивка разбирается отдельно, и её ошибка не трогает числа.
   - Строки: `src/shared/vendors/claude/events.ts:585`, `src/shared/vendors/claude/events.ts:616`
3. Почему порядок частей не по размеру?
   - Ответ: Ticket 08 привязывает цвет к части; порядок `CONTEXT_PARTS` постоянный, чтобы цвет и место части не
     прыгали между ответами.
   - Строки: `src/shared/vendors/claude/events.ts:594`
