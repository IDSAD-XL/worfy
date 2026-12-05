# Code story — worfy-agent-activity 05: Шаги работающего Subagent-а в Session view: строка открывается, шаги идут live, свой короткий список

Kind: pr · Epic: worfy-agent-activity · Ticket: 05 · PR: - · Language: ru

## 1. Что было не так

Шаги Subagent-а в transcript не видны: fold рисует только главный поток, и чтобы их увидеть, нужно открыть transcript
Subagent-а из rail. События Subagent-ов лежали в том же окне store из 5000 событий, что и главный поток, и вытесняли
его. Задача `local_bash` (вызов Bash Subagent-а от ~3 с) давала в transcript лишнюю строку Subagent-а.

- Требование: [Что происходит](../issues/05-шаги-subagent-а-в-session-view.md#что-происходит)

## 2. Store: у каждого Subagent-а свой короткий список

Code: `src/renderer/session/store.ts:207-231` · key lines: 210, 214, 215, 217, 224, 225

```ts
function append(log: SessionLog, event: AgentEvent): Appended {
  const { events, first } = log
  const owner = stepOwner(event)
  if (owner !== null) {
    const own = log.steps?.[owner] ?? EMPTY
    const block = joined(own[own.length - 1], event)
    const kept = block === null ? [...own, event] : [...own.slice(0, -1), block]
    const steps = withList(log.steps, owner, kept.length > KEEP_SUBAGENT_EVENTS ? kept.slice(kept.length - KEEP_SUBAGENT_EVENTS) : kept)
    return treeSignal(own, event) ? { ...capped([...events, event], first), steps, afterStep: false } : { events, first, steps, afterStep: true }
  }
  const block = log.afterStep === true ? null : joined(events[events.length - 1], event)
  return { ...(block === null ? capped([...events, event], first) : { events: [...events.slice(0, -1), block], first }), afterStep: false }
}

/** The steps of a Session's Subagents after `event` of the main thread: a finished task's go, and all go once the Session closed or failed. */
function stepsAfter(steps: SubagentSteps | undefined, event: AgentEvent): SubagentSteps | undefined {
  if (steps === undefined) return steps
  if (event.type === 'state' && (event.state === 'closed' || event.state === 'error')) return {}
  if (event.type !== 'subagent' || event.phase !== 'finished') return steps
  const ids = [event.toolUseId, event.taskId].filter((id): id is string => id !== null && steps[id] !== undefined)
  if (ids.length === 0) return steps
  const left = { ...steps }
  for (const id of ids) delete left[id]
  return left
}
```

- Что делает: событие с `parentToolUseId` идёт в список своего Subagent-а `steps[id]`, не больше 100 событий
  (`KEEP_SUBAGENT_EVENTS`), а не в главный список. Свой вызов Agent или Workflow Subagent-а и ответ на него идут в оба
  списка. Delta главного потока после шага Subagent-а начинает новый блок (`afterStep`). Список уходит по концу задачи и
  весь — при закрытии Session или ошибке. `withList` ставит список того, кто шагнул, последним и держит не больше 20
  списков (`KEEP_SUBAGENT_LISTS`): первым уходит тот, кто шагал давнее всех.
- Почему здесь: Ticket называет `src/renderer/session/store.ts` и `KEEP_EVENTS`; spec, «Решения по реализации», «Store
  Session»: список не делит предел 5000 с главным потоком. Почему вызовы Agent идут и в главный список: дерево
  Subagent-ов читает их оттуда (`subagentSignals`, `src/shared/transcript/subagents.ts`).
- Без него: 6000 шагов 30 Subagent-ов вытеснили бы весь главный поток; без `treeSignal` дерево потеряло бы вложенных
  Subagent-ов; без `afterStep` два блока текста главного потока склеились бы в один.
- Требование: [Что строить](../issues/05-шаги-subagent-а-в-session-view.md#что-строить), пункт 3
- Риски и пробелы test-ов: Subagent без `task_notification` (прерванный ход) держит свой список, пока его не снимет
  дерево, предел списков или закрытие Session. Ответ на вызов Agent, чей `tool_use` выпал из списка в 100 событий, в
  главный список не попадёт. Больше 20 Subagent-ов, работающих сразу, теряют шаги того, кто шагал давнее всех.

## 3. Subagent Codex: список уходит, когда дерево говорит, что он кончился

Code: `src/renderer/claude-home/subagents.ts:274-284` · key lines: 279, 282

```ts
  // The steps a Session's store keeps of a Subagent its tree says ended go (worfy-agent-activity ticket 05): a live
  // Codex Session sends no event at a Subagent's end, so only its tree tells.
  useEffect(() => {
    for (const [sessionId, tree] of trees) {
      const ended = flattenSubagents(tree).flatMap((info) => {
        const key = info.status === 'running' ? null : subagentLineKey(info)
        return key === null ? [] : [key]
      })
      if (ended.length > 0) dropSubagentSteps(sessionId, ended)
    }
  }, [trees])
```

- Что делает: когда дерево Session (то, что видят rail и Canvas) говорит, что Subagent не `running`, store отпускает его
  список по тому же ключу, по которому ищется строка (`subagentLineKey`: вызов Agent или thread Codex).
- Почему здесь: review r1 (находка high): live Session Codex не шлёт события о конце Subagent-а, и его список жил до
  закрытия Session. Конец Subagent-а Codex знает только дерево, а дерево строится в этом хуке.
- Без него: список Subagent-а Codex на 100 событий с выводом команд держался бы до закрытия Session.
- Требование: [Что строить](../issues/05-шаги-subagent-а-в-session-view.md#что-строить), пункт 3
- Риски и пробелы test-ов: дерево строится, только пока его кто-то показывает (rail, Canvas); без этого списки
  ограничивает только `KEEP_SUBAGENT_LISTS`.

## 4. Строка статуса: тот же модуль, шаги из списка Subagent-а

Code: `src/renderer/session/agent-status.ts:399-412` · key lines: 404, 406, 407

```ts
/** The threads of the Subagents that run: those the Session's events started, and those with kept steps whose line did not end. */
function runningThreads(status: AgentStatus, steps: Readonly<Record<string, readonly AgentEvent[]>> | undefined): Map<string, Thread> {
  const threads = new Map<string, Thread>()
  for (const [id, thread] of status.subagents) {
    const own = steps?.[id]
    threads.set(id, (own === undefined ? null : threadOfSteps(own, thread)) ?? thread)
  }
  for (const id in steps) {
    if (threads.has(id) || status.ended.has(id)) continue
    const thread = threadOfSteps(steps[id]!, null)
    if (thread !== null) threads.set(id, thread)
  }
  return threads
}
```

- Что делает: поток Subagent-а для его строки берётся из его списка шагов; начало («Thinking…» от вызова Agent) — из
  главного потока. Subagent, чья строка кончилась (`AgentStatus.ended`), из оставшихся шагов строки не получает.
  Subagent Codex без вызова в главном потоке получает строку из одного списка.
- Почему здесь: бриф Orchestrator-а — брать источник строки Ticket-а 04, не дублировать его. Файла нет в «Где в коде»:
  когда пункт 3 вынес шаги из главного списка, строка без этой правки показывала бы только «Thinking…».
- Без него: строка Subagent-а не видела бы его шагов; без проверки `ended` строка Subagent-а, чей вызов ответил без
  `task_notification`, висела бы по оставшимся шагам.
- Требование: [Что строить](../issues/05-шаги-subagent-а-в-session-view.md#что-строить), пункты 3 и 4
- Риски и пробелы test-ов: строка Subagent-а Codex теперь переживает конец хода родителя; её снимает статус дерева, как
  и раньше. Test на это есть, в приложении не смотрелось.

## 5. Fold: задача `local_bash` — не Subagent

Code: `src/renderer/session/fold.ts:239-246` · key lines: 240, 241

```ts
        const call = event.toolUseId === null ? undefined : calls.get(event.toolUseId)
        if (event.taskType === 'local_bash' && !call) {
          bashTasks.add(event.taskId)
          return
        }
        subagents.set(event.taskId, run)
        if (call) call.subagent = run
        else push({ kind: 'subagent', key, at, run, ...(event.toolUseId === null ? {} : { toolUseId: event.toolUseId }) })
```

- Что делает: задача `local_bash`, чьего вызова Bash нет в главном потоке (вызов внутри Subagent-а), не даёт строки
  Subagent-а; её конец, где `task_type` нет, узнаётся по запомненному id.
- Почему здесь: Ticket, пункт 5, называет это место (`fold.ts:212-234` на старте Ticket-а).
- Без него: каждый долгий Bash Subagent-а давал бы в transcript лишнюю строку «Subagent».
- Требование: [Что строить](../issues/05-шаги-subagent-а-в-session-view.md#что-строить), пункт 5
- Риски и пробелы test-ов: конец задачи `local_bash`, чей старт выпал из окна, по-прежнему даёт строку. Bash в фоне
  главного потока остаётся на строке своего вызова, как до Ticket-а.

## 6. Transcript: строка вызова Agent открывается в шаги, пока Subagent работает

Code: `src/renderer/session/Transcript.tsx:509-518` · key lines: 513, 514, 515

```tsx
function ToolRow({ call, row }: { call: ToolCall; row: string }) {
  const [closedOpen, setClosedOpen] = useLine(`${row}:${call.id}`)
  // While its Subagent works, the Agent call's line opens into its steps, its own state: once it ended, the row is
  // closed and opens as it did before (worfy-agent-activity ticket 05).
  const [stepsOpen, setStepsOpen] = useLine(`${row}:${call.id}:steps`)
  const working = useWorking(call.subagent) && AGENT_TOOLS.has(call.name)
  const open = working ? stepsOpen : closedOpen
  const setOpen = working ? setStepsOpen : setClosedOpen
  const stepsId = useId()
  const summary = call.subagent?.description ?? toolSummary(call.input)
```

- Что делает: у работающего Subagent-а live Session строка вызова Agent — тот же `<button>`, но открывает его шаги
  (`SubagentStepList`, до 10, со временем и итогом) над вводом вызова. Состояние «открыто» у шагов своё, поэтому после
  конца Subagent-а строка закрыта и открывается как раньше. Строка `subagent` без вызова в событиях делает то же
  (`SubagentRow`).
- Почему здесь: Ticket называет `src/renderer/session/Transcript.tsx` — строку Subagent-а в transcript.
- Без него: шагов в Session view не было бы; с общим состоянием строка, открытая во время работы, осталась бы открытой
  после конца.
- Требование: [Что строить](../issues/05-шаги-subagent-а-в-session-view.md#что-строить), пункты 1 и 2
- Риски и пробелы test-ов: jsdom не нажимает Enter и Space на кнопке; test проверяет, что это обычный `<button>` в
  порядке Tab. Как список выглядит в приложении, не смотрелось.

## 7. Что сознательно не меняли

- Хвост файла transcript-а (`agent-tails.ts`) не тронут. Его читают только список агентов Product Session и её панели.
  У Session, которую worfy не держит, строка Subagent-а в transcript шагов не открывает; шаги показывает transcript
  самого Subagent-а, открытый из rail, как и до Ticket-а.
- Разбор `task_started` и `task_notification` (`src/shared/vendors/claude/events.ts`): `task_type` есть только у старта,
  и fold запоминает id задачи.
- e2e `test/e2e/session-view.spec.ts`: пункты «Готово, когда» — component и unit test-ы.

## 8. Как проверено

- Новые test-ы до правки: 7 из 8 в `test/unit/subagent-steps.test.tsx` и 5 в `test/unit/session-store.test.tsx` —
  exit 1; восьмой, transcript из файла, держит прежний вид и зелёный. После правки — exit 0.
- Восемь mutant-ов своего кода, каждый роняет test: шаги и в главном списке; у списка нет предела; список не уходит по
  концу задачи; конец `local_bash` даёт строку; строка Agent открыта и после конца; ошибка шага как `done`; `ended` не
  проверяется; delta главного потока склеивается через шаг Subagent-а.
- Review r1 (`REJECTED`): списки Subagent-ов Codex не уходили (high) и три mutant-а выживали (medium). Добавлены
  конец списка по дереву и предел числа списков; test-ы на них до правки красные (3). Test-ы, которые теперь убивают
  выжившие mutant-ы: вложенный Workflow в store; конец хода (`result` и `idle`) без ответа — строки нет; Bash в фоне
  главного потока держит `running`/`completed`; строка такого Bash открывается в ввод, не в шаги; Session с ошибкой
  отпускает все списки. Девять mutant-ов раунда, каждый красный: нет `WORKFLOW_TOOL`; нет `error`; нет `!call`; нет
  `AGENT_TOOLS.has`; `result` и `idle` не кладут в `ended` (два); нет предела списков; список не встаёт в конец;
  нет сброса по дереву.
- Все unit и contract test-ы затронутых модулей — 71 файл, 1869 test-ов, exit 0. `pnpm typecheck`, `pnpm lint` —
  exit 0. Gate fast не запускался по брифу; `pnpm test` целиком гонит CI.

## Проверить себя

1. Почему вызов Agent, который сделал сам Subagent, кладётся и в главный список, хотя остальные его события — нет?
   - Ответ: дерево Subagent-ов строит вложенных Subagent-ов из сигналов главного списка; без этого вызова оно бы их
     потеряло.
   - Строки: `src/renderer/session/store.ts:215`
4. Почему список Subagent-а Codex снимает дерево, а не событие store?
   - Ответ: live Session Codex не шлёт события о конце Subagent-а; что он кончился, знает только дерево.
   - Строки: `src/renderer/claude-home/subagents.ts:279`, `src/renderer/claude-home/subagents.ts:282`
2. Шаги Subagent-а остались в store, а его вызов Agent уже ответил без `task_notification`. Почему строки нет?
   - Ответ: ответ вызова кладёт id Subagent-а в `ended`, и `runningThreads` пропускает его оставшиеся шаги.
   - Строки: `src/renderer/session/agent-status.ts:407`
3. Строку вызова Agent открыли, пока Subagent работал. Почему после его конца она закрыта?
   - Ответ: пока Subagent работает, кнопка правит отдельное состояние шагов; после конца строка читает своё прежнее
     состояние, которое не трогали.
   - Строки: `src/renderer/session/Transcript.tsx:513`, `src/renderer/session/Transcript.tsx:515`

## 9. Что нашёл review и что осталось

> VERIFIED
>
> Narrow round 2 of worfy-agent-activity 05 (the steps of a Subagent in the Session view), head 662e370ab, two lenses (correctness, tests), delta 0a4bc52c8..662e370ab.
>
> - Round-1 high closed: a Subagent's step list goes when its tree says it is not running (src/renderer/claude-home/subagents.ts:274-284; Codex key = thread id), and at most KEEP_SUBAGENT_LISTS = 20 lists are kept, the longest-idle first out (store.ts:199-205). Without a rail or Canvas only the cap holds: worst case 2000 step events over the 5000-event main window, bounded. The per-event copy is at most 20 keys (before: unbounded).
> - Round-1 meds closed: nested Workflow, the end of a turn by `result` and by `idle`, main-thread `local_bash`; plus the lows Transcript.tsx:514 and the `error` state. 9 mutants of this round, each red.
> - Low left (not blocking): Transcript.tsx:389 — a resumed Session's background Subagent without task-notification opens into "No steps yet". Not verified: the tool_result text of an Agent call moved to the background (if it does not start with "Async agent launched", the tree reads it as done and its list drops).
> - Ran (reviewers): unit/contract tests on 18 and 8 files: exit 0 (553, 329 passed); pnpm typecheck exit 0; 10 mutants, all red.
>
> Review depth: medium — ticket «Кто:» line
> Review tokens: 349478

Code: `src/renderer/claude-home/subagents.ts:274-284` · key lines: 274

```ts
  // The steps a Session's store keeps of a Subagent its tree says ended go (worfy-agent-activity ticket 05): a live
  // Codex Session sends no event at a Subagent's end, so only its tree tells.
  useEffect(() => {
    for (const [sessionId, tree] of trees) {
      const ended = flattenSubagents(tree).flatMap((info) => {
        const key = info.status === 'running' ? null : subagentLineKey(info)
        return key === null ? [] : [key]
      })
      if (ended.length > 0) dropSubagentSteps(sessionId, ended)
    }
  }, [trees])
```
