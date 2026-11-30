# Code story — worfy-limits-ledger 08: Блок «Where the Limits went» в Run history

Kind: pr · Epic: worfy-limits-ledger · Ticket: 08 · PR: - · Language: ru

## 1. Что было не так

Run history показывал, куда ушло время Run-а, и долю недели «Forecast 18–31% · actual 24%», но не говорил, чем эта доля
занята. Канал `ledger.read` Ticket-а 07 уже считал срезы, потери cache и калибровку, но экрана над ним не было.

- Требование: [Что происходит](../issues/08-блок-where-the-limits-went-в-run-history.md#что-происходит)

## 2. Итог: оценка, факт журнала, Run Claude и Run Codex

Code: `src/renderer/flight-recorder/LimitsBlock.tsx:75-112` · key lines: 76, 82, 89, 106, 111

```tsx
function claudeRun(ledger: LedgerView): boolean {
  if (ledger.run?.estimate != null) return true
  if (ledger.calibration.estimate) return false
  return !ledger.ledger.vendors.some((row) => row.key === 'codex')
}

/** A row's API dollars for its tooltip; none on a Codex Run, whose responses weigh nothing. */
const dollars = (ledger: LedgerView, weight: number): string | undefined => (claudeRun(ledger) ? `$${weight.toFixed(2)} API-equivalent` : undefined)

/**
 * The share of the week a weight took, by the calibration; null when the Run has no estimate — a Run of Codex, or no
 * calibration — so no row shows a share the total does not.
 */
function shareFor(ledger: LedgerView, weight: number): number | null {
  if (ledger.run?.estimate == null) return null
  return shareOf(ledger.calibration, weight)?.share ?? null
}

/** Why there is no estimate, in words: the share of the week when it is too small to count from. */
function noEstimateWords(calibration: LedgerView['calibration']): string {
  if (calibration.estimate) return ''
  if (calibration.reason === 'below-minimum' && calibration.utilization !== null) return `the week is at ${shareText(calibration.utilization)}`
  return calibration.why
}

/** «≈22% of the week by tokens · actual 24% (journal)», or the tokens and why there is no share. */
function totalWords(ledger: LedgerView): string {
  const { run, calibration } = ledger
  const tokens = `${tokensShort(ledger.ledger.total.tokens)} tokens`
  let estimate: string
  if (run?.estimate != null) estimate = `${approxShare(run.estimate.share, true)} of the week by tokens`
  else if (claudeRun(ledger) && !calibration.estimate) estimate = `${tokens} · not enough data yet: ${noEstimateWords(calibration)}`
  else estimate = `${tokens} · no share of the week: Codex tokens weigh nothing in Claude’s window`
  // The Journal's actual as the Run header says it: unknown when no Wave gave a sample.
  const actual = run?.actual
  if (actual == null) return estimate
  return `${estimate} · ${actual.counted === 0 ? 'actual: unknown' : `actual ${shareText(actual.share)}`} (journal)`
}
```

- Что делает: `claudeRun` отличает Run Claude от Run-а Codex: оценка есть — Claude; калибровка есть, оценки нет — Codex;
  калибровки нет — по строкам Vendor-а `codex`. Только у Run-а Claude доллары в tooltip-е («$N API-equivalent»),
  основа оценки в заголовке и «not enough data yet» с причиной («the week is at 2%»). Итог — «≈22% of the week by
  tokens» из `run.estimate`, рядом факт журнала как в шапке Run-а: «actual: unknown», если ни одна Wave не дала
  выборку. Доля строки — `shareOf` калибровки и веса строки, только когда у Run-а есть оценка.
- Почему здесь: Ticket называет `LimitsBlock.tsx` и задаёт итог и «not enough data yet»; правило «оценка null только
  у Run-а не Claude» — service Ticket-а 07 (`src/main/usage/service.ts`), блок его не меняет.
- Без него: Run Codex показал бы «≈0%» и «$0.00 API-equivalent» у каждой строки — будто его работа ничего не стоила
  (вердикт ревью раунда 1: у ответа Codex вес 0, `src/shared/usage/ledger.ts`), а при недостатке данных — пустой итог.
- Требование: [Что строить](../issues/08-блок-where-the-limits-went-в-run-history.md#что-строить)
- Риски и пробелы test-ов: Run Codex без калибровки и без единого ответа Codex неотличим от Run-а Claude без ответов:
  оба показывают «not enough data yet». Причины `no-window` и `no-weight` берутся из `why` калибровки как есть.

## 3. «Not counted» только когда service его дал

Code: `src/renderer/flight-recorder/LimitsBlock.tsx:249-261` · key lines: 249, 256, 257, 258

```tsx
  const notCounted = ledger.run?.notCounted ?? null
  return (
    <>
      <div className="w-fr-limits__totals">
        <span className="w-fr-total__value" data-testid="run-history-limits-total" title={actualNote(ledger.run?.actual)}>
          {totalWords(ledger)}
        </span>
        {notCounted !== null ? (
          <span data-testid="run-history-limits-not-counted" title={NOT_COUNTED_WHY}>
            Not counted (journal − estimate) <b>{approxShare(notCounted, true)}</b>
          </span>
        ) : null}
      </div>
```

- Что делает: строка «Not counted (journal − estimate)» появляется только при `run.notCounted`, со знаком, и с
  tooltip-ом «other Machines, claude.ai, Live summary, Terminal AI».
- Почему здесь: spec, «Где это видно», 1, и «Риски» («Оценку примут за факт»: в Run history факт журнала рядом).
  Когда `notCounted` есть, решает service: Run Claude, `actual` посчитал все Wave-ы, оценка есть.
- Без него: блок сам вычитал бы оценку из `actual` и показал бы «Not counted» у Run-а Codex или у частичного факта.
- Требование: [Что строить](../issues/08-блок-where-the-limits-went-в-run-history.md#что-строить)
- Риски и пробелы test-ов: отрицательное значение проверено unit test-ом; на живом приложении — только e2e в CI.

## 4. Rounds ведёт к попыткам `#2`, `#3`

Code: `src/renderer/flight-recorder/LimitsBlock.tsx:182-190` · key lines: 186, 189

```tsx
function reworkByTicket(spans: readonly Span[]): [string, Span[]][] {
  const tickets = new Map<string, Span[]>()
  for (const span of spans) {
    const ticket = span.links.ticket
    if (span.attempt < 2 || ticket === undefined || !(span.kind === 'agent' || span.kind === 'ci' || span.kind === 'gate' || span.kind === 'script')) continue
    tickets.set(ticket, [...(tickets.get(ticket) ?? []), span])
  }
  return [...tickets.entries()].map(([ticket, list]): [string, Span[]] => [ticket, list.sort((a, b) => a.start - b.start)]).sort(([a], [b]) => a.localeCompare(b))
}
```

- Что делает: из spans timeline собирает по Ticket-у работу с попыткой 2 и дальше (агенты, CI, gate, скрипты); во
  вкладке Rounds каждая попытка — кнопка `#N`, щелчок выделяет её на timeline (`revealSpan`).
- Почему здесь: Ticket требует «строка Ticket-а с доработкой ведёт к его попыткам `#2`, `#3` на timeline». Срез раундов
  канала — по причине доработки, без Ticket-а, поэтому Ticket-ы с доработкой берутся из timeline того же Run-а.
- Без него: из вкладки Rounds нельзя было бы перейти к самим попыткам.
- Требование: [Что строить](../issues/08-блок-where-the-limits-went-в-run-history.md#что-строить)
- Риски и пробелы test-ов: доли «first · rework» по Ticket-у нет — в ответе канала нет среза Ticket × раунд.

## 5. Store: учёт при открытии и при остановке Run-а

Code: `src/renderer/flight-recorder/store.ts:69-92` · key lines: 77, 88, 90

```ts
function onChanged(view: RunView): void {
  const state = useRunHistory.getState()
  if (view.projectId !== state.projectId || view.run !== state.run) return
  const stopped = state.view?.run === view.run && state.view.timeline.live && !view.timeline.live
  useRunHistory.setState({ view })
  // The Run stopped on screen: the list read while it went on still calls it live, and its ledger had no `actual`.
  if (stopped) {
    void relist()
    void readLimits(view.projectId, view.run)
  }
}

/**
 * Reads the ledger of the Run on screen. The ledger is computed from the transcripts each time (ADR-0092), so a live
 * Run is not read again on every `runs.changed`: only on its open and on its stop.
 */
async function readLimits(projectId: string, run: string): Promise<void> {
  limitsAsked += 1
  const asked = limitsAsked
  const result = await invoke('ledger.read', { projectId, scope: { kind: 'run', run } })
  const state = useRunHistory.getState()
  if (asked !== limitsAsked || state.projectId !== projectId || state.run !== run) return
  useRunHistory.setState({ limits: result.ok ? { run, ledger: result.value, error: null } : { run, ledger: null, error: result.error } })
}
```

- Что делает: читает `ledger.read` для Run-а после его timeline (без ожидания: открытие отвечает, когда есть timeline)
  и ещё раз, когда Run остановился на экране; ответ для другого Run-а, более раннего чтения того же Run-а или после
  ухода с экрана отбрасывается.
- Почему здесь: Ticket называет `store.ts` — «запрос канала учёта для Run-а». Учёт считается из транскриптов при
  каждом чтении (ADR-0092); почему не на каждый `runs.changed` — not recorded, это выбор этого Ticket-а по цене чтения.
- Без него: у Run-а, остановившегося на экране, не появились бы `actual` и «Not counted» до повторного открытия.
- Требование: [Где в коде](../issues/08-блок-where-the-limits-went-в-run-history.md#где-в-коде)
- Риски и пробелы test-ов: живой Run показывает оценку на момент открытия; test проверяет, что промежуточные
  `runs.changed` учёт не читают, а остановка читает.

## 6. Что сознательно не меняли

- `src/main/usage/service.ts` и `src/shared/ipc/ledger.ts`: правила оценки и «Not counted» — Ticket-а 07.
- Разбивку «first ≈3.0 · rework ≈2.1» в строке Ticket-а: для неё нужен новый срез канала.
- Перевод `docs/features/ru/flight-recorder.md`: правится только английская страница (ADR-0088).

## 7. Как проверено

- `pnpm test test/unit/flight-recorder-view.test.tsx`: до блока 12 failed, 47 passed (exit 1); после раунда 2 — 64
  passed, exit 0. Мутанты раунда 2 убиты: доллары на любом Run-е, основа оценки на Run-е Codex, без сброса устаревшего
  ответа, ссылка Modes без вызова, округление `Math.round`, «actual: unknown» и tooltip факта.
- Unit и contract test-ы модуля (17 файлов, 413 test-ов) — exit 0; `pnpm typecheck` и eslint затронутых файлов — exit 0.
- gate fast с временным HOME — exit 0, `[gate] green`. e2e локально не запускался: вердикт — job-ы e2e в CI.

## Проверить себя

1. Почему у Run-а Codex нет tooltip-а «$N API-equivalent», хотя у строк есть `weight`?
   - Ответ: вес ответа Codex — 0; при калибровке без оценки Run — не Claude, и `dollars` ничего не отдаёт.
   - Строки: `src/renderer/flight-recorder/LimitsBlock.tsx:82`, `src/renderer/flight-recorder/LimitsBlock.tsx:77`
2. Почему блок не вычитает оценку из `actual` сам?
   - Ответ: когда «Not counted» имеет смысл (Run Claude, все Wave-ы посчитаны), решает service; блок показывает только `notCounted`.
   - Строки: `src/renderer/flight-recorder/LimitsBlock.tsx:249`, `src/renderer/flight-recorder/LimitsBlock.tsx:256`
3. Когда у Run-а появляется «Not counted», если экран открыт, пока он идёт?
   - Ответ: при остановке Run-а на экране store читает учёт ещё раз, и в ответе уже есть `actual`.
   - Строки: `src/renderer/flight-recorder/store.ts:77`

## 8. Что нашёл review и что осталось

> VERIFIED
> Consider:
> - `src/renderer/flight-recorder/LimitsBlock.tsx:77`, `:106`: `claudeRun()` infers the vendor from the ledger rows; a Codex Run with no rows (after a worfy restart live Codex usage is gone, `src/main/usage/live.ts:6`, and Codex history gives `usage: []`) is taken for Claude and, under the 5% floor, shows «0 tokens · not enough data yet: the week is at 2%»; pass the Run's vendor in the view instead of inferring it (low).
> Noted:
> - `LimitsBlock.tsx:60`: the tenths rounding «from whole millionths, half up» has no test; `Math.round(size * 1000)` survives (low).
> - A Claude Run whose Waves used a Codex implementer does not arise today (one vendor per Run, `run-started.vendor`; Run-scope ledger reads only that Run's Claude transcripts and Wave Sessions, `transcripts.ts:430-431`, `service.ts:272-273`); if it ever does, those rows would show «≈0%» and «$0.00».
> Dismissed: none.
> Checked: every round-1 finding fixed — no API dollars on a Codex Run (`:82`), no «week at» (`:116`), «actual: unknown» and «Actual counts N of M Waves» (`:111`, `:253`, `store.ts:333`), `sharePercent` (`:53-62`), `openRun` does not await `ledger.read` (`store.ts:146`), stale answer dropped (`store.ts:89`), Modes calls `openOrchestratorModes` (`:166`); 9 mutants of 9 caught. Unit 64/64, typecheck, eslint exit 0.
> Review depth: medium — narrow round 2
> Review tokens: 91068

Code: `src/renderer/flight-recorder/LimitsBlock.tsx:77-77` · key lines: 77

```tsx
  if (ledger.calibration.estimate) return false
```

Code: `src/main/usage/live.ts:6-6` · key lines: 6

```ts
// In memory only, for the life of the app (ADR-0092): a response older than LIVE_KEEP_MS is let go when the next one
```
