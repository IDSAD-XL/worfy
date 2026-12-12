# Code story — worfy-agent-turn 08: Входы в Sequence — ход в OpenedSession, Run history и Work track

Kind: pr · Epic: worfy-agent-turn · Ticket: 08 · PR: - · Language: ru

## 1. Что было не так

Sequence открывался только переключателем в шапке Session view и всегда на последнем ходе. Run history во вкладке Links
открывал transcript Orchestrator-а с конца, Span panel Work track кнопки в Sequence не имела. У волны, запущенной
вручную, Run history нет вовсе, так что до хода её агента не было пути, кроме листания.

- Требование: [Что происходит](../issues/08-входы-в-sequence.md#что-происходит)

## 2. Ход в `OpenedSession` и «Back» один раз

Code: `src/renderer/session/navigation.ts:219-239` · key lines: 228, 236, 238

```ts
let turnAsks = 0

/**
 * Shows the Session view on `opened` in its Sequence view at the moment `at` of a turn (OpenedTurn), with «Back» to
 * the view shown now, called `backName` — none when the Session view itself asks.
 */
export function openSessionTurn(opened: OpenedSession, at: number, backName: string): void {
  const from = useNavigation.getState().view
  turnAsks += 1
  openSession({ ...opened, turn: from === 'session' ? { at, seq: turnAsks } : { at, seq: turnAsks, back: { view: from, name: backName } } })
}

/** «Back» of the Sequence view opened on a turn: to the view it was opened from, once; the Session keeps its turn. */
export function backFromTurn(projectId: string): void {
  const opened = useNavigation.getState().opened[projectId]
  const back = opened?.turn?.back
  if (opened?.turn === undefined || back === undefined) return
  const turn = { at: opened.turn.at, seq: opened.turn.seq }
  useNavigation.setState((state) => ({ opened: { ...state.opened, [projectId]: { ...opened, turn } } }))
  setView(back.view)
}
```

- Что делает: кладёт в `OpenedSession` момент хода, номер просьбы и вид, откуда открыли. «Back» возвращает туда и
  убирает `back`, ход у Session остаётся.
- Почему здесь: тикет называет `navigation.ts` и `OpenedSession` («ход: время начала или id сообщения»). Выбрано
  время: оба входа знают только начало span-а. Счётчик `seq` нужен, чтобы тот же момент, открытый снова, прицелился
  снова, — причина записана в комментарии `OpenedTurn`.
- Без него: Session view не узнала бы, какой ход показать, а кнопке «Back» некуда было бы вести.
- Требование: [Что строить, пункты 1 и 4](../issues/08-входы-в-sequence.md#что-строить)
- Риски и пробелы test-ов: Esc Run history после «Back» ведёт туда, откуда Run history открыли впервые, а не в
  Session — так задумано (test в `view-return.test.tsx`). Открытый из самой Session view ход «Back» не имеет.

## 3. Панель переключается на Sequence по новой просьбе

Code: `src/renderer/agent-turn/session-mode.ts:44-55` · key lines: 50, 53

```ts
/** `other`: the panel's own jump and its handler, or none; `turn`: the turn the panel was opened on, or none. */
export function useSessionMode(other: { jump: TranscriptJump | null; onJump: (row: HTMLElement, jump: TranscriptJump) => void } | null = null, turn?: Pick<OpenedTurn, 'at' | 'seq'>): SessionModeState {
  const [mode, setMode] = useState<SessionMode>('transcript')
  // A new ask of a turn: Sequence, aimed at its moment.
  const [aim, setAim] = useState<SequenceAim | null>(null)
  const [seenTurn, setSeenTurn] = useState<number | null>(null)
  if (turn !== undefined && turn.seq !== seenTurn) {
    setSeenTurn(turn.seq)
    setAim({ at: turn.at, seq: turn.seq })
    setMode('sequence')
  }
  const aimed = useCallback(() => setAim(null), [])
```

- Что делает: панель (`SessionPanel` и `ExternalSessionPanel`), получившая ход с новым `seq`, включает Sequence и
  держит `aim`, пока вид не скажет, что раздел в кадре (`aimed`).
- Почему здесь: режим панели уже живёт в `session-mode.ts` (Ticket 05); тикет называет `SessionView.tsx`, read-only
  Session рисует `ExternalSessionPanel.tsx`, поэтому обе панели передают ход сюда.
- Без него: Session view открывалась бы на Transcript, а человек, выбравший Transcript сам, при каждой перерисовке
  возвращался бы в Sequence.
- Требование: [Что строить, пункт 1](../issues/08-входы-в-sequence.md#что-строить)
- Риски и пробелы test-ов: у Product Session ход игнорируется — у её чата нет переключателя.

## 4. Ход по моменту, ранняя часть transcript-а дочитывается

Code: `src/renderer/agent-turn/SequenceView.tsx:85-115` · key lines: 89, 93, 105, 110

```tsx
  const [picked, setPicked] = useState<{ at: number; before: boolean } | null>(null)
  // The ask of a moment whose turn is picked, and that turn's start: its section is brought into view once drawn.
  const [aimedAt, setAimedAt] = useState<{ seq: number; start: number } | null>(null)
  const pending = aim !== null && aim.seq !== aimedAt?.seq
  const aimIndex = pending ? turnOfMoment(prompts, aim.at) : -1
  // Before the first message read: the earlier part of the transcript is read until the turn is there — or until a
  // read brings no event (it failed, or the file moved under it: useClaudeHome.ts keeps the part unread), which stops it.
  const [stuck, setStuck] = useState<number | null>(null)
  const readEarlier = pending && aimIndex === -1 && earlier !== undefined && stuck !== aim.seq
  if (pending && !readEarlier && prompts.length > 0) {
    // With nothing earlier to read, a moment before the first message opens the first turn.
    const target = prompts[Math.max(aimIndex, 0)]!.start!
    setAimedAt({ seq: aim.seq, start: target })
    setPicked({ at: target, before: false })
  }
  // The ask and the number of events when the last read was asked: the same number after it means it brought nothing.
  const asked = useRef<{ seq: number; count: number } | null>(null)
  // The panels give a new `earlier` on each render: one read per time it is not loading.
  const readOrStop = useEffectEvent(() => {
    if (aim === null) return
    if (asked.current?.seq === aim.seq && asked.current.count === events.length) {
      setStuck(aim.seq)
      return
    }
    asked.current = { seq: aim.seq, count: events.length }
    earlier?.load()
  })
  const loading = earlier?.loading === true
  useEffect(() => {
    if (readEarlier && !loading) readOrStop()
  }, [readEarlier, loading])
```

- Что делает: ход — последний с сообщением человека не позже момента. Если Transcript ещё не дочитал до него, вид
  читает ранний кусок, пока ход не появится; после выбора ход закреплён (`picked`), и новые сообщения его не сдвигают.
  Чтение, после которого событий не прибавилось (ошибка или файл сдвинулся — `useClaudeHome.ts` тогда оставляет
  `earlier` прежним), больше не повторяется: открывается первый прочитанный ход.
- Почему здесь: список ходов вид уже строит из событий Transcript (Ticket 05); ход Orchestrator-а в Run history
  начинается и с отчёта Subagent-а, а ход модели — только с сообщения человека, поэтому «последний не позже», а не
  точное совпадение.
- Без него: момент из Run history в начале длинного transcript-а открыл бы последний ход.
- Требование: [Что строить, пункт 2](../issues/08-входы-в-sequence.md#что-строить)
- Риски и пробелы test-ов: чтение, которое сдвинуло `earlier`, но не принесло событий, тоже остановит поиск, и
  откроется первый прочитанный ход, а не нужный. Test на остановку после пустого чтения есть (`sequence-view.test.tsx`).

## 5. Раздел момента — наверх и подсвечен, один раз на просьбу

Code: `src/renderer/agent-turn/SequenceView.tsx:261-272` · key lines: 262, 265, 271

```tsx
  // The lit section brought to the top, once per ask; the scroll that follows moves the window of rows drawn there.
  const litRow = lit === null ? -1 : rows.findIndex((row) => row.kind === 'section' && row.section === lit.section)
  const scrollToLit = useEffectEvent(() => {
    if (litRow === -1) return
    if (scroller.current !== null) scroller.current.scrollTop = tops[litRow]!
    onFocused?.()
  })
  // Only a new ask scrolls: the rows growing under a live turn leave the reader where they are.
  const litSeq = lit?.seq
  useLayoutEffect(() => {
    if (litSeq !== undefined) scrollToLit()
  }, [litSeq])
```

- Что делает: раздел, где лежит момент (`sectionAt` в `src/shared/agent-turn/model.ts`: последний раздел, начатый не
  позже момента), разворачивается, прокручивается наверх и получает `data-aimed`. Потом вид сообщает
  панели, что прицелился, и `aim` гаснет.
- Почему здесь: окно строк (`rowWindow`) берёт видимую часть из события scroll, поэтому достаточно выставить
  `scrollTop`.
- Без него: ход открылся бы с начала, и раздел отчёта пришлось бы искать глазами.
- Требование: [Что строить, пункты 1 и 2](../issues/08-входы-в-sequence.md#что-строить)
- Риски и пробелы test-ов: jsdom не считает прокрутку — component test проверяет только подсветку, «в кадре» проверяет
  e2e `flight-recorder-detail.spec.ts`, локально не запускался.

## 6. Вход из Links Run history

Code: `src/renderer/flight-recorder/DetailPanel.tsx:331-341` · key lines: 332, 337

```tsx
  // An Orchestrator turn or an agent: the Session's Sequence view on the turn at its start (worfy-agent-turn ticket 08).
  if ((span.kind === 'orchestrator-turn' || span.kind === 'agent') && links.session !== undefined) {
    const session = links.session
    rows.push([
      'Sequence',
      'sequence',
      <button type="button" className="w-link w-fr-link" title="The turn in the Sequence view of the Orchestrator’s Session, at this moment" onClick={() => openSessionTurn({ nodeId: sessionNodeId(session), projectId: view.projectId, external: { sessionId: session } }, span.start, 'Run history')}>
        Open in Sequence
      </button>,
    ])
  }
```

- Что делает: в Links у хода Orchestrator-а и у агента — строка «Sequence» с «Open in Sequence»: Session
  Orchestrator-а read-only из файла, момент — начало span-а (у агента — его запуск, то есть раздел, где его запустили).
- Почему здесь: тикет называет `DetailPanel.tsx`. Прежняя ссылка на transcript в Links оставлена: она открывает view
  Subagent-а, а Sequence — Session, что его запустила.
- Без него: из Run history в ход не попасть иначе, чем листанием transcript-а с конца.
- Требование: [Что строить, пункт 2](../issues/08-входы-в-sequence.md#что-строить)
- Риски и пробелы test-ов: начало хода в Run history и время записи в transcript-е — одно время из того же файла;
  contract test `agent-turn-run-history.test.ts` проверяет это на ночном Run-е.

## 7. Вход из Span panel Work track

Code: `src/renderer/work-track/SpanPanel.tsx:270-282` · key lines: 270, 277

```tsx
        {span.kind === 'turn' || span.kind === 'subagent' ? (
          <button
            type="button"
            className="w-wt-action"
            disabled={session === null}
            title={session === null ? 'This work is of no Session' : `This ${span.kind === 'turn' ? 'turn' : 'Subagent'} in the Sequence view of ${sessionName ?? 'its Session'}`}
            onClick={() => {
              if (session !== null) openSessionTurn(sessionTarget(projectId, session), start, 'Work track')
            }}
          >
            Open in Sequence
          </button>
        ) : null}
```

- Что делает: у Session turn и Subagent-а кнопка «Open in Sequence» в ту же Session, что у Open Session (живую, если
  worfy её ведёт), момент — начало Span-а; у Wave, PR, CI run кнопки нет.
- Почему здесь: тикет называет `SpanPanel.tsx`; spec («Риски», «Ручная волна без Run history») делает Work track
  входом для волны, запущенной вручную.
- Без него: у ручной волны не было бы входа в ход её агентов.
- Требование: [Что строить, пункт 3](../issues/08-входы-в-sequence.md#что-строить)
- Риски и пробелы test-ов: живая Session открывается через `SessionPanel`; e2e на этот путь нет, только component test
  с read-only Session.

## 8. Что сознательно не меняли

Канал `claudeHome.agentTurn`, модель хода и `src/renderer/flight-recorder/open.ts` не менялись: вход идёт через
`openSession`, Run history остаётся тем же видом. Файлы Ticket-ов 06 и 07 (`session/store.ts`, `agent-status.ts`,
`session-states.ts`, `transcript-index/worker.ts`) не тронуты. Id сообщения как ход не поддержан: входам он не нужен.

## 9. Как проверено

- `node scripts/vitest-electron.mjs` на четырёх файлах тикета — exit 1 до кода (11 новых test-ов красные), exit 0 после.
- `node scripts/vitest-electron.mjs` на 59 файлах, которые импортируют изменённые модули — exit 0, 1802 test-а;
  contract `agent-turn-run-history.test.ts` и `agent-turn-read.test.ts` — exit 0.
- Mutant-ы: ход по первому началу не раньше момента вместо последнего не позже — 4 красных в `sequence-view.test.tsx`;
  «Back» без снятия `back` — красные `view-return.test.tsx` и `sequence-view.test.tsx`; раздел всегда первый — красные
  `sequence-view.test.tsx` и `agent-turn-run-history.test.ts`.
- Первый раунд: отчёт называл `pnpm typecheck` exit 0, но typecheck запускался до того, как появился contract test, а
  тот импортировал renderer-модуль, которого нет в `tsconfig.test.node.json` (TS6307, exit 2). После review `sectionAt`
  перенесена в `src/shared/agent-turn/model.ts`, `sequence.ts` вернулся к виду `main`; `pnpm typecheck` — exit 0 на
  новом head, `pnpm lint` — exit 0.
- После review: чтение ранней части, не принёсшее событий, не повторяется — новый test в `sequence-view.test.tsx` был
  красным до правки (load вызван 2 раза вместо 1). Mutant без остановки — снова красный.
- e2e `test/e2e/flight-recorder-detail.spec.ts` написан, локально не запускался.

## Проверить себя

1. Почему ход ищется как «последний с сообщением человека не позже момента», а не по точному времени?
   Ответ: Ход Orchestrator-а в Run history начинается и с отчёта Subagent-а, а ход модели — только с сообщения человека;
   такой момент лежит внутри хода, в разделе отчёта.
   Строки: `src/renderer/agent-turn/SequenceView.tsx:85-103`
2. Что увидит человек, если после «Back» снова откроет Session view?
   Ответ: Ту же Session на том же ходе, но без кнопки «Back»: `backFromTurn` убирает `back`, а ход оставляет.
   Строки: `src/renderer/session/navigation.ts:219-239`
3. Почему повторное «Open in Sequence» того же хода снова прокручивает к разделу?
   Ответ: Каждая просьба получает новый `seq`; панель и вид прицеливаются по новому `seq`, а не по времени.
   Строки: `src/renderer/agent-turn/session-mode.ts:44-55`

## 10. Что нашёл review и что осталось

> VERIFIED
>
> PR #2839 (worfy-agent-turn 08), head 3d78a09f2, rework r1 checked by the orchestrator on the delta (47eb6ad7f..3d78a09f2, 7 files, +89 −33).
> - Finding 1 (high) fixed: `sectionAt` moved to src/shared/agent-turn/model.ts; SequenceView.tsx and test/contract/agent-turn-run-history.test.ts import it from there; src/renderer/agent-turn/sequence.ts is back to main's text. Implementer's run on the new head: pnpm typecheck exit 0 (the r1 report's «exit 0» had been taken before the contract test existed — corrected in the Code story).
> - Finding 2 (med) fixed: src/renderer/agent-turn/SequenceView.tsx:90-115 — a read of the earlier part after which the number of events did not grow (failed read, or the file moved and useClaudeHome's tries ran out) sets `stuck` for that aim; the view then opens the first turn it has and asks no more. Test «a read of the earlier part that brings nothing…» in test/unit/sequence-view.test.tsx, red before (load called twice), green after; mutant on :105 red.
> - (low, not blocking) a read that moves the offset but brings no event stops the search early; a live event arriving during a read counts as progress (one extra read, no loop).
>
> Review depth: medium — ticket default (delta check by the orchestrator)
> Review tokens: not measured

Code: `src/renderer/agent-turn/SequenceView.tsx:90-115` · key lines: 90

```tsx
  // Before the first message read: the earlier part of the transcript is read until the turn is there — or until a
  // read brings no event (it failed, or the file moved under it: useClaudeHome.ts keeps the part unread), which stops it.
  const [stuck, setStuck] = useState<number | null>(null)
  const readEarlier = pending && aimIndex === -1 && earlier !== undefined && stuck !== aim.seq
  if (pending && !readEarlier && prompts.length > 0) {
    // With nothing earlier to read, a moment before the first message opens the first turn.
    const target = prompts[Math.max(aimIndex, 0)]!.start!
    setAimedAt({ seq: aim.seq, start: target })
    setPicked({ at: target, before: false })
  }
  // The ask and the number of events when the last read was asked: the same number after it means it brought nothing.
  const asked = useRef<{ seq: number; count: number } | null>(null)
  // The panels give a new `earlier` on each render: one read per time it is not loading.
  const readOrStop = useEffectEvent(() => {
    if (aim === null) return
    if (asked.current?.seq === aim.seq && asked.current.count === events.length) {
      setStuck(aim.seq)
      return
    }
    asked.current = { seq: aim.seq, count: events.length }
    earlier?.load()
  })
  const loading = earlier?.loading === true
  useEffect(() => {
    if (readEarlier && !loading) readOrStop()
  }, [readEarlier, loading])
```
