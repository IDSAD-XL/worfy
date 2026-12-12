# Code story — worfy-agent-turn 06: Live-ход — Sequence растёт по событиям, шаги background Subagent-ов

Kind: pr · Epic: worfy-agent-turn · Ticket: 06 · PR: - · Language: ru

## 1. Что было не так

Sequence (Ticket 05) рисовал только готовую модель хода, которую `claudeHome.agentTurn` читает из файлов Session. Идущий
ход рос не чаще раза в секунду и только у Claude Code. Шагов background Subagent-а из потока в нём не было, ожидания
человека тоже. Store Session держал у Subagent-а только последние 100 шагов и выбрасывал список, как только Subagent
закончил. Fake agent давал каждому вызову с permission свой ответ модели, так что parallel-вызовов одного ответа в
script-е не было.

- Требование: [Что происходит](../issues/06-live-ход.md#что-происходит)

## 2. Последний ход живой Session строится из потока

Code: `src/renderer/agent-turn/SequenceView.tsx:153-155` · key lines: 154, 155

```tsx
  // The last turn is live when it began while worfy held the Session: its message is among the stream's events.
  const liveFrom = log.events[0]?.at ?? null
  const live = session !== null && chosen !== undefined && index === prompts.length - 1 && liveFrom !== null && at !== null && at >= liveFrom
```

- Что делает: ход живой — если это последний ход и сообщение человека пришло не раньше первого события в store этой
  Session. Тогда вид рисует модель `agentTurns` над событиями, которые уже держит Transcript, а не ответ файла. Модель
  пересчитывается на каждое событие: вызов, ответ, новый раздел, отчёт Subagent-а после `result`. Старые ходы, как и
  раньше, читаются из файлов.
- Почему здесь: тикет называет `src/renderer/agent-turn/` — «live-обновление вида Ticket-а 05». Spec, «Решения по
  реализации»: «Live-ход обновляется по событиям потока».
- Без него: идущий ход ждал бы записи в файл и push-а раз в секунду, а у Codex не обновлялся бы совсем. Fake agent не
  пишет transcript, поэтому в e2e ход был бы пустым: «This turn is not in the Session’s transcript yet».
- Требование: [Что строить, пункт 1](../issues/06-live-ход.md#что-строить)
- Риски и пробелы test-ов: если ход длиннее окна в 5000 событий, его начало выпадает из окна, и живая модель видит
  только хвост хода. Это то же окно, что у Transcript. Session, переименованная до `init` (`pending-…`), до `init` не
  живая: SessionView передаёт id transcript-а, а не id store.

## 3. Ожидание человека — из запросов потока

Code: `src/renderer/agent-turn/live.ts:21-38` · key lines: 25, 27, 34

```ts
export function liveWaits(events: readonly AgentEvent[]): TurnWait[] {
  const waits: TurnWait[] = []
  const open = new Map<string, TurnWait>()
  for (const event of events) {
    if (event.type === 'permission_request' || event.type === 'question_request') {
      if (event.at === undefined || open.has(event.requestId)) continue
      const wait: TurnWait = { start: event.at, end: null, toolUseId: event.toolUseId }
      open.set(event.requestId, wait)
      waits.push(wait)
    } else if (event.type === 'permission_resolved' || event.type === 'question_resolved') {
      const wait = open.get(event.requestId)
      if (wait === undefined) continue
      open.delete(event.requestId)
      wait.end = event.at ?? null
    }
  }
  return waits
}
```

- Что делает: запрос permission или вопроса открывает ожидание на своём вызове, ответ его закрывает. Модель хода
  принимает эти ожидания тем же входом `waits`, что и ожидания журнала (Ticket 02). Пока ожидание открыто, строка
  `waiting for you · 12 s` считает время по общим часам окна (`WaitSoFar` в `SequenceView.tsx`).
- Почему здесь: в тикете: «Ожидание человека live: пунктир растёт, пока Session ждёт permission или ответа». Почему
  источник — события потока, а не журнал, не записано. В журнале ожидание появляется только после записи файла.
- Без него: в живом ходе не видно ожидания, пока Session стоит в `needs permission`.
- Требование: [Что строить, пункт 3](../issues/06-live-ход.md#что-строить)
- Риски и пробелы test-ов: запрос, ответ на который пришёл до открытия вида, в окне событий есть, и вид его покажет.
  Запрос, выпавший из окна в 5000 событий, вид не покажет.

## 4. Шаги Subagent-ов — список store, дополненный файлом

Code: `src/renderer/agent-turn/live.ts:64-77` · key lines: 68, 73, 75

```ts
export function liveSubagentSteps(turn: AgentTurnRead, lists: StoredSteps, fromFile: readonly SubagentSteps[]): SubagentSteps[] {
  const steps: SubagentSteps[] = []
  const taken = new Set<string>()
  for (const subagent of turn.subagents) {
    const list = (subagent.toolUseId === null ? undefined : lists[subagent.toolUseId]) ?? lists[subagent.taskId]
    if (list === undefined) continue
    taken.add(subagent.taskId)
    const file = fromFile.find((each) => each.taskId === subagent.taskId)
    const own = ownTurns(list)
    steps.push({ taskId: subagent.taskId, turns: [...without(file?.turns ?? [], callIds(own)), ...own] })
  }
  for (const file of fromFile) if (!taken.has(file.taskId)) steps.push(file)
  return steps
}
```

- Что делает: список шагов Subagent-а из store находится по вызову, который его запустил (Claude Code), или по id
  задачи (thread Subagent-а Codex). Список становится ходом самого Subagent-а. Шаги из файла, которых в списке уже нет,
  добавляются из ответа `claudeHome.agentTurn`. Вызов, который есть в обоих, берётся из store как более новый.
- Почему здесь: в тикете: «шаги background Subagent-ов — из списка шагов store Ticket-а `worfy-agent-activity/05` …
  своего списка Ticket не строит».
- Без него: шаги background Subagent-ов в живом ходе не видны: события Subagent-а не входят в главный поток store.
- Требование: [Что строить, пункт 2](../issues/06-live-ход.md#что-строить)
- Риски и пробелы test-ов: слияние с файлом проверено только тем, что при пустом файле видны шаги store. Ход, где у
  файла и store разные шаги одного Subagent-а, unit test не строит.

## 5. Пока открыт Sequence, store держит все шаги хода

Code: `src/renderer/session/store.ts:272-299` · key lines: 273, 283, 296

```ts
export function holdSubagentSteps(sessionId: string): () => void {
  stepHolds.set(sessionId, (stepHolds.get(sessionId) ?? 0) + 1)
  let holding = true
  return () => {
    if (!holding) return
    holding = false
    const left = (stepHolds.get(sessionId) ?? 1) - 1
    if (left > 0) {
      stepHolds.set(sessionId, left)
      return
    }
    stepHolds.delete(sessionId)
    const ended = stepsEndedWhileHeld(sessionId)
    if (ended.size > 0) {
      useHeldEnded.setState(({ bySession }) => {
        const rest = { ...bySession }
        delete rest[sessionId]
        return { bySession: rest }
      })
    }
    if (useSessionLogs.getState().logs[sessionId]?.steps === undefined) return
    useSessionLogs.setState(({ logs }) => {
      const log = logs[sessionId]
      if (log?.steps === undefined) return { logs }
      return { logs: { ...logs, [sessionId]: { ...log, steps: cutBack(log.steps, ended) } } }
    })
  }
}
```

- Что делает: Sequence держит шаги Session через `useHeldSubagentSteps`. Пока держит хотя бы один вид, список каждого
  Subagent-а растёт без предела в 100 событий, и число списков не ограничено 20. Общий предел — `KEEP_TURN_STEPS`
  (10 000 событий): сверх него первыми уходят старые шаги Subagent-а, который шагал раньше всех (`bounded`). Когда
  отпускает последний вид, `cutBack` возвращает обычные пределы и выбрасывает списки законченных Subagent-ов.
- Почему здесь: тикет называет `store.ts` — «список шагов Subagent-а на время открытого Sequence». Spec, «Решения по
  реализации»: «для открытого Sequence этот список держит все шаги текущего хода, с пределом и сворачиванием повторов».
  Число 10 000 взято по замеру spec-а (самый большой ход — больше 11 000 событий вместе с главным потоком). Почему
  предел общий, а не на каждый список, не записано.
- Без него: у Subagent-а, сделавшего больше 50 вызовов, первые шаги пропадают из живого хода. Список законченного
  Subagent-а уходит сразу, и его шаги исчезают из хода в момент отчёта.
- Требование: [Что строить, пункт 2](../issues/06-live-ход.md#что-строить)
- Риски и пробелы test-ов: «сворачивание повторов» понято как сворачивание строк вида (`Read ×N`, `sequence.ts`). Его
  проверяет unit test на 100 шагах Read Subagent-а. Сам store повторы не сворачивает. Расход памяти при 10 000 событиях
  с большими результатами tool не мерили.

## 6. Законченный Subagent и закрытая Session не теряют шаги, пока вид открыт

Code: `src/renderer/session/store.ts:333-351` · key lines: 337, 344, 345

```ts
function stepsAfter(sessionId: string, steps: SubagentSteps | undefined, event: AgentEvent): SubagentSteps | undefined {
  if (steps === undefined) return steps
  const held = isHeld(sessionId)
  if (event.type === 'state' && (event.state === 'closed' || event.state === 'error')) {
    if (!held) return {}
    endWhenLetGo(sessionId, Object.keys(steps))
    return steps
  }
  if (event.type !== 'subagent' || event.phase !== 'finished') return steps
  const ids = [event.toolUseId, event.taskId].filter((id): id is string => id !== null && steps[id] !== undefined)
  if (ids.length === 0) return steps
  if (held) {
    endWhenLetGo(sessionId, ids)
    return steps
  }
  const left = { ...steps }
  for (const id of ids) delete left[id]
  return left
}
```

- Что делает: если Session держит вид, список законченного Subagent-а (и все списки закрытой Session) только
  помечается к удалению. Уходит он, когда вид отпускает. `dropSubagentSteps` (дерево Codex) держится так же. Пометки
  лежат в отдельном store (`useHeldEnded`), и вид читает их через `useStepsEndedWhileHeld`: Subagent Codex не шлёт
  события конца, и без пометки его сохранённые шаги давали бы строку статуса до закрытия вида (см. раздел 7).
- Почему здесь: отчёт Subagent-а начинает следующий раздел хода, а его шаги лежат в разделе, где он работал. Без
  списка раздел опустеет в момент отчёта.
- Без него: в e2e шаг `toolu_sl_sub_grep` исчезает сразу после `task_notification`.
- Требование: [Test-ы](../issues/06-live-ход.md#test-ы)
- Риски и пробелы test-ов: ничего не записано.

## 7. Строка статуса под схемой

Code: `src/renderer/agent-turn/SequenceView.tsx:290-305` · key lines: 292, 293

```tsx
function StatusLines({ turn, lines }: { turn: AgentTurnRead; lines: { main: AgentStatusLine | null; subagents: ReadonlyMap<string, AgentStatusLine> } }) {
  const rows: { key: string; who: string; line: AgentStatusLine }[] = []
  if (lines.main !== null) rows.push({ key: AGENT, who: 'Agent', line: lines.main })
  for (const [id, line] of lines.subagents) rows.push({ key: id, who: subagentName(turn.subagents.find((subagent) => subagent.toolUseId === id || subagent.taskId === id)), line })
  if (rows.length === 0) return null
  return (
    <div className="w-seq__status" role="status" data-testid="sequence-status">
      {rows.map((row) => (
        <div key={row.key} className="w-seq__status-row" data-testid="sequence-status-row">
          <span className="w-seq__status-who">{row.who}</span>
          <SubagentStatusLine line={row.line} testId="sequence-status-line" />
        </div>
      ))}
    </div>
  )
}
```

- Что делает: под схемой живого хода стоят строки `agentStatusLines` из `agent-status.ts`: строка главного потока,
  пока ход идёт, и строка каждого работающего Subagent-а, в том числе после `result`. Время считает
  `SubagentStatusLine`, тот же компонент, что в Transcript. Когда всё кончилось, строк нет. Строки собирает
  `useMemo` в `SequenceView.tsx:159-163`: он выбрасывает Subagent-ов, которых store пометил законченными, пока вид держит
  их шаги (`useStepsEndedWhileHeld`). Иначе Subagent Codex, о конце которого говорит только дерево, показывал бы
  «Subagent · <последняя команда>» до закрытия вида.
- Почему здесь: тикет: «В конце хода — строка статуса из `agent-status.ts`», файл `agent-status.ts` — «только вызов».
  Что строка стоит под схемой, а не последней строкой диаграммы, — решение этого PR. В тикете место не записано.
- Без него: в Sequence не видно, что делает агент сейчас; пришлось бы переключаться в Transcript.
- Требование: [Что строить, пункт 4](../issues/06-live-ход.md#что-строить)
- Риски и пробелы test-ов: «в конце хода» понято как «внизу идущего хода», как строка в конце Transcript. Если
  владелец имел в виду строку после конца хода, это расходится.

## 8. Fake agent: вызов с permission — часть общего ответа

Code: `src/main/agent/fake-query.ts:489-497` · key lines: 492

```ts
  private toolUse(line: Extract<Step, { kind: 'permission' }>): unknown {
    return {
      type: 'assistant',
      message: { id: line.messageId ?? `msg_${line.toolUseId}`, type: 'message', role: 'assistant', content: [{ type: 'tool_use', id: line.toolUseId, name: line.toolName, input: line.input }], stop_reason: null },
      parent_tool_use_id: null,
      session_id: this.session,
      uuid: randomUUID(),
    }
  }
```

- Что делает: строка `permission` в script-е принимает `messageId`, и её вызов входит в тот же ответ модели, что и
  вызовы строк `message` перед ней. Ответы на них script отдаёт после её ответа, то есть вперемешку. Script
  `test/fixtures/agent-scripts/sequence-live.jsonl` так играет три вызова одного ответа. Разбор поля — в
  `fake-script.ts`.
- Почему здесь: тикет: «Script fake agent-а умеет parallel-вызовы (несколько `tool_use` одного ответа, ответы
  вперемешку)». `fake-script.ts` в списке файлов тикета нет, но разбор строк script-а живёт там.
- Без него: вызов, который ждёт permission, всегда отдельный ответ, и e2e не может поставить его в один ответ с
  другими.
- Требование: [Что строить, пункт 5](../issues/06-live-ход.md#что-строить)
- Риски и пробелы test-ов: ничего не записано.

## 9. Live-ход рядом с Ticket-ами 07 и 08: следование вниз не спорит с секцией, на которую навели

Code: `src/renderer/agent-turn/SequenceView.tsx:381-385` · key lines: 383

```tsx
  useLayoutEffect(() => {
    const element = scroller.current
    if (!live || focus !== null || !atBottom.current || element === null || element.scrollHeight <= element.clientHeight) return
    element.scrollTop = element.scrollHeight
  }, [live, focus, total])
```

- Что делает: пока Open in Sequence (Ticket 08) наводит вид на секцию (`focus`), вид живого хода не следует вниз.
  Прокрутка к секции (`scrollToLit`) снимает «читатель внизу» и запоминает своё положение (`aimedTop`). Её собственное
  событие scroll это не меняет, следовать вниз вид снова начинает, только когда человек сам прокрутит вниз. Кроме того,
  для живого хода полоса «Where time went» и «Waited for you» в панели шага (Ticket 07) считают незаконченное — идущий
  вызов, открытое ожидание — до часов окна (`LiveTimeStrip`, `WaitedSoFar`; `waitedIn` принимает `now`).
- Почему здесь: после rebase на #2839 (Ticket 08) и #2840 (Ticket 07) так велел координатор, review r1. Без `now`
  `waitedIn` у идущего вызова с открытым ожиданием давал Infinity.
- Без него: новые строки живого хода утягивали бы вид вниз с секции, на которую навели. В панели идущего вызова,
  который ждёт permission, стояло бы «Waited for you» с Infinity, а полоса не росла бы, пока ход ждёт.
- Требование: [Что строить, пункт 1](../issues/06-live-ход.md#что-строить)
- Риски и пробелы test-ов: jsdom ничего не раскладывает, поэтому test задаёт высоты прокрутки сам. Живой ход идёт без
  journal (`journal: false`): у его секций нет чисел, а quiet приходит только из событий `quiet` потока.

## 10. Что сознательно не меняли

`SessionView.tsx`, `session-states.ts`, `transcript-index/worker.ts` и `navigation.ts` не тронуты: их правят Ticket-ы 07
и 08. Вид получает id Session через `session.sessionId` из Ticket-а 05. Модель хода (`src/shared/agent-turn/model.ts`)
не менялась: ожидания входят тем же входом `waits`. Перевод `docs/features/ru/` не правился (ADR-0088).

## 11. Как проверено

- Unit test-ы до кода: `node scripts/vitest-electron.mjs test/unit/sequence-live.test.tsx test/unit/session-store.test.tsx`
  — exit 1, 9 красных. После кода — exit 0. Test fake agent-а вынесен в `test/unit/sequence-live-script.test.ts`:
  файлы `.tsx` проверяются web-конфигом typecheck, а он не принимает код main.
- Все unit и contract test-ы (102 файла), которые импортируют `session/store`, `agent-turn/SequenceView`, `agent-turn/sequence`,
  `agent-turn/live`, `agent/fake-query` или `agent/fake-script`, плюс `agent-status.test.tsx`: 39 unit — exit 0, 902 test-а; 63 contract — exit 0, 1462 test-а. Mutant-ы шести правил — каждый красный.
- `pnpm typecheck` — exit 0, `pnpm lint` — exit 0.
- e2e `test/e2e/session-view.spec.ts` (live-ход) написан, локально не запускался: его проверяет `ci-ok`.
- Доработка после review r1: два новых test-а (store и вид) до кода — exit 1, 2 красных (`['Agent','Subagent']` вместо
  `['Agent']`); после кода — exit 0. Mutant `endWhenLetGo` без действия — 4 красных; mutant без фильтра строк в
  `SequenceView` — 1 красный. Снова 39 unit — exit 0, 904 test-а; 63 contract — exit 0, 1462 test-а; typecheck и lint
  — exit 0. Шаги Subagent-ов живого хода теперь в `useMemo`, а `sequence.ts` дописывает шаг в список, а не копирует его.
- Rebase на `main` с Ticket-ами 07 и 08: три новых test-а (следование вниз при наведении на секцию, «Waited for you» и
  полоса до часов окна, `waitedIn` без Infinity) написаны после кода. Красными их показали mutant-ы: без снятия
  «читатель внизу» — красный test следования; `waitedIn` без `now` — красные оба test-а ожидания; полоса без `now` —
  красный test полосы. Ожидание в test-е live-хода теперь `✓ 0.0 s`: свою длительность вызова Ticket 07 считает без
  ожидания.

## Проверить себя

1. Почему шаги Subagent-а не исчезают из Sequence, когда Subagent отчитался?
   Ответ: Пока вид держит Session, `stepsAfter` только помечает список к удалению. Список уходит, когда последний вид
   отпускает Session.
   Строки: `src/renderer/session/store.ts:333-351`
2. Какой ход вид рисует из потока, а какой из файлов?
   Ответ: Из потока — только последний ход, сообщение которого пришло не раньше первого события store этой Session. Все
   остальные — из ответа `claudeHome.agentTurn`.
   Строки: `src/renderer/agent-turn/SequenceView.tsx:153-155`
3. Что делает store, когда открыт Sequence и событий Subagent-ов больше 10 000?
   Ответ: Сначала уходят старые шаги Subagent-а, который шагал раньше всех. Список того, кто шагает сейчас, уходит
   последним.
   Строки: `src/renderer/session/store.ts:238-253`

## 12. Что нашёл review и что осталось

> VERIFIED
>
> PR #2841 (worfy-agent-turn 06), head b1c90c0e2, rebase onto main 8883f1629 (after #2839 and #2840) with the three semantic points of r1, checked by the orchestrator.
> - The three branch commits were squashed before the rebase; the squash equals a14fe2ef6 (empty diff). Conflicts in SequenceView.tsx and docs/features/transcripts-and-usage.md resolved keeping 08 (aim/back/stuck, focus/onFocused, sectionAt), 07 (time bar, journal label, ownDuration) and 06 (live turn, endedHeld, memoised steps); `follow` renamed `live` on Diagram.
> - (a) A lit section's scroll records `aimedTop` and clears atBottom (SequenceView.tsx:368-405); the live follow effect skips while `focus` is set and resumes only after the reader scrolls themselves. Test «does not pull the view to the bottom while a section…»; mutant red.
> - (b) src/shared/agent-turn/time.ts waitedIn takes an optional `now`: an open end (running call, unanswered wait) ends at `now`, or counts nothing without it — no Infinity. The live turn passes the window clock to the time bar and «Waited for you». Tests in agent-turn-time and sequence-live; mutants red. The live test's `git push` answer now reads `✓ 0.0 s` (own time without the wait, ticket 07's rule).
> - (c) The live turn has journal:false — no section numbers from the journal, quiet only from the stream's `quiet` events, no «no journal» label — stated in the Итог and the feature page.
> - Implementer's run: 11 named files (210 tests), 43 unit + 65 contract files, typecheck, lint, story-check exit 0. The new tests were written after the code (shown red by mutants).
>
> Review depth: medium — ticket default (rebase and delta check by the orchestrator)
> Review tokens: not measured
