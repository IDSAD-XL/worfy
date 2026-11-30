# Code story — worfy-limits-ledger 06: Usage Codex

Kind: pr · Epic: worfy-limits-ledger · Ticket: 06 · PR: - · Language: ru

## 1. Что было не так

Codex вживую шлёт счётчики каждого запроса к модели (`thread/tokenUsage/updated`), но worfy делал из них только
событие `context`; история Codex отдавала список и транскрипт без token-ов. Учёт Limits не видел Codex вовсе.

- Требование: [Что происходит](../issues/06-usage-codex.md#что-происходит)

## 2. Запрос модели становится записью UsageRecord

Code: `src/main/vendors/codex/items.ts:301-321` · key lines: 302, 304, 309, 313, 315, 316

```ts
  private usage(params: ThreadTokenUsageUpdatedNotification, subagent: string | null, model: string): void {
    if (this.context.onUsage === undefined || !this.startedTurns.has(params.turnId)) return
    const { last, total } = params.tokenUsage
    const write = last.cacheWriteInputTokens ?? 0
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
- Почему здесь: Ticket называет `items.ts` для `thread/tokenUsage/updated`. Вычитание обосновано записями живого
  Codex: в каждой `totalTokens` = `inputTokens` + `outputTokens`, то есть `inputTokens` уже содержит cache.
- Без него: Ticket 07 (service учёта) не получил бы ни одного ответа Codex.
- Требование: [Что строить](../issues/06-usage-codex.md#что-строить)
- Риски и пробелы test-ов: что `cacheWriteInputTokens` тоже входит в `inputTokens`, живые записи не доказывают — в
  них запись cache всегда 0; при ином смысле `input` занижен на размер записи. `ts` — время прихода уведомления, а не
  время ответа у Codex.

## 3. Повтор после resume и ходы Subagent-ов

Code: `src/main/vendors/codex/items.ts:250-261` · key lines: 251, 252, 260

```ts
  follow(notification: ServerNotification): void {
    if (notification.method === 'turn/started') this.startedTurns.add(notification.params.turn.id)
    if (notification.method === 'thread/tokenUsage/updated') this.usage(notification.params, notification.params.threadId, '')
    if (notification.method === 'item/started' && toolUse(notification.params.item) !== null) this.started.set(notification.params.item.id, notification.params.item)
    if (notification.method === 'item/completed') this.started.delete(notification.params.item.id)
  }

  take(notification: ServerNotification): AgentEvent[] {
    switch (notification.method) {
      case 'turn/started':
        this.startedTurns.add(notification.params.turn.id)
        return [this.init()]
```

- Что делает: запоминает ходы, начатые при открытом worfy, — и своего thread-а, и Subagent-ов; запись даёт только
  usage такого хода. Usage чужого thread-а идёт как запись Subagent-а без модели.
- Почему здесь: сразу после `thread/resume` Codex заново шлёт usage прошлого хода (`test/fixtures/codex-messages/resume.jsonl:10`),
  у которого нет `turn/started`; во всех остальных живых записях usage приходит внутри начатого хода.
- Без него: каждое открытие Session Codex заново считало бы последний ответ прошлого запуска.
- Требование: [Что строить](../issues/06-usage-codex.md#что-строить)
- Риски и пробелы test-ов: Subagent-ы через `follow()` — решение вне списка Ticket-а: иначе их token-ы терялись бы.
  Что Subagent-ы Codex шлют `turn/started`, видно в `subagent.jsonl`; модель Subagent-а там не названа.

## 4. История: суммы thread-а по модели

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

## 5. Запрос account/usage/read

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

## 6. Что сознательно не меняли

- `session.ts` не передаёт `onUsage`: запись пока никто не собирает, это работа Ticket-а 07 (service учёта).
- Код fake app-server не менялся: он играет любой шаг script-а; новые script-ы — `usage-turn`, `usage-read`,
  `usage-read-no-thread`.
- `usage` в `result` хода остался прежним (последний запрос, `inputTokens` как есть).

## 7. Как проверено

- `pnpm test test/contract/codex-usage.test.ts` до кода — 4 из 5 красные, exit 1; после — 5 из 5, exit 0.
- 43 файла test-ов Codex и `HistoryPart` (unit и contract) — exit 0; `pnpm lint`, `pnpm typecheck` — exit 0.
- gate fast — exit 0, `[gate] green`.

## Проверить себя

1. Почему повтор usage сразу после `thread/resume` не даёт записи?
   - Ответ: его ход не начинался в этой Session — нет `turn/started`, и `usage` выходит до записи.
   - Строки: `src/main/vendors/codex/items.ts:302`, `src/main/vendors/codex/items.ts:260`
2. Почему `input` записи меньше `inputTokens` Codex?
   - Ответ: Codex кладёт в `inputTokens` весь prompt вместе с прочитанным и записанным cache; `UsageRecord.input` — только часть без cache.
   - Строки: `src/main/vendors/codex/items.ts:313`
3. Что получит сумма thread-а, если у одной группы `cachedInputTokens` — `null`?
   - Ответ: `input` и `cacheRead` этой модели и всего thread-а станут `null` («unknown»), `output` останется числом.
   - Строки: `src/main/vendors/codex/history.ts:218`, `src/main/vendors/codex/history.ts:224`
