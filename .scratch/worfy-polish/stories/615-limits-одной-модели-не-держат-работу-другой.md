# Code story — worfy-polish 615: Limits одной модели не держат работу другой в остальных местах

Kind: pr · Epic: worfy-polish · Ticket: 615 · PR: - · Language: ru

## 1. Что было не так

Неделя одной модели исчерпана, а worfy останавливал и то, что работает на другой: подсказки и Fix в Terminal, проверки Slack и Jira, Summary, поиск причины
сбоя. Надпись «Limits reached until 14:20» оставалась и после 14:20. Orchestrator, у которого ждут две модели, не просыпался, если первая сбросилась раньше срока.

- Требование: [Что строить](../issues/615-limits-одной-модели-не-держат-работу-другой.md#что-строить)

## 2. Terminal AI считает окна своей модели

Code: `src/main/terminal-ai/limits-gate.ts:13-16` · key lines: 15

```ts
/** Whether the Limits `state` let `feature`, with `settings` in force, through at `now` (milliseconds since the epoch). */
export function limitsGate(state: LimitsState, feature: TerminalAiFeature, settings: TerminalAiSettings, now: number): LimitsVerdict {
  return limitsCheck(limitsOfModel(state, featureModel(feature, settings)), isAutomatic(feature) ? 'automatic' : 'on-demand', now)
}
```

- Что делает: убирает из Limits недели тех моделей, которых эта функция не спрашивает, и только потом решает, можно ли спросить.
- Почему здесь: файл назван в ticket-е. Модель даёт `featureModel`, по которой собирается сам запрос; у Next command она зависит от Settings, поэтому сюда пришли настройки.
- Без него: исчерпанная неделя Opus останавливает Suggestion на Haiku.
- Требование: [Что строить](../issues/615-limits-одной-модели-не-держат-работу-другой.md#что-строить)
- Риски и пробелы test-ов: отказ настоящего сервиса здесь не вызывался, окна в test-ах заданы руками. Проверки источников и Summary исправлены так же, одной строкой каждая.

## 3. Поиск причины знает, какую модель спросит

Code: `src/main/insights/diagnose/schedule.ts:222-225` · key lines: 224

```ts
  private modelOf({ step }: Job): string {
    const { first, weak } = this.options.models
    return step === 'weak' ? weak : first
  }
```

- Что делает: по шагу работы называет модель: первую или, на втором заходе, слабую.
- Почему здесь: ticket просит брать модель там, где её задают запросу. Раньше выбор стоял прямо в вызове; теперь его читают и вызов, и обе проверки Limits перед ним.
- Без него: второй заход, который идёт на Haiku, ждал бы неделю Sonnet.
- Требование: [Что строить](../issues/615-limits-одной-модели-не-держат-работу-другой.md#что-строить)
- Риски и пробелы test-ов: сам запрос к модели в test-ах ненастоящий.

## 4. Первая из двух моделей сбросилась раньше срока

Code: `src/main/assistant/actions/closed-list.ts:171-174` · key lines: 173

```ts
  private heldForModel(sessionId: string, now: number): boolean {
    const until = this.restore().findLast((wake) => wake.sessionId === sessionId)?.modelsWaitUntil
    return until !== undefined && until > now && this.modelsWait(sessionId).some((each) => each.until <= until + SAME_WINDOW_RESET_GAP_S * 1000)
  }
```

- Что делает: держит пробуждение, только пока ждёт модель, чей сброс был записан при прошлом пробуждении или раньше него.
- Почему здесь: функция названа в ticket-е. Сброс по расписанию уже работал; держал только сброс раньше срока, потому что любая ждущая модель считалась той же причиной.
- Без него: Subagent-ы первой модели стоят до часа, который Limits назвали раньше, хотя работать уже можно.
- Требование: [Что строить](../issues/615-limits-одной-модели-не-держат-работу-другой.md#что-строить)
- Риски и пробелы test-ов: два источника называют время одного сброса по-разному, в пределах часа. Поэтому две модели со сбросами в пределах часа друг от друга не различаются, и пробуждение идёт в записанное время.

## 5. Таймер до момента по часам

Code: `src/renderer/wall-time.ts:7-18` · key lines: 10, 14

```ts
export function atWallTime(at: number, fire: () => void): () => void {
  let timer: ReturnType<typeof setTimeout>
  const look = (): void => {
    if (Date.now() >= at) fire()
    else wait()
  }
  const wait = (): void => {
    timer = setTimeout(look, Math.min(Math.max(at - Date.now(), 0), LOOK_MS))
  }
  wait()
  return () => clearTimeout(timer)
}
```

- Что делает: зовёт `fire`, когда часы дошли до `at`; за один раз ждёт не дольше минуты и возвращает отмену.
- Почему здесь: brief просит один таймер до сброса, без опроса раз в секунду, и чтобы он переживал сон компьютера. В main такой есть (`wallTimer`), окну он недоступен.
- Без него: таймер стоит, пока компьютер спит, и надпись осталась бы после пробуждения ещё на всё время сна.
- Требование: [Что строить](../issues/615-limits-одной-модели-не-держат-работу-другой.md#что-строить)
- Риски и пробелы test-ов: сон в test-е — это переведённые часы при стоящем таймере, настоящего сна не было.

## 6. Toast с известным концом

Code: `src/renderer/toast/toasts.ts:129-137` · key lines: 132, 133

```ts
function runTimers(): void {
  for (const toast of toasts.getState().toasts) {
    const { id } = toast
    const until = hidesItself(toast) ? undefined : toast.until
    const runs = (until !== undefined || (hidesItself(toast) && !toast.waiting)) && (holds.get(id)?.size ?? 0) === 0
    if (!runs) stopTimer(id)
    else if (!timers.has(id)) timers.set(id, until === undefined ? after(TOAST_MS, () => dismissToast(id)) : atWallTime(until, () => dismissToast(id)))
  }
}
```

- Что делает: toast, который сам не скрывается, но несёт `until`, закрывается в этот момент; пока на нём указатель или фокус — ждёт, пока они уйдут.
- Почему здесь: отказ Fix живёт в toast-е и переживает свой Node, поэтому и таймер принадлежит toast-у, а не компоненту.
- Без него: «Limits reached until 14:20» висит до закрытия рукой.
- Требование: [Что строить](../issues/615-limits-одной-модели-не-держат-работу-другой.md#что-строить)
- Риски и пробелы test-ов: остальные toast-ы `until` не дают и ведут себя как прежде.

## 7. Надпись в панели ⌘I

Code: `src/renderer/canvas/nodes/TerminalAiRequest.tsx:66-68` · key lines: 67

```tsx
  useEffect(() => {
    if (over !== null) return atWallTime(over, () => say(null))
  }, [over, say])
```

- Что делает: в момент сброса убирает надпись, а набранные слова оставляет; таймер уходит вместе с панелью или с надписью.
- Почему здесь: brief просит таймер, который снимается с компонентом.
- Без него: панель говорит об отказе, которого уже нет.
- Требование: [Что строить](../issues/615-limits-одной-модели-не-держат-работу-другой.md#что-строить)
- Риски и пробелы test-ов: надпись, чей срок прошёл, пока Node был вне экрана, не возвращается: это решает начальное состояние панели, и у него свой test. В живом окне не проверено.

## 8. Что сознательно не меняли

`src/shared/agent/limits.ts` не тронут: готовых функций хватило. Неизвестная модель по-прежнему считает все окна. Проверка CI основной ветки модель не спрашивает, и
Limits её не держали и раньше. Серая строка в самом shell остаётся до следующего prompt-а: её рисует zsh.

## 9. Как проверено

- Десять изменённых файлов test-ов: на прежнем коде exit 1, 28 красных из 273; после правки exit 0.
- Шестнадцать mutant-ов в четырёх наборах — все пойманы; список в «Итог» ticket-а.
- Типы и eslint изменённых файлов — exit 0.
- Окно Electron, e2e, Windows и настоящий отказ Limits здесь не запускались.

## Проверить себя

1. Почему toast Fix держит свой таймер сам, а не компонент Terminal-а?
   - Ответ: toast переживает Node. Таймер компонента ушёл бы вместе с ним, и надпись осталась бы навсегда.
   - Строки: `src/renderer/toast/toasts.ts:132-135`
2. Зачем таймер до сброса через три часа просыпается каждую минуту?
   - Ответ: во сне компьютера таймер стоит, а часы идут. После пробуждения он снова смотрит на часы не позже чем через минуту.
   - Строки: `src/renderer/wall-time.ts:14`
3. Что стало бы без часа запаса при сравнении времени сброса?
   - Ответ: второй источник назвал бы тот же сброс на минуты позже, worfy принял бы его за другую модель и разбудил бы Orchestrator зря.
   - Строки: `src/main/assistant/actions/closed-list.ts:173`
