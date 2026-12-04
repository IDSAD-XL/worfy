# Code story — worfy-ticket-path 02: Ряд Stages с дугами в Run history: Detail panel выбранного Ticket-а и вкладка Rounds

Kind: pr · Epic: worfy-ticket-path · Ticket: 02 · PR: - · Language: ru

## 1. Что было не так

В Run history `Retries` и вкладка Rounds считали повторы работы агентов, CI и gate, а не возвраты Stage. Модель пути
Ticket-а 01 строит Stages, возвраты и дуги из событий Ticket-а, но у экрана Run history событий нет: он получает от main
готовый timeline run-а, то есть spans. Ряда Stages с дугами не было ни в Detail panel, ни во вкладке Rounds.

- Требование: [Что происходит](../issues/02-ряд-stages-с-дугами-в-run-history.md#что-происходит)

## 2. Причина возврата из того, что знает span

Code: `src/shared/flight-recorder/ticket-path.ts:308-319` · key lines: 311, 312, 313, 318

```ts
function spanCauseOf(span: Span, next: Span): ReturnCause {
  if (span.outcome === 'rejected') {
    const reason = span.reason ?? ''
    if (/^(?:NARROW: )?REJECTED\b/u.test(reason)) return { kind: 'gate', verdict: 'REJECTED' }
    if (/^NARROW\b/u.test(reason)) return { kind: 'gate', verdict: 'NARROW' }
    const mark = /^(.+): failure$/u.exec(reason)?.[1]
    if (mark !== undefined) return { kind: 'mark', mark }
  }
  const before = span.links.sha
  const after = next.links.sha
  return before !== undefined && after !== undefined && before !== after ? { kind: 'new-commit' } : { kind: 'unknown' }
}
```

- Что делает: по span-у, закрытому движением назад, называет причину. Span `rejected` закрыла отметка `failure`: её
  причина — комментарий или commit Gate (`REJECTED comment`, `REJECTED: …`, `NARROW comment`) или `<отметка>: failure`.
  Другой возврат — новый commit, если head следующего span-а другой, иначе причина неизвестна. Текст commit-а Gate
  дальше не идёт: только слово Gate.
- Почему здесь: Ticket требует строить ряд «из уже посчитанных spans run-а через модель Ticket-а 01»; модель пути
  лежит в `ticket-path.ts`. Почему у экрана нет событий Ticket-а — так устроен `RunView` (`src/shared/ipc/runs.ts`):
  в нём только timeline.
- Без него: ряд не мог бы подписать дугу причиной, или повторял бы текст `reason` span-а, в том числе тему commit-а
  Gate.
- Требование: [Что строить, пункт 2](../issues/02-ряд-stages-с-дугами-в-run-history.md#что-строить)
- Риски и пробелы test-ов: span не знает, что статус `review` head-а стоит за словом Gate, — такой возврат ряд
  подписывает `review`, а путь 01 — `Gate REJECTED`. Возврат поздним красным CI на том же head-е ряд подписывает
  `reason unknown`, путь 01 — `ci-finished`. Оба расхождения названы в «Итог».

## 3. Ряд из spans теми же функциями, что путь

Code: `src/shared/flight-recorder/ticket-path.ts:351-368` · key lines: 355, 357, 360, 364, 367

```ts
  const returns = stages.flatMap((span, index): PathReturn[] => {
    const next = stages[index + 1]
    const from = span.stages.at(-1)
    const to = next?.stages[0]
    if (next === undefined || from === undefined || to === undefined || (span.outcome !== 'rejected' && span.outcome !== 'stopped')) return []
    const cause = spanCauseOf(span, next)
    return [{ at: span.until, from, fromLabel: labelOfStage(from), to, toLabel: labelOfStage(to), cause, label: labelOf(cause), approx: span.endSource === 'git' }]
  })
  return {
    stages: stagesInRow(
      [...order].map(([id, label]) => ({ id, label })),
      attempts,
    ),
    arcs: arcsOf(returns),
    returnCount: returns.length,
    unknownReturns: returns.filter(isUnknown).length,
    current: done ? null : (stages.at(-1)?.stages.at(-1) ?? null),
  }
```

- Что делает: возврат — это span `rejected` или `stopped`, за которым идёт следующий span: откуда — его Stage, куда —
  первая Stage следующего. Stages с временем и попытками и дуги со счётом собирают `stagesInRow` и `arcsOf` — те же
  функции, которыми путь 01 теперь собирает свои (они вынесены из `pathOf`). `current` — Stage, на которой строка
  Ticket-а кончилась, если он не дошёл до Done.
- Почему здесь: «Ряд строится из уже посчитанных spans run-а через модель Ticket-а 01. Нового чтения нет» — пункт 2
  «Что строить».
- Без него: ряд в Run history считал бы Stages и дуги по-своему и мог бы разойтись с popover-ом «путь» Ticket-а 05.
- Требование: [Что строить, пункт 2](../issues/02-ряд-stages-с-дугами-в-run-history.md#что-строить)
- Риски и пробелы test-ов: последний span строки (Wave кончилась раньше Done) тоже бывает `stopped`, но за ним нет
  следующего — он не возврат. Возврат со Stage, пройденной за нулевое время, span-а не имеет и в ряд не попадает.
  Test «has the Stages, attempts, times and arcs of the path from the same events» сверяет ряд с путём 01 на одних
  событиях.

## 4. Вид ряда: Stages текстом, дуги картинкой

Code: `src/renderer/flight-recorder/StageRow.tsx:77-104` · key lines: 79, 81, 86, 89, 92, 98

```tsx
export function StageRowView({ row, label, live }: { row: StageRow; label: string; live: boolean }) {
  return (
    <section className="w-stage-row" data-testid="stage-row" aria-label={label}>
      <div className="w-stage-row__track">
        <ol className="w-stage-row__stages" aria-label="Stages" style={{ gap: GAP }}>
          {row.stages.map((stage) => (
            <StageBox key={stage.id} stage={stage} current={stage.id === row.current} live={live} />
          ))}
        </ol>
        {row.arcs.length > 0 ? <Arcs row={row} /> : null}
      </div>
      {row.arcs.length > 0 ? (
        <ul className="w-stage-row__reasons" data-testid="stage-row-reasons" aria-label="Returns">
          {row.arcs.map((arc) => (
            <li key={`${arc.from}\u0000${arc.to}`} data-testid="stage-row-reason">
              <span aria-hidden="true">↩ </span>
              {arc.fromLabel} → {arc.toLabel} ×{arc.count} · {reasonsText(arc)}
            </li>
          ))}
        </ul>
      ) : (
        <p className="w-stage-row__none" data-testid="stage-row-no-returns">
          No returns to an earlier Stage.
        </p>
      )}
    </section>
  )
}
```

- Что делает: Stages — список в ряд, у каждой имя, время и `×N` (для screen reader — «N attempts»); дуги — SVG с
  `aria-hidden`, под ними строка причин на каждую дугу. Без возвратов дуг нет, вместо них строка
  `No returns to an earlier Stage.` Цвета — токены Stepper-а: точка пройденной Stage `--ready-dot`, последней —
  `--working-dot`, дуги — `--blocked-ring` (`stage-row.css`).
- Почему здесь: вариант A прототипа `docs/product/affectui/prototype-ticket-path.html`; пункт 3 «Что строить» —
  Stages окрашены, как в Stepper-е, Stages и причины доступны screen reader-у текстом.
- Без него: счёт на дугах был бы виден только глазами, а screen reader не услышал бы ни Stages, ни причин.
- Требование: [Что строить, пункты 1 и 3](../issues/02-ряд-stages-с-дугами-в-run-history.md#что-строить)
- Риски и пробелы test-ов: геометрию дуг (что они не налезают друг на друга при многих возвратах) проверяет только
  глаз; axe в e2e смотрит ряд Ticket-а без возвратов — у ночного run-а их нет.

## 5. Вкладка Rounds: только Ticket-ы с возвратами

Code: `src/renderer/flight-recorder/LimitsBlock.tsx:203-219` · key lines: 207, 208, 210, 215

```tsx
function StageReturns({ view }: { view: RunView }) {
  const { spans } = view.timeline
  const rows = spans.flatMap((span) => {
    if (span.kind !== 'ticket') return []
    const row = stageRowOfTicket(span, spans)
    return row.returnCount > 0 ? [{ span, row }] : []
  })
  if (rows.length === 0) return null
  return (
    <div className="w-fr-limits__stage-rows" data-testid="run-history-limits-stage-rows">
      <span className="w-fr-muted">Tickets that went back to an earlier Stage — their Stages and returns:</span>
      {rows.map(({ span, row }) => (
        <StageRowView key={span.id} row={row} label={`Stages of ${displayName(span, view.epics)}`} live={span.end === null} />
      ))}
    </div>
  )
}
```

- Что делает: под списком попыток `#N` вкладки Rounds рисует ряд каждого Ticket-а run-а, у которого был хоть один
  возврат; без таких Ticket-ов блока нет. Ряд берётся из `view.timeline.spans` — того, что экран уже держит.
- Почему здесь: Ticket называет `LimitsBlock.tsx` вкладкой Rounds в «Где в коде». Почему только Ticket-ы с
  возвратами — not recorded в Ticket-е; это выбор, названный в «Итог».
- Без него: вкладка Rounds по-прежнему показывала бы только повторы работы, без возвратов Stage.
- Требование: [Что строить, пункт 1](../issues/02-ряд-stages-с-дугами-в-run-history.md#что-строить)
- Риски и пробелы test-ов: вкладка Rounds есть, только когда прочитан ledger run-а (`ledger.read`); без него ряда во
  вкладке нет, он остаётся в Detail panel.

## 6. Как проверено

- До кода: `node scripts/vitest-electron.mjs test/unit/ticket-path.test.ts` — exit 1 (`stageRowOfSpans is not a
  function`); `test/unit/flight-recorder-detail.test.tsx` — exit 1, 4 test-а ряда красные;
  `test/unit/flight-recorder-view.test.tsx` — exit 1, ряда во вкладке Rounds нет.
- После: 47 файлов unit и contract test-ов модулей `src/shared/flight-recorder` и `src/renderer/flight-recorder` —
  exit 0. `pnpm typecheck`, `pnpm lint` — exit 0.
- Мутанты 6 из 6 красные: новый commit и «reason unknown» переставлены; `done` не учитывается; во вкладке Rounds все
  Ticket-ы; ряд у любого span-а, не только Ticket-а; дуги без возвратов; `NARROW: REJECTED` читается как NARROW.
- e2e `test/e2e/flight-recorder-detail.spec.ts` с axe — только в CI.

## Проверить себя

1. Почему ряд в Run history не вызывает `runTicketPath` модели 01, а строится из spans?
   - Ответ: у экрана нет событий Ticket-а — main отдаёт только timeline, а Ticket запрещает новое чтение; поэтому ряд
     берёт spans, а Stages и дуги собирает теми же `stagesInRow` и `arcsOf`.
   - Строки: `src/shared/flight-recorder/ticket-path.ts:351-368`
2. Когда возврат подписан `reason unknown`, а когда `new commit · reason unknown`?
   - Ответ: если span закрыт не отметкой `failure`, ряд сравнивает head этого и следующего span-а: другой head — новый
     commit, тот же — причина неизвестна.
   - Строки: `src/shared/flight-recorder/ticket-path.ts:316-318`
3. Почему у Ticket-а без возвратов нет дуг, но есть строка текста?
   - Ответ: дуги — картинка с `aria-hidden`; строка `No returns to an earlier Stage.` говорит то же самое словами, в том
     числе screen reader-у.
   - Строки: `src/renderer/flight-recorder/StageRow.tsx:86-100`
