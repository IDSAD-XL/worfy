# Code story — worfy-schedules 16: Продолжение scheduled run-а после перезапуска worfy (ADR-0108)

Kind: pr · Epic: worfy-schedules · Ticket: 16 · PR: - · Language: ru

## 1. Что было не так

Spec обещает: перезапуск worfy посреди run-а — Session продолжается сама, если обрыв не дольше часа. Ticket 05 всегда
звал `afterRestart(…, null)`: у Session run-а не было записи о последнем событии, а проверки continuity.ts к ней не
применялись. Кроме того, при обычном выходе Session run-а закрывалась, и run кончался Error — продолжать было нечего.

- Требование: [Что происходит](../issues/16-продолжение-run-а-после-перезапуска.md#что-происходит)

## 2. На старте: 2 часа, пауза, проверки — потом продолжение

Code: `src/main/schedules/scheduler.ts:242-265` · key lines: 245, 248, 254, 258, 263

```ts
  private async carryOn(schedule: Schedule, line: ScheduledRun, startedAt: number): Promise<Launch> {
    const resume = await this.resumeOf(schedule, line, startedAt)
    if (resume === null) {
      await this.deps.runs.afterRestart(schedule.id, line, null)
      return { underWay: false, notStarted: null }
    }
    return this.underWay(schedule, () => this.deps.runs.afterRestart(schedule.id, line, resume))
  }

  /** The continuation of a line a restart cut off, when its 2 hours, its Project and the checks of ADR-0108 let it go on. */
  private async resumeOf(schedule: Schedule, line: ScheduledRun, startedAt: number): Promise<RunResume | null> {
    if (this.deps.restart === undefined) return null
    if (line.startedAt === null || startedAt - line.startedAt >= RUN_LIMIT_MS) {
      this.log(`[schedules] ${schedule.id}: run ${line.id} is not continued: its 2 hours are over`)
      return null
    }
    if (this.deps.projectPaused(schedule.projectId)) {
      this.log(`[schedules] ${schedule.id}: run ${line.id} is not continued: the Project is paused`)
      return null
    }
    try {
      return await this.deps.restart(schedule, line, startedAt)
    } catch (error) {
      this.log(`[schedules] ${schedule.id}: run ${line.id} is not continued: its checks failed`, error)
```

- Что делает: строка без исхода идёт через очередь планировщика раньше дат (`inTurn`). Если 2 часа от первого старта
  кончились (ровно 2 часа — тоже), Project на паузе, проверки сказали «нет» или упали — `afterRestart(null)`,
  Interrupted. Иначе продолжение идёт через `underWay` — тот же хвост, что у нового run-а: keep-awake, deadline от
  `startedAt` строки (первого старта), серия сбоев.
- Почему здесь: `scheduler.ts` назван в Ticket-е, и `shortcut:` стоял здесь. Почему пауза даёт Interrupted, а не
  ожидание снятия паузы, — not recorded: выбор этого Ticket-а, записан в «Итог».
- Без него: строка без исхода всегда кончалась бы Interrupted, а продолженный run шёл бы без предела 2 часов.
- Требование: [Что строить](../issues/16-продолжение-run-а-после-перезапуска.md#что-строить)
- Риски и пробелы test-ов: дата строки уже обработана (`markHandled` до старта), поэтому второй run той же даты не
  стартует; дата, пришедшая во время продолжения, — «previous run still in progress». Mutant-ы «`>=` → `>`», «2 часа от
  продолжения», «второй run вместо продолжения», «run на паузе», «сбой проверок без конца строки» красные.

## 3. Те же проверки, что у Session человека

Code: `src/main/agent/continuity.ts:858-867` · key lines: 865, 866

```ts
export async function runRestartChecks(
  deps: RestartCheckDeps,
  project: ContinuityProject,
  record: LiveSession,
  startedAt: number,
  at: string,
): Promise<{ go: true; text: string } | { go: false; reason: string }> {
  const { reason: calls, text } = await cutOffTurnCheck(deps, project, record, at, null)
  const reason = calls ?? hourAndCap(record, startedAt) ?? (await previousGone(deps, record, project))
  return reason === null ? { go: true, text } : { go: false, reason }
```

- Что делает: шаги 2–4 `Continuity.one` в его порядке: неизвестные побочные эффекты прерванного хода, правило часа и
  cap 2, прежний процесс (ждать, потом kill). `cutOffTurnCheck`, `hourAndCap` и `previousGone` вынесены из
  `Continuity.one`, и он зовёт их же.
- Почему здесь: Ticket требует те же проверки, что у continuity.ts, «без второй копии их правил».
- Без него: правила часа и side effects жили бы в двух местах и разошлись бы.
- Требование: [Что строить](../issues/16-продолжение-run-а-после-перезапуска.md#что-строить)
- Риски и пробелы test-ов: причина перезапуска (`update`) в сообщение run-а не идёт (`null`). Mutant-ы «без правила часа
  и cap», «граница часа `>=` → `>`», «без прежнего процесса» красные; test-ы `continuity.test.ts` после выноса зелёные.

## 4. Приложение: запись из строки и продолжение на Node

Code: `src/main/schedules/app.ts:73-85` · key lines: 76, 79, 84

```ts
async function restartRun(schedule: Schedule, line: ScheduledRun, startedAt: number): Promise<RunResume | null> {
  const projects = projectStore()
  const project = projects.find(schedule.projectId)
  const record = runRecord(line, schedule.vendor)
  if (project === undefined || record === null || line.worktree === null || line.sessionId === null) return null
  const where = { id: project.id, root: project.path, dataDir: projects.dataDir(project.id) }
  const verdict = await runRestartChecks(restartCheckParts(), where, record, startedAt, clockText(startedAt, startedAt))
  if (!verdict.go) {
    console.warn(`[schedules] ${schedule.id}: run ${line.id} is not continued after the restart: ${verdict.reason}`)
    return null
  }
  return canvasRunResume(sharedNodeSessions(), { projectId: project.id, nodeId: record.nodeId, sessionId: line.sessionId, cwd: line.worktree, vendor: schedule.vendor, text: verdict.text })
}
```

- Что делает: `runRecord` делает из строки запись Session Node в ходе (`lastEventAt` строки или её старт,
  `continuedAt`); `restartCheckParts` — те же части машины, что у `continueAfterRestart` (транскрипт, прежний процесс,
  kill); при «да» — `canvasRunResume`, и `afterRestart` продолжает Session с политикой run-а, unattended.
- Почему здесь: `app.ts` назван в Ticket-е; `restartCheckParts` вынесен из `continueAfterRestart`
  (`src/main/agent/app-orchestrators.ts`, вне «Где в коде»), чтобы не копировать чтение Claude home.
- Без него: планировщик не знал бы, проходят ли проверки, и не мог бы продолжить Session.
- Требование: [Готово, когда](../issues/16-продолжение-run-а-после-перезапуска.md#готово-когда)
- Риски и пробелы test-ов: `restartRun` целиком test-ом не покрыт — его части покрыты отдельно (`runRecord`,
  `runRestartChecks`, планировщик с заглушкой `restart`); настоящий перезапуск приложения не проверялся.

## 5. Запись run-а и выход из worfy

Code: `src/main/schedules/run.ts:680-694` · key lines: 681, 687, 693

```ts
  private event(run: Running, sessionId: string, event: AgentEvent): void {
    if (event.type === 'state' && (event.state === 'closed' || event.state === 'error') && this.deps.departing?.() === true) {
      void this.cutOff(run)
      return
    }
    // The record of the start after: the id the Vendor gave at once, the time of the last event at most once in TOUCH_MS.
    const now = this.deps.now()
    run.line = { ...run.line, lastEventAt: now }
    if (event.type === 'renamed') {
      renameRunSession(event.from, sessionId)
      run.ids.add(sessionId)
      run.line = { ...run.line, sessionId }
    }
    if (event.type === 'renamed' || now - run.touchedAt >= TOUCH_MS) {
      run.touchedAt = now
```

- Что делает: строка истории — своя запись run-а: `lastEventAt` пишется не чаще раза в `TOUCH_MS`, id от Vendor-а —
  сразу. Закрытие или сбой Session, пока registry уходит (`isDeparting`), не кончает run: `cutOff` закрывает политику и
  пишет строку без исхода.
- Почему здесь: Ticket допускает «свою запись о последнем событии». Запись в `live-sessions.json` переписала бы файл
  прошлого запуска до того, как continuity.ts его прочтёт, и после Roll back старая сборка продолжила бы её attended.
- Без него: после обычного выхода run кончался бы Error, и продолжать было бы нечего; длина обрыва была бы неизвестна.
- Требование: [Что строить](../issues/16-продолжение-run-а-после-перезапуска.md#что-строить)
- Риски и пробелы test-ов: точность `lastEventAt` — 30 секунд, в сторону «обрыв длиннее». Mutant-ы «закрытие при выходе
  как Error» и «`TOUCH_MS` `>=` → `>`» красные.

## 6. Session run-а не попадает в live-sessions.json и до пометки

Code: `src/main/agent/live-sessions.ts:284-288` · key lines: 288

```ts
      const session = this.deps.session(sessionId)
      // An unattended Session on a Session Node is a scheduled run's from its first event, before the run can mark it
      // (the registry tells this watcher before the run's own sink): never a record, or a restart would continue it as
      // a person's, and its write would replace the file of the launch before (worfy-schedules ticket 16).
      if (owner.kind === 'session-node' && session?.unattended === true) continue
```

- Что делает: unattended Session на Session Node не получает записи, помечена run-ом или ещё нет.
- Почему здесь: review первого раунда — registry отдаёт событие наблюдателю раньше sink-а run-а
  (`src/main/agent/session/registry.ts`), и `markRunSession` приходил позже первого `busy`.
- Без него: продолженная Session run-а писалась бы как Session человека и переписывала файл прошлого запуска раньше,
  чем его прочтёт continuity.ts; после падения в этот момент следующий старт продолжил бы её attended.
- Требование: [Готово, когда](../issues/16-продолжение-run-а-после-перезапуска.md#готово-когда)
- Риски и пробелы test-ов: правило держится на том, что unattended на Session Node бывает только scheduled run; отданная
  человеку Session пишется снова лишь после `becomeAttended`. Mutant-ы «без проверки» и «проверка по Orchestrator-у»
  красные.

## 7. Что сознательно не меняли

- `live-sessions.json` как запись run-а: запись run-а — его строка истории (ADR-0108, Amendment 2026-12-05).
- Русский перевод feature pages (ADR-0088).

## 8. Как проверено

- `node scripts/vitest-electron.mjs test/unit/schedule-scheduler.test.ts test/unit/schedule-run-outcome.test.ts
  test/unit/continuity-rules.test.ts` — до правки exit 1 (22 failed), после exit 0 (115 passed).
- 37 файлов unit и contract test-ов затронутых модулей — exit 0 (972 passed, 15 skipped).
- 12 mutant-ов — все красные; второй раунд: 3 mutant-а — красные, 23 файла test-ов — 533 passed.
- `pnpm typecheck`, `pnpm lint` (с `check-feature-docs` и `evidence-check --changed`) — exit 0.

## Проверить себя

1. Почему run, у которого к перезапуску прошло ровно 2 часа от первого старта, не продолжается, даже если обрыв был
   минуту назад?
   - Ответ: 2 часа считаются от `startedAt` строки, не от продолжения; при `>=` предел уже достигнут, и `resumeOf`
     отвечает `null` до проверок.
   - Строки: `src/main/schedules/scheduler.ts:254`
2. Почему обычный выход больше не кончает run ошибкой «The Session closed before its turn ended»?
   - Ответ: закрытие Session, пока registry уходит, идёт в `cutOff`, а не в `RunWatch`: строка остаётся без исхода.
   - Строки: `src/main/schedules/run.ts:681-684`
3. Где правило часа для run-а — своё или общее с Session человека?
   - Ответ: общее: `runRestartChecks` зовёт тот же `hourAndCap`, что и `Continuity.one`.
   - Строки: `src/main/agent/continuity.ts:866`

## 9. Что нашёл review и что осталось

> VERIFIED
>
> Round 2 of the high review, three lenses (correctness, continuity regression, spec) on e701346b5, delta from e4905b60d.
>
> Closed from round 1:
> 1. The resumed run's Session no longer reaches `live-sessions.json`: `records()` skips an unattended Session on a Session Node (`src/main/agent/live-sessions.ts:288`). The unattended flag comes from the launch (`session.ts:366`) and exists at `registry.start`, before the first event, so the previous launch's file survives and a kill in that window cannot continue the run's Session attended. Only a scheduled run starts an unattended Session on a Session Node (`src/main/schedules/run.ts:463`); the other unattended launches are the Orchestrator's (`orchestrator.ts:409,547`), whose Node kind is not a Session Node. A Session handed to a person becomes attended (`becomeAttended`, `session.ts:754`) and gets its record on its next event (`test/unit/live-sessions.test.ts:368`). Test `live-sessions.test.ts:375` red without the skip; a mutant that widens the skip to every unattended Session is red in 3 tests.
> 2. `test/unit/schedule-run-outcome.test.ts:737` (departing, `state: error`) kills the round-1 surviving mutant of `run.ts:681`.
> 3. The Interrupted history line (`src/renderer/schedules/words.ts:75`) equals the notice; the comment at `src/shared/schedules/schedule.ts:135-138` lists every cause.
> 4. Dated Amendment 2026-12-05 to ADR-0108 (`docs/adr/0108-…md:128-137`), in the form of the 2026-11-29 one, matches the code (`lastEventAt` at most every 30 s, `continuedAt`, `sessionId` in the history line; a quit leaves the line without an outcome).
>
> Noted (low): ADR-0118 line 90 («ADR-0108 не меняется») has no pointer to the new Amendment; `src/main/schedules/run.ts:744` a run being stopped by the 2-hour limit when worfy quits ends Interrupted, not Timed out; `continuity.ts:819` restart text for an unreadable transcript has no test (older).
>
> Checked: 7 files 258 passed, 10 files 215 passed exit 0; `story-check` and `check-feature-docs` exit 0; round-2 mutants 4 red.
>
> Review depth: high — ticket header
> Review tokens: 400454

Code: `src/main/agent/live-sessions.ts:288-288` · key lines: 288

```ts
      if (owner.kind === 'session-node' && session?.unattended === true) continue
```

Code: `src/main/schedules/run.ts:463-463` · key lines: 463

```ts
    unattended: true,
```

Code: `test/unit/live-sessions.test.ts:368-368` · key lines: 368

```ts
    // Given back (Session.becomeAttended): attended from now on, a person's.
```

Code: `test/unit/schedule-run-outcome.test.ts:737-737` · key lines: 737

```ts
  it('worfy quits under the run and its Session fails first (Session.fail sends `error`): the line stays cut off too', async () => {
```

Code: `src/renderer/schedules/words.ts:75-75` · key lines: 75

```ts
      return 'Interrupted: worfy restarted during the run and did not continue it'
```
