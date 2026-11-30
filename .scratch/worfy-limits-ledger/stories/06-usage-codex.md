# Code story — worfy-limits-ledger 06: Usage Codex

Kind: pr · Epic: worfy-limits-ledger · Ticket: 06 · PR: - · Language: ru

## 1. Что было не так

Codex вживую шлёт счётчики каждого запроса к модели (`thread/tokenUsage/updated`), но worfy делал из них только
событие `context`; история Codex отдавала список и транскрипт без token-ов. Учёт Limits не видел Codex вовсе.

- Требование: [Что происходит](../issues/06-usage-codex.md#что-происходит)

## 2. Запрос модели становится записью UsageRecord

Code: `src/main/vendors/codex/items.ts:310-331` · key lines: 311, 314, 319, 323

```ts
  private usage(params: ThreadTokenUsageUpdatedNotification, subagent: string | null, model: string): void {
    if (this.context.onUsage === undefined || !this.startedTurns.has(params.turnId)) return
    const { last, total } = params.tokenUsage
    const write = last.cacheWriteInputTokens ?? 0
    if (last.inputTokens + last.cachedInputTokens + write + last.outputTokens === 0) return
    this.context.onUsage({
      vendor: 'codex',
      session: this.context.threadId(),
      subagent,
      id: `${params.threadId}:${String(total.totalTokens)}`,
      ts: Date.now(),
      model,
      fast: false,
      input: Math.max(0, last.inputTokens - last.cachedInputTokens - write),
      output: last.outputTokens,
      cacheRead: last.cachedInputTokens,
      write5m: write,
      write1h: 0,
      compacted: false,
      limitsRefused: false,
    })
  }
```

- Что делает: из счётчиков последнего запроса (`last`) строит запись Vendor-а `codex` и отдаёт её `onUsage`
  контекста; `input` — часть prompt-а, которую не дал и не записал cache; id — thread и его нарастающий итог.
  Usage без счётчиков (сжатие контекста) записи не даёт.
- Почему здесь: Ticket называет `items.ts` для `thread/tokenUsage/updated`. Вычитание обосновано записями живого
  Codex: в каждой `totalTokens` = `inputTokens` + `outputTokens`, то есть `inputTokens` уже содержит cache. Пропуск
  нулевых — находка раунда 1 ревью: сжатие (`test/fixtures/codex-messages/compact.jsonl:5`) шлёт итог без счётчиков.
- Без него: Ticket 07 (service учёта) не получил бы ни одного ответа Codex; сжатие давало бы пустую запись с id
  прошлого запроса.
- Требование: [Что строить](../issues/06-usage-codex.md#что-строить)
- Риски и пробелы test-ов: что `cacheWriteInputTokens` тоже входит в `inputTokens`, живые записи не доказывают — в
  них запись cache всегда 0; при ином смысле `input` занижен на размер записи. `ts` — время прихода уведомления, а не
  время ответа у Codex.

## 3. Повтор после resume и ходы Subagent-ов

Code: `src/main/vendors/codex/items.ts:253-269` · key lines: 254, 255, 258, 265, 268

```ts
  follow(notification: ServerNotification): void {
    if (notification.method === 'turn/started') this.startedTurns.add(notification.params.turn.id)
    if (notification.method === 'item/started' || notification.method === 'item/completed') this.rememberModel(notification.params.item)
    if (notification.method === 'thread/tokenUsage/updated') {
      const thread = notification.params.threadId
      this.usage(notification.params, thread, this.subagentModels.get(thread)?.model ?? this.context.model())
    }
    if (notification.method === 'item/started' && toolUse(notification.params.item) !== null) this.started.set(notification.params.item.id, notification.params.item)
    if (notification.method === 'item/completed') this.started.delete(notification.params.item.id)
  }

  take(notification: ServerNotification): AgentEvent[] {
    if (notification.method === 'item/started' || notification.method === 'item/completed') this.rememberModel(notification.params.item)
    switch (notification.method) {
      case 'turn/started':
        this.startedTurns.add(notification.params.turn.id)
        return [this.init()]
```

- Что делает: запоминает ходы, начатые при открытом worfy, — и своего thread-а, и Subagent-ов; запись даёт только
  usage такого хода. Usage чужого thread-а идёт как запись Subagent-а с моделью, которую запомнил `rememberModel`,
  иначе с моделью родителя.
- Почему здесь: сразу после `thread/resume` Codex заново шлёт usage прошлого хода (`test/fixtures/codex-messages/resume.jsonl:10`),
  у которого нет `turn/started`; во всех остальных живых записях usage приходит внутри начатого хода.
- Без него: каждое открытие Session Codex заново считало бы последний ответ прошлого запуска.
- Требование: [Что строить](../issues/06-usage-codex.md#что-строить)
- Риски и пробелы test-ов: Subagent-ы через `follow()` — решение вне списка Ticket-а: иначе их token-ы терялись бы.
  `startedTurns` растёт всё время жизни `CodexItems` — по одному id на ход.

## 4. Модель Subagent-а

Code: `src/main/vendors/codex/items.ts:338-345` · key lines: 339, 340, 343, 344

```ts
  private rememberModel(item: ThreadItem): void {
    if (item.type === 'subAgentActivity' && typeof item.model === 'string' && item.model !== '') {
      this.subagentModels.set(item.agentThreadId, { model: item.model, resolved: true })
      return
    }
    if (item.type !== 'collabAgentToolCall' || item.tool !== 'spawnAgent' || typeof item.model !== 'string' || item.model === '') return
    for (const thread of item.receiverThreadIds) if (this.subagentModels.get(thread)?.resolved !== true) this.subagentModels.set(thread, { model: item.model, resolved: false })
  }
```

- Что делает: запоминает модель Subagent-а по его thread-у: решённую в `subAgentActivity` — всегда, запрошенную в
  `spawnAgent` — только пока решённой нет.
- Почему здесь: находка раунда 1 ревью: уведомления самого Subagent-а модель не называют, а item `subAgentActivity`
  в потоке родителя называет (`test/fixtures/codex-messages/subagent.jsonl:48`, `gpt-6.1-sol`).
- Без него: все ответы Subagent-ов Codex попадали бы в разбивке по модели в неизвестную модель.
- Требование: [Что строить](../issues/06-usage-codex.md#что-строить)
- Риски и пробелы test-ов: вызов `spawnAgent` с моделью в живых записях не встречается — путь проверен unit test-ом
  на собранных вручную уведомлениях.

## 5. История: суммы thread-а по модели

Code: `src/main/vendors/codex/history.ts:212-228` · key lines: 216, 217, 218, 220, 223, 224

```ts
export function codexHistoryUsage(usage: ThreadUsage): HistoryUsage {
  const total: HistoryTokens = { input: 0, output: 0, cacheRead: 0 }
  const models = new Map<string | null, HistoryUsage['models'][number]>()
  for (const group of usage.groups) {
    const prompt = countOf(group.inputTokens)
    const cacheRead = countOf(group.cachedInputTokens)
    const counts: HistoryTokens = { input: prompt === null || cacheRead === null ? null : Math.max(0, prompt - cacheRead), output: countOf(group.outputTokens), cacheRead }
    const model = typeof group.model === 'string' && group.model !== '' ? group.model : null
    const sums = models.get(model) ?? { model, input: 0, output: 0, cacheRead: 0 }
    models.set(model, sums)
    for (const key of TOKEN_KEYS) {
      sums[key] = sum(sums[key], counts[key])
      total[key] = sum(total[key], counts[key])
    }
  }
  return { total, models: [...models.values()] }
}
```

- Что делает: складывает группы ответа `account/usage/read` (модель × усилие × скорость) по модели и по thread-у;
  `null` в группе делает `null` каждую сумму, в которую входит; кредиты не читаются.
- Почему здесь: Ticket называет `usage(id)` у `HistoryPart` Codex и требует «unknown» вместо нуля для `null`; у `Turn`
  счётчиков нет, поэтому история — только суммы thread-а (spec, «Codex»).
- Без него: прошлые Session Codex в учёте были бы без token-ов.
- Требование: [Что строить](../issues/06-usage-codex.md#что-строить)
- Риски и пробелы test-ов: смысл `inputTokens` группы (с cache или без) взят по аналогии с живыми счётчиками; живого
  ответа `account/usage/read` нет — fake играет его по схеме Codex 0.166.0.

## 6. Запрос account/usage/read

Code: `src/main/vendors/codex/history.ts:269-273` · key lines: 270, 271, 272

```ts
    async usage(id) {
      if (!existsSync(codexHome())) throw new Error(`Codex has no thread ${id}: it has no home folder`)
      const answer = await withCodex(start, undefined, (ask) => ask.request<GetAccountTokenUsageResponse, 'account/usage/read'>('account/usage/read', { threadId: id }, CODEX_ASK_TIMEOUT_MS))
      return answer.threadUsage === null || answer.threadUsage === undefined ? null : codexHistoryUsage(answer.threadUsage)
    },
```

- Что делает: как `read`, поднимает короткий app-server, спрашивает usage thread-а и закрывает процесс; без
  `threadUsage` в ответе — `null`, а не нули.
- Почему здесь: Ticket называет `account/usage/read` с `threadId`; форма — та же, что у `list` и `read` этого файла.
- Без него: `usage(id)` нечем было бы ответить.
- Требование: [Готово, когда](../issues/06-usage-codex.md#готово-когда)
- Риски и пробелы test-ов: отказ и молчание Codex на этот запрос отдельным test-ом не проверены — путь тот же
  `withCodex`, что у `read`, где они проверены.

## 7. Что сознательно не меняли

- `session.ts` не передаёт `onUsage`: запись пока никто не собирает, это работа Ticket-а 07 (service учёта).
- Код fake app-server не менялся: он играет любой шаг script-а; новые script-ы — `usage-turn`, `usage-read`,
  `usage-read-no-thread`.
- `usage` в `result` хода остался прежним (последний запрос, `inputTokens` как есть).

## 8. Как проверено

- `pnpm test test/contract/codex-usage.test.ts` до кода — 4 из 5 красные, exit 1; после — 5 из 5, exit 0.
- Раунд 2: новые test-ы модели Subagent-а и usage без счётчиков красные до правки (4 из 86), после — exit 0; мутанты
  без `Math.max(0, …)`, без фильтра отрицательного счётчика и со `spawnAgent`, перебивающим решённую модель, красят
  test-ы.
- 43 файла test-ов Codex и `HistoryPart` (unit и contract) — exit 0; `pnpm lint`, `pnpm typecheck` — exit 0.
- gate fast — exit 0, `[gate] green`.

## Проверить себя

1. Почему повтор usage сразу после `thread/resume` не даёт записи?
   - Ответ: его ход не начинался в этой Session — нет `turn/started`, и `usage` выходит до записи.
   - Строки: `src/main/vendors/codex/items.ts:311`, `src/main/vendors/codex/items.ts:268`
2. Какую модель получит Subagent, если `spawnAgent` пришёл после `subAgentActivity`?
   - Ответ: решённую в `subAgentActivity`: запрошенная в вызове ставится, только пока решённой нет.
   - Строки: `src/main/vendors/codex/items.ts:340`, `src/main/vendors/codex/items.ts:344`
3. Что получит сумма thread-а, если у одной группы `cachedInputTokens` — `null`?
   - Ответ: `input` и `cacheRead` этой модели и всего thread-а станут `null` («unknown»), `output` останется числом.
   - Строки: `src/main/vendors/codex/history.ts:218`, `src/main/vendors/codex/history.ts:224`

## 9. Что нашёл review и что осталось

> VERIFIED
> Consider: none.
> Noted: two test gaps (low): removing `rememberModel` from `follow()` (`src/main/vendors/codex/items.ts:255`) survives — a nested Subagent's `subAgentActivity` arrives in the parent Subagent's stream; and removing the `typeof item.model === 'string'` check (`:339`) survives — a later `subAgentActivity` with `model: null` between two requests of one Subagent; the code is right in both, the live recordings do not exercise them.
> Dismissed: none.
> Checked: the round-1 med is fixed — both requests of the Subagent at `test/fixtures/codex-messages/subagent.jsonl:48` get `gpt-6.1-sol`; else the spawnAgent model, else the parent's; a spawn never overrides a resolved model (`items.ts:255-259`, `:338-345`), each branch killed by its own mutant. The lows are done: the input clamp, a negative group count → null (`history.ts:198`), a usage notification with all counts zero gives no record (`items.ts:314`) — skipping by the counts, not by `last.totalTokens` (24492 at `compact.jsonl:5`), drops no real request: only `compact.jsonl:5` and the resume re-send `resume.jsonl:10` have zero counts in all 28 recordings, which yield one record per real request with unique ids; the turn's `result` usage unchanged (`items.ts:287-292`). 58 tests exit 0, typecheck and lint exit 0; 8 of 11 mutants killed.
> Review depth: medium — narrow round 2
> Review tokens: 80530

Code: `src/main/vendors/codex/items.ts:255-255` · key lines: 255

```ts
    if (notification.method === 'item/started' || notification.method === 'item/completed') this.rememberModel(notification.params.item)
```
