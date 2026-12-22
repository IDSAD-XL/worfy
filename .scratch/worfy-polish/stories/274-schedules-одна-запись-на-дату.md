# Code story — worfy-polish 274: Schedules: одна запись истории на дату и верная причина пропуска

Kind: pr · Epic: worfy-polish · Ticket: 274 · PR: - · Language: ru

## 1. Что было не так

При выходе worfy scheduler писал для даты, чей запуск ещё проверяется, строку «Missed: worfy closed». Проверки могли
закончиться после этого, и запуск писал свою строку под другим id: две записи на одну дату. Отдельно: повтор после
неудачной записи шёл от таймера и менял причину «worfy closed» на «Mac asleep». Test-ы порядка записей не краснели, когда
порядок меняли.

- Требование: [Что происходит](../issues/274-schedules-одна-запись-на-дату.md#что-происходит)

## 2. У даты один id строки

Code: `src/main/schedules/scheduler.ts:501-510` · key lines: 502, 504

```ts
  private enqueue(schedule: Schedule, kind: ScheduledRun['kind'], plannedAt: number): void {
    const date = { scheduleId: schedule.id, plannedAt, lineId: randomUUID() }
    this.launching.add(date)
    this.queue = this.inTurn(schedule, () => this.launch(schedule, kind, plannedAt, date.lineId))
      .then(
        () => undefined,
        (error: unknown) => this.log(`[schedules] ${schedule.id}: the run could not start`, error),
      )
      .finally(() => this.launching.delete(date))
  }
```

- Что делает: выбирает id строки истории вместе с постановкой даты в очередь и отдаёт его запуску; `launching` хранит его для `stop()`.
- Почему здесь: `scheduler.ts` назван в Ticket-е. Удалить строку store не умеет, поэтому строки должны совпасть по id, а не убираться потом.
- Без него: `stop()` и запуск пишут каждый свою строку.
- Требование: [Готово, когда](../issues/274-schedules-одна-запись-на-дату.md#готово-когда)
- Риски и пробелы test-ов: у Run now этого id нет, его строка всегда новая; test проверяет, что две даты и два Run now дают четыре строки.

## 3. Запуск пишет строку под этим id

Code: `src/main/schedules/run.ts:586-589` · key lines: 586, 588

```ts
  async start(scheduleId: string, kind: ScheduledRun['kind'], plannedAt: number, lineId: string = randomUUID()): Promise<RunStarted> {
    const schedule = this.deps.store.get(scheduleId)
    const line: ScheduledRun = { id: lineId, plannedAt, kind, startedAt: null, endedAt: null, outcome: null, sessionId: null, nodeId: null, worktree: null, branch: null, pr: null }
    if (this.busy.has(scheduleId)) return this.skipped(schedule, null, line, { kind: 'skipped', reason: 'previous run still in progress' })
```

- Что делает: берёт id строки у того, кто вызвал; без него создаёт новый. `putRun` заменяет строку с тем же id.
- Почему здесь: строку запуска создаёт только `run.ts`. Файла не было в списке Ticket-а, Orchestrator разрешил добавить его; причина записана в «Итоге».
- Без него: id, выбранный в scheduler-е, до строки запуска не доходит.
- Требование: [Где в коде](../issues/274-schedules-одна-запись-на-дату.md#где-в-коде)
- Риски и пробелы test-ов: запуск, чьи проверки кончились после выхода, по-прежнему может начать Session; это поведение не менялось.

## 4. «Missed» не ложится поверх начавшегося запуска

Code: `src/main/schedules/scheduler.ts:294-304` · key lines: 298, 299

```ts
    for (const { scheduleId, plannedAt, lineId } of this.launching) {
      const schedule = schedules.find(({ id }) => id === scheduleId)
      if (schedule === undefined || schedule.paused !== null) continue
      try {
        if (this.deps.store.history(scheduleId).some((line) => line.kind !== 'run now' && line.plannedAt === plannedAt)) continue
        this.missed(schedule, plannedAt, 1, 'worfy closed', this.deps.now(), lineId)
      } catch (error) {
        this.log(`[schedules] ${scheduleId}: the date missed at the quit could not be written`, error)
      }
    }
    this.launching.clear()
```

- Что делает: при выходе пишет «Missed» только для даты без строки и под id этой даты.
- Почему здесь: проверка истории была и раньше; с общим id от неё зависит больше.
- Без него: «Missed» заменил бы строку запуска, который уже идёт.
- Требование: [Готово, когда](../issues/274-schedules-одна-запись-на-дату.md#готово-когда)
- Риски и пробелы test-ов: test с остановкой посреди старта Session краснеет без этой проверки.

## 5. Причина берётся из первой попытки

Code: `src/main/schedules/scheduler.ts:457-464` · key lines: 459, 462, 463, 464

```ts
    const handled = (): void => {
      this.deps.store.markHandled(schedule.id, latest)
      this.reasons.delete(schedule.id)
    }
    // A try after a failed one comes from the timer: the reason is the one its first try found.
    const kept = this.reasons.get(schedule.id)
    const reason: MissedReason = kept?.first === first ? kept.reason : from === 'start' ? 'worfy closed' : 'Mac asleep'
    this.reasons.set(schedule.id, { first, reason })
```

- Что делает: помнит причину для дат с данным началом, пока они не отмечены; повтор берёт её.
- Почему здесь: повтор приходит от таймера, и по источнику вызова причину уже не узнать.
- Без него: пропуск из-за закрытого worfy записан как сон Mac-а, если первая запись не удалась.
- Требование: [Готово, когда](../issues/274-schedules-одна-запись-на-дату.md#готово-когда)
- Риски и пробелы test-ов: память живёт до выхода. После restart-а причину даёт уже записанная строка (`missed`); если её нет, причина определяется заново.

## 6. Test порядка в срок

Code: `test/unit/schedule-scheduler.test.ts:619-624` · key lines: 620, 623

```ts
    await vi.advanceTimersByTimeAsync(HOUR)
    expect(starts).toEqual([])
    broken = false
    await vi.advanceTimersByTimeAsync(RETRY_MS)
    expect(starts).toEqual([[id, 'scheduled', DATE]])
    expect(history(id)).toHaveLength(1)
```

- Что делает: отметка даты падает, и запуска нет; после удачной отметки запуск один.
- Почему здесь: `Готово, когда` требует, чтобы test краснел при обратном порядке.
- Без него: запуск до отметки начался бы и ещё раз при повторе.
- Требование: [Готово, когда](../issues/274-schedules-одна-запись-на-дату.md#готово-когда)
- Риски и пробелы test-ов: порядок «Missed» и отметки в догоняющем проходе держит соседний test с отказом `putRun`.

## 7. Как проверено

- `node scripts/vitest-electron.mjs test/unit/schedule-scheduler.test.ts --repeats 9` — exit 0.
- Все test-файлы Schedules — exit 0; `pnpm lint` и `pnpm typecheck` — exit 0.
- Одиннадцать mutant-ов, из них четыре на порядок записей, — каждый exit 1.
- gate fast не запускался: полный run — CI.

## Проверить себя

### 1. worfy вышел, записал «Missed», а проверки запуска всё же закончились. Что останется в истории?
Ответ: одна строка, запуска: у неё тот же id, и `putRun` ставит её на место «Missed».
Строки: `src/main/schedules/run.ts:586-589`

### 2. Почему повтор не может определить причину сам?
Ответ: он приходит от таймера, а по нему причина всегда «Mac asleep». Поэтому хранится причина первой попытки.
Строки: `src/main/schedules/scheduler.ts:457-464`
