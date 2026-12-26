# Code story — worfy-polish 484: Autopilot и Session-ы: шесть мелких неправд после сна, main-red, Update и передачи Session

Kind: pr · Epic: worfy-polish · Ticket: 484 · PR: - · Language: ru

## 1. Что было не так

Семь мест, где worfy говорила или делала не то, что было на самом деле: сон компьютера шёл в счёт ожидания, красный main терял застрявшие Ticket-ы, строка о продолжении называла закрытый Ticket, `gh` после Update-а шёл не тем аккаунтом, сообщение человека в минуту передачи Session попадало под правила run-а, Stop молчал, а чат обещал не то, что случится. Все семь подтвердились красными test-ами.

- Требование: [Что происходит и что делаем](../issues/484-autopilot-and-sessions-leftovers.md#что-происходит-и-что-делаем)

## 2. Сон не входит в ожидание

Code: `src/main/autopilot/run.ts:4369-4396` · key lines: 4386, 4387

```ts
  private awakeLimit(ms: number, due: () => void, clock: TasksClock = this.deps.tasksClock ?? realClock): AwakeLimit {
    const { lookMs, sleepMs } = this.deps.sleepWatch ?? { lookMs: QUIET_LOOK_MS, sleepMs: SLEEP_GAP_MS }
    let cancel = (): void => undefined
    const start = (rest: number): void => {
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
      const timer = clock.setTimeout(() => {
        clearInterval(looks)
        look()
        const left = rest - (awakeAt - began - slept)
        if (slept > 0 && left > 0) start(left)
        else due()
      }, rest)
      cancel = () => {
        clock.clearTimeout(timer)
        clearInterval(looks)
      }
    }
    start(ms)
    return { cancel: () => cancel() }
```

- Что делает: ждёт `ms`; если срок вышел во сне, запускает ожидание снова на остаток. `cancel` снимает и такое ожидание.
- Почему здесь: ticket просит то же правило и ту же функцию, что у `tasksTimer` из ticket-а 425. Теперь по ней идут три ожидания: `tasksTimer`, `settleTimer` и `wait.grace`.
- Без него: после ночи сна Wave, которая завершала Ticket-ы, сразу считается незаконченной.
- Требование: [Что происходит и что делаем](../issues/484-autopilot-and-sessions-leftovers.md#что-происходит-и-что-делаем)
- Риски и пробелы test-ов: сон в test-ах — это скачок часов test-а; настоящий сон компьютера не проверялся.

## 3. Красный main называет Ticket-ы продолжения

Code: `src/main/autopilot/run.ts:3534-3539` · key lines: 3537

```ts
    const nums = effect.tickets.map((each) => each.num)
    // Before main is read: a red one stops the run with these Tickets still claimed and nobody at work on them, and its
    // run-stopped names them for the next run (cutOffWave; worfy-polish ticket 484).
    run.continuation = { tickets: nums, attempt: Math.max(...effect.tickets.map((each) => each.attempt)), of: effect.of, cause: effect.cause }
    if (await this.mainIsRed(run)) {
      await this.feed(run, { type: 'main-red' })
```

- Что делает: запоминает продолжение до чтения main, поэтому `run-stopped` с причиной `main-red` называет его Ticket-ы.
- Почему здесь: место названо в ticket-е. Вторая половина — `main-red` среди остановок в `src/shared/autopilot/checkpoint.ts`, чьи Ticket-ы берёт следующий Run.
- Без него: Ticket остаётся в работе, над ним никто не работает, и следующий Run его не берёт.
- Требование: [Что происходит и что делаем](../issues/484-autopilot-and-sessions-leftovers.md#что-происходит-и-что-делаем)
- Риски и пробелы test-ов: остановка на красном main, когда Ticket пора отложить, по-прежнему никого не называет: такой Ticket ждёт человека.

## 4. Строка без закрытого Ticket-а

Code: `src/shared/autopilot/cycle.ts:520-525` · key lines: 524, 525

```ts
      const left = event.resume.filter((num) => next.includes(num))
      // None of the Tickets to continue is left to send: what goes now is a Wave as any other, and no stop names them.
      if (left.length === 0) return next.length === 0 ? nothingReady(unask(state), event.tickets) : { state: unask(state), effects: [{ kind: 'send-wave' }] }
      // The others are continued, each with its own attempt: one closed meanwhile is not named (worfy-polish ticket 484).
      const attempt = Math.max(...left.map((num) => state.continued?.[num] ?? 1))
      return { state: { ...state, asked: { kind: 'continue', continuation: { ...continuation, attempt } } }, effects: [{ kind: 'send-wave', continued: left }] }
```

- Что делает: после ожидания окна или бюджета оставляет в продолжении только те Ticket-ы, которые Wave ещё берёт, и считает номер попытки по ним.
- Почему здесь: решение принимает чистый цикл; `src/main/autopilot/run.ts` только кладёт список в строку о продолжении и в состояние.
- Без него: строка «Continuation …» называет Ticket, который за это время закрыли.
- Требование: [Что происходит и что делаем](../issues/484-autopilot-and-sessions-leftovers.md#что-происходит-и-что-делаем)
- Риски и пробелы test-ов: проверено в цикле и в целом Run-е на поддельном агенте.

## 5. `wave-brief` спрашивает `gh` аккаунтом Project-а

Code: `src/main/agent/app-orchestrators.ts:781-788` · key lines: 785, 787

```ts
async function briefAccount(root: string, epic: string, env: HarnessScriptEnv): Promise<GhEnv> {
  const stub = process.env.WORFY_GH
  const run = ghRunner({ env: stub ? () => Promise.resolve(process.env) : async () => (await agentEnv()).env })
  try {
    return await accountAuth({ account: async (folder) => accountForGh(await readGithubAccount({ root: folder, claudeHome: claudeHome(), env, log: () => undefined })), run })(root)
  } catch (error) {
    console.warn(`[continuity] the wave-brief of ${epic} asks gh as gh's own account: ${redactSecrets(error instanceof Error ? error.message : String(error))}`)
    return {}
```

- Что делает: даёт скрипту `GH_TOKEN` аккаунта из Profile. Если Profile не прочитан или у `gh` нет такого login-а, не даёт ничего и пишет причину в log.
- Почему здесь: ticket просит то же окружение, что у других вызовов `gh` этого Project-а, и чтобы непрочитанный Profile не останавливал «continue».
- Без него: Orchestrator читает «gh exit N» вместо своих PR.
- Требование: [Что происходит и что делаем](../issues/484-autopilot-and-sessions-leftovers.md#что-происходит-и-что-делаем)
- Риски и пробелы test-ов: `gh` в test-ах поддельный. Test проверяет, что token не попал ни в log, ни в сообщения.

## 6. Передача Session держит очередь

Code: `src/main/agent/session.ts:755-765` · key lines: 757, 763, 764

```ts
  startHandOver(): (given: boolean) => void {
    const queue = this.handOverQueue()
    this.handing = { held: queue.paused }
    if (!this.closing) this.adoptQueue({ ...queue, paused: true })
    return (given) => {
      const held = this.handing !== null && this.heldByPerson(this.handing)
      this.handing = null
      if (this.closing) return
      if (!given) this.queue.pause()
      else if (!held) this.adoptQueue({ ...this.queue.takeAll(), paused: false })
      if (this.stateValue === 'idle' || this.stateValue === 'error') this.next()
```

- Что делает: пока агент отвечает на передачу, в процесс не идёт ничего. Ответил — удержанное только ради этого уходит; отказал или завис — ждёт «Send queued».
- Почему здесь: раньше это решал `giveBack` в `src/main/schedules/run.ts`, но новое сообщение он не видел: его принимает сама Session.
- Без него: при пустой очереди сообщение уходит в процесс, где на запросы разрешения отвечают правила run-а.
- Требование: [Что происходит и что делаем](../issues/484-autopilot-and-sessions-leftovers.md#что-происходит-и-что-делаем)
- Риски и пробелы test-ов: после предела в 60 с новое сообщение уходит в тот же процесс, как и раньше: ticket говорит только о самой передаче.

## 7. Сообщение, написанное во время передачи

Code: `src/main/agent/session.ts:607-614` · key lines: 609, 611, 613

```ts
    if (this.occupied) {
      // What was held before the change of hands is out of the queue: it holds nothing that comes now.
      if (this.handing !== null && !this.queue.paused) this.handing.held = false
      // Written behind one that goes past the held messages, it goes after that one. Held for the change of hands alone, all of them go then.
      const past = this.queue.paused && (this.queue.first !== undefined || (this.handing !== null && this.heldByPerson(this.handing)))
      this.queue.add(text, attachments, masking, marks, past)
      if (this.handing !== null && !past) this.queue.pause()
      return 'queued'
```

- Что делает: ставит сообщение в очередь. Если очередь до этого удержал Interrupt человека, новое сообщение пойдёт мимо неё, иначе ждёт вместе с ней. Если удержанное уже убрали, прежнее удержание забыто.
- Почему здесь: это единственное место, через которое сообщение попадает в очередь занятой Session.
- Без него: либо сообщение после Interrupt-а застряло бы в удержанной очереди, либо при выходе worfy ушло бы само. А после того как удержанное убрали, новое не ушло бы никогда.
- Требование: [Что происходит и что делаем](../issues/484-autopilot-and-sessions-leftovers.md#что-происходит-и-что-делаем)
- Риски и пробелы test-ов: условие действует только во время передачи. Без этой оговорки падали шесть test-ов ticket-ов 462, 474 и 481.

## 8. Stop, пока процесс запускается

Code: `src/main/agent/session.ts:903-906` · key lines: 905

```ts
    if (!run?.handle) {
      // The process is still being started, and what waited for it is back in the queue.
      if (inTurn(this.stateValue)) this.endBeforeAgent()
      return
```

- Что делает: завершает ход той же строкой, что Interrupt до старта агента.
- Почему здесь: место названо в ticket-е. Событие вынесено из `interruptStart` в общий `endBeforeAgent`.
- Без него: ход в чате просто исчезает, без слова.
- Требование: [Что происходит и что делаем](../issues/484-autopilot-and-sessions-leftovers.md#что-происходит-и-что-делаем)
- Риски и пробелы test-ов: второй Stop и Interrupt после него молчат: хода уже нет.

## 9. Wave, которую забрал новый Update

Code: `src/main/agent/continuity.ts:992-998` · key lines: 994

```ts
      const again = async (opens: boolean): Promise<ContinuityOutcome> => {
        // Kept no more: they had let it go, and the next Update took it into its wait. While that runs, its restart or its failure continues it.
        if (this.keptWave(projectId) === undefined && wave.waits?.(projectId) === true) return waveOutcome(projectId, 'skipped', WAVE_GONE_REASON)
        const now = newer()
        // One the person does not hold: they went on since, before it was let go.
        if (now !== undefined && now.outrun !== true) return this.oneWave(wave, now, this.deps.now(), true)
        return this.staysWithPerson(wave, now ?? each, opens)
```

- Что делает: при снятии паузы молчит, пока следующий Update ждёт перезапуска вместе с этой Wave.
- Почему здесь: место названо в ticket-е. Ждёт ли Update, отвечает `boundaryWaits` в `src/main/update/wave-boundary.ts`.
- Без него: чат говорит «does not go by itself», а перезапуск в этот Update Epic продолжит.
- Требование: [Что происходит и что делаем](../issues/484-autopilot-and-sessions-leftovers.md#что-происходит-и-что-делаем)
- Риски и пробелы test-ов: пройдены три конца: перезапуск в новый Update, его неудача и 3 часа без перезапуска. В третьем чат говорит, что Epic сам не пойдёт.

## 10. Что сознательно не меняли

- Сообщение, которым человек сам забирает Session, пока run ждёт фоновые задачи: оно уходит в процесс run-а сразу, передача начинается с него.
- `gh` без login-а этого аккаунта тоже идёт своим аккаунтом: останавливать из-за этого «continue» нельзя.
- Masking, окна, Harness, Link и русские страницы.

- Требование: [Чего не делаем](../issues/484-autopilot-and-sessions-leftovers.md#чего-не-делаем)

## 11. Как проверено

- До исправления красные 25 новых или изменённых test-ов: пункты 1–4 по три, пункт 5 — девять, пункты 6 и 7 — по два. Пункты 5 и 6 проверены на Claude Code и Codex.
- 20 mutant-ов: 19 красные. Для одного из них (снятие ожидания после сна) добавлен test. Выжил один: `redactSecrets` в `briefAccount`, потому что текст ошибки Profile уже очищен раньше, в `accountUnreadReason`.
- `node scripts/vitest-electron.mjs` на 185 test-файлах затронутых модулей и тех, кто их вызывает: exit 0. Девять изменённых test-файлов с `--repeats 9`: exit 0.
- `pnpm typecheck`, eslint изменённых файлов, `check-feature-docs`, `check-personal`: exit 0.
- После review: 7 новых test-ов красные до исправления, 9 mutant-ов красные; 190 test-файлов, повторы и остальные проверки прошли снова: exit 0.

- Требование: [Готово, когда](../issues/484-autopilot-and-sessions-leftovers.md#готово-когда)

## Проверить себя

### 1. Человек прервал ход run-а, и в очереди осталось его старое сообщение. Агент ещё не ответил на передачу, человек пишет второе. Что уйдёт, когда агент ответит?
Ответ: только второе. Очередь была удержана до передачи, поэтому новое сообщение помечено как идущее мимо неё, а старое ждёт «Send queued».
Строки: `src/main/agent/session.ts:611`

### 2. Почему продолжение запоминается до чтения main, а не после?
Ответ: на красном main Run останавливается сразу, и `run-stopped` берёт Ticket-ы из `run.continuation`. Запомненное позже туда не попало бы.
Строки: `src/main/autopilot/run.ts:3537-3539`

### 3. Что увидит Orchestrator, если Profile Project-а не прочитан, а worfy обновилась?
Ответ: «continue <epic>» всё равно придёт, `wave-brief` спросит `gh` его собственным аккаунтом. Причина будет только в log.
Строки: `src/main/agent/app-orchestrators.ts:787-788`
