# Code story — worfy-polish 419: Autopilot: временный 429 — не исчерпанные Limits, а «Add to queue» во время gate queue не теряется молча

Kind: pr · Epic: worfy-polish · Ticket: 419 · PR: - · Language: ru

## 1. Что было не так

API на минуту ограничил запросы и сам написал «not your usage limit». worfy находил в этом тексте слова «usage limit» и считал ход отказом Limits. Если какое-то окно было исчерпано раньше, пусть и для другой
модели, run с Auto-continue ждал его сброса до нескольких дней, а без Auto-continue останавливался с `limits-timeout`. Вторая ошибка: Epic, добавленный в очередь во время хода «Process gate queue», принимался,
но run кончался вместе с этим ходом, и Epic пропадал без сообщения.

- Требование: [Что происходит](../issues/419-autopilot-429-and-gate-queue-edit.md#что-происходит)

## 2. Чему верить, когда ход кончился ошибкой

Code: `src/main/autopilot/limits-wait.ts:196-204` · key lines: 198, 201, 203

```ts
  hitOf(end: TurnEnd): LimitsHit | null {
    if (!end.isError || end.interrupted) return null
    if (saysNotTheLimits(end.message)) return RATE_LIMITED
    const status = this.status
    const rejected = status?.status === 'rejected' ? { window: status.window, resetsAt: status.resetsAt, ...(status.quota === true ? { quota: true as const } : {}) } : null
    if (rejected !== null && this.fresh) return rejected
    if (isLimitsRefusalText(end.message)) return rejected ?? { window: null, resetsAt: null }
    return isPassingRateLimit(end.message) ? RATE_LIMITED : null
  }
```

- Что делает: решает, что значит ошибка хода. Прямое «not your usage limit» сильнее всего. Затем идёт событие `rejected` этого же хода, затем текст отказа Limits. Остальной текст про rate limit — временный 429.
- Почему здесь: ticket называет `hitOf` этого файла. Им пользуются и run, и ручной Auto-continue.
- Без него: известное с прошлого раза `rejected` чужого окна становилось причиной ожидания.
- Требование: [Что делаем](../issues/419-autopilot-429-and-gate-queue-edit.md#что-делаем)
- Риски и пробелы test-ов: текст записан с настоящей ошибки, но сам API в test-ах подделан. Если API сменит слова, 429 без «API Error:» и без «not your usage limit» снова попадёт в Limits.

## 3. Ожидание, которое не читает окон

Code: `src/shared/autopilot/resume-at.ts:134-137` · key lines: 135, 136

```ts
  if (hit.rateLimited === true) {
    if (now >= deadline) return { kind: 'give-up', reason: `The API has limited requests since ${new Date(since).toISOString()}, longer than ${MAX_WAIT_MS / 3_600_000} h` }
    return { kind: 'recheck', at: Math.min(now + RECHECK_MS, deadline) }
  }
```

- Что делает: новая попытка через 30 минут; через 24 часа после первого отказа run сдаётся и говорит почему.
- Почему здесь: ticket называет `resumeAt` этого файла. Ветка стоит до чтения окон, поэтому ни старое, ни самое позднее окно на неё не влияет.
- Без него: срок брался из самого позднего исчерпанного окна: в test-е это 96 часов.
- Требование: [Что делаем](../issues/419-autopilot-429-and-gate-queue-edit.md#что-делаем)
- Риски и пробелы test-ов: часы в test-ах подменены; сон Mac проверен только переводом этих часов.

## 4. Что пишет journal

Code: `src/main/autopilot/run.ts:4043-4052` · key lines: 4049

```ts
  private async waitForLimits(run: Run, wait: LimitsWait, at: number, message: string | null = null): Promise<void> {
    await this.write(run, {
      kind: 'waiting-until',
      until: new Date(at).toISOString(),
      ...(wait.window === null ? {} : { window: wait.window }),
      ...(wait.far ? { far: true as const } : {}),
      ...(wait.rateLimited ? { cause: 'rate-limited' as const, message: clipRetryMessage(message ?? '') } : {}),
    })
    this.sleepUntil(run, wait, at)
  }
```

- Что делает: добавляет в `waiting-until` причину и начало текста ошибки. Строки `limits-hit` перед ней нет: Limits ни в чём не отказали.
- Почему здесь: ticket требует, чтобы journal назвал причину и чтобы его читала прежняя версия. Поэтому это поля существующей строки, а не новый вид.
- Без него: в journal-е стояло бы ожидание Limits, и его так же показали бы Flight Recorder и сводка Assistant-а.
- Требование: [Что делаем](../issues/419-autopilot-429-and-gate-queue-edit.md#что-делаем)
- Риски и пробелы test-ов: прежняя сборка не запускалась. Test убирает новые поля из строк и проверяет, что checkpoint даёт ожидание до того же времени.

## 5. Перезапуск worfy во время ожидания

Code: `src/shared/autopilot/checkpoint.ts:231-235` · key lines: 233

```ts
        if (event.cause === 'rate-limited') {
          // Whatever waited before, a retry say: this wait took it over.
          waiting = { kind: 'limits', until: event.until, rateLimited: true }
          break
        }
```

- Что делает: восстанавливает из journal-а такое же ожидание: без окна и с пометкой 429. Оно заменяет всё, что ждало до него.
- Почему здесь: перезапуск назван в «Готово, когда»; почему файл именно этот, в ticket не записано (not recorded).
- Без него: после перезапуска run показал бы ожидание Limits, а с окном из старого `limits-hit` — ещё и чужое окно.
- Требование: [Готово, когда](../issues/419-autopilot-429-and-gate-queue-edit.md#готово-когда)
- Риски и пробелы test-ов: проверены выход и crash на fake agent-е; настоящий перезапуск приложения не проверялся.

## 6. Очередь закрыта, пока run завершается

Code: `src/main/autopilot/run.ts:1852-1853` · key lines: 1853

```ts
    // Nor after the gate queue's turn, which goes once no Wave is left to run (worfy-polish ticket 419).
    if (run.gateQueue !== null) return ENDING_MESSAGE
```

- Что делает: отказывает в добавлении и удалении, пока идёт ход gate queue. Причину человек видит в toast.
- Почему здесь: ticket называет `edit` этого файла и просит не начинать новый Epic из этого места.
- Без него: правка принималась, toast обещал её после Wave, а run кончался с `no-ready-wave`.
- Требование: [Что делаем](../issues/419-autopilot-429-and-gate-queue-edit.md#что-делаем)
- Риски и пробелы test-ов: текст говорит «нет Wave», а не «последний Epic закончен»: ход gate queue бывает и у run-а, который остановился на заблокированных Ticket-ах.

## Проверить себя

### 1. В том же ходе пришло `rejected`, а текст ошибки — «API Error: Rate limited». Что сделает worfy?
Ответ: будет ждать Limits. Событие этого хода сильнее текста, пока текст прямо не говорит «not your usage limit».
Строки: `src/main/autopilot/limits-wait.ts:196-204`

### 2. Почему временный 429 — поле строки `waiting-until`, а не новый вид записи?
Ответ: прежняя версия отбросит незнакомое поле и дождётся того же времени. Незнакомый вид строки она пропустила бы и не узнала бы об ожидании.
Строки: `src/main/autopilot/run.ts:4043-4052`

### 3. Сколько всего может длиться такое ожидание, если 429 повторяется?
Ответ: 24 часа от первого отказа, попытка каждые 30 минут. Auto-continue этого не меняет.
Строки: `src/shared/autopilot/resume-at.ts:134-137`
