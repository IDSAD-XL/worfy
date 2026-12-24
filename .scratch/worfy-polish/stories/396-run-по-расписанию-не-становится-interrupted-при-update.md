# Code story — worfy-polish 396: Законченный run по расписанию не становится Interrupted, когда worfy перезапускается или закрывается

Kind: pr · Epic: worfy-polish · Ticket: 396 · PR: - · Language: ru

## 1. Что было не так

Run по расписанию уже закончил работу, но его исход попадал в историю только после выхода процесса, уборки git и черновиков review. Если worfy в эти секунды
закрывался или ставил Update, после старта run назывался Interrupted или его Session получала «continue». Update при этом считал worfy свободным. А ошибка с
пустым текстом не проходила схему, и строка истории оставалась Running навсегда.

- Требование: [Что происходит](../issues/396-run-по-расписанию-не-становится-interrupted-при-update.md#что-происходит)

## 2. Исход записан сразу, до любого ожидания

Code: `src/main/schedules/run.ts:1109-1142` · key lines: 1118, 1129, 1139

```ts
  private async finish(run: Running, outcome: RunOutcome): Promise<void> {
    if (run.finishing) return
    run.finishing = true
    run.unobserve()
    this.stopGrace(run)
    // No review starts past this moment, however long the Session takes to close or a person goes on in it.
    run.reviews?.seal()
    const { schedule, session } = run
    // Before anything is awaited: worfy may be gone before the Session has closed.
    const line = this.closing(schedule, run.line, outcome)
    let given: Promise<void> | null = null
    if (outcome.kind === 'needs-you') {
      // A person goes on in the Session and its worktree: it is no scheduled run any more. Asked for before anything is
      // awaited: at the end of a turn the Session sends the next message of its queue right after this event.
      unmarkRunSession(...run.ids)
      given = session.giveBack().catch((error: unknown) => this.log(`[schedules] ${schedule.id}: the Session of run ${run.line.id} was not given back`, error))
    }
    await run.approval?.close().catch((error: unknown) => this.log(`[schedules] ${schedule.id}: the policy of run ${run.line.id} did not close`, error))
    unmarkRunSession(...run.ids)
    if (given === null) await session.close().catch((error: unknown) => this.log(`[schedules] ${schedule.id}: the Session of run ${line.id} did not close`, error))
    else if (!(await within(given, GIVE_BACK_WAIT_MS))) this.log(`[schedules] ${schedule.id}: the Session of run ${line.id} did not answer the give-back: the run ends without it`)
    // After the Session closed: the last command of its agent is in the drafts by then.
    const last = await this.putAway(schedule, run.project, line, run.made, run.reviews, session.sessionId(), run.raised > 0)
    this.runs.delete(schedule.id)
    this.busy.delete(schedule.id)
    run.done(last)
  }

  /** The line of a run that ended with `outcome`, while what it leaves is put away: written at once. */
  private closing(schedule: Schedule, line: ScheduledRun, outcome: RunOutcome): ClosingRun {
    const closing: ClosingRun = { ...line, closing: { at: this.deps.now(), outcome } }
    this.put(schedule, closing)
    return closing
  }
```

- Что делает: первым делом пишет на строку `closing` — время конца и исход; только потом закрывает политику и Session. Ответа Session при передаче человеку ждёт не больше 60 секунд.
- Почему здесь: всё, что ниже, может длиться: до 9,5 секунды процесс, до 120 секунд команда git. Пока оно идёт, `outcome` пуст, и окно показывает Running, а не Done.
- Без него: выход worfy в эти секунды делал из законченного run-а Interrupted; зависший agent держал бы run, а теперь и Update, без предела.
- Требование: [Что делаем](../issues/396-run-по-расписанию-не-становится-interrupted-при-update.md#что-делаем)
- Риски и пробелы test-ов: если на диск не записалась сама строка `closing`, run после старта снова считается оборванным, как раньше.

## 3. Уборка и последняя запись в ту же строку

Code: `src/main/schedules/run.ts:1148-1164` · key lines: 1152, 1154, 1156, 1161

```ts
  private async putAway(schedule: Schedule, project: RunProject | null, line: ClosingRun, made: Running['made'], reviews: RunReviews | null, sessionId: string | null, asked = true): Promise<ScheduledRun> {
    const { at, outcome } = line.closing
    let last: ScheduledRun = line
    if (outcome.kind !== 'needs-you' && project !== null) {
      last = await this.cleanUp(project, line, made)
      // At once: a crash while the drafts end leaves no line that names a worktree which is gone.
      if (last !== line) this.put(schedule, last)
    }
    last = { ...(await this.endReviews(last, reviews, outcome.kind === 'done' ? 'done' : 'stopped')), endedAt: at, outcome }
    delete last.closing
    this.put(schedule, last)
    // Ended Needs you, it waits for a person still: its item stays, and says so.
    if (asked && outcome.kind !== 'needs-you') this.closeItem(schedule, last.id)
    this.alert(schedule, project, outcome, sessionId, last.id, last.id, draftsLeft(last.reviews))
    this.log(`[schedules] ${schedule.id}: run ${last.id} ended: ${outcome.kind}`)
    return last
  }
```

- Что делает: убирает чистый worktree, заканчивает черновики, пишет в ту же строку исход и снимает `closing`; уведомление уходит один раз, после этой записи.
- Почему здесь: это общий конец для обычного хода и для старта worfy: что не успел один, доделает другой.
- Без него: сбой уборки терял бы исход, а человек не узнал бы об оставшемся worktree: при сбое он остаётся на строке.
- Требование: [Что делаем](../issues/396-run-по-расписанию-не-становится-interrupted-при-update.md#что-делаем)
- Риски и пробелы test-ов: crash между `git worktree remove` и записью сразу после него оставит на строке имя уже удалённого worktree; Remove worktree с этим справляется. Crash между последней записью и уведомлением теряет уведомление, как раньше.

## 4. Старт worfy не продолжает законченный run

Code: `src/main/schedules/scheduler.ts:258-266` · key lines: 259, 261, 262

```ts
  private async carryOn(schedule: Schedule, line: ScheduledRun, startedAt: number): Promise<Launch> {
    const resume = line.closing === undefined ? await this.resumeOf(schedule, line, startedAt) : null
    if (resume === null) {
      const { line: last } = await this.deps.runs.afterRestart(schedule.id, line, null)
      this.ended(schedule.id, last)
      return { underWay: false, notStarted: null }
    }
    return this.underWay(schedule, () => this.deps.runs.afterRestart(schedule.id, line, resume))
  }
```

- Что делает: строка с `closing` не проходит проверки продолжения: `afterRestart` доделывает уборку и ставит известный исход. Error считается в счёте трёх подряд.
- Почему здесь: здесь решается судьба каждой строки без исхода; для остальных правило ADR-0108 прежнее.
- Без него: законченная Session получала бы «continue» и снова тратила Limits.
- Требование: [Что делаем](../issues/396-run-по-расписанию-не-становится-interrupted-при-update.md#что-делаем)
- Риски и пробелы test-ов: прежняя версия worfy после roll back не знает `closing` и считает такую строку оборванной, как и сейчас.

## 5. Update ждёт run по расписанию

Code: `src/main/update/idle.ts:47-51` · key lines: 49

```ts
export function idle({ sessions, autopilot }: IdleSources): boolean {
  if (sessions().some((session) => inTurn(session.state) || session.backgroundTasks > 0)) return false
  if (scheduledRunsInFlight() > 0) return false
  return autopilot().every(inQuietWait)
}
```

- Что делает: пока идёт хоть один run по расписанию, worfy не свободен: ни «Restart when idle», ни Wave boundary, ни roll back не перезапускают его.
- Почему здесь: через эту функцию идут все три пути, поэтому `src/main/ipc/update.ts` менять не пришлось.
- Без него: worfy перезапускался бы во время `git fetch`, когда Session ещё нет, и во время уборки.
- Требование: [Что делаем](../issues/396-run-по-расписанию-не-становится-interrupted-при-update.md#что-делаем)
- Риски и пробелы test-ов: ожидание человека не меняется: Session с открытым запросом держала Update и раньше, а run с исходом Needs you уже закончен и его не держит.

## 6. Пустая ошибка получает слова

Code: `src/main/schedules/run.ts:400-401` · key lines: 401

```ts
/** The words of a failure; `otherwise` for one that gives none, or an empty text, which a line does not take. */
const wordsOf = (error: string | null, otherwise: string): string => (error === null || error.trim() === '' ? otherwise : error)
```

- Что делает: вместо пустого или пробельного текста ошибки подставляет «The turn ended with an error» или «The Session stopped with an error».
- Почему здесь: схема строки пустую причину не принимает, а `??` её пропускал.
- Без него: запись отвергалась, и строка оставалась Running навсегда.
- Требование: [Что делаем](../issues/396-run-по-расписанию-не-становится-interrupted-при-update.md#что-делаем)
- Риски и пробелы test-ов: не записано

## 7. Linked machine не видит незакрытый исход

Code: `src/main/ipc/schedules.ts:97-102` · key lines: 97, 100

```ts
    if (run.closing !== undefined) {
      // How a run that still closes ended is main's own record: the Linked machine reads it, masked, as the outcome.
      const shown = { ...run }
      delete shown.closing
      return runForLinked(textsOf, cwd, shown)
    }
```

- Что делает: снимает `closing` со строки, которую отдаёт Linked machine.
- Почему здесь: причина в `closing` не замаскирована; маскируется только `outcome`.
- Без него: текст ошибки ушёл бы на другую машину без маскировки.
- Требование: [Что делаем](../issues/396-run-по-расписанию-не-становится-interrupted-при-update.md#что-делаем)
- Риски и пробелы test-ов: файл вне списка ticket-а; держит contract test.

## 8. Что сознательно не меняли

- `outcome` не пишется раньше конца уборки: окно не говорит Done, пока у run-а ещё есть дела, и Remove worktree в это время отказывает.
- Правила продолжения оборванного run-а (ADR-0108): 2 часа, проверки, предел числа продолжений.
- Run, который остановлен по времени и ещё 60 секунд прерывает ход, при выходе worfy остаётся оборванным: его исход ещё не решён.

## 9. Как проверено

- Весь набор vitest, 1288 файлов, `node scripts/vitest-electron.mjs` — exit 0. На прежнем коде 17 новых и изменённых test-ов красные.
- `pnpm typecheck` — exit 0, `pnpm lint` — exit 0. 21 из 22 mutant-ов красный, последний эквивалентен. gate fast не запускался: полный run делает CI.

## Проверить себя

### 1. Почему ранняя запись — это `closing`, а не сразу `outcome`?
Ответ: строка с исходом считается законченной: окно сказало бы Done, а Remove worktree начал бы убирать worktree, с которым ещё работает уборка.
Строки: `src/main/schedules/run.ts:1137-1142`

### 2. Что будет, если уборка git упадёт после записи исхода?
Ответ: worktree остаётся на строке, исход всё равно пишется, и человек видит оставшийся worktree в истории.
Строки: `src/main/schedules/run.ts:1187-1197`

### 3. Почему Update не ждёт run вечно?
Ответ: у run-а предел 2 часа, у git 120 секунд, у выхода процесса 9,5 секунды, а передача Session человеку теперь ограничена 60 секундами.
Строки: `src/main/schedules/run.ts:398`, `src/main/schedules/run.ts:1129`
