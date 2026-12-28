# Code story — worfy-polish 528: Limits после досрочного сброса и extra usage не останавливают Schedules, часы вперёд тоже

Kind: pr · Epic: worfy-polish · Ticket: 528 · PR: - · Language: ru

## 1. Что было не так

Три причины останавливали работу без человека, хотя работать было можно. Отказ окна (`rejected`) переживал новую долю, если время сброса не
изменилось: после раннего сброса Schedules и Autopilot ждали старого времени. Запуск, доработавший на extra usage, заканчивался как Needs you.
Часы, которые стояли вперёд, оставляли на диске отметку из будущего, и Schedule молчал до этого времени.

- Требование: [Что получает человек](../issues/528-limits-reset-early-extra-usage-clock-ahead.md#что-получает-человек)

## 2. Что снимает отказ окна

Code: `src/shared/agent/limits.ts:361-372` · key lines: 365, 366, 368

```ts
function afterRefusal(known: LimitWindowState, next: LimitWindowState): LimitWindowState {
  const until = known.resetsAt !== null ? known.resetsAt * 1000 : known.receivedAt + LIMITS_STATUS_TTL_MS
  if (until <= next.receivedAt) return next
  if (known.resetsAt !== null && next.resetsAt !== null && next.resetsAt - known.resetsAt > SAME_WINDOW_RESET_GAP_S) return next
  if (!LIVE_SOURCES.includes(next.source)) return known
  if (next.utilization !== null && next.utilization < 1) return next
  // Without any reset time the refusal keeps its own hour: an update that says nothing new must not make it longer.
  if (next.resetsAt === null) return known
  // An earlier reset time without a free share is of a window before this one.
  const earlier = known.resetsAt !== null && known.resetsAt - next.resetsAt > SAME_WINDOW_RESET_GAP_S
  return { ...next, status: known.status, resetsAt: earlier ? known.resetsAt : next.resetsAt }
}
```

- Что делает: решает, что новость без статуса делает с отказанным окном. Снимают отказ новое окно и доля меньше 1 из живого источника: события SDK или ответа usage request. Status line не снимает ничего.
- Почему здесь: ticket называет этот файл; `mergeLimits` — единственное место, где одна новость окна заменяет другую, поэтому ответ один для всех, кто спрашивает Limits.
- Без него: отказ держится до прежнего времени сброса, хотя окно уже свободно.
- Требование: [Что делаем](../issues/528-limits-reset-early-extra-usage-clock-ahead.md#что-делаем)
- Риски и пробелы test-ов: терминал рисует числа своего последнего ответа, поэтому его доля отброшена. Если работают одни терминалы, ранний сброс виден в пределах 30 минут.

## 3. Статус каждого окна из события

Code: `src/shared/agent/limits.ts:168-170` · key lines: 169

```ts
/** Only a status this build knows: a word it does not know must not take the place of a refusal. */
const optStatus = z.enum(['allowed', 'allowed_warning', 'rejected']).nullish().catch(null)
const sdkWindow = z.object({ utilization: optNum, resetsAt: optNum, status: optStatus }).nullish().catch(null)
```

- Что делает: читает статус окна внутри `unifiedWindows`. Незнакомое слово становится «статуса нет».
- Почему здесь: ticket просит читать это поле; в типах SDK его нет, оно видно в записи `test/fixtures/sdk-messages/init.jsonl`.
- Без него: событие говорит, что недельное окно снова пускает, а worfy этого не слышит. Без списка слов незнакомый статус занял бы место отказа.
- Требование: [Что делаем](../issues/528-limits-reset-early-extra-usage-clock-ahead.md#что-делаем)
- Риски и пробелы test-ов: поле не описано в SDK и может исчезнуть; тогда остаётся правило доли из шага 2.

## 4. Старый ответ не снимает новый отказ

Code: `src/main/agent/limits-usage.ts:198-203` · key lines: 199, 203

```ts
    // The answer counts as of the ask: a refusal that came while it was on its way is newer than it (worfy-polish ticket 528).
    const askedAt = this.now()
    try {
      const answer = await this.options.read!(this.quit.signal)
      if (this.stopped) return
      const updates = limitUpdatesFromUsage(answer, askedAt)
```

- Что делает: помечает ответ usage request временем вопроса. Ниже в том же файле отказанное окно перестало считаться свежим, и worfy спрашивает о нём каждые 30 минут.
- Почему здесь: ticket требует test на поздний старый ответ; запрос идёт до 30 секунд, и отказ может прийти между вопросом и ответом.
- Без него: ответ с долей 0,99, снятой до отказа, снимал бы отказ, и работа шла бы в закрытое окно.
- Требование: [Что делаем](../issues/528-limits-reset-early-extra-usage-clock-ahead.md#что-делаем)
- Риски и пробелы test-ов: время вопроса чуть раньше настоящего времени снимка: в худшем случае верная новость ждёт следующего вопроса.

## 5. Когда ход отклонён

Code: `src/main/agent/limits-refusal.ts:26-33` · key lines: 27, 30

```ts
export function refusalOf(end: TurnEnd, status: SessionLimitsStatus | null, fresh: boolean): LimitsHit | null {
  if (!end.isError || end.interrupted) return null
  if (saysNotTheLimits(end.message)) return RATE_LIMITED
  const rejected = status?.status === 'rejected' ? { window: status.window, resetsAt: status.resetsAt, ...(status.quota === true ? { quota: true as const } : {}) } : null
  if (rejected !== null && fresh) return rejected
  if (isLimitsRefusalText(end.message)) return rejected ?? { window: null, resetsAt: null }
  return isPassingRateLimit(end.message) ? RATE_LIMITED : null
}
```

- Что делает: отвечает, отклонили ли Limits этот ход. Ход, который закончился хорошо, не отклонён, что бы ни сообщалось.
- Почему здесь: ticket просит одну проверку на всех. Она переехала из `LimitsWait.hitOf` без изменений.
- Без него: у запуска Schedule было бы своё правило, и `rejected` с оплатой из extra usage снова стал бы отказом.
- Требование: [Что делаем](../issues/528-limits-reset-early-extra-usage-clock-ahead.md#что-делаем)
- Риски и пробелы test-ов: живого события с extra usage никто не видел, форма взята из типов SDK.

## 6. Запуск Schedule спрашивает в конце хода

Code: `src/main/schedules/run.ts:694-697` · key lines: 695, 696

```ts
  private refused(isError: boolean, interrupted: boolean, message: string | null): void {
    const hit = refusalOf({ isError, interrupted, message }, this.limits, this.limitsFresh)
    if (hit !== null && hit.rateLimited !== true) this.needs ??= 'the Limits ran out'
  }
```

- Что делает: ставит причину «the Limits ran out», когда ход или Session закончились ошибкой и это отказ. Само событие Limits теперь только запоминается.
- Почему здесь: ticket называет этот файл; раньше причина ставилась в момент события.
- Без него: запуск, который доработал до конца, стоит в Needs you и шлёт уведомление.
- Требование: [Что делаем](../issues/528-limits-reset-early-extra-usage-clock-ahead.md#что-делаем)
- Риски и пробелы test-ов: о настоящем отказе человек узнаёт в конце хода, а не в его середине. Passing 429 остаётся Error, как и был.

## 7. Ожидание кончается раньше срока

Code: `src/main/autopilot/limits-wait.ts:266-284` · key lines: 271, 280, 282

```ts
  private sooner(at: number): () => boolean {
    const { windowValue: window, recheck } = this
    if (recheck) return () => at - this.now() > RECHECK_MS
    if (window === null || this.rateLimitedValue) return () => false
    const known = this.deps.state(this.projectId).windows[window]
    const refusedAt = known?.status === 'rejected' ? known.receivedAt : this.restoredRefusal
    if (refusedAt === null) return () => false
    return () => {
      const now = this.now()
      if (now >= at - RESUME_MARGIN_MS) return false
      const state = this.deps.state(this.projectId)
      const known = state.windows[window]
      // Refused still, though its reset may have passed by newer data, which name it minutes earlier: the margin holds.
      if (known?.status === 'rejected') return false
      const told = known?.receivedAt ?? state.absent?.[window]
      // A refusal stamped after now came by a clock that was ahead: what the store says since it was set right is newer.
      return told !== undefined && (told > refusedAt || refusedAt > now) && limitsCheck(state, 'on-demand', now).ok
    }
  }
```

- Что делает: раз в минуту проверяет, не свободны ли Limits уже. Нужны три условия: окно было отказано, когда ожидание началось, данные новее, ни одно окно не отказывает. После restart-а время отказа берётся из журнала.
- Почему здесь: ticket обещает, что Autopilot пойдёт сразу, а его ожидание знало только время сброса.
- Без него: новые запуски уже идут, а Autopilot и Auto-continue ждут старого времени.
- Требование: [Что делаем](../issues/528-limits-reset-early-extra-usage-clock-ahead.md#что-делаем)
- Риски и пробелы test-ов: на Codex раньше срока не кончается: его окна читаются заново только в конце ожидания. Файл принадлежит Ticket-у 517, правка сделана отдельным commit-ом.

## 8. На сколько перевели часы

Code: `src/main/schedules/scheduler.ts:552-578` · key lines: 558, 567, 570

```ts
  private settle(woke = false): void {
    if (this.settling) return
    this.settling = true
    try {
      const now = this.deps.now()
      const steady = (this.deps.steady ?? (() => performance.now()))()
      const movedSince = (look: Look): number => now - look.at - (steady - look.steady)
      const before = this.look
      this.look = { at: now, steady, since: before === null || Math.abs(movedSince(before)) > CLOCK_SLACK_MS ? now : before.since }
      const left = new Map<string, Look | null>()
      for (const schedule of this.list()) {
        // At the first look nothing is known: a mark in the future goes back to now, one of before may have passed again.
        const look = this.unsettled.has(schedule.id) ? (this.unsettled.get(schedule.id) ?? null) : before
        const moved = look === null ? null : movedSince(look)
        try {
          if (schedule.handledUntil > now + CLOCK_SLACK_MS) this.takeBack(schedule, look !== null && moved !== null && moved < -CLOCK_SLACK_MS ? look.at + moved : now)
          else if (moved === null || moved > CLOCK_SLACK_MS) this.wentAhead(schedule, now, woke ? null : look, moved ?? 0)
        } catch (error) {
          left.set(schedule.id, woke ? null : look)
          this.log(`[schedules] ${schedule.id}: its mark could not be moved with the clock`, error)
        }
      }
      this.unsettled = left
    } finally {
      this.settling = false
    }
  }
```

- Что делает: сравнивает часы Mac-а с часами, которые никто не переводит. Разница — это сдвиг. Отметка «разобрано до» из будущего возвращается к последнему взгляду, для всех Schedules сразу.
- Почему здесь: ticket называет этот файл; одно измерение для всех — решение после review, оно записано в «Итоге».
- Без него: первый Schedule сдвигал общую отметку времени, и второй терял дату между поправкой часов и взглядом.
- Требование: [Что делаем](../issues/528-limits-reset-early-extra-usage-clock-ahead.md#что-делаем)
- Риски и пробелы test-ов: на старте worfy сдвиг неизвестен, и отметка возвращается к текущему времени. Schedule, чью отметку не удалось записать, пробует снова от того же взгляда.

## 9. Часы отставали и поправлены

Code: `src/main/schedules/scheduler.ts:594-602` · key lines: 597, 600, 601

```ts
  private wentAhead(schedule: Schedule, now: number, look: Look | null, moved: number): void {
    const { takenBack = [], handledUntil, rule } = schedule
    if (takenBack.length > 0) {
      if (takenBack.some((mark) => mark.handledUntil <= now + CLOCK_SLACK_MS)) this.deps.store.giveBack(schedule.id, now + CLOCK_SLACK_MS)
      return
    }
    if (look === null || handledUntil < look.since || handledUntil > look.at || nextOccurrences(rule, handledUntil - 1, 1)[0] === handledUntil) return
    this.deps.store.markHandled(schedule.id, handledUntil + moved)
  }
```

- Что делает: возвращает прежнюю отметку, если она уже позади. Отметку от нажатия, сделанного по отстающим часам, сдвигает вместе с ними. Отметка новее прошлого взгляда сделана уже по верным часам и остаётся.
- Почему здесь: review нашёл это как регрессию первого круга; решение и цена записаны в «Итоге».
- Без него: запускалась бы дата до создания Schedule-а, из времени паузы или уже пропущенная.
- Требование: [Что делаем](../issues/528-limits-reset-early-extra-usage-clock-ahead.md#что-делаем)
- Риски и пробелы test-ов: если часы спешили, их поправили и worfy был закрыт дольше прежней отметки, даты до неё не попадут в Missed.

## 10. Ни одна дата не запускается дважды

Code: `src/main/schedules/scheduler.ts:605-608` · key lines: 606, 607

```ts
  private ranDates(scheduleId: string): ReadonlySet<number> {
    const waiting = [...this.launching].flatMap((each) => (each.scheduleId === scheduleId ? [each.plannedAt] : []))
    return new Set([...waiting, ...this.deps.store.history(scheduleId).filter(ranItsDate).map(({ plannedAt }) => plannedAt)])
  }
```

- Что делает: собирает даты, у которых запуск уже был или ждёт очереди. `due` и `takeBack` их пропускают.
- Почему здесь: ticket требует, чтобы даты не запускались дважды; после возврата отметки только History знает, что уже было.
- Без него: дата, запущенная по спешащим часам, запустилась бы ещё раз.
- Требование: [Что делаем](../issues/528-limits-reset-early-extra-usage-clock-ahead.md#что-делаем)
- Риски и пробелы test-ов: History хранит 50 строк. Больше 50 запусков по спешащим часам — и самые старые из этих дат могут повториться.

## 11. Дневной счёт Assistant-а

Code: `src/shared/assistant/budget.ts:226-230` · key lines: 229

```ts
export function automaticWakesToday(ledger: UsageLedger, now: number): number {
  const from = localMidnight(now)
  const until = nextLocalMidnight(now)
  return ledger.wakes.filter((wake) => wake.at >= from && wake.at < until).length
}
```

- Что делает: считает wake-и только текущего дня. То же сделано для запросов Summary.
- Почему здесь: ticket просит искать ту же ошибку у других отметок времени на диске.
- Без него: wake-и, записанные по часам на десять дней вперёд, занимали бы лимит каждого из этих дней.
- Требование: [Что делаем](../issues/528-limits-reset-early-extra-usage-clock-ahead.md#что-делаем)
- Риски и пробелы test-ов: не записано, сколько wake-ов ушло на самом деле в день, когда часы спешили: они в счёт не входят.

## 12. Что сознательно не меняли

- Новая дата по-прежнему ждёт, пока окно отказано, даже с extra usage: оно стоит денег.
- `turn-retry.ts` тоже ждёт по часам, но это файл Ticket-а 517; `planner.ts` Assistant-а меняет Ticket 519.
- Remove from queue во время Wave только описан в «Итоге».

## 13. Как проверено

- 139 test-файлов (все, где назван изменённый модуль, и правила repository): 138 passed, 1 skipped, exit 0.
- `pnpm lint` exit 0; проверка типов четырёх проектов TypeScript 7 exit 0.
- 40 mutant-ов первого круга, 37 второго и 25 третьего: жив один, он убирает только проверку от лишней записи на диск. Новые test-ы красные на прежнем коде.
- Не запускались gate целиком, e2e, окно приложения, Windows и настоящий ранний сброс.

## Проверить себя

### 1. Терминал показывает недельное окно на 40 %, а worfy помнит его отказ. Почему отказ остаётся?
Ответ: терминал перерисовывает числа своего последнего ответа, а он может быть старше отказа. Новость такого источника об отказанном окне отбрасывается.
Строки: `src/shared/agent/limits.ts:361-372`

### 2. Почему ход с `rejected`, который закончился без ошибки, не считается отказом?
Ответ: Vendor сообщает об исчерпанном окне и тогда, когда ход оплачен из extra usage. Отклонён только ход с ошибкой.
Строки: `src/main/agent/limits-refusal.ts:26-33`

### 3. Почему отметка возвращается к прошлому взгляду планировщика, а не к текущему времени?
Ответ: между поправкой часов и взглядом проходит до часа, и дата из этого промежутка была бы потеряна.
Строки: `src/main/schedules/scheduler.ts:552-578`
