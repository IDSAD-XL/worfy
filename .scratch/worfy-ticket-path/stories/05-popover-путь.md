# Code story — worfy-ticket-path 05: Popover «путь»: ряд Stages с дугами и список попыток, по нажатию на `↺N`

Kind: pr · Epic: worfy-ticket-path · Ticket: 05 · PR: - · Language: ru

## 1. Что было не так

Путь Ticket-а нигде на Canvas не был виден. Карточка показывала `↺N` (Ticket 04), а reader в main (Ticket 03) уже
держал путь целиком, но открыть его было нечем: флаг был меткой `role="img"`, не кнопкой.

- Требование: [Что происходит](../issues/05-popover-путь.md#что-происходит)

## 2. Флаг `↺N` — trigger popover-а kit-а

Code: `src/renderer/pipeline/Stepper.tsx:193-213` · key lines: 193, 195, 198, 203, 206

```tsx
      {path !== undefined && (returns > 0 || stage.rework) ? (
        // A press on the flag — a click or a key — opens the Ticket's path (worfy-ticket-path ticket 05).
        <TicketPathPopover
          pathOf={path}
          flag={
            <button
              type="button"
              className="w-stepper__flag w-stepper__flag--rework w-stepper__flag--button nodrag"
              data-testid="stepper-rework"
              data-returns={returns > 0 ? returns : undefined}
              aria-label={`${returns > 0 ? `${returnsText(returns)} to an earlier Stage` : 'rework'}: show the path`}
              title={`${returns > 0 ? `${returnsText(returns)} to an earlier Stage` : 'rework: Implementing again after a failed mark'}. Show the path`}
              // The click is the popover's, not the Node's: it must not select or open the Node.
              onClick={(event) => event.stopPropagation()}
              onDoubleClick={(event) => event.stopPropagation()}
            >
              ↺{returns > 0 ? returns : ''}
            </button>
          }
        />
      ) : returns > 0 ? (
```

- Что делает: когда карточка передаёт `path` (`TicketNode.tsx`), флаг — `<button>`, и popover kit-а (`inNode`, как
  «N sessions») открывается щелчком или клавишей. Клик и двойной клик не доходят до Node, `nodrag` не даёт его тащить.
  Без `path` флаг остаётся прежней меткой.
- Почему здесь: Ticket называет `Stepper.tsx` «место нажатия» и `session-history.tsx` образцом; кнопка и
  `stopPropagation` повторяют `SessionHistoryButton`. Почему открывает и голый `↺` — выбор, записанный в «Итог»: до
  первого чтения пути иначе нажимать не на что.
- Без него: путь не открыть; клик по флагу выделял бы Node, двойной — открывал бы focus mode.
- Требование: [Что строить, пункт 1](../issues/05-popover-путь.md#что-строить)
- Риски и пробелы test-ов: что popover встаёт поверх соседних Node-ов, проверяет только e2e
  `test/e2e/ticket-path-popover.spec.ts`, локально он не запускался. Ширина кнопки против прежнего `span` в
  настоящей вёрстке тоже видна только в e2e (`checks-badges.spec.ts` меряет Stepper). Mutant «карточка не передаёт
  `path`» — красные два test-а карточки.

## 3. Путь: спросить при открытии, дождаться прочитанного

Code: `src/renderer/pipeline/TicketPath.tsx:50-74` · key lines: 59, 64, 67

```tsx
function useTicketPath(ref: TicketPathRef): View {
  const { projectId, epic, num } = ref
  const [view, setView] = useState<View>({ kind: 'reading' })
  useEffect(() => {
    let live = true
    const name = nameOf({ epic, num })
    let unsubscribe: () => void = () => undefined
    try {
      unsubscribe = subscribe('ticketPath.changed', (event) => {
        if (live && event.projectId === projectId && event.ticket === name && event.state.state !== 'reading') setView(viewOf(event.state))
      })
    } catch (error) {
      console.error('ticketPath.changed: cannot subscribe', error)
    }
    void invoke('ticketPath.get', { projectId, epic, num }).then((result) => {
      if (!live) return
      if (!result.ok) setView({ kind: 'failed', reason: result.error })
      else if (result.value.state !== 'reading') setView(viewOf(result.value))
    })
    return () => {
      live = false
      unsubscribe()
    }
  }, [projectId, epic, num])
  return view
```

- Что делает: содержимое popover-а рисуется только пока он открыт, поэтому каждое открытие спрашивает `ticketPath.get`.
  Ticket в работе reader отдаёт сразу. Ticket в Done main читает по запросу и отвечает `reading`: на экране «Reading the
  path of …», пока путь не придёт событием `ticketPath.changed` этого Project-а и этого Ticket-а. Ответ `reading`
  никогда не затирает путь, пришедший раньше.
- Почему здесь: пункт 3 Ticket-а — индикатор чтения у Ticket-а в Done; spec — «у Ticket-а в Done путь читается по
  запросу, при открытии popover-а». Подписка до запроса — чтобы событие не пришло раньше, чем его ждут.
- Без него: popover Ticket-а в Done был бы пустым до следующего открытия, а путь чужого Ticket-а мог бы встать на его
  место.
- Требование: [Что строить, пункт 3](../issues/05-popover-путь.md#что-строить)
- Риски и пробелы test-ов: события доходят до окна, только пока оно держит Project открытым; popover держит его сам
  (`useTicketReturns` в `PathContent`). Mutant-ы «без фильтра по Ticket-у» и «ответ `reading` затирает путь» — красные.

## 4. Возврат под попыткой, которую он закончил

Code: `src/renderer/pipeline/TicketPath.tsx:90-104` · key lines: 99

```tsx
/**
 * The returns each attempt ended with: a return belongs to the last attempt that started before it. A return is the
 * moment one attempt ends and the next starts, so the attempt it ended is the one before that start.
 */
function returnsByAttempt(attempts: readonly PathAttempt[], returns: readonly PathReturn[]): PathReturn[][] {
  const by = attempts.map((): PathReturn[] => [])
  for (const item of returns) {
    let index = 0
    attempts.forEach((each, at) => {
      if (each.start < item.at) index = at
    })
    by[index]?.push(item)
  }
  return by
}
```

- Что делает: в списке «Attempts» строка «back to `<Stage>` · `<причина>`» встаёт под попыткой, которую возврат
  закончил. Время возврата равно началу следующей попытки, поэтому сравнение строгое.
- Почему здесь: Ticket требует «список попыток по времени, с причиной каждого возврата»; в модели пути (Ticket 01)
  попытки и возвраты — два отдельных списка, связи между ними нет.
- Без него: причина стояла бы под следующей попыткой — той, в которую Ticket вернулся.
- Требование: [Что строить, пункт 2](../issues/05-popover-путь.md#что-строить)
- Риски и пробелы test-ов: возврат со Stage, пройденной за нулевое время, встаёт под последней попыткой до него.
  Mutant `<=` вместо `<` — красный test «lists the attempts by time…».

## 5. У CI — запуски и красные

Code: `src/renderer/flight-recorder/StageRow.tsx:44-50` · key lines: 44, 47

```tsx
      {stage.ci !== null ? (
        // CI's runs and red ones (the popover «path», worfy-ticket-path ticket 05): red CI is no return, it stays in CI.
        <span className="w-stage-row__ci" data-testid="stage-row-ci">
          {stage.ci.runs === 1 ? '1 run' : `${stage.ci.runs} runs`}, {stage.ci.red} red
        </span>
      ) : null}
    </li>
```

- Что делает: ряд Stages Ticket-а 02 теперь пишет у Stage с подсчётом CI «4 runs, 1 red». Popover рисует путь тем же
  `StageRowView`, а не своим рядом.
- Почему здесь: Ticket требует «у CI — число запусков и красных»; spec — «красный CI — не возврат». Ряд с дугами уже
  есть в `StageRow.tsx`; файла нет в «Где в коде», это записано в «Итог».
- Без него: ряд показывал бы у CI только попытки, а красные запуски были бы не видны.
- Требование: [Что строить, пункт 2](../issues/05-popover-путь.md#что-строить)
- Риски и пробелы test-ов: в Run history `ci` у Stage spans всегда `null`, там строка не появляется; test-ы Run history
  (`flight-recorder-detail`, `flight-recorder-view`) зелёные. Mutant «строки нет» — красный.

## 6. Как проверено

- `node scripts/vitest-electron.mjs test/unit/ticket-path-popover.test.tsx` — до кода 11 из 12 test-ов красные, после —
  exit 0 (13 test-ов вместе с повторным открытием).
- `node scripts/vitest-electron.mjs` на 40 файлов unit и contract test-ов модулей, которые правит PR (Stepper, карточка,
  Canvas, Run history, popover kit-а, `ticketPath`, feature pages) — exit 0, 1122 test-а.
- `pnpm typecheck` — exit 0; `pnpm lint` — exit 0; `node scripts/check-feature-docs.mjs` — exit 0.
- Mutant-ы, все красные: `<=` в `returnsByAttempt`, без фильтра по Ticket-у, ответ `reading` затирает путь, `current`
  всегда `null`, без строки CI, карточка без `path`.
- Gate fast и e2e локально не запускались (бриф: Mac занят eval-ом, e2e только в CI).

## Проверить себя

1. Почему popover Ticket-а в Done не остаётся на «Reading …», если main ответил `reading`?
   - Ответ: popover подписан на `ticketPath.changed` своего Project-а и Ticket-а и заменяет индикатор путём, который
     main пришлёт после чтения.
   - Строки: `src/renderer/pipeline/TicketPath.tsx:50-74`
2. Под какой попыткой стоит возврат, случившийся в момент начала попытки `#2` Implementing?
   - Ответ: под предыдущей попыткой — той, которую он закончил: попытка `#2` началась не раньше возврата.
   - Строки: `src/renderer/pipeline/TicketPath.tsx:90-104`
3. Почему щелчок по `↺N` не открывает focus mode карточки?
   - Ответ: клик и двойной клик флага останавливаются на кнопке и не доходят до обработчика карточки.
   - Строки: `src/renderer/pipeline/Stepper.tsx:193-213`
