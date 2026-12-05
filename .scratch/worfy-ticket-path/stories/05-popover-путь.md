# Code story — worfy-ticket-path 05: Popover «путь»: ряд Stages с дугами и список попыток, по нажатию на `↺N`

Kind: pr · Epic: worfy-ticket-path · Ticket: 05 · PR: - · Language: ru

## 1. Что было не так

Путь Ticket-а нигде на Canvas не был виден. Карточка показывала `↺N` (Ticket 04), а reader в main (Ticket 03) уже
держал путь целиком, но открыть его было нечем: флаг был меткой `role="img"`, не кнопкой.

- Требование: [Что происходит](../issues/05-popover-путь.md#что-происходит)

## 2. Флаг `↺N` и кнопка Ticket-а в Done — trigger popover-а kit-а

Code: `src/renderer/pipeline/Stepper.tsx:203-240` · key lines: 203, 210, 215, 221, 230

```tsx
      {path !== undefined && (returns > 0 || stage.rework) ? (
        // A press on the flag — a click or a key — opens the Ticket's path (worfy-ticket-path ticket 05).
        <TicketPathPopover
          pathOf={path}
          flag={
            <button
              type="button"
              className="w-stepper__flag w-stepper__flag--rework w-stepper__flag--button nodrag nokey"
              data-testid="stepper-rework"
              data-returns={returns > 0 ? returns : undefined}
              aria-label={`${returns > 0 ? `${returnsText(returns)} to an earlier Stage` : 'rework'}: show the path`}
              title={`${returns > 0 ? `${returnsText(returns)} to an earlier Stage` : 'rework: Implementing again after a failed mark'}. Show the path`}
              {...KEEP_FROM_NODE}
            >
              ↺{returns > 0 ? returns : ''}
            </button>
          }
        />
      ) : path !== undefined && stage.kind === 'done' ? (
        // A Ticket in Done whose path main has not read (after a restart only Tickets in work are polled): a button
        // that opens it, and the popover reads it: `↺` in the colours of done, not of rework — whether it went back is
        // not known yet. As wide as `↺`, which the Card's height counts (canvas/ticket-card.ts).
        <TicketPathPopover
          pathOf={path}
          flag={
            <button
              type="button"
              className="w-stepper__flag w-stepper__flag--path w-stepper__flag--button nodrag nokey"
              data-testid="stepper-path"
              aria-label="Show the path"
              title="Show the path: the Stages of the Ticket, where it went back and why"
              {...KEEP_FROM_NODE}
            >
              ↺
            </button>
          }
        />
      ) : returns > 0 ? (
```

- Что делает: когда карточка передаёт `path` (`TicketNode.tsx`), флаг — `<button>`, и popover kit-а (`inNode`, как
  «N sessions») открывается щелчком или клавишей. Ticket в Done, чей путь не прочитан, получает на этом месте серый `↺`:
  popover прочтёт путь по запросу. Оба варианта стоят в одной позиции дерева, так что приход счёта (`↺N`) не закрывает
  открытый popover. `KEEP_FROM_NODE` останавливает клик и двойной клик, `nodrag` — перетаскивание, `nokey` — Enter,
  Space и стрелки React Flow. Без `path` флаг остаётся прежней меткой.
- Почему здесь: Ticket называет `Stepper.tsx` «место нажатия» и `session-history.tsx` образцом. Кнопка для Done —
  review round 1: spec читает путь Ticket-а в Done «по запросу, при открытии popover-а», а после перезапуска флага у
  такого Ticket-а нет. Почему открывает и голый `↺` — выбор, записанный в «Итог».
- Без него: путь не открыть; клик выделял бы Node, двойной — открывал бы focus mode, Enter выделял бы Node, стрелки в
  popover-е двигали бы его; у Ticket-а в Done после перезапуска не было бы места нажатия.
- Требование: [Что строить, пункты 1 и 3](../issues/05-popover-путь.md#что-строить)
- Риски и пробелы test-ов: что popover встаёт поверх соседних Node-ов, проверяет только e2e
  `test/e2e/ticket-path-popover.spec.ts`, локально он не запускался. Mutant-ы «без `KEEP_FROM_NODE`», «без `nokey` у
  кнопки», «без ветки Done» и «карточка не передаёт `path`» — красные.

## 3. Наведение не прячет флаг

Code: `src/renderer/pipeline/stepper.css:128-147` · key lines: 132, 138, 142

```css
/* The flag as the button of the popover «path» (TicketPath.tsx): the same mark, pressable. Longhands, not `font`: the
   shorthand would undo the flag's 14 px line. Hover keeps the colours (their contrast) and rings the mark. */
.w-stepper__flag--button {
  border: 0;
  font-family: inherit;
  font-size: inherit;
  font-weight: inherit;
  cursor: pointer;
}
.w-stepper__flag--button:hover {
  box-shadow: inset 0 0 0 1px currentColor;
}
/* The path button of a Ticket in Done whose path is not read: `↺` in the colours of done, not of rework. */
.w-stepper__flag--path {
  background: var(--done-bg);
  color: var(--done-text);
}
.w-stepper__flag--button:focus-visible {
  outline: 2px solid var(--accent);
  outline-offset: 1px;
```

- Что делает: при наведении фон и цвет текста остаются цветами флага, меняется только обводка. Шрифт наследуется
  longhand-свойствами, и строка флага остаётся 14 px.
- Почему здесь: review round 1 — фон `--blocked-ring` при тексте `--blocked-text` давал в тёмной теме контраст 1:1,
  в светлой около 2.8:1.
- Без него: `↺3` исчезал бы под курсором в тёмной теме, а флаг-кнопка была бы на 2 px выше флага-метки.
- Требование: [Что строить, пункт 4](../issues/05-popover-путь.md#что-строить)
- Риски и пробелы test-ов: test читает `stepper.css` и `tokens.css` и считает контраст в покое и при наведении в обеих
  темах; вид в самом приложении проверяет только e2e.

## 4. Путь: спросить при открытии, дождаться прочитанного

Code: `src/renderer/pipeline/TicketPath.tsx:50-75` · key lines: 59, 64, 67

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
      // A Linked machine out of reach reads «<Machine> is unreachable», without the channel's name.
      if (!result.ok) setView({ kind: 'failed', reason: readableReason(result.error) })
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

## 5. Возврат под попыткой, которую он закончил

Code: `src/renderer/pipeline/TicketPath.tsx:91-104` · key lines: 100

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
```

- Что делает: в списке «Attempts» строка «back to `<Stage>` · `<причина>`» встаёт под попыткой, которую возврат
  закончил. Время возврата равно началу следующей попытки, поэтому сравнение строгое.
- Почему здесь: Ticket требует «список попыток по времени, с причиной каждого возврата»; в модели пути (Ticket 01)
  попытки и возвраты — два отдельных списка, связи между ними нет.
- Без него: причина стояла бы под следующей попыткой — той, в которую Ticket вернулся.
- Требование: [Что строить, пункт 2](../issues/05-popover-путь.md#что-строить)
- Риски и пробелы test-ов: возврат со Stage, пройденной за нулевое время, встаёт под последней попыткой до него.
  Mutant `<=` вместо `<` — красный test «lists the attempts by time…».

## 6. У CI — запуски и красные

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

## 7. Место для кнопки Ticket-а в Done в высоте карточки

Code: `src/renderer/canvas/ticket-card.ts:305-310` · key lines: 309

```ts
  const flag = flagOf('↺')
  // The rework flag: `↺N` on any Stage once the path has returns (worfy-ticket-path ticket 04), else `↺` while in work.
  // Done without returns has the path button `↺` instead (ticket 05), as wide.
  const returns = card.returns ?? 0
  const rework = returns > 0 ? [flagOf(`↺${returns}`)] : card.state === 'work' || card.state === 'blocked' || card.state === 'done' ? [flag] : []
  const flags = [...rework, ...(card.state === 'blocked' ? [flag] : [])]
```

- Что делает: высота карточки Ticket-а в Done без счёта учитывает серый `↺`. С `returns` 0 и без счёта высота по-прежнему
  одна и та же — правило Ticket-а 04.
- Почему здесь: карточка ничего не режет «…» (worfy-canvas ticket 18), и её высоту считает `ticket-card.ts` из того же,
  что рисует Stepper.
- Без него: у Ticket-а в Done с очень длинным именем последней Stage строка Stepper-а с кнопкой переносилась бы за
  посчитанную высоту.
- Требование: [Что строить, пункт 3](../issues/05-popover-путь.md#что-строить)
- Риски и пробелы test-ов: test «a Ticket in Done without returns has the room of its path button» был красным до правки
  (3 символа разницы вместо 1).

## 8. Как проверено

- `node scripts/vitest-electron.mjs test/unit/ticket-path-popover.test.tsx` — в первом раунде до кода 11 из 12 test-ов
  красные; в review round 1 до правки 7 новых красных; после — exit 0, 23 test-а.
- Новый test места в `test/unit/ticket-card.test.tsx` — красный до правки `ticket-card.ts`, после — exit 0.
- `node scripts/vitest-electron.mjs` на 42 файла unit и contract test-ов модулей, которые правит PR (Stepper, карточка,
  Canvas, Run history, popover kit-а, `ticketPath`, контраст, feature pages) — exit 0, 1313 test-ов.
- `pnpm typecheck` — exit 0; `pnpm lint` — exit 0; `node scripts/check-feature-docs.mjs` — exit 0.
- Mutant-ы, все красные. Первый раунд: `<=` в `returnsByAttempt`, без фильтра по Ticket-у, ответ `reading` затирает путь,
  `current` всегда `null`, без строки CI, карточка без `path`. Review round 1: без `KEEP_FROM_NODE`, без `nokey` у
  кнопки, без `nokey` у popover-а, без ветки Done, `current` без проверки Done.
- Gate fast и e2e локально не запускались (бриф: Mac занят eval-ом, e2e только в CI).

## Проверить себя

1. Почему popover Ticket-а в Done не остаётся на «Reading …», если main ответил `reading`?
   - Ответ: popover подписан на `ticketPath.changed` своего Project-а и Ticket-а и заменяет индикатор путём, который
     main пришлёт после чтения.
   - Строки: `src/renderer/pipeline/TicketPath.tsx:50-75`
2. Почему Enter на `↺N` не выделяет Node, а стрелки внутри popover-а его не двигают?
   - Ответ: у кнопки и у popover-а класс `nokey`; React Flow пропускает клавиши, пришедшие из элемента под `.nokey`.
   - Строки: `src/renderer/pipeline/Stepper.tsx:203-240`
3. Почему popover, открытый с серого `↺` Ticket-а в Done, не закрывается, когда приходит счёт возвратов?
   - Ответ: обе кнопки — `TicketPathPopover` в одной позиции дерева; React сохраняет его состояние, меняется только кнопка.
   - Строки: `src/renderer/pipeline/Stepper.tsx:203-240`

## 9. Что нашёл review и что осталось

> VERIFIED
>
> Round 2 of PR #2658 (worfy-ticket-path/05, the path popover), head 5e0cb3d89, both lenses.
> - r1 item 1 fixed: hover keeps the background and adds a border; contrast 5.1:1 light, 8.4:1 dark; the flag is 14 px again (`stepper.css:131-139`); a mutant restoring the old hover fails 2 contrast tests.
> - r1 item 2 fixed: `nokey` on the flag buttons (`Stepper.tsx:210`, `:230`) and the popover (`TicketPath.tsx:213`); mutants without either fail `ticket-path-popover.test.tsx:381`.
> - r1 item 3 fixed: `KEEP_FROM_NODE` (`Stepper.tsx:68`); a mutant without `stopPropagation` fails `:368`; the e2e checks the Node gets no `selected` class.
> - r1 item 4 fixed: a grey ↺ «Show the path» on a Done card (`Stepper.tsx:221`); nothing is read while closed; `ticketPath.get` on open, then «Reading…»; no render loop; an open popover stays open when ↺ becomes ↺N (a mutant forcing a remount fails `:321`); the card height reserves the button (`ticket-card.ts:309`, mutant fails `ticket-card.test.tsx:839`).
> - Lows fixed: `current` without Done (mutant fails `:202`), `readableReason` (`:258`), `h3` title.
> Noted (low, not blocking): `docs/features/workflow.md:403-407` says the grey ↺ is on a Done Ticket whose path was not read — it is also there when the path was read with 0 returns; `ticket-card.ts:309` reserves by the Ticket status while the button follows the Done Stage of the Pipeline (differs only for a Pipeline without Closing).
> Ran: touched unit tests 97/97 exit 0; typecheck exit 0; story-check exit 0; 7 mutants red; trees clean.
>
> Review depth: medium — ticket «Кто:» line
> Review tokens: 298518

Code: `docs/features/workflow.md:403-407` · key lines: 403

```md
**The path of a Ticket.** On a Ticket's Card the stepper's `↺3` — or `↺` while the path is not read yet — is a button. A
Ticket in Done whose path worfy has not read (after a restart only Tickets in work are read) has a grey `↺` in the
colours of done instead, labelled `Show the path` for a screen reader; once read with returns it shows `↺3`. A click,
or Enter or Space on the button, opens the popover `Path of <epic>/<NN>` on the Card, over the Nodes next to it,
without selecting the Node; keys pressed in the popover do not select or move the Node either:
```
