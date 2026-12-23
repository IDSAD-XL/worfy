# Code story — worfy-polish 335: «Restart when idle» снимается молча после одного сбоя сети, а «Restart now» не говорит об отказе

Kind: pr · Epic: worfy-polish · Ticket: 335 · PR: - · Language: ru

## 1. Что было не так

Перед перезапуском worfy сравнивает сборку с запущенной через GitHub. Один неудачный запрос снимал «Restart when idle» навсегда, а причина
оставалась в log. Граница Wave после этого винила Wave, а chip и «What's new» при отказе молчали.

- Требование: [Что происходит](../issues/335-ожидание-перезапуска-в-update-снимается-молча.md#что-происходит)

## 2. Что делать с отказом

Code: `src/main/update/restart.ts:711-733` · key lines: 720, 724, 729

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

Code: `src/main/update/restart.ts:736-744` · key lines: 737, 741

```ts
  private retryLater(wish: Wish, reason: string): void {
    const ms = Math.min(RESTART_RETRY_MS * 2 ** wish.refusals, RESTART_RETRY_MAX_MS)
    wish.refusals += 1
    console.warn(`[update] "Restart when idle" tries again in ${ms / 60_000} min: ${reason}`)
    this.pause = (this.options.timer ?? defaultTimer)(() => {
      this.pause = null
      if (this.options.idle.idle) void this.fire()
    }, ms)
  }
```

- Что делает: ждёт 1, 2, 4, 8, дальше 15 минут. После паузы пробует сразу, если тихо, иначе в первую тишину.
- Почему здесь: Ticket просит паузу, а не попытку на каждую тишину; её длина выбрана по пределу GitHub в 60 запросов в час без входа.
- Без него: частые короткие тишины расходовали бы запросы GitHub, нужные и проверке новых версий.
- Требование: [Что делаем](../issues/335-ожидание-перезапуска-в-update-снимается-молча.md#что-делаем)
- Риски и пробелы test-ов: часы в test-ах подставные. После готовой сборки перезапуск может прийти не сразу, а к концу паузы.

## 4. Конец 3 часов говорит правду

Code: `src/main/update/wave-boundary.ts:211-222` · key lines: 213, 214, 220

```ts
  private expire(sha: string): void {
    const refusal = this.options.refusal?.() ?? null
    const waveEnded = refusal !== null || this.options.quiet?.() === true
    const tried = this.ours && this.options.pending?.() === true
    this.cancelOurs()
    const end = waveEnded ? { expired: true, failed: true } : { expired: true }
    changeUpdateState((state) => (state.waveBoundary !== null && sameCommit(state.waveBoundary.sha, sha) ? { ...state, waveBoundary: { ...state.waveBoundary, ...end } } : state), this.options.stateFile())
    const hours = WAVE_BOUNDARY_LIMIT_MS / 3_600_000
    this.log(`${waveEnded ? `worfy could not restart (${refusal ?? 'the quiet came at the end'})` : 'nothing was quiet'} within ${hours} h of the message: worfy does not restart by itself`)
    if (waveEnded && tried) this.options.tell?.(refusal ?? `all was quiet only at the end of the ${hours} h`)
    this.options.onChange?.()
  }
```

- Что делает: если тишина была или есть сейчас, помечает конец как `failed`, и toast о Wave не приходит; причина уходит в окна, когда ожидание ещё пробовало.
- Почему здесь: `wave-boundary.ts` назван в Ticket-е; только здесь известно, что предел прошёл.
- Без него: toast говорил бы, что Wave не закончилась, хотя мешала сеть.
- Требование: [Что делаем](../issues/335-ожидание-перезапуска-в-update-снимается-молча.md#что-делаем)
- Риски и пробелы test-ов: worfy, запущенная после 3 часов, не знает, была ли тишина раньше, и говорит о Wave, как прежде.

## 5. Один toast у всех кнопок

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

## 6. Что сознательно не меняли

Предел границы Wave остался 3 часа: на него дано согласие владельца. «Restart now» при отказе по-прежнему снимает ожидание.

- Требование: [Что делаем](../issues/335-ожидание-перезапуска-в-update-снимается-молча.md#что-делаем)

## Проверить себя

### 1. Почему пауза растёт, а не остаётся в минуту?
Ответ: каждая попытка спрашивает GitHub, а без входа он отвечает 60 раз в час; первая минута нужна сети после сна.
Строки: `src/main/update/restart.ts:737`

### 2. Человек нажал «Restart when idle» в тишине и получил окончательный отказ. Почему нет второго toast-а?
Ответ: ответ ждёт само нажатие, и причину покажет его окно; остальным окнам её передают, только когда никто не ждёт.
Строки: `src/main/update/restart.ts:729`
