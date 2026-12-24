# Code story — worfy-polish 403: Расписание не берёт дату, когда worfy уже уходит, и дописывает конец run-а после сбоя диска

Kind: pr · Epic: worfy-polish · Ticket: 403 · PR: - · Language: ru

## 1. Что было не так

Между началом выхода и концом процесса проходят секунды. Дата, которая попадала в них, начинала run, и он тут же обрывался. Если последняя запись run-а не удавалась, строка оставалась Running, а после старта
приходило второе уведомление. И если worfy закрывали в 2 минуты ожидания после последней фоновой задачи, законченная Session после старта продолжалась.

- Требование: [Что происходит](../issues/403-расписание-при-выходе-worfy-и-полном-диске.md#что-происходит)

## 2. Пока worfy уходит, даты остаются на месте

Code: `src/main/schedules/scheduler.ts:470-496` · key lines: 480, 481

```ts
  private tick(from: TickSource): void {
    if (!this.started || this.asleep) return
    const now = this.deps.now()
    for (const [scheduleId, deadline] of this.deadlines) {
      if (deadline.timingOut || deadline.at > now) continue
      deadline.timingOut = true
      this.log(`[schedules] ${scheduleId}: the run went past 2 hours`)
      void this.deps.runs.timeOut(scheduleId, TIMEOUT_GRACE_MS).catch((error: unknown) => this.log(`[schedules] ${scheduleId}: the run could not be timed out`, error))
    }
    // Every date stays due: for the next start, or for the look after the quit was called off.
    if (this.departing()) return this.plan()
    this.letGo()
    this.failedAt = null
    for (const schedule of this.list()) {
      try {
        this.due(schedule, now, from)
        this.failing.delete(schedule.id)
      } catch (error) {
        this.failedAt = now
        const cause = causeOf(error)
        if (this.failing.get(schedule.id) === cause) continue
        this.failing.set(schedule.id, cause)
        this.log(`[schedules] ${schedule.id}: the dates due could not be dealt with`, error)
      }
    }
    this.plan()
  }
```

- Что делает: предел 2 часа проверяется как раньше, а до дат дело не доходит: `handledUntil` не двигается. Когда выход отменён, отложенное идёт дальше.
- Почему здесь: ticket называет `scheduler.ts` среди своих файлов; здесь планировщик берёт все даты сразу: по timer-у, на старте и после сна.
- Без него: run начинался за секунды до конца процесса и кончался Interrupted с оставленным worktree.
- Требование: [Что делаем](../issues/403-расписание-при-выходе-worfy-и-полном-диске.md#что-делаем)
- Риски и пробелы test-ов: отмену выхода проверяют только test-ы: в самом worfy начатый выход сегодня ничто не отменяет.

## 3. Дата, которая уже ждала очереди

Code: `src/main/schedules/scheduler.ts:579-600` · key lines: 582, 583, 586

```ts
  private async launch(due: Schedule, kind: ScheduledRun['kind'], plannedAt: number, lineId?: string): Promise<Launch> {
    // Read again at its turn: the run before it may have taken a while (a slow fetch), and meanwhile worfy may quit, or
    // the person pause or delete the Schedule. The date stays dealt with (at a quit stop() wrote its line); nothing starts.
    while (this.started && this.departing()) {
      if (kind === 'run now') return { underWay: false, notStarted: QUITTING }
      // Not given up yet: the quit may be called off. stop() writes its line.
      this.plan()
      await new Promise<void>((go) => this.held.push(go))
    }
    if (!this.started) return { underWay: false, notStarted: QUITTING }
    const schedule = this.list().find((each) => each.id === due.id)
    if (schedule === undefined || schedule.paused !== null) {
      this.log(`[schedules] ${due.id}: paused or deleted before its run started`)
      return { underWay: false, notStarted: 'The schedule was paused or deleted before its run started' }
    }
    if (kind !== 'run now' && this.deps.projectPaused(schedule.projectId)) {
      this.deps.store.putRun(schedule.id, { ...emptyLine(plannedAt, kind, lineId), endedAt: this.deps.now(), outcome: { kind: 'skipped', reason: 'Project is paused' } })
      this.log(`[schedules] ${schedule.id}: skipped, the Project is paused`)
      return { underWay: false, notStarted: null }
    }
    return this.underWay(schedule, () => this.deps.runs.start(schedule.id, kind, plannedAt, lineId))
  }
```

- Что делает: Run now получает отказ со словами о выходе, а дата ждёт. Дальше либо выход отменят и она начнётся, либо планировщик остановят и она получит «Missed (1)».
- Почему здесь: эта дата уже отмечена как обработанная, поэтому следующий старт её не увидит.
- Без него: дата из очереди начинала бы run во время выхода или терялась без строки в истории.
- Требование: [Что делаем](../issues/403-расписание-при-выходе-worfy-и-полном-диске.md#что-делаем)
- Риски и пробелы test-ов: дата из очереди по-прежнему получает Missed, а не catch-up: так было до этого ticket-а.

## 4. Конец run-а: сначала запись, потом уведомление

Code: `src/main/schedules/run.ts:1400-1411` · key lines: 1402, 1403, 1410

```ts
  private settle(schedule: Schedule, line: ScheduledRun, tell: () => void): void {
    const cause = this.put(schedule, line)
    if (cause === null) return tell()
    const later = this.unfinishedOnDisk(schedule, line.id)
    const ends = this.unwritten.get(schedule.id) ?? this.waitForDisk(schedule, cause)
    ends.cause = cause
    ends.lines.set(line.id, { line, tell: later ? tell : null })
    // No more than the history holds: the next start ends the ones left out.
    const [oldest] = ends.lines.keys()
    if (ends.lines.size > SCHEDULE_HISTORY_MAX && oldest !== undefined) ends.lines.delete(oldest)
    if (!later) tell()
  }
```

- Что делает: пишет последнюю строку и говорит человеку. Не записалось — строка ждёт диска, и уведомление ждёт вместе с ней, если на диске этот run лежит незаконченным.
- Почему здесь: через этот метод идут все три конца run-а: обычный, до Session и Interrupted после старта.
- Без него: человек узнавал о конце сразу, а после старта ещё раз.
- Требование: [Что делаем](../issues/403-расписание-при-выходе-worfy-и-полном-диске.md#что-делаем)
- Риски и пробелы test-ов: пока диск полон, уведомления нет. Если не записался и `closing`, а диск полон до закрытия worfy, следующий старт считает run оборванным, как раньше.

## 5. Повтор с растущей паузой

Code: `src/main/schedules/run.ts:1425-1443` · key lines: 1433, 1438, 1441

```ts
  private writeAgain(schedule: Schedule, ends: UnwrittenEnds): void {
    const deleted = this.deleted(schedule)
    for (const [id, { line, tell }] of ends.lines) {
      const cause = deleted ? null : this.put(schedule, line, ends.cause)
      if (cause !== null) {
        ends.cause = cause
        continue
      }
      ends.lines.delete(id)
      if (!deleted) this.log(`[schedules] ${schedule.id}: the end of run ${id} is written now`)
      tell?.()
    }
    if (ends.lines.size === 0) {
      this.unwritten.delete(schedule.id)
      return
    }
    ends.pause = Math.min(2 * ends.pause, WRITE_RETRY_MAX_MS)
    this.writeLater(schedule, ends)
  }
```

- Что делает: пробует записать все ждущие строки одного Schedule-а. Что не записалось, ждёт вдвое дольше, но не больше 10 минут.
- Почему здесь: для worfy run уже закончен, поэтому сам повтор не держит ни другие даты, ни Update, ни выход. Дата начинает run, когда её удалось отметить на диске.
- Без него: строка оставалась Running до следующего старта.
- Требование: [Что делаем](../issues/403-расписание-при-выходе-worfy-и-полном-диске.md#что-делаем)
- Риски и пробелы test-ов: на Schedule один timer и не больше 50 строк; более старые закончит следующий старт. Настоящий полный диск не проверялся: в test-ах запись отклоняет подмена.

## 6. Последняя попытка перед уходом worfy

Code: `src/main/schedules/run.ts:1450-1460` · key lines: 1455, 1458

```ts
  recordUnwritten(): void {
    for (const [scheduleId, ends] of this.unwritten) {
      for (const { line, tell } of ends.lines.values()) {
        const { outcome, endedAt } = line
        if (outcome === null || outcome.kind === 'interrupted') continue
        const last = tell === null ? line : { ...line, endedAt: null, outcome: null, closing: { at: endedAt ?? this.deps.now(), outcome } }
        ends.cause = this.put({ id: scheduleId }, last, ends.cause) ?? ends.cause
      }
      ends.lines.clear()
    }
  }
```

- Что делает: на `will-quit` ещё раз пишет ждущие строки, синхронно и без нового timer-а. Пишет `closing`, если человек ещё не знает о конце, и сам исход, если уже знает.
- Почему здесь: добавлено после review. Уведомления и attention core останавливаются раньше планировщика, поэтому сказать человеку уже некому: это делает следующий старт.
- Без него: диск освободили, но worfy закрыли в паузу до 10 минут: законченный run после старта выглядел оборванным.
- Требование: [Что делаем](../issues/403-расписание-при-выходе-worfy-и-полном-диске.md#что-делаем)
- Риски и пробелы test-ов: run, который ещё закрывает свою Session в момент выхода, сюда не попадает. Interrupted не пишется: его старт судит заново.

## 7. Выход после последней задачи

Code: `src/main/schedules/run.ts:1310-1326` · key lines: 1318, 1319, 1322

```ts
  private async cutOff(run: Running): Promise<void> {
    if (run.finishing) return
    run.finishing = true
    run.unobserve()
    this.stopGrace(run)
    // Its drafts stay as they are: the start after goes on with them, or ends them (afterRestart).
    run.reviews?.seal()
    const { schedule } = run
    const [end] = run.tasksKilled ? [] : run.watch.noTurnCame()
    const outcome: RunOutcome | null = run.timingOut !== null ? { kind: 'timed-out' } : end?.kind === 'end' ? end.outcome : null
    const line = outcome === null ? run.line : this.closing(schedule, run.line, outcome)
    await run.approval?.close().catch((error: unknown) => this.log(`[schedules] ${schedule.id}: the policy of run ${line.id} did not close`, error))
    this.put(schedule, line)
    this.log(`[schedules] ${schedule.id}: run ${line.id} cut off by the quit`)
    this.runs.delete(schedule.id)
    this.busy.delete(schedule.id)
  }
```

- Что делает: если ход и задачи уже кончились, пишет на строку `closing` с исходом последнего хода. Иначе строка остаётся оборванной.
- Почему здесь: здесь run узнаёт, что его Session закрыл выход; так же здесь пишется Timed out.
- Без него: следующий старт отправлял законченной Session «continue», и она снова тратила Limits.
- Требование: [Что делаем](../issues/403-расписание-при-выходе-worfy-и-полном-диске.md#что-делаем)
- Риски и пробелы test-ов: после crash-а в эти 2 минуты run по-прежнему продолжается.

## 8. Задача, которую завершил сам выход

Code: `src/main/schedules/run.ts:1222-1223` · key lines: 1222, 1223

```ts
    if (!run.watch.turnDue) run.tasksKilled = false
    else if (event.type === 'background_tasks' && this.deps.departing?.() === true) run.tasksKilled = true
```

- Что делает: помечает run, у которого задачи исчезли уже во время выхода.
- Почему здесь: закрываясь, Session сообщает, что задач больше нет, и только потом закрывается. Без пометки это выглядит как обычный конец.
- Без него: run с живой задачей считался бы законченным, и работа после старта не продолжалась бы.
- Требование: [Что делаем](../issues/403-расписание-при-выходе-worfy-и-полном-диске.md#что-делаем)
- Риски и пробелы test-ов: задача, которая сама кончилась в секунды выхода, тоже считается прерванной.

## 9. Что сознательно не меняли

- Правила продолжения оборванного run-а (ADR-0108) и «Missed (1)» для даты, которая ждала очереди ещё до выхода.
- `SessionRegistry.depart()`: он вне файлов ticket-а, и назад его ничто не берёт.
- Строки Skipped: если такая не записалась, она не повторяется.

## 10. Как проверено

- `node scripts/vitest-electron.mjs` на 62 файлах test-ов Schedules, Update, выхода и исходников — exit 0; три изменённых файла с `--repeats 9` — exit 0. На прежнем коде 21 test красный.
- `pnpm typecheck` — exit 0, `pnpm lint` — exit 0. 33 mutant-а красные. gate fast и e2e не запускались: полный run делает CI.
- После review: 29 файлов test-ов Schedules, изменённые с `--repeats 9`, typecheck и lint — exit 0; ещё 13 mutant-ов красные.

## Проверить себя

### 1. Почему уведомление ждёт записи, а не приходит сразу?
Ответ: на полном диске некуда записать, что человек уже знает. Следующий старт найдёт незаконченную строку, закончит её и пришлёт своё уведомление — второе.
Строки: `src/main/schedules/run.ts:1400-1411`

### 2. Почему нельзя просто посмотреть при закрытии, что живых задач нет?
Ответ: закрытие Session само завершает её задачи и сообщает об этом раньше, чем о закрытии. Работа, которую прервал выход, выглядела бы законченной.
Строки: `src/main/schedules/run.ts:1222-1223`

### 3. Почему дата из очереди ждёт, а не возвращается следующему старту?
Ответ: она уже отмечена как обработанная, а отметка назад не двигается. Поэтому либо она начнётся после отмены выхода, либо останется строкой Missed.
Строки: `src/main/schedules/scheduler.ts:579-600`
