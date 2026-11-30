# Code story — worfy-limits-ledger 08: Блок «Where the Limits went» в Run history

Kind: pr · Epic: worfy-limits-ledger · Ticket: 08 · PR: - · Language: ru

## 1. Что было не так

Run history показывал, куда ушло время Run-а, и долю недели «Forecast 18–31% · actual 24%», но не говорил, чем эта доля
занята. Канал `ledger.read` Ticket-а 07 уже считал срезы, потери cache и калибровку, но экрана над ним не было.

- Требование: [Что происходит](../issues/08-блок-where-the-limits-went-в-run-history.md#что-происходит)

## 2. Итог: оценка, факт журнала и строка без доли

Code: `src/renderer/flight-recorder/LimitsBlock.tsx:73-95` · key lines: 74, 90, 91, 94

```tsx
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
  else if (!calibration.estimate) estimate = `${tokens} · not enough data yet: ${noEstimateWords(calibration)}`
  else estimate = `${tokens} · no share of the week: Codex tokens weigh nothing in Claude’s window`
  const actual = run?.actual
  return actual != null && actual.counted > 0 ? `${estimate} · actual ${shareText(actual.share)} (journal)` : estimate
}
```

- Что делает: итог Run-а — «≈22% of the week by tokens» из `run.estimate`, рядом факт журнала «actual 24% (journal)».
  Без калибровки — token-ы и «not enough data yet» с причиной («the week is at 2%» для `below-minimum`). Run Codex
  (калибровка есть, `run.estimate` нет) — token-ы без доли. Доля строки — `shareOf` калибровки и веса строки, и только
  когда у Run-а есть оценка: строка не показывает долю, которой нет в итоге.
- Почему здесь: Ticket называет `LimitsBlock.tsx` и задаёт итог и «not enough data yet»; правило «оценка null только
  у Run-а не Claude» — service Ticket-а 07 (`src/main/usage/service.ts`), блок его не меняет.
- Без него: Run Codex показал бы «≈0%» вместо отсутствия доли, а при недостатке данных — пустой итог без причины.
- Требование: [Что строить](../issues/08-блок-where-the-limits-went-в-run-history.md#что-строить)
- Риски и пробелы test-ов: формулировки причин `no-window` и `no-weight` берутся из `why` калибровки как есть; test
  проверяет только `no-window` и `below-minimum`.

## 3. «Not counted» только когда service его дал

Code: `src/renderer/flight-recorder/LimitsBlock.tsx:231-243` · key lines: 231, 238, 239, 240

```tsx
  const notCounted = ledger.run?.notCounted ?? null
  return (
    <>
      <div className="w-fr-limits__totals">
        <span className="w-fr-total__value" data-testid="run-history-limits-total">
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

Code: `src/renderer/flight-recorder/LimitsBlock.tsx:164-172` · key lines: 168, 171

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

- Что делает: читает `ledger.read` для Run-а после его timeline и ещё раз, когда Run остановился на экране; ответ для
  другого Run-а, после новой выборки или ухода с экрана отбрасывается.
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

- `pnpm test test/unit/flight-recorder-view.test.tsx`: до блока 12 failed, 47 passed (exit 1); после — 59 passed, exit 0.
- Unit и contract test-ы модуля (17 файлов, 408 test-ов) — exit 0; `pnpm typecheck` и eslint затронутых файлов — exit 0.
- gate fast с временным HOME — exit 0, `[gate] green`. e2e локально не запускался: вердикт — job-ы e2e в CI.

## Проверить себя

1. Почему у Run-а Codex блок не показывает долю ни в итоге, ни в строках, хотя калибровка есть?
   - Ответ: доля показывается только при `run.estimate`, а service оставляет его null для Run-а не Claude.
   - Строки: `src/renderer/flight-recorder/LimitsBlock.tsx:74`, `src/renderer/flight-recorder/LimitsBlock.tsx:92`
2. Почему блок не вычитает оценку из `actual` сам?
   - Ответ: когда «Not counted» имеет смысл (Run Claude, все Wave-ы посчитаны), решает service; блок показывает только `notCounted`.
   - Строки: `src/renderer/flight-recorder/LimitsBlock.tsx:231`, `src/renderer/flight-recorder/LimitsBlock.tsx:238`
3. Когда у Run-а появляется «Not counted», если экран открыт, пока он идёт?
   - Ответ: при остановке Run-а на экране store читает учёт ещё раз, и в ответе уже есть `actual`.
   - Строки: `src/renderer/flight-recorder/store.ts:77`
