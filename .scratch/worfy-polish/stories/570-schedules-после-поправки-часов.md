# Code story — worfy-polish 570: Schedule не запускается лишний раз после поправки часов

Kind: pr · Epic: worfy-polish · Ticket: 570 · PR: - · Language: ru

## 1. Что было не так

Schedule с датой каждый час, созданный по отстающим часам, после поправки делал один лишний catch-up. Дата, записанная как Missed по
спешащим часам, запускалась ещё раз, если часы потом отстали и их поправили. «Remove from queue» во время Wave нельзя было отменить.

- Требование: [Что делаем](../issues/570-schedules-после-поправки-часов.md#что-делаем)

## 2. Что пропускает скачок часов вперёд

Code: `src/main/schedules/scheduler.ts:644-652` · key lines: 647, 648, 650

```ts
  private wentAhead(schedule: Schedule, now: number, look: Look | null, moved: number, clicked: { steady: number; now: number } | null): void {
    const { id, takenBack = [], handledUntil, clickedAt, resumedAt } = schedule
    const former = Math.max(handledUntil, ...takenBack.map((mark) => mark.handledUntil).filter((at) => at <= now + CLOCK_SLACK_MS))
    const behind = look !== null && clicked !== null && clicked.steady >= look.since && clicked.steady <= look.steady
    const until = Math.max(former, clicked?.now ?? 0, behind ? handledUntil + moved : 0)
    if (until <= handledUntil) return
    this.deps.store.moveOn(id, until, resumedAt === clickedAt ? clicked?.now : undefined)
    if (until > former) this.skipped.set(id, { from: Math.min(former, this.skipped.get(id)?.from ?? former), to: until })
  }
```

- Что делает: берёт самую позднюю из трёх отметок: прежняя сохранённая, время щелчка по новым часам, сдвинутая отметка Schedule-а, по которому щёлкнули при отстающих часах. Даты до неё не запускаются.
- Почему здесь: Ticket называет `scheduler.ts` среди своих файлов. Здесь известно, на сколько часы сдвинулись.
- Без него: ежечасный Schedule, у которого уже был run по отстающим часам, получает ещё один за часы, через которые перескочила поправка.
- Требование: [Что делаем](../issues/570-schedules-после-поправки-часов.md#что-делаем)
- Риски и пробелы test-ов: щелчок до старта worfy не сдвигается, потому что насколько часы тогда ошибались, неизвестно.

## 3. Скачок был ошибкой: пропущенное возвращается

Code: `src/main/schedules/scheduler.ts:620-633` · key lines: 625, 626

```ts
  private setBack(schedule: Schedule, looked: number, moved: number): void {
    const { id, rule, handledUntil } = schedule
    const ran = this.ranDates(id)
    let back = Math.min(handledUntil, looked)
    const skipped = this.skipped.get(id)
    const to = skipped === undefined ? 0 : Math.max(skipped.from, Math.max(skipped.to, this.ranUntil(schedule, ran)) + moved)
    if (skipped !== undefined && datesUpTo(rule, to, Math.min(skipped.to, back), ran) !== null) back = to
    const until = this.pastRuns(schedule, back, ran)
    if (until < handledUntil) {
      this.log(`[schedules] ${id}: the clock was set back: its dates count from ${new Date(until).toISOString()} again`)
      this.deps.store.takeBack(id, until)
    }
    if (skipped !== undefined) this.skipped.set(id, { from: skipped.from, to })
  }
```

- Что делает: когда часы переводят назад, возвращает и те даты, которые прошлый скачок вперёд пропустил, но без тех, у которых уже был run.
- Почему здесь: правило шага 2 пропускает даты навсегда; если верными были часы до скачка, даты были бы потеряны.
- Без него: часы, прыгнувшие вперёд по ошибке, отняли бы у Schedule дату, которая ещё не наступила.
- Требование: [Готово, когда](../issues/570-schedules-после-поправки-часов.md#готово-когда)
- Риски и пробелы test-ов: что пропущено, помнит только идущий worfy; после перезапуска эти даты не возвращаются.

## 4. Run по спешившим часам стоит за своё время

Code: `src/main/schedules/scheduler.ts:667-670` · key lines: 668

```ts
  private ranUntil({ id, handledUntil }: Schedule, ran: ReadonlySet<number>): number {
    const starts = this.deps.store.history(id).flatMap((line) => (ran.has(line.plannedAt) && line.plannedAt <= handledUntil && line.startedAt !== null ? [line.startedAt] : []))
    return Math.max(0, ...[...ran].filter((date) => date <= handledUntil), ...starts)
  }
```

- Что делает: отвечает, до какого времени по тем часам Schedule уже имел свои run-ы: последняя дата или более поздний старт её run-а.
- Почему здесь: `setBack` из шага 3 возвращает только даты после этого времени.
- Без него: после четырёх run-ов по спешившим часам поправка давала пятый и строку Missed.
- Требование: [Готово, когда](../issues/570-schedules-после-поправки-часов.md#готово-когда)
- Риски и пробелы test-ов: если компьютер спал, пока часы спешили, даты из этого сна могут остаться без строки Missed.

## 5. Прежняя отметка остаётся на диске

Code: `src/main/schedules/store.ts:252-254` · key lines: 253

```ts
  markHandled(id: string, until: number, keep = false): Schedule {
    return this.change(id, (schedule) => (until <= schedule.handledUntil ? schedule : { ...schedule, handledUntil: until, ...(keep ? { takenBack: kept(schedule) } : {}) }))
  }
```

- Что делает: записывает, до какого времени даты обработаны, и по просьбе сохраняет отметку, на место которой встаёт новая.
- Почему здесь: Ticket называет `store.ts`. Планировщик просит сохранить отметку один раз после старта и один раз после скачка вперёд.
- Без него: после «спешили, отстали, верны» worfy не знал бы, что дата уже была Missed, и запустил бы её.
- Требование: [Что делаем](../issues/570-schedules-после-поправки-часов.md#что-делаем)
- Риски и пробелы test-ов: сохраняются десять последних отметок.

## 6. Отмена удаления из очереди

Code: `src/main/autopilot/run.ts:2219-2229` · key lines: 2220, 2221

```ts
    // An Epic whose removal waits for the end of the Wave is still in the queue: it keeps its place (worfy-polish ticket 570).
    const kept = add !== undefined && run.edits.remove.includes(add)
    if (add !== undefined && !kept) {
      if (run.cycle.named !== undefined) return NAMED_QUEUE_MESSAGE
      if (run.queue.includes(add) || run.edits.add.includes(add)) return queueRefusals.queued(add)
      if (run.queue.length + run.edits.add.length >= MAX_QUEUE_EPICS) return queueRefusals.full()
      const model = await this.freshModel(run)
      if (typeof model === 'string') return model
      const unknown = startRefusal(model, add)
      if (unknown !== null) return unknown
    }
```

- Что делает: `add` для Epic-а, удаление которого ждёт конца Wave, пропускает проверки нового Epic-а. Ниже удаление вычёркивается, и Epic остаётся на своём месте.
- Почему здесь: место описано в «Итоге» Ticket-а 528; Epic до конца Wave ещё лежит в очереди.
- Без него: `add` отвечал «уже в очереди», и отменить удаление было нечем.
- Требование: [Что делаем](../issues/570-schedules-после-поправки-часов.md#что-делаем)
- Риски и пробелы test-ов: e2e дополнен, но не запускался.

## 7. Что сознательно не меняли

- ⌘Z не отменяет удаление: история отмены хранит только действия с Layout (ADR-0016). Вместо него пункт «Keep in queue».
- Сообщения об ожидании Limits уже называют время, их test-ы были раньше.
- Ожидание Orchestrator-а после перевода Project-а на другой аккаунт описано в «Итоге» как отдельная ошибка.

## 8. Как проверено

- 262 test-файла, где назван изменённый файл, и правила repository: 10415 passed, 71 skipped, 1 failed, exit 1: flaky `test/contract/agent-turn-read.test.ts` («pushes the turn again as its files grow»), который так же падает на коде main. Проверка типов и eslint изменённых файлов exit 0.
- Новые test-ы о часах красные на прежнем планировщике. 23 mutant-а новых правил красные.
- 1100 случайных последовательностей сдвигов, щелчков, снов и перезапусков: одна нашла ошибку, она исправлена; три теряют одну дату, когда часы за несколько часов ошиблись несколько раз по-разному.
- Не запускались e2e, окно приложения, Windows, настоящий сон и gate целиком.

## Проверить себя

### 1. Schedule создан в 10:05 по часам, которые отстают на три часа, и в 11:00 прошёл run. Почему после поправки нет catch-up?
Ответ: щелчок сделан по отстающим часам, поэтому отметка сдвигается вместе с ними. Run по этим часам стоит за время, в которое он прошёл.
Строки: `src/main/schedules/scheduler.ts:644-652`

### 2. Зачем возвращать пропущенные даты, если часы переведены назад?
Ответ: значит, ошибкой был скачок вперёд, а даты, которые он пропустил, ещё не наступили.
Строки: `src/main/schedules/scheduler.ts:620-633`

### 3. Почему отмена удаления работает и при полной очереди?
Ответ: Epic очередь ещё не покинул, поэтому проверка на место для нового Epic-а к нему не относится.
Строки: `src/main/autopilot/run.ts:2219-2229`
