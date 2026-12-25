# Code story — worfy-polish 425: Autopilot: остаток про сон, время файла и вопрос о запуске

Kind: pr · Epic: worfy-polish · Ticket: 425 · PR: - · Language: ru

## 1. Что было не так

После ticket-ов 419, 420 и 421 остались места, где worfy считал или говорил неверно. Час без событий фоновых задач включал
сон компьютера. Окно Start Autopilot само объявляло «time is up» и читало Modes не с той Machine. Просьба к упавшей странице
висела 10 минут. Четыре текста винили Limits в паузе после обычного 429.

- Требование: [Что происходит и что делаем](../issues/425-autopilot-rest-of-sleep-and-asks.md#что-происходит-и-что-делаем)

## 2. Сон не входит в час фоновых задач

Code: `src/main/autopilot/run.ts:4282-4299` · key lines: 4289, 4299

```ts
  private startTasksTimer(run: Run, ms: number, marks: OutputMarks | null): void {
    const { lookMs, sleepMs } = this.deps.sleepWatch ?? { lookMs: QUIET_LOOK_MS, sleepMs: SLEEP_GAP_MS }
    const began = this.now()
    let awakeAt = began
    let slept = 0
    const look = (): void => {
      const now = this.now()
      slept += sleptBetween(awakeAt, now, sleepMs)
      awakeAt = now
    }
    const looks = setInterval(look, lookMs)
    looks.unref()
    const timer = (this.deps.tasksClock ?? realClock).setTimeout(() => {
      if (run.tasksTimer?.timer !== timer) return
      this.clearTasksTimer(run)
      look()
      const left = ms - (awakeAt - began - slept)
      if (slept > 0 && left > 0) return this.startTasksTimer(run, left, marks)
```

- Что делает: раз в минуту смотрит на часы и копит сон. Когда срок вышел, вычитает сон из прошедшего времени. Если Mac спал и бодрствования меньше срока, ждёт остаток.
- Почему здесь: `tasksTimer` назван в ticket-е. Правило сна то же, что у тихого хода: `sleptBetween` теперь общая функция Session и run-а.
- Без него: run, уснувший с живой фоновой задачей, останавливался бы сразу после пробуждения с `background-stalled`.
- Требование: [Что происходит и что делаем](../issues/425-autopilot-rest-of-sleep-and-asks.md#что-происходит-и-что-делаем)
- Риски и пробелы test-ов: сон короче 2 минут остаётся в часе. На настоящем сне Mac и Windows не проверено.

## 3. Диаграмма хода сдвигает начало тишины

Code: `src/shared/agent-turn/model.ts:353-365` · key lines: 363

```ts
      case 'quiet': {
        toldQuiet = true
        const quiet = turns.at(-1)?.quiet
        if (quiet === undefined) break
        const last = quiet.at(-1)
        const open = last !== undefined && last.end === null ? last : undefined
        if (event.quietSince === null) {
          if (open !== undefined) open.end = at ?? open.start
        } else if (open === undefined) quiet.push({ start: event.quietSince, end: null })
        // Told again within the stretch: the Session left a sleep of the machine out of the silence (session.ts).
        else open.start = event.quietSince
        break
      }
```

- Что делает: повторное событие `quiet` в открытом промежутке переносит его начало на новое `quietSince`.
- Почему здесь: место названо в ticket-е: здесь событие `quiet` пропускалось, если промежуток уже открыт.
- Без него: после восьми часов сна диаграмма писала бы `quiet 505 min` вместо 25.
- Требование: [Что происходит и что делаем](../issues/425-autopilot-rest-of-sleep-and-asks.md#что-происходит-и-что-делаем)
- Риски и пробелы test-ов: если признак жизни придёт раньше первой проверки после сна, Session закончит тишину, не сказав о сдвиге. Это поведение Session, здесь оно не менялось.

## 4. Вопрос уходит в окно, которое его услышит

Code: `src/main/autopilot/chat-confirm.ts:272-284` · key lines: 275, 276

```ts
export function dialogOwner(windows: LocalWindows = BrowserWindow): BrowserWindow | null {
  const onScreen = (window: BrowserWindow): boolean => window.isVisible() && !window.isMinimized()
  const focused = windows.getFocusedWindow()
  if (focused !== null && hears(focused) && !isSignInContents(focused.webContents) && onScreen(focused)) return focused
  const live = appWindows(windows.getAllWindows()).filter(hears)
  const shown = live.find(onScreen)
  if (shown !== undefined) return shown
  const [first] = live
  if (first === undefined) return null
  if (first.isMinimized()) first.restore()
  first.show()
  return first
}
```

- Что делает: выбирает окно только среди тех, чья страница загружена и не упала (`hears`). Первым идёт окно в фокусе, затем видимое, затем скрытое. Если таких нет, ответ `null`.
- Почему здесь: окно для вопроса и раньше выбирала эта функция. Проверка страницы стояла только после выбора, в `ask`.
- Без него: при упавшем окне в фокусе агент снова и снова получал бы `no-window`, хотя рядом открыто живое окно.
- Требование: [Что происходит и что делаем](../issues/425-autopilot-rest-of-sleep-and-asks.md#что-происходит-и-что-делаем)
- Риски и пробелы test-ов: страница может упасть между выбором и вопросом. Тогда `ask` ответит `no-window`, и агент спросит снова.

## 5. Кого спрашивают и до какого времени

Code: `src/main/autopilot/chat-confirm.ts:189-203` · key lines: 190, 202

```ts
  ask(owner: AskWindow, prompt: AutopilotPrompt, refused: Promise<string | null> = Promise.resolve(null)): Promise<Confirmation> {
    if (!hears(owner)) return Promise.resolve('no-window')
    this.made += 1
    const id = `ask-${this.made}`
    return new Promise<Confirmation>((resolve) => {
      const finish = (answer: Confirmation): void => {
        if (!this.pending.has(id)) return
        this.pending.delete(id)
        cancelTimer()
        owner.removeListener('closed', onClosed)
        resolve(answer)
      }
      const onClosed = (): void => finish('no-window')
      const cancelTimer = wallTimer()(Date.now() + this.waitMs, () => {
        if (!owner.webContents.isDestroyed()) emit(owner.webContents, autopilotConfirmClose, { id })
```

- Что делает: упавшей или ещё загружающейся странице вопрос не посылается, агент сразу получает `no-window`. Срок ответа идёт по настенным часам.
- Почему здесь: ticket предлагал для загружающейся страницы ждать или отвечать сразу и просил выбрать простое. `wallTimer` уже был у ожидания Limits.
- Без него: агент ждал бы 10 минут ответа от страницы, которая вопроса не видела. После сна main ждал бы дольше, чем показывает окно.
- Требование: [Что происходит и что делаем](../issues/425-autopilot-rest-of-sleep-and-asks.md#что-происходит-и-что-делаем)
- Риски и пробелы test-ов: настоящая упавшая страница Electron не проверялась, только её замена в test-е. После пробуждения main замечает срок в пределах минуты.

## 6. Время вышло, когда так сказал main

Code: `src/renderer/autopilot/StartAutopilotModal.tsx:367-369` · key lines: 368

```ts
  // An agent's ask whose time is up, as main says (the countdown only shows it): nothing can be chosen any more.
  const timeUp = open.agent !== undefined && !starting && open.timeUp === true
  const off = starting || timeUp
```

- Что делает: окно пишет «time is up» только по событию `autopilot.confirm.close`. На 0:00 кнопки ещё работают.
- Почему здесь: в ticket-е сказано: решает main.
- Без него: после сна окно закрылось бы само, а main ещё ждал бы ответа.
- Требование: [Что происходит и что делаем](../issues/425-autopilot-rest-of-sleep-and-asks.md#что-происходит-и-что-делаем)
- Риски и пробелы test-ов: если человек нажмёт Start на 0:00 после решения main, он увидит toast с отказом.

## 7. Modes читаются с Machine того Project-а, о котором спросили

Code: `src/renderer/session/modes/project-machine.ts:29-34` · key lines: 30, 33

```ts
export function useModesPlace(onThisMachine: boolean): ModesPlace {
  const machine = onThisMachine ? null : windowMachine()
  const name = useMachineName(machine)
  const readOnly = useReadOnly(machine)
  return { ipc: onThisMachine ? thisMachineClient : windowClient, readOnly, machine: machine === null ? null : (name ?? 'the Machine of the Project') }
}
```

- Что делает: выбирает, куда идут чтение и подписки Eco mode, Auto-approval и Auto-continue: на Machine окна или, с `onThisMachine`, на эту.
- Почему здесь: общий файл трёх hook-ов. Вопрос агента всегда о Project-е этой Machine, поэтому новый channel не понадобился.
- Без него: окно, где открыта Linked machine, спрашивало бы у неё о чужом Project-е: «Eco …» и «Auto-approval —».
- Требование: [Что происходит и что делаем](../issues/425-autopilot-rest-of-sleep-and-asks.md#что-происходит-и-что-делаем)
- Риски и пробелы test-ов: ссылка «change in Modes» в таком окне отменяет вопрос, но меню не открывает. Это не менялось.

## 8. Причина остановки называет обоих

Code: `src/main/autopilot/limits-wait.ts:210-221` · key lines: 214, 216

```ts
  plan(hit: LimitsHit, farReset = false): ResumePlan {
    const now = this.now()
    this.rateLimitedValue = hit.rateLimited === true
    if (this.since === null) this.refusedBy = { limits: false, api: false }
    this.refusedBy[this.rateLimitedValue ? 'api' : 'limits'] = true
    this.since ??= now
    const mixed = this.refusedBy.limits && this.refusedBy.api
    const plan = resumeAt({ hit, limits: this.deps.state(this.projectId), now, since: this.since, ...(mixed ? { mixed } : {}), ...(farReset ? { farReset: 'wait' as const } : {}) })
    this.windowValue = plan.kind === 'at' ? plan.window : null
    this.farValue = plan.kind === 'at' && plan.far === true
    return plan
  }
```

- Что делает: помнит, кто отказывал с начала ожидания: Limits, 429 или оба. Если оба, `resumeAt` даёт причину, где названы оба.
- Почему здесь: `resumeAt` видит только последний отказ, а начало ожидания хранит `LimitsWait`.
- Без него: run писал бы «The API has limited requests since …» со временем, когда отказали Limits.
- Требование: [Что происходит и что делаем](../issues/425-autopilot-rest-of-sleep-and-asks.md#что-происходит-и-что-делаем)
- Риски и пробелы test-ов: ожидание, восстановленное после рестарта, начинает счёт со следующего отказа, как и раньше.

## 9. Пауза после 429 — не Limits wait

Code: `src/shared/flight-recorder/journal-walk.mjs:153-166` · key lines: 157, 158

```js
      case 'limits-hit':
      case 'waiting-until':
        // A refusal by a quota (worfy-multi-vendor ticket 38) waits for nothing: run-stopped `vendor-quota` follows.
        if (event.kind === 'limits-hit' && event.reason === 'quota') break
        if (event.cause === 'rate-limited') {
          if (wait !== null) wait.end = at
          wait = null
          break
        }
        if (wait === null) {
          wait = { epic, cause: event.kind, start: at, end: null, tickets: wave?.epic === epic ? wave.tickets : [] }
          run.waits.push(wait)
        }
        break
```

- Что делает: `waiting-until` с `cause: "rate-limited"` не открывает ожидание Limits и заканчивает то, которое сменяет.
- Почему здесь: место названо в ticket-е. Так же это событие читает Flight Recorder в `from-journal.ts`.
- Без него: `scripts/critical-path.mjs` прибавлял бы паузу 429 к «Limits wait» Ticket-а.
- Требование: [Что происходит и что делаем](../issues/425-autopilot-rest-of-sleep-and-asks.md#что-происходит-и-что-делаем)
- Риски и пробелы test-ов: отдельной строки для пауз 429 в отчёте скрипта нет.

## 10. Session на Canvas узнаёт настоящую причину паузы

Code: `src/shared/assistant/actions.ts:46-50` · key lines: 48

```ts
export function continueSessionText(from: number, until: number, rateLimited = false): string {
  const times = `from ${new Date(from).toISOString()} until ${new Date(until).toISOString()}`
  return rateLimited ? `${CONTINUE_SESSION_RATE_LIMITED_TEXT}\nPause while the API limited requests: ${times}.` : `${CONTINUE_SESSION_TEXT}\nPause for the Limits: ${times}.`
}

```

- Что делает: после 429 говорит, что запросы ограничил API и что это были не Limits.
- Почему здесь: рядом с прежним текстом, который назван в ticket-е. Образец — `CONTINUE_RATE_LIMITED_TEXT` у Autopilot.
- Без него: агент получал бы «the Limits refused your previous turn, and they have reset», хотя Limits не отказывали.
- Требование: [Что происходит и что делаем](../issues/425-autopilot-rest-of-sleep-and-asks.md#что-происходит-и-что-делаем)
- Риски и пробелы test-ов: предложение в окне Assistant-а выбирает текст по тому же ожиданию, что и отправка (`Duties.useWaits`). Без ожидания предложение говорит о Limits, но тогда и посылать нечего.

## 11. Что сознательно не меняли

- Срок `wait.grace` и `settleTimer` run-а по-прежнему идут по обычному таймеру, и сон может в них войти.
- Третья такая же `modifiedAtOf` осталась в `src/main/agent/app-orchestrators.ts`: ticket называет две.
- Строка чата «not waiting for the Limits: …» после 24 часов одних 429 осталась прежней.

## 12. Как проверено

- Новые test-ы были красными до исправления, кроме test-а на файл, дописанный между `run-started` и `wave-started`: код уже вёл себя верно.
- После review добавлены test-ы на выбор живого окна, на текст предложения и на файл, изменённый до сна. Их пять файлов: exit 0, 10 mutant-ов этих строк красные.
- До review: изменённые test-файлы с `--repeats 9`: exit 0. Test-файлы затронутых модулей, `pnpm typecheck`, `pnpm lint`: exit 0.
- gate fast остановлен до вердикта: он запустил весь suite на загруженной машине. Полный run делает CI.
- 21 mutant до review, все красные. Один сначала выжил, для него добавлен test.
- Настоящий сон, упавшая страница Electron, e2e и окно приложения не проверялись.

## Проверить себя

### 1. Фоновая задача молчала 20 минут, Mac спал 8 часов. Когда run остановится, если она так и молчит?
Ответ: через 40 минут бодрствования. Из прошедшего времени вычтен сон, и таймер заведён на остаток часа.
Строки: `src/main/autopilot/run.ts:4282-4299`

### 2. Почему окно на 0:00 ещё не пишет «time is up»?
Ответ: срок решает main. Окно ждёт его события, иначе они могли бы сказать агенту и человеку разное.
Строки: `src/renderer/autopilot/StartAutopilotModal.tsx:367-369`

### 3. Limits отказали, следующая попытка получила 429, прошли сутки. Что скажет причина остановки?
Ответ: назовёт и Limits, и API: `LimitsWait` помнит все отказы с начала ожидания, а не только последний.
Строки: `src/main/autopilot/limits-wait.ts:210-221`
