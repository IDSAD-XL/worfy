# Code story — worfy-limits-ledger 04: Потери cache

Kind: pr · Epic: worfy-limits-ledger · Ticket: 04 · PR: - · Language: ru

## 1. Что было не так

`scripts/agent-cost.mjs --idle` считает перезаписи cache после простоя, но не называет причину потери и не видит
потерь после смены модели, compaction и ожидания Limits. Журналы Autopilot-а этого Mac ни разу не записали
`limits-hit`, поэтому ожидание Limits нужно узнавать и по транскрипту.

- Требование: [Что происходит](../issues/04-потери-cache.md#что-происходит)

## 2. Потеря и её причина по порядку

Code: `src/shared/usage/cache-loss.ts:96-120` · key lines: 97, 101, 104, 106, 108, 110, 112

```ts
  for (const record of inOrder(records)) {
    if (record.limitsRefused) {
      refusedSince = true
      continue
    }
    if (previous !== undefined && isRewrite(record)) {
      const pauseMs = record.ts - previous.ts
      const from = previous.ts
      const cause: CacheLossCause = record.compacted
        ? 'compaction'
        : record.model !== previous.model
          ? 'model-switch'
          : refusedSince || journalWait(journal, from, record.ts)
            ? 'limits-wait'
            : pauseMs > CACHE_LIFETIME_MS[writer === undefined ? '5m' : lifetimeOf(writer)]
              ? 'idle'
              : toolsChanged.some((at) => at >= from && at <= record.ts)
                ? 'tools-changed'
                : 'unknown'
      losses.push({ record, previous, cause, pauseMs, tokens: record.write5m + record.write1h, cost: lossCostOf(record) })
    }
    previous = record
    if (wrote(record)) writer = record
    refusedSince = false
  }
```

- Что делает: идёт по ответам разговора по времени; потеря — не первый ответ, который записал больше половины контекста
  (`isRewrite` из Ticket-а 01). Причина — первая подходящая: compaction, смена модели, ожидание Limits, пауза дольше
  жизни cache, смена tools, иначе `unknown`. Отказ Limits (`limitsRefused`) не бывает ни потерей, ни «прошлым ответом»:
  он только отмечает ожидание до следующего ответа.
- Почему здесь: файл и порядок причин названы в Ticket-е (раздел «Что строить»); правило перезаписи — из Ticket-а 01.
- Без него: вкладка Cache losses (Ticket 07 и дальше) не знала бы причину, и случай «after a Limits wait», по которому
  решают, открывать ли Epic 2, остался бы невидим.
- Требование: [Что строить](../issues/04-потери-cache.md#что-строить)
- Риски и пробелы test-ов: жизнь cache берётся у последнего ответа, который что-то записал (`writer`), а не строго у
  прошлого ответа: ответ без записи жизни не говорит. Запись reader-а с отказом Limits строит Ticket 05; здесь test-ы
  подают её fixture-ом без token-ов.

## 3. Ожидание Limits по журналу Run-а

Code: `src/shared/usage/cache-loss.ts:71-80` · key lines: 75, 76, 77

```ts
function journalWait(journal: readonly JournalMark[], from: number, to: number): boolean {
  let hit = Infinity
  for (const line of journal) {
    const at = Date.parse(line.at)
    if (Number.isNaN(at) || at < from || at > to) continue
    if (line.kind === 'limits-hit') hit = Math.min(hit, at)
    else if (line.kind === 'resumed' && at >= hit) return true
  }
  return false
}
```

- Что делает: пауза между двумя ответами — ожидание Limits, когда внутри неё есть строка `limits-hit` и после неё
  строка `resumed` журнала Run-а. Строки вне паузы и `limits-hit` без `resumed` не считаются.
- Почему здесь: Ticket требует узнавать ожидание и по транскрипту, и по журналу Run-а
  (`src/shared/autopilot/journal.ts`, строки `limits-hit` и `resumed`); модуль читает только `kind` и `at`, поэтому
  строки журнала передаются как есть.
- Без него: потеря после ожидания Limits, у которой в транскрипте нет отказа (Run ждал до запроса), ушла бы в `idle`.
- Требование: [Готово, когда](../issues/04-потери-cache.md#готово-когда)
- Риски и пробелы test-ов: какой журнал относится к Session, решает caller (Ticket 07); здесь журнал Run-а подаётся
  целиком, и пауза одной Session может покрыть ожидание, которое Run записал в то же время.

## 4. Цена потери и жизнь cache

Code: `src/shared/usage/cache-loss.ts:57-63` · key lines: 57, 61, 62

```ts
export const lifetimeOf = (record: UsageRecord): CacheLifetime => (record.write1h > 0 && record.write5m === 0 ? '1h' : '5m')

/** The weight a loss cost: the written tokens times the write weight less the read weight, in API dollars. */
export function lossCostOf(record: UsageRecord): number {
  const [, , read, write5m, write1h] = pricesOf(record.model)
  return (record.write5m * (write5m - read) + record.write1h * (write1h - read)) * scaleOf(record)
}
```

- Что делает: цена — записанные token-ы × (вес записи − вес чтения) отдельно для 5m и 1h, в долларах API, ×2 для
  `fast` (`scaleOf`). Жизнь cache — 1 h, только когда ответ писал в 1-часовой cache и ничего в 5-минутный.
- Почему здесь: формула цены записана в Ticket-е; правило «5 min или 1 h — по тому, куда писал прошлый ответ» тоже.
  Почему смешанная запись считается 5-минутной, Ticket не записал: так выбрано здесь, потому что 5-минутная часть
  уходит первой.
- Без него: потери нельзя было бы сложить в одной единице с остальным учётом (доллар API, Ticket 01).
- Требование: [Что строить](../issues/04-потери-cache.md#что-строить)
- Риски и пробелы test-ов: веса подписки не опубликованы; цена — по отношениям прайса API, как весь Epic.

## 5. Оценки для строк перед действием

Code: `src/shared/usage/cache-loss.ts:147-151` · key lines: 148, 150

```ts
export function rereadEstimate({ context, model, lifetime = '5m', fast = false, current = model }: RereadInput): RereadEstimate {
  const [, , , write5m, write1h] = pricesOf(model)
  const scale = scaleOf({ fast })
  return { tokens: context, reread: context * (lifetime === '1h' ? write1h : write5m) * scale, cached: context * pricesOf(current)[2] * scale }
}
```

- Что делает: контекст × вес записи модели следующего сообщения против контекста × вес чтения модели, чей cache жив
  сейчас; при смене модели это разные модели. `newStartEstimate` рядом даёт контекст первого ответа новой Session и
  его вес.
- Почему здесь: Ticket 04 строит оценку, Ticket 11 показывает её в picker-е модели, над полем ввода и в строке
  Auto-continue.
- Без него: Ticket 11 считал бы цену перечитывания сам, второй копией весов.
- Требование: [Что строить](../issues/04-потери-cache.md#что-строить)
- Риски и пробелы test-ов: какой Session брать для нового старта (последняя новая Session Orchestrator-а Project-а),
  решает caller; модуль берёт первый ответ того, что ему дали.

## 6. Как проверено

- `pnpm test test/unit/usage-cache-loss.test.ts` до модуля — exit 1 (модуль не найден), после — 25 test-ов, exit 0.
- `pnpm test test/unit/usage-cache-loss.test.ts test/unit/usage-response.test.ts test/unit/agent-cost.test.ts` — exit 0.
- `pnpm lint`, `pnpm typecheck` — exit 0; gate fast — exit 0, `[gate] green`.

## Проверить себя

1. Ответ записал весь контекст после смены модели, а между ним и прошлым ответом — отказ Limits. Какая причина и почему?
   - Ответ: `model-switch`: смена модели стоит в порядке раньше ожидания Limits.
   - Строки: `src/shared/usage/cache-loss.ts:106`, `src/shared/usage/cache-loss.ts:108`
2. Почему отказ Limits не становится «прошлым ответом» для следующего?
   - Ответ: отказ — `<synthetic>` без token-ов; цикл только ставит отметку ожидания и пропускает его, поэтому пауза и
     модель сравниваются с настоящим прошлым ответом.
   - Строки: `src/shared/usage/cache-loss.ts:97`, `src/shared/usage/cache-loss.ts:117`
3. Когда журнал Run-а не даёт причину `limits-wait`, хотя в нём есть `limits-hit`?
   - Ответ: когда внутри паузы нет `resumed` после этого `limits-hit`, или строки лежат вне паузы.
   - Строки: `src/shared/usage/cache-loss.ts:75`, `src/shared/usage/cache-loss.ts:77`

## 7. Что нашёл review и что осталось

> VERIFIED
> Consider: none.
> Noted: test gaps found by mutation (all low): the implementer's choice that the cache lifetime comes from the last response that wrote (`src/shared/usage/cache-loss.ts:110`, `:118`) has no test with a response that writes nothing between the writer and the loss; the reset of the refusal flag after an ordinary response (`:119`), a journal `resumed` before `limits-hit` (`:77`) and the read price of the current model in rereadEstimate (`:150`; the test models share the read price) are untested. A seam with ticket 05 (low): a Limits refusal record is skipped before its `compacted` mark is read (`:97-100`), so a compact summary followed by a `<synthetic>` refusal names the loss `limits-wait` instead of `compaction`. An undescribed choice (low): a mixed 5m+1h write counts as 5 min (`:57`); the spec says only "where the previous response wrote" (`spec.md:309`, `:361`).
> Dismissed: none.
> Checked: report lens — all four «Готово, когда» items and every file:line held; 43 tests (25 cache-loss) exit 0, lint and typecheck exit 0, story-check exit 0, ticket evidence 4/4; 7 of 8 mutants killed. Correctness lens — cause order compaction → model-switch → limits-wait → idle → tools-changed → unknown (`spec.md:304-311`), the first response of a conversation is not a loss, the journal pair counts only inside the pause, the price in API dollars (x2 for fast) matches the ticket's formula, rereadEstimate and newStartEstimate match the spec; journal and mcp event shapes checked against `journal.ts:12-21` and `events.ts:79`, `:147`; 11 of 18 mutants killed, the rest above or behaviour-neutral.
> Review depth: medium — the ticket's line
> Review tokens: 157642

Code: `src/shared/usage/cache-loss.ts:110-110` · key lines: 110

```ts
            : pauseMs > CACHE_LIFETIME_MS[writer === undefined ? '5m' : lifetimeOf(writer)]
```
