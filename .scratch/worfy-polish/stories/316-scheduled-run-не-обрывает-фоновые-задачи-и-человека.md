# Code story — worfy-polish 316: Scheduled run не обрывает свои фоновые задачи и не теряет слова человека

Kind: pr · Epic: worfy-polish · Ticket: 316 · PR: - · Language: ru

## 1. Что было не так

Run по расписанию кончался на первом `result` агента. Фоновые задачи закрывались вместе с Session, а строка говорила Done.
Прерванный человеком run стоял в Running до 2 часов. Сообщение из очереди уходило агенту, и Session тут же закрывалась.

- Требование: [Что происходит](../issues/316-scheduled-run-не-обрывает-фоновые-задачи-и-человека.md#что-происходит)

## 2. Чем кончается ход

Code: `src/main/schedules/run.ts:397-415` · key lines: 398, 402, 406, 409, 412, 413

```ts
      case 'background_tasks':
        if (event.tasks.length < this.tasks) this.taskEnded = true
        this.tasks = event.tasks.length
        return []
      case 'queue':
        this.queued = event.items.length
        return []
      case 'prompt':
        // The run's own message went before the run observed its Session: this one is a person's.
        this.needs ??= WROTE
        return this.end({ kind: 'done' })
      case 'result': {
        if (event.interrupted) this.needs ??= INTERRUPTED
        const outcome: RunOutcome = event.isError ? { kind: 'error', reason: event.error ?? 'The turn ended with an error' } : { kind: 'done' }
        // A run that needs a person ends now: the Session goes to them with its tasks.
        if ((this.tasks === 0 && !this.taskEnded) || this.needsPerson(outcome) || this.queued > 0) return this.end(outcome)
        this.kept = outcome
        return []
      }
```

- Что делает: `RunWatch` помнит, сколько у Session живых задач и сообщений в очереди. Конец хода при живых задачах — или когда задача кончилась внутри этого хода (`taskEnded`) — запоминается в `kept`, а не кончает run. Ход без фоновых задач кончает run сразу. Прерванный ход, сообщение в очереди и ход, который начал человек, кончают run сразу — исходом Needs you.
- Почему здесь: Ticket называет `RunWatch.take`. Число задач приходит в событии `background_tasks` самой Session: Ticket просит счёт ADR-0029, а не второй.
- Без него: run кончался бы на первом `result` и закрывал Session с живыми задачами.
- Требование: [Что делаем](../issues/316-scheduled-run-не-обрывает-фоновые-задачи-и-человека.md#что-делаем)
- Риски и пробелы test-ов: задача, которая кончилась внутри хода, следующего хода не обещает: тогда run кончается на 2 минуты позже. Порядок «конец задачи, `result`, новый ход» собран из записанной fixture, а не записан с настоящего Claude Code.

## 3. Ход после последней задачи может не прийти

Code: `src/main/schedules/run.ts:865-867` · key lines: 866, 867

```ts
    this.follow(run, sessionId, run.watch.take(event))
    if (!run.watch.turnDue) this.stopGrace(run)
    else run.grace ??= setTimeout(() => this.follow(run, run.session.sessionId(), run.watch.noTurnCame()), this.deps.tasksGraceMs ?? TASKS_GRACE_MS)
```

- Что делает: когда задач не осталось, а новый ход не начался, run ждёт его `TASKS_GRACE_MS` — 2 минуты. Потом `noTurnCame()` кончает run исходом последнего хода. Начался ход или появилась задача — ожидание снято.
- Почему здесь: предел и его число взяты у Autopilot (ADR-0029, пункт 3).
- Без него: run, чья задача кончилась без нового хода, стоял бы до 2 часов и кончался Timed out.
- Требование: [Что делаем](../issues/316-scheduled-run-не-обрывает-фоновые-задачи-и-человека.md#что-делаем)
- Риски и пробелы test-ов: настоящий Claude Code не запускался, порядок событий — из записанной fixture ADR-0029.

## 4. Session отдаётся до первого ожидания

Code: `src/main/schedules/run.ts:890-902` · key lines: 891, 894, 895, 901

```ts
    let given: Promise<void> | null = null
    if (outcome.kind === 'needs-you') {
      // A person goes on in the Session and its worktree: it is no scheduled run any more. Asked for before anything is
      // awaited: at the end of a turn the Session sends the next message of its queue right after this event.
      unmarkRunSession(...run.ids)
      given = session.giveBack().catch((error: unknown) => this.log(`[schedules] ${schedule.id}: the Session of run ${run.line.id} was not given back`, error))
    }
    await run.approval?.close().catch((error: unknown) => this.log(`[schedules] ${schedule.id}: the policy of run ${run.line.id} did not close`, error))
    unmarkRunSession(...run.ids)
    let line: ScheduledRun = { ...run.line, endedAt: this.deps.now(), outcome }
    if (given !== null) {
      await given
    } else {
```

- Что делает: при Needs you снимает с Session отметку run-а и начинает отдачу раньше, чем ждёт закрытия политики.
- Почему здесь: Ticket называет `finish`. Сразу после `result` Session сама отправляет следующее сообщение очереди, поэтому отдача начинается в том же событии.
- Без него: сообщение человека ушло бы агенту, пока Session ещё идёт без человека, в режиме run-а.
- Требование: [Что делаем](../issues/316-scheduled-run-не-обрывает-фоновые-задачи-и-человека.md#что-делаем)
- Риски и пробелы test-ов: сообщение, которое само начало ход, пока run ждал задач, уже ушло; режим Session меняется, пока этот ход идёт.

## 5. Очередь ждёт, пока Session станет Session человека

Code: `src/main/schedules/run.ts:1084-1094` · key lines: 1085, 1088, 1092

```ts
    giveBack: async () => {
      const waiting = session.handOverQueue()
      let given = false
      try {
        await started.giveBack()
        given = true
      } finally {
        // Not given back, the Session is unattended still: the messages stay, held for "Send queued".
        if (session.state !== 'closed') session.adoptQueue({ items: waiting.items, paused: waiting.paused || !given })
      }
    },
```

- Что делает: забирает очередь, отдаёт Session и возвращает очередь. Отдать не удалось — очередь возвращается удержанной.
- Почему здесь: `handOverQueue` и `adoptQueue` у Session уже есть, поэтому `src/main/agent/session.ts` не менялся.
- Без него: порядок «сначала режим, потом сообщение» зависел бы от скорости ответа агента.
- Требование: [Что делаем](../issues/316-scheduled-run-не-обрывает-фоновые-задачи-и-человека.md#что-делаем)
- Риски и пробелы test-ов: на fake agent-ах режим меняется мгновенно, поэтому сам порядок держит unit test, а contract test-ы обоих Vendor-ов — его итог.

## 6. Первое сообщение run-а — не слова человека

Code: `src/main/agent/node-sessions.ts:783-787` · key lines: 786

```ts
    this.launch(projectId, nodeId, start.cwd, undefined, start.vendor, account, undefined, undefined, { launch: start.launch, events: start.events })
    const session = this.runs.get(nodeId)?.session
    if (session === null || session === undefined) throw new Error(`The Session of ${nodeId} did not start`)
    session.send(start.text, [], { own: true })
    return { nodeId, session, giveBack: () => session.becomeAttended(this.savedSettings(projectId, nodeId)).then(() => undefined) }
```

- Что делает: `own: true` говорит Session, что сообщение — самого worfy. То же у `resumeScheduled` для run-а, продолженного после перезапуска.
- Почему здесь: очередь считается словами человека. Agent, который упал до первого хода, возвращает в неё сообщения человека, а свои worfy только называет в notice.
- Без него: run, чей agent не запустился, кончался бы Needs you «you wrote in its Session», не шёл бы в счёт трёх неудач и оставлял бы worktree.
- Требование: [Что делаем](../issues/316-scheduled-run-не-обрывает-фоновые-задачи-и-человека.md#что-делаем)
- Риски и пробелы test-ов: человек, который написал до падения, получает свою очередь без текста Schedule-а — он остаётся в transcript-е, но сам не уходит снова.

## 7. `busy` после запроса — не новый ход

Code: `src/main/schedules/run.ts:417-422` · key lines: 418, 422

```ts
        // `busy` after a request is no new turn: the end of a turn withdraws its requests, and `busy` comes after its `result`.
        if (event.state === 'busy' && !this.asking) {
          this.taskEnded = false
          this.kept = null
        }
        this.asking = event.state === 'needs_permission'
```

- Что делает: новый ход начинает только `busy`, перед которым Session не стояла на запросе. Тогда сохранённый конец прошлого хода и отметка о кончившейся задаче сбрасываются.
- Почему здесь: после `result` Session сама снимает открытые запросы и на миг снова говорит `busy`, потом `idle`. Нашло review PR-а.
- Без него: запрос фонового Subagent-а, открытый к концу основного хода, стирал бы конец хода, и run стоял бы до 2 часов.
- Требование: [Что делаем](../issues/316-scheduled-run-не-обрывает-фоновые-задачи-и-человека.md#что-делаем)
- Риски и пробелы test-ов: порядок событий проверен на настоящей Session с fake agent-ом, не на настоящем Claude Code.

## 8. Attention item запроса закрывается с run-ом

Code: `src/main/schedules/run.ts:971-975` · key lines: 974, 975

```ts
  private closeItem(schedule: Schedule, line: ScheduledRun): void {
    try {
      const kept = this.deps.now() - ATTENTION_KEEP_DAYS * 24 * 60 * 60_000
      const waits = this.deps.store.history(schedule.id).some((each) => each.outcome?.kind === 'needs-you' && (each.endedAt ?? 0) >= kept)
      if (!waits) this.deps.attention.resolve(schedule.id, schedule.projectId)
```

- Что делает: run, который поднимал item, закрывает его в конце. Исключение: у Schedule-а за 14 дней есть run с исходом Needs you, этот или более ранний.
- Почему здесь: ядро внимания закрывает items всего Schedule-а разом. Item, который ещё ждёт человека, терять хуже, чем оставить лишний.
- Без него: после Error или Timed out оставалось бы «waits for your answer», хотя Session уже закрыта.
- Требование: [Что делаем](../issues/316-scheduled-run-не-обрывает-фоновые-задачи-и-человека.md#что-делаем)
- Риски и пробелы test-ов: пока в истории есть недавний Needs you, лишний item остаётся.

## 9. Что сознательно не меняли

- Предел 2 часа и его Interrupt: Session закрывается, и сообщение, которое ждёт в очереди в этот момент, уходит с ней.
- Нового исхода нет. Attention item и уведомление у Needs you — по таблице, которую подтвердил владелец.
- Run, прерванный выходом из worfy, остаётся оборванным: его продолжает ADR-0108.

## 10. Как проверено

- `node scripts/vitest-electron.mjs test/contract/schedule-run-handover.test.ts --repeats 9` — exit 0; на прежнем коде — exit 1, красные 8 из 9 (девятый — Interrupt самого worfy — и должен был остаться зелёным). Test-ы второго круга на коде первого — красные 16, третьего на коде второго — 9.
- 41 mutant правил этого PR — красные 40. Последний (`event.tasks.length < this.tasks` заменено на `true`) ничего не меняет: без задач Session остаётся, только когда их число уменьшилось.
- `pnpm lint` и `pnpm typecheck` — exit 0. gate fast не запускался: полный run — CI.

## Проверить себя

### 1. Ход кончился ошибкой, а фоновая задача ещё идёт. Когда run станет Error?
Ответ: не сразу. Ошибка запоминается; следующий ход может кончиться без неё. Error — только если после последней задачи хода не будет или он тоже упадёт.
Строки: `src/main/schedules/run.ts:397-415`

### 2. Agent упал, не начав ни одного хода. Чем кончится run?
Ответ: Error. Текст Schedule-а — сообщение самого worfy, в очередь он не возвращается, и run не принимает его за слова человека.
Строки: `src/main/agent/node-sessions.ts:783-787`

### 3. Почему отдача Session начинается раньше, чем закрыта политика?
Ответ: сразу после `result` Session отправляет следующее сообщение очереди; до первого ожидания очередь ещё можно забрать.
Строки: `src/main/schedules/run.ts:890-902`

### 4. Vendor отказал в смене режима. Что станет с сообщением человека?
Ответ: оно останется в очереди, удержанной до «Send queued»: Session всё ещё идёт без человека.
Строки: `src/main/schedules/run.ts:1084-1094`
