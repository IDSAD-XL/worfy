# Code story — worfy-polish 396: Законченный run по расписанию не становится Interrupted, когда worfy перезапускается или закрывается

Kind: pr · Epic: worfy-polish · Ticket: 396 · PR: - · Language: ru

## 1. Что было не так

Run по расписанию уже закончил работу, но его исход попадал в историю только после выхода процесса, уборки git и черновиков review. Если worfy в эти секунды
закрывался или ставил Update, после старта run назывался Interrupted или его Session получала «continue». Update при этом считал worfy свободным. А ошибка с
пустым текстом не проходила схему, и строка истории оставалась Running навсегда.

- Требование: [Что происходит](../issues/396-run-по-расписанию-не-становится-interrupted-при-update.md#что-происходит)

## 2. Исход записан сразу, до любого ожидания

Code: `src/main/schedules/run.ts:1151-1184` · key lines: 1160, 1171, 1181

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
    const last = await this.putAway(schedule, run.project, line, run.made, run.reviews, session.sessionId(), { asked: run.raised > 0 })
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

Code: `src/main/schedules/run.ts:1191-1207` · key lines: 1195, 1197, 1199, 1204

```ts
  private async putAway(schedule: Schedule, project: RunProject | null, line: ClosingRun, made: Running['made'], reviews: RunReviews | null, sessionId: string | null, { asked = true, keep = false }: { asked?: boolean; keep?: boolean } = {}): Promise<ScheduledRun> {
    const { at, outcome } = line.closing
    let last: ScheduledRun = line
    if (outcome.kind !== 'needs-you' && project !== null && !keep) {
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
- Риски и пробелы test-ов: crash между последней записью и уведомлением теряет уведомление, как раньше.

## 4. Старт worfy не продолжает законченный run

Code: `src/main/schedules/scheduler.ts:265-271` · key lines: 266, 268, 270

```ts
  private putAway(schedule: Schedule, line: ScheduledRun): void {
    this.ended(schedule.id, line)
    void this.deps.runs
      .afterRestart(schedule.id, line, null)
      .catch((error: unknown) => this.log(`[schedules] ${schedule.id}: run ${line.id}, over as worfy went, was not ended`, error))
      .finally(() => flight(-1))
  }
```

- Что делает: строка с `closing` не проходит проверки продолжения: `afterRestart` доделывает уборку и ставит известный исход. Неудача сразу идёт в счёт трёх подряд, до запуска новых дат.
- Почему здесь: уборка ждёт прежний процесс Session, поэтому идёт не в очереди: другие Schedule-ы и даты её не ждут. Для остальных строк правило ADR-0108 прежнее.
- Без него: законченная Session получала бы «continue» и снова тратила Limits.
- Требование: [Что делаем](../issues/396-run-по-расписанию-не-становится-interrupted-при-update.md#что-делаем)
- Риски и пробелы test-ов: прежняя версия worfy после roll back не знает `closing` и считает такую строку оборванной, как и сейчас.

## 5. После старта worktree уходит, только если в нём никого нет

Code: `src/main/schedules/run.ts:1378-1388` · key lines: 1382, 1383, 1387

```ts
export async function worktreeInUse({ previousGone, sessionLiveIn }: WorktreeUse, vendor: VendorId, line: ScheduledRun): Promise<string | null> {
  // No Session: nobody was ever in it.
  if (line.sessionId !== null) {
    const record = runRecord(line, vendor)
    if (record === null) return 'its Session had no id yet, so its process is not known'
    const reason = await previousGone(record)
    if (reason !== null) return reason
  }
  // After the wait: a person may have opened the Session meanwhile.
  return foldersOf(line).some(sessionLiveIn) ? 'a Session works in it' : null
}
```

- Что делает: ждёт все прежние процессы Session, как перед продолжением, и потом смотрит, не открыл ли человек Session в этой папке. Любая причина оставляет worktree на строке.
- Почему здесь: продолжение run-а уже ждало прежний процесс; уборка законченного run-а обходила это ожидание.
- Без него: чистый worktree удалялся бы под живым agent-ом или под Session человека.
- Требование: [Что делаем](../issues/396-run-по-расписанию-не-становится-interrupted-при-update.md#что-делаем)
- Риски и пробелы test-ов: между проверкой и `git worktree remove` остаётся короткое окно, как у Remove worktree. Процесс Session без id найти нельзя: worktree остаётся. Прежний процесс Codex worfy не ищет.

## 6. Папка, которую git уже удалил, не числится оставленной

Code: `src/main/schedules/run.ts:359-362` · key lines: 362

```ts
    removeIfClean: async (root, made) => {
      try {
        // Listed still, it is not known what the folder held: it stays on the line, for Remove worktree.
        if (await isGone(made.path)) return (await headOf(root, made.path)) === null ? await withoutBranch(root, made) : false
```

- Что делает: если папки нет и git её не перечисляет, worktree считается убранным; ветка удаляется, пока стоит на base, иначе остаётся на строке.
- Почему здесь: git доделывает удаление и после выхода worfy, а запись об этом сделать уже некому.
- Без него: история говорила бы «worktree kept» о папке, которой нет, а ветки `schedule/…` оставались бы навсегда.
- Требование: [Что делаем](../issues/396-run-по-расписанию-не-становится-interrupted-при-update.md#что-делаем)
- Риски и пробелы test-ов: папка пропала, но git её ещё перечисляет: строка её держит, доделывает Remove worktree.

## 7. Update ждёт run по расписанию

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

## 8. Пустая ошибка получает слова

Code: `src/main/schedules/run.ts:425-426` · key lines: 426

```ts
/** The words of a failure; `otherwise` for one that gives none, or an empty text, which a line does not take. */
const wordsOf = (error: string | null, otherwise: string): string => (error === null || error.trim() === '' ? otherwise : error)
```

- Что делает: вместо пустого или пробельного текста ошибки подставляет «The turn ended with an error» или «The Session stopped with an error».
- Почему здесь: схема строки пустую причину не принимает, а `??` её пропускал.
- Без него: запись отвергалась, и строка оставалась Running навсегда.
- Требование: [Что делаем](../issues/396-run-по-расписанию-не-становится-interrupted-при-update.md#что-делаем)
- Риски и пробелы test-ов: не записано

## 9. Linked machine не видит незакрытый исход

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

## 10. Что сознательно не меняли

- `outcome` не пишется раньше конца уборки: окно не говорит Done, пока у run-а ещё есть дела, и Remove worktree в это время отказывает.
- Правила продолжения оборванного run-а (ADR-0108): 2 часа, проверки, предел числа продолжений.
- Повтор записи при полном диске: строка без `closing` после старта считается оборванной.

## 11. Как проверено

- Весь набор vitest, 1288 файлов, до review — exit 0; после review все test-ы Schedules и Update и test-ы исходников — exit 0. На прежнем коде 17 новых и изменённых test-ов красные.
- `pnpm typecheck` — exit 0, `pnpm lint` — exit 0. 21 из 22 mutant-ов красный, последний эквивалентен; после review ещё 34, все красные. gate fast не запускался: полный run делает CI.

## Проверить себя

### 1. Почему ранняя запись — это `closing`, а не сразу `outcome`?
Ответ: строка с исходом считается законченной: окно сказало бы Done, а Remove worktree начал бы убирать worktree, с которым ещё работает уборка.
Строки: `src/main/schedules/run.ts:1180-1184`

### 2. Что будет, если уборка git упадёт после записи исхода?
Ответ: worktree остаётся на строке, исход всё равно пишется, и человек видит оставшийся worktree в истории.
Строки: `src/main/schedules/run.ts:1232-1243`

### 3. Почему Update не ждёт run вечно?
Ответ: у run-а предел 2 часа, у git 120 секунд, у выхода процесса 9,5 секунды, а передача Session человеку теперь ограничена 60 секундами.
Строки: `src/main/schedules/run.ts:423`, `src/main/schedules/run.ts:1171`
