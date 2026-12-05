# Code story — worfy-ticket-path 02: Ряд Stages с дугами в Run history: Detail panel выбранного Ticket-а и вкладка Rounds

Kind: pr · Epic: worfy-ticket-path · Ticket: 02 · PR: - · Language: ru

## 1. Что было не так

В Run history `Retries` и вкладка Rounds считали повторы работы агентов, CI и gate, а не возвраты Stage. Модель пути
Ticket-а 01 строит Stages, возвраты и дуги из событий Ticket-а, но у экрана Run history событий нет: он получает от main
готовый timeline run-а, то есть spans. Ряда Stages с дугами не было ни в Detail panel, ни во вкладке Rounds.

- Требование: [Что происходит](../issues/02-ряд-stages-с-дугами-в-run-history.md#что-происходит)

## 2. Причина возврата из того, что знает span

Code: `src/shared/flight-recorder/ticket-path.ts:308-322` · key lines: 312, 313, 314, 316, 321

```ts
function spanCauseOf(span: Span, next: Span): ReturnCause {
  if (span.outcome === 'rejected') {
    const reason = span.reason ?? ''
    // A `review` status that stands for the Gate's word (stagesOf names it `Gate <word>`).
    const word = /^Gate (REJECTED|NARROW)$/u.exec(reason)?.[1]
    if (word === 'REJECTED' || word === 'NARROW') return { kind: 'gate', verdict: word }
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
  причина — слово Gate статуса `review` (`Gate REJECTED`), комментарий или commit Gate (`REJECTED comment`,
  `REJECTED: …`, `NARROW comment`) или `<отметка>: failure`. Другой возврат — новый commit, если head следующего span-а
  другой, иначе причина неизвестна. Текст commit-а Gate дальше не идёт: только слово Gate.
- Почему здесь: Ticket требует строить ряд «из уже посчитанных spans run-а через модель Ticket-а 01»; модель пути
  лежит в `ticket-path.ts`. Почему у экрана нет событий Ticket-а — так устроен `RunView` (`src/shared/ipc/runs.ts`):
  в нём только timeline.
- Без него: ряд не мог бы подписать дугу причиной, или повторял бы текст `reason` span-а, в том числе тему commit-а
  Gate.
- Требование: [Что строить, пункт 2](../issues/02-ряд-stages-с-дугами-в-run-history.md#что-строить)
- Риски и пробелы test-ов: возврат поздним красным CI на том же head-е ряд подписывает `reason unknown`, путь 01 —
  `ci-finished`; расхождение названо в «Итог». Mutant «строка `Gate <слово>` не читается» — красный.

## 3. Слово Gate в причине span-а

Code: `src/shared/flight-recorder/spans.ts:421-423` · key lines: 421, 423

```ts
      outcome: back ? (stage.rework && failure ? 'rejected' : 'stopped') : 'ok',
      // A failure mark that stands for the Gate's verdict (a `review` status agreeing with it) is named by the Gate's word.
      reason: back ? (stage.rework && failure ? (event.reason ?? (event.gate === 'REJECTED' || event.gate === 'NARROW' ? `Gate ${event.gate}` : `${event.mark}: failure`)) : `back to ${stageLabel(pipeline[stage.index] ?? pipeline[0] ?? { kind: 'queued' })}`) : null,
```

- Что делает: статус `review` head-а, согласный с последним словом Gate, приходит из GitHub отметкой с `gate` и без
  причины (`from-github.ts`). Раньше span писал в причину `review: failure`, теперь — `Gate REJECTED` или
  `Gate NARROW`. Остальные причины не меняются.
- Почему здесь: ревью round 1 PR-а — ряд подписывал такой возврат `review`, а путь Ticket-а 01 — `Gate REJECTED`;
  слово Gate есть только в событии, а ряд видит лишь span.
- Без него: одна и та же дуга в ряду Run history и в пути Ticket-а называлась бы по-разному.
- Требование: [Что строить, пункт 2](../issues/02-ряд-stages-с-дугами-в-run-history.md#что-строить)
- Риски и пробелы test-ов: правка `spans.ts` — вне «Где в коде» Ticket-а; её потребовал вердикт. Причину span-а видит
  и Detail panel Stage — там теперь тоже `Gate REJECTED`. Test «names the Gate’s word of a `review` status on the head,
  as the path does» сверяет дуги ряда с путём 01 на одних событиях; mutant без этой ветки — красный.

## 4. Ряд из spans теми же функциями, что путь

Code: `src/shared/flight-recorder/ticket-path.ts:375-403` · key lines: 379, 382, 392, 396, 401

```ts
  const closing = stages.map((span, index): PathReturn | null => {
    const next = stages[index + 1]
    const from = span.stages.at(-1)
    if (next === undefined || from === undefined || (span.outcome !== 'rejected' && span.outcome !== 'stopped')) return null
    const to = targetOf(span, next, seen)
    if (!seen.has(to.id)) seen.set(to.id, to.label)
    const cause = spanCauseOf(span, next)
    return { at: span.until, from, fromLabel: seen.get(from) ?? from, to: to.id, toLabel: to.label, cause, label: labelOf(cause), approx: span.endSource === 'git' }
  })
  const returns = closing.filter((item): item is PathReturn => item !== null)
  // The order: each Stage of a span after the one placed before it; the target of a return before the Stage left,
  // and before any Stage placed whose kind comes after its own in the catalogue (kindRank).
  const order: string[] = []
  const place = (id: string, at: number): number => {
    if (!order.includes(id)) order.splice(at, 0, id)
    return order.indexOf(id) + 1
  }
  const before = (to: string, from: string): number => {
    const rank = kindRank(to)
    const later = rank === null ? -1 : order.findIndex((id) => (kindRank(id) ?? -1) > rank)
    const left = order.indexOf(from)
    return later === -1 ? left : Math.min(later, left)
  }
  let anchor = 0
  stages.forEach((span, index) => {
    const back = index === 0 ? null : (closing[index - 1] ?? null)
    if (back !== null) anchor = place(back.to, before(back.to, back.from))
    for (const id of span.stages) anchor = place(id, anchor)
  })
```

- Что делает: возврат — это span `rejected` или `stopped`, за которым идёт следующий span. Откуда — последняя Stage
  span-а; куда — Stage, которую называет сам span (`targetOf`): `rejected` ведёт в Implementing, `stopped` пишет
  `back to <Stage>`. Порядок Stages собирается вставкой: Stage, пройденная вперёд, — после предыдущей; Stage, куда
  Ticket впервые попал возвратом, — перед Stage, откуда он вернулся, и перед уже стоящей Stage более позднего вида в
  `STAGE_KINDS`. Stages с временем и попытками и дуги со счётом дальше собирают `stagesInRow` и `arcsOf` — те же
  функции, что у пути 01; Stage, куда привели только возвраты, получает коробку со временем 0.
- Почему здесь: «Ряд строится из уже посчитанных spans run-а через модель Ticket-а 01. Нового чтения нет» — пункт 2
  «Что строить». Pipeline-а в `RunView` нет, поэтому порядок берётся из ряда и каталога видов Stage.
- Без него: дуга шла бы в первую Stage следующего span-а — мимо Stage, пройденной за нулевое время; у Ticket-а,
  подхваченного продолженным run-ом в Agent review, Implementing стояла бы правее Agent review, и дуга назад шла бы
  вправо.
- Требование: [Что строить, пункт 2](../issues/02-ряд-stages-с-дугами-в-run-history.md#что-строить)
- Риски и пробелы test-ов: у check-а места в `STAGE_KINDS` нет — Stage-check, впервые достигнутая возвратом, встаёт
  только перед Stage, откуда вернулся. Возврат, у которого нет span-а ни до, ни после, ряд не видит. Test-ы round 1 в
  `test/unit/ticket-path.test.ts` (describe «the row of a Run’s Stage spans, round 1») держат порядок, цель дуги,
  коробку без времени и запасной путь `next.stages[0]`.

## 5. Вид ряда: Stages текстом, дуги картинкой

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
  глаз. axe в e2e смотрит ряд Ticket-а 07 без возвратов и, на варианте ответов `gh` `test/e2e/night-returns.ts`,
  ряд с двумя дугами в Detail panel и во вкладке Rounds; e2e идёт только в CI.

## 6. Вкладка Rounds: только Ticket-ы с возвратами

Code: `src/renderer/flight-recorder/LimitsBlock.tsx:203-223` · key lines: 205, 209, 210, 214, 219

```tsx
function StageReturns({ view }: { view: RunView }) {
  const { spans } = view.timeline
  const rows = useMemo(
    () =>
      spans.flatMap((span) => {
        if (span.kind !== 'ticket') return []
        const row = stageRowOfTicket(span, spans)
        return row.returnCount > 0 ? [{ span, row }] : []
      }),
    [spans],
  )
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
  возврат; без таких Ticket-ов блока нет. Ряд берётся из `view.timeline.spans` — того, что экран уже держит, и
  пересчитывается только при новых spans (`useMemo`).
- Почему здесь: Ticket называет `LimitsBlock.tsx` вкладкой Rounds в «Где в коде». Почему только Ticket-ы с
  возвратами — not recorded в Ticket-е; это выбор, названный в «Итог».
- Без него: вкладка Rounds по-прежнему показывала бы только повторы работы, без возвратов Stage.
- Требование: [Что строить, пункт 1](../issues/02-ряд-stages-с-дугами-в-run-history.md#что-строить)
- Риски и пробелы test-ов: вкладка Rounds есть, только когда прочитан ledger run-а (`ledger.read`); без него ряда во
  вкладке нет, он остаётся в Detail panel.

## 7. Как проверено

- До кода: `node scripts/vitest-electron.mjs test/unit/ticket-path.test.ts` — exit 1 (`stageRowOfSpans is not a
  function`); `test/unit/flight-recorder-detail.test.tsx` — exit 1, 4 test-а ряда красные;
  `test/unit/flight-recorder-view.test.tsx` — exit 1, ряда во вкладке Rounds нет.
- Ревью round 1, до кода: `test/unit/ticket-path.test.ts` — exit 1, 4 новых test-а красные (порядок, слово Gate,
  цель дуги, коробка без времени).
- После: 48 файлов unit и contract test-ов модулей `src/shared/flight-recorder` и `src/renderer/flight-recorder`
  (с новым `test/contract/flight-recorder-night-returns.test.ts`) — exit 0. `pnpm typecheck`, `pnpm lint` — exit 0.
- Мутанты первого раунда 6 из 6 красные: новый commit и «reason unknown» переставлены; `done` не учитывается; во
  вкладке Rounds все Ticket-ы; ряд у любого span-а, не только Ticket-а; дуги без возвратов; `NARROW: REJECTED`
  читается как NARROW.
- Мутанты round 1 9 из 9 красные: `rejected` не ведёт в Implementing; запасной путь `next.stages[0]` →
  `next.stages.at(-1)`; цель возврата встаёт у якоря, а не перед Stage, откуда вернулся; нет коробки без времени;
  строка `Gate <слово>` не читается; `spans.ts` не пишет слово Gate; `idOfLabel` без каталога видов; порядок без
  `kindRank`; слово `now` живого run-а.
- e2e `test/e2e/flight-recorder-detail.spec.ts` с axe — только в CI.

## Проверить себя

1. Почему ряд в Run history не вызывает `runTicketPath` модели 01, а строится из spans?
   - Ответ: у экрана нет событий Ticket-а — main отдаёт только timeline, а Ticket запрещает новое чтение; поэтому ряд
     берёт spans, а Stages и дуги собирает теми же `stagesInRow` и `arcsOf`.
   - Строки: `src/shared/flight-recorder/ticket-path.ts:375-403`
2. Когда возврат подписан `reason unknown`, а когда `new commit · reason unknown`?
   - Ответ: если span закрыт не отметкой `failure`, ряд сравнивает head этого и следующего span-а: другой head — новый
     commit, тот же — причина неизвестна.
   - Строки: `src/shared/flight-recorder/ticket-path.ts:319-321`
3. Почему дуга не берёт цель из первой Stage следующего span-а?
   - Ответ: Stage, в которую Ticket вернулся, могла пройти за нулевое время, и span-а у неё нет; цель называет span,
     закрытый возвратом: `rejected` — Implementing, `stopped` — `back to <Stage>`.
   - Строки: `src/shared/flight-recorder/ticket-path.ts:346-352`
4. Почему у Ticket-а без возвратов нет дуг, но есть строка текста?
   - Ответ: дуги — картинка с `aria-hidden`; строка `No returns to an earlier Stage.` говорит то же самое словами, в том
     числе screen reader-у.
   - Строки: `src/renderer/flight-recorder/StageRow.tsx:86-100`

## 8. Что нашёл review и что осталось

> VERIFIED
>
> Round 3 (narrow, one lens: tests) of worfy-ticket-path 02 (the Stages row with return arcs in Run history), head 22ff504a0, only the CI fix delta 8cae16e2f..22ff504a0 after land 650 went red.
>
> - Cause (a), the no-github-git guard: the fixture literal `event: 'push', sha` matched the NETWORK rule; the `newHead()` helper with `'push' as const` no longer matches, and test/unit/no-github-git.test.ts is unchanged.
> - Cause (b), 0 arcs in e2e: confirmed. With no Harness in the e2e home, locateHarness gives kind none and binDir `<claudeHome>/bin` (src/main/harness/locate.ts:71-78). Without a `profile` file the account is null, and Gate comments are not counted as verdicts (src/shared/flight-recorder/from-github.ts:157). The stand-in profile (shebang-less, run through node on every OS, src/main/workflow/profile.ts:221-230) answers the account. test/e2e/pipeline.spec.ts:98 uses the same path.
> - The stand-in lives only in that test's scratch. Other readers (PR badges, PR inbox) exit at once on the gh stand-in, as before.
> - Mutant: contract test with account null is red (exit 1); the unchanged copy is green.
> - Not verified: the e2e itself (CI only).
> - Ran (reviewer): no-github-git + flight-recorder-detail + flight-recorder-night-returns: exit 0, 38 tests.
>
> Review depth: medium — ticket «Кто:» line
> Review tokens: 76643

Code: `src/main/harness/locate.ts:71-78` · key lines: 71

```ts
  const legacy = { binDir: legacyBin, gateDir: join(homes.claudeHome, 'gate'), harnessHome: homes.harnessHome, checked }
  if (isFile(checked[0])) return { kind: 'legacy', ...legacy }
  if (isFile(checked[1]) && isWorfyPlugin(pluginDir)) {
    return { kind: 'plugin', binDir: pluginBin, gateDir: join(homes.harnessHome, 'gate'), harnessHome: homes.harnessHome, checked }
  }
  return { kind: 'none', ...legacy }
}

```

Code: `src/shared/flight-recorder/from-github.ts:157-157` · key lines: 157

```ts
  const words: { at: Iso; gate: GateWord }[] = []
```

Code: `src/main/workflow/profile.ts:221-230` · key lines: 221

```ts
  const shebang = await firstLine(script)
  // Not readable by worfy: on macOS and Linux it is started by itself, as before scripts were Node,
  // and the system says whether it may run; on Windows node is the only way, and says why it fails.
  if (shebang === null && process.platform !== 'win32') return { file: script, args: [...args] }
  if (shebang !== null && shebang.startsWith('#!') && !/\bnode\b/u.test(shebang)) {
    if (process.platform === 'win32') throw new HarnessScriptStartError('NOT_NODE', `this Harness's ${basename(script)} is not a Node script — update the Harness (${script})`)
    return { file: script, args: [...args] }
  }
  const node = await nodeOnPath(env)
  if (node === null) throw new HarnessScriptStartError('NODE_NOT_FOUND', `${NODE_NOT_FOUND}: ${script} is not run`)
```

Code: `test/e2e/pipeline.spec.ts:98-98` · key lines: 98

```ts
  writeFileSync(join(claudeHome, 'bin', 'profile'), profileJsonScript(JSON.stringify(profile)))
```
