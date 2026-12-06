# Code story — worfy-schedules 08: Редактор Schedule-а и Run now

Kind: pr · Epic: worfy-schedules · Ticket: 08 · PR: - · Language: ru

## 1. Что было не так

Schedule нельзя было создать или поправить без Assistant-а: у вида Schedules (Ticket 07) не было формы, а
`schedules.runNow` отказывал всегда. Run now, запущенный мимо планировщика через `appScheduledRuns()`, шёл бы без
предела в 2 часа: срок живёт только в дедлайнах планировщика.

- Требование: [Что происходит](../issues/08-редактор-и-run-now.md#что-происходит)

## 2. Run now идёт через планировщик

Code: `src/main/schedules/scheduler.ts:250-290` · key lines: 254, 255, 257, 258, 259, 271, 273, 276, 286

```ts
  runNow(scheduleId: string): Promise<void> {
    if (!this.started) return Promise.reject(new Error(QUITTING))
    const schedule = this.list().find(({ id }) => id === scheduleId)
    if (schedule === undefined) return Promise.reject(new Error(`No schedule with id ${scheduleId}`))
    if (this.deps.store.stateOf(schedule) !== 'Active') return Promise.reject(new Error('Only an Active schedule runs now'))
    if (this.waiting.has(scheduleId) || this.deps.runs.running(scheduleId)) return Promise.reject(new Error('A run of this schedule is under way'))
    // In flight like a date's run (ticket 11): the Windows background stays until it ends; inTurn gives the count back.
    flight(1)
    const launched = this.inTurn(schedule, 'run now', this.deps.now()).then((notStarted) => {
      if (notStarted !== null) throw new Error(notStarted)
    })
    this.queue = launched.catch((error: unknown) => this.log(`[schedules] ${scheduleId}: the run now could not start`, error))
    return launched
  }

  /**
   * A launch after the one before it; the Schedule counts as waiting until its launch is over. It holds the count of
   * flight() its caller took, and gives it back once no run of it is under way (a run under way gives it back at its
   * end). Answers why nothing was started at its turn, with no line written; null when the run went or wrote its line.
   */
  private inTurn(schedule: Schedule, kind: ScheduledRun['kind'], plannedAt: number): Promise<string | null> {
    this.waiting.set(schedule.id, (this.waiting.get(schedule.id) ?? 0) + 1)
    return this.queue
      .then(() => this.launch(schedule, kind, plannedAt))
      .then(
        (launch) => {
          if (launch.underWay) return null
          flight(-1)
          return launch.notStarted
        },
        (error: unknown) => {
          flight(-1)
          throw error
        },
      )
      .finally(() => {
        const left = (this.waiting.get(schedule.id) ?? 1) - 1
        if (left > 0) this.waiting.set(schedule.id, left)
        else this.waiting.delete(schedule.id)
      })
  }
```

- Что делает: отказывает без строки истории, если Schedule не Active, его run идёт или любой его запуск (по дате или
  Run now) ждёт очереди (`waiting`), или worfy закрывается; иначе ставит в ту же очередь `launch` с видом `run now` и
  моментом щелчка. `launch` даёт keep-awake, срок «старт + 2 часа» и счёт трёх сбоев подряд — те же, что у run-а по
  дате. Run now, который ждал очереди, отказывает с причиной, если к его ходу Schedule на паузе, удалён или worfy
  закрывается. Как run по дате, Run now считается в счётчике run-ов в полёте (`flight`, Ticket 11 из main), пока не
  кончится: фоновый режим Windows не закрывается под ним; `inTurn` возвращает счёт, если run не пошёл.
- Почему здесь: бриф требует, чтобы Run now получил тот же предел 2 часа через механизм планировщика, а не копию.
  «Недоступна, пока идёт run этого Schedule или Schedule не Active» — строка «Что строить». Отказ без строки истории и
  `waiting` для запуска по дате — замечание review второго раунда.
- Без него: Run now через `appScheduledRuns()` шёл бы без предела и без keep-awake; Run now за запуском по дате в
  очереди кончался бы строкой «Skipped: previous run still in progress» с уведомлением.
- Требование: [Что строить](../issues/08-редактор-и-run-now.md#что-строить)
- Риски и пробелы test-ов: с настоящим планировщиком приложения Run now проверяет только e2e `schedules.spec.ts`, локально
  он не запускался.

## 3. Пауза Project-а не держит Run now

Code: `src/main/schedules/scheduler.ts:429-433` · key lines: 429

```ts
    if (kind !== 'run now' && this.deps.projectPaused(schedule.projectId)) {
      this.deps.store.putRun(schedule.id, { ...emptyLine(plannedAt, kind), endedAt: this.deps.now(), outcome: { kind: 'skipped', reason: 'Project is paused' } })
      this.log(`[schedules] ${schedule.id}: skipped, the Project is paused`)
      return { underWay: false, notStarted: null }
    }
```

- Что делает: строку «Skipped: Project is paused» пишет только run по дате; Run now, который нажал человек, идёт.
  Согласие и порог Limits по-прежнему проверяет `ScheduledRuns.start`.
- Почему здесь: решение владельца 2026-12-03 из брифа: Run now идёт мимо паузы Project-а; spec, таблица сбоев:
  «run-а нет; Run now человеком идёт».
- Без него: Run now в Project-е на паузе давал бы строку Skipped вместо run-а.
- Требование: [Что строить](../issues/08-редактор-и-run-now.md#что-строить)
- Риски и пробелы test-ов: нет.

## 4. Каналы: Run now и три даты по часам main

Code: `src/main/ipc/schedules.ts:127-136` · key lines: 129, 134, 135

```ts
    defineHandler(schedulesRunNow, async ({ id }) => {
      store().get(id)
      await deps.runNow(id)
      return {}
    }),

    defineHandler(schedulesNextRuns, ({ rule }) => {
      const parsed = parseRule(rule)
      return parsed.ok ? { ok: true as const, dates: nextOccurrences(parsed.rule, deps.now(), NEXT_RUNS) } : parsed
    }),
```

- Что делает: Run now передаёт планировщику приложения (`runScheduleNow`, модуль грузится при первом щелчке);
  `schedules.nextRuns` проверяет правило заново и считает три ближайшие даты после «сейчас» по часам main (`appNow`),
  или возвращает текст отказа правила.
- Почему здесь: файл и «канал ближайших дат и run-now» названы в «Где в коде»; «три даты, которые считает main через
  канал (не renderer)» — строка «Что строить». Часы main — чтобы e2e с `WORFY_NOW` видел те же даты, что планировщик.
- Без него: окно считало бы даты по своим часам, а Run now по-прежнему отказывал бы.
- Требование: [Что строить](../issues/08-редактор-и-run-now.md#что-строить)
- Риски и пробелы test-ов: канал `local`: окно Linked machine его не зовёт (`test/unit/link-access.test.ts`).

## 5. Accept или Save в редакторе

Code: `src/renderer/schedules/ScheduleEditor.tsx:206-226` · key lines: 207, 208, 209, 219, 226

```ts
  const project = projects?.projects.find(({ id }) => id === projectId)
  const noGit = project !== undefined && project.branch === null
  const changedConsent = schedule !== undefined && (form.prompt !== schedule.prompt || projectId !== schedule.projectId || form.vendor !== schedule.vendor || form.model.trim() !== schedule.model)
  const accepts = schedule === undefined || schedule.state === 'Needs Accept' || changedConsent

  const fields: ScheduleFields | null =
    made.ok && limits !== null
      ? {
          name: form.name.trim(),
          projectId,
          vendor: form.vendor,
          model: form.model.trim(),
          // The alias the Schedule was accepted with leads to its model only while the model stays.
          modelAlias: schedule !== undefined && form.model.trim() === schedule.model ? schedule.modelAlias : null,
          prompt: form.prompt,
          rule: made.rule,
          limits,
        }
      : null
  const filled = fields !== null && fields.name !== '' && fields.model !== '' && fields.prompt.trim() !== '' && next?.ok === true
  const ready = filled && !pending && (!accepts || (project !== undefined && !noGit))
```

- Что делает: правка Prompt, Project, Vendor или Model, новый Schedule и Schedule в Needs Accept — Accept со всеми
  полями; другая правка — Save только изменённых полей. Prompt уходит как набран, без `trim`. Accept неактивен, пока
  поля не заполнены, main не дал даты правила, или у Project-а нет git (`branch` из `projects.list` равен `null`).
- Почему здесь: четыре поля согласия — Q3 spec-а; строка «This change needs a new Accept» и «Project без git — Accept
  неактивен» — строки «Что строить». Git по `branch` и Model текстом (у Vendor-а нет списка моделей до Session) — не
  записано, решено по ходу.
- Без него: правка текста ушла бы в Save, и store снял бы согласие молча; Schedule в Project-е без git принимался бы и
  падал на первом run-е.
- Требование: [Что строить](../issues/08-редактор-и-run-now.md#что-строить)
- Риски и пробелы test-ов: picker модели Vendor-а не сделан: поле точного id.

## 6. Run now на карточке

Code: `src/renderer/schedules/ScheduleCard.tsx:70-73` · key lines: 72

```ts
  const { pending, refused, ask } = useAsk()
  const runNow = useAsk()
  const mayRunNow = state === 'Active' && schedule.lastRun?.outcome !== null && !runNow.pending
  const [historyOpen, setHistoryOpen] = useState(false)
```

- Что делает: Run now активна только у Active Schedule без идущего run-а (новейшая строка истории без исхода) и пока
  прежний щелчок не получил ответа; отказ main показывается на карточке.
- Почему здесь: файл назван в «Где в коде»; правило недоступности — строка «Что строить».
- Без него: кнопка звала бы main во время run-а, и человек видел бы отказ вместо неактивной кнопки.
- Требование: [Что строить](../issues/08-редактор-и-run-now.md#что-строить)
- Риски и пробелы test-ов: нет.

## 7. Как проверено

- Сначала красные: `test/unit/schedule-scheduler.test.ts` (4 test-а Run now), `test/unit/schedule-store.test.ts` (2:
  Run now и канал дат), `test/unit/schedule-editor.test.tsx` (файл без модуля) — exit 1; после — exit 0.
- Unit- и contract-test-ы затронутых модулей, 23 файла — exit 0. `pnpm lint`, `pnpm typecheck` — exit 0.
- Мутанты 7 из 7 красные: пауза Project-а для Run now, Run now мимо `launch` (без 2 часов), без проверки очереди Run
  now, кнопка без проверки идущего run-а, Vendor вне полей согласия, Accept без проверки git, даты по часам окна.
- Второй раунд: test-ы «Run now за запуском по дате в очереди» и «Run now в очереди, Schedule на паузе, удалён, worfy
  закрывается» на прежнем коде красные (2), после — exit 0. Новые test-ы против мутантов, 5 из 5 красные: без
  `waiting` в проверке, `launch` без причины для паузы и удаления, Save без `limits`, `modelAlias` без сравнения модели,
  кнопка без `!runNow.pending`.
- Слияние с main (счётчик run-ов в полёте, Ticket 11): test «Run now в полёте, пока идёт; не пошедший возвращает
  счёт» в `test/unit/schedule-scheduler.test.ts` — exit 0.
- `test/e2e/schedules.spec.ts` локально не запускался: только в CI.

## Проверить себя

1. Почему Run now, нажатый, пока запуск того же Schedule по дате ждёт очереди, не даёт строки «Skipped: previous run
   still in progress»?
   - Ответ: каждый запуск в очереди держит Schedule в `waiting` до конца своего `launch`, и `runNow` отказывает до
     очереди, строки нет.
   - Строки: `src/main/schedules/scheduler.ts:255-289`
2. Как Run now получает предел 2 часа?
   - Ответ: он идёт через тот же `launch`, который ставит срок «старт + 2 часа» в дедлайны планировщика.
   - Строки: `src/main/schedules/scheduler.ts:258-273`
3. Почему правка имени не снимает согласие, а правка модели снимает?
   - Ответ: в `changedConsent` только Prompt, Project, Vendor и Model; имя уходит через Save (`schedules.update`).
   - Строки: `src/renderer/schedules/ScheduleEditor.tsx:208-209`

## 8. Что нашёл review и что осталось

> VERIFIED
>
> Round 3 of PR #2596 (worfy-schedules 08: the Schedule editor and Run now), narrow: the merge of origin/main at head 14c884c96 after round 2 was VERIFIED on 774f3a8c5. One reviewer, lens correctness, on the merge delta only.
> - The in-flight count (while above zero, Windows background mode does not close) cannot leak or go below zero: Run now calls `flight(1)` (src/main/schedules/scheduler.ts:257) only after every early refusal (lines 251-255), and `inTurn` gives it back exactly once on each path: the run went (.finally, :459, also a cancelled run), the run did not start (:277), `launch` threw (:281).
> - The scheduled path equals main's: `return false` / `return true` became `{ underWay: false, … }` / `{ underWay: true }`; enqueue errors still go to the log; `due()` and `dealWith` are untouched. The only reader of `launch` is :273; the tray listener (tray.ts:234) is wrapped in `safely`.
> - scripts/e2e-specs.table.json: unchanged by the merge; against main only ScheduleEditor.tsx and schedules.spec.ts are added to the two Schedules entries, nothing of main's lost.
> - Mutants: removing `flight(1)` at :257 — 1 test red; removing `flight(-1)` at :277 — 2 tests red. Low, not blocking: a no-op `flight(-1)` at :281 (the `launch` throw path) survives; the same gap exists on main. A unit test where `runs.start` rejects would close it.
> - Ran: schedule-scheduler and schedule-windows-background unit tests exit 0 (55 passed); story-check on 14c884c96 exit 0. The implementer reports gate fast green and 16 schedules/editor/link-access test files exit 0 (404 tests).
>
> Review depth: narrow — merge of main with a conflict resolution
> Review tokens: 73375

Code: `src/main/schedules/scheduler.ts:257-257` · key lines: 257

```ts
    flight(1)
```
