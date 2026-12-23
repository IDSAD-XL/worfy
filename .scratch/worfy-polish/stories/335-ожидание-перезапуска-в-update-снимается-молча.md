# Code story — worfy-polish 335: «Restart when idle» снимается молча после одного сбоя сети, а «Restart now» не говорит об отказе

Kind: pr · Epic: worfy-polish · Ticket: 335 · PR: - · Language: ru

## 1. Что было не так

Перед перезапуском worfy сравнивает сборку с запущенной через GitHub. Один неудачный запрос снимал «Restart when idle» навсегда, а причина
оставалась в log. Граница Wave после этого винила Wave, а chip и «What's new» при отказе молчали.

- Требование: [Что происходит](../issues/335-ожидание-перезапуска-в-update-снимается-молча.md#что-происходит)

## 2. Что делать с отказом

Code: `src/main/update/restart.ts:715-737` · key lines: 724, 728, 733

```ts
  private async attempt(wish: Wish): Promise<RestartAnswer> {
    let answer: RestartAnswer
    try {
      answer = await this.options.restartNow()
    } catch (error) {
      console.warn('[update] "Restart when idle" failed', error)
      answer = { outcome: 'refused', reason: message(error) }
    }
    // Cancelled meanwhile: the answer is not about the wish there may be now.
    if (this.wish !== wish) return answer
    if (answer.outcome === 'refused') {
      if (answer.busy === true) return answer
      this.refusedAtQuiet = answer.reason
      if (answer.temporary === true) {
        this.retryLater(wish, answer.reason)
        return answer
      }
      console.warn(`[update] "Restart when idle" gave up: ${answer.reason}`)
      if (!wish.answered) this.options.onRefused?.(answer.reason)
    }
    this.cancel()
    return answer
  }
```

- Что делает: временный отказ начинает паузу и оставляет ожидание, любой другой передаёт причину и снимает его. Ответ на отменённое ожидание не трогает новое.
- Почему здесь: `restart.ts` назван в Ticket-е; здесь ожидание и раньше решало, что значит ответ.
- Без него: сбой сети в момент тишины отменял перезапуск, о котором просил человек.
- Требование: [Что делаем](../issues/335-ожидание-перезапуска-в-update-снимается-молча.md#что-делаем)
- Риски и пробелы test-ов: что отказ временный, решает место, где он возник (`temporary`); новый отказ без этой отметки считается окончательным.

## 3. Пауза растёт

Code: `src/main/update/restart.ts:740-749` · key lines: 741, 746, 747

```ts
  private retryLater(wish: Wish, reason: string): void {
    const ms = Math.min(RESTART_RETRY_MS * 2 ** wish.refusals, RESTART_RETRY_MAX_MS)
    wish.refusals += 1
    console.warn(`[update] "Restart when idle" tries again in ${ms / 60_000} min: ${reason}`)
    this.pause = (this.options.timer ?? defaultTimer)(() => {
      this.pause = null
      if (this.options.idle.idle) void this.fire()
      else this.refusedAtQuiet = null
    }, ms)
  }
```

- Что делает: ждёт 1, 2, 4, 8, дальше 15 минут. После паузы пробует сразу, если тихо, иначе в первую тишину. Во втором случае прежний отказ забывается: перезапуск держит уже работа.
- Почему здесь: Ticket просит паузу, а не попытку на каждую тишину; её длина выбрана по пределу GitHub в 60 запросов в час без входа.
- Без него: частые короткие тишины расходовали бы запросы GitHub, нужные и проверке новых версий.
- Требование: [Что делаем](../issues/335-ожидание-перезапуска-в-update-снимается-молча.md#что-делаем)
- Риски и пробелы test-ов: часы в test-ах подставные. После готовой сборки перезапуск может прийти не сразу, а к концу паузы.

## 4. Отказ нажатия не отменяет ожидание границы

Code: `src/main/update/wave-boundary.ts:237-246` · key lines: 238

```ts
  private arm(): void {
    if (this.cancelled || this.options.pending?.() === true) return
    this.ours = true
    void this.options.restart('idle').then(
      (answer) => {
        if (answer.outcome === 'refused') this.log(`"Restart when idle" for the Wave boundary was refused: ${answer.reason}`)
      },
      (error: unknown) => this.log(`"Restart when idle" for the Wave boundary failed: ${messageOf(error)}`),
    )
  }
```

- Что делает: ставит ожидание границы, если человек его не отменил и другого нет. Вызывается в начале ожидания и ещё раз, когда «Restart now» получил отказ: нажатие снимает любое ожидание. Отказ в полной тишине по причине, которая сама не пройдёт, ожидания не возвращает.
- Почему здесь: только граница знает, что Orchestrator-ам уже сказано не начинать Wave и что они ждут этого перезапуска.
- Без него: одно нажатие без сети оставляло Orchestrator-ов стоять, и никто об этом не говорил.
- Требование: [Что делаем](../issues/335-ожидание-перезапуска-в-update-снимается-молча.md#что-делаем)
- Риски и пробелы test-ов: после такого отказа в тишине worfy до конца 3 часов сама не пробует, даже если причину устранили.

## 5. Projects прежнего Update

Code: `src/main/update/wave-boundary.ts:196-204` · key lines: 202, 203

```ts
  private async begin(ready: { sha: string; version: string }): Promise<void> {
    this.cancelled = false
    this.refused = null
    const now = this.now().getTime()
    const file = this.options.stateFile()
    const before = readUpdateState(file).waveBoundary
    const carried = before !== null && !before.expired && before.projects.length > 0 && Date.parse(before.at) + WAVE_BOUNDARY_LIMIT_MS > now
    const [at, told] = carried ? [Date.parse(before.at), before.projects] : [now, []]
    changeUpdateState((state) => ({ ...state, waveBoundary: { sha: ready.sha, version: ready.version, at: new Date(at).toISOString(), projects: told, expired: false } }), file)
```

- Что делает: запись для новой сборки начинается со списка прежней, если с первого сообщения не прошло 3 часа. Время первого сообщения остаётся, и новая сборка ждёт остаток.
- Почему здесь: `restart.json` берёт список из этой записи, а «continue» после старта — из `restart.json`.
- Без него: Orchestrator, закончивший Wave ради A, после перезапуска в B стоял бы без «continue».
- Требование: [Что делаем](../issues/335-ожидание-перезапуска-в-update-снимается-молча.md#что-делаем)
- Риски и пробелы test-ов: сборка, готовая к концу 3 часов, ждёт недолго; потом о Wave говорит toast.

## 6. Конец 3 часов говорит правду

Code: `src/main/update/wave-boundary.ts:253-263` · key lines: 254, 255, 261

```ts
  private expire(sha: string): void {
    const refusal = this.refused ?? this.options.refusal?.() ?? null
    const waveEnded = refusal !== null || this.options.quiet?.() === true
    this.cancelOurs()
    const end = waveEnded ? { expired: true, failed: true } : { expired: true }
    changeUpdateState((state) => (state.waveBoundary !== null && sameCommit(state.waveBoundary.sha, sha) ? { ...state, waveBoundary: { ...state.waveBoundary, ...end } } : state), this.options.stateFile())
    const hours = WAVE_BOUNDARY_LIMIT_MS / 3_600_000
    this.log(`${waveEnded ? `worfy could not restart (${refusal ?? 'the quiet came at the end'})` : 'nothing was quiet'} within ${hours} h of the message: worfy does not restart by itself`)
    if (waveEnded && this.options.pending?.() !== true) this.options.tell?.(this.cancelled ? '"Restart when idle" was cancelled' : (refusal ?? `all was quiet only at the end of the ${hours} h`))
    this.options.onChange?.()
  }
```

- Что делает: если последняя тишина встретила отказ или тихо сейчас, помечает конец как `failed`, и toast о Wave не приходит. Причина уходит в окна, если не ждёт «Restart when idle» самого человека.
- Почему здесь: `wave-boundary.ts` назван в Ticket-е; только здесь известно, что предел прошёл.
- Без него: toast говорил бы, что Wave не закончилась, хотя мешала сеть.
- Требование: [Что делаем](../issues/335-ожидание-перезапуска-в-update-снимается-молча.md#что-делаем)
- Риски и пробелы test-ов: worfy, запущенная после 3 часов, не знает, была ли тишина раньше, и говорит о Wave, как прежде. Работу человека worfy не отличает от Wave.

## 7. Один toast у всех кнопок

Code: `src/renderer/update/store.ts:217-222` · key lines: 219, 220

```ts
export async function restartTelling(when: 'now' | 'idle', call: typeof invoke = invoke): Promise<RestartAnswer | undefined> {
  const result = await call('update.restart', { when })
  const reason = result.ok ? refusalOf(result.value) : failureReason('update.restart', result.error)
  if (reason !== undefined) showToast({ kind: 'error', key: ERROR_KEY, testId: ERROR_KEY, text: reason })
  return result.ok ? result.value : undefined
}
```

- Что делает: спрашивает перезапуск и показывает причину отказа или сбоя вызова.
- Почему здесь: в `store.ts` уже лежит такая же функция для «Update worfy»; ею пользуются toast-ы, chip и «What's new».
- Без него: popover закрывался, и нажатие выглядело сработавшим.
- Требование: [Что делаем](../issues/335-ожидание-перезапуска-в-update-снимается-молча.md#что-делаем)
- Риски и пробелы test-ов: Settings и Command palette показывают причину сами и сюда не ходят.

## 8. Что сознательно не меняли

Предел границы Wave остался 3 часа: на него дано согласие владельца. «Restart now» при отказе по-прежнему снимает ожидание, которое поставил сам человек.

- Требование: [Что делаем](../issues/335-ожидание-перезапуска-в-update-снимается-молча.md#что-делаем)

## Проверить себя

### 1. Почему пауза растёт, а не остаётся в минуту?
Ответ: каждая попытка спрашивает GitHub, а без входа он отвечает 60 раз в час; первая минута нужна сети после сна.
Строки: `src/main/update/restart.ts:741`

### 2. Человек нажал «Restart when idle» в тишине и получил окончательный отказ. Почему нет второго toast-а?
Ответ: ответ ждёт само нажатие, и причину покажет его окно; остальным окнам её передают, только когда никто не ждёт.
Строки: `src/main/update/restart.ts:733`
