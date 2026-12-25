# Code story — worfy-polish 420: Сон компьютера не считается тишиной хода: run не останавливается с turn-hung после пробуждения

Kind: pr · Epic: worfy-polish · Ticket: 420 · PR: - · Language: ru

## 1. Что было не так

Тишина хода считалась по часам вместе со сном компьютера. После пробуждения ход выглядел тихим несколько часов, и Autopilot
останавливал run с `turn-hung`, хотя ход продолжался.

- Требование: [Что происходит](../issues/420-sleep-is-not-quiet.md#что-происходит)

## 2. Как Session узнаёт о сне

Code: `src/main/agent/session.ts:1699-1702` · key lines: 1701

```ts
  private sleptSince(now: number): number {
    const gap = now - this.awakeAt
    return gap > this.quietWatch.sleepMs ? gap : 0
  }
```

- Что делает: сравнивает время с последней проверкой или последним признаком жизни (`awakeAt`). Если прошло больше `sleepMs` (в приложении 2 минуты при проверке раз в минуту), всё это время считается сном.
- Почему здесь: способ назван в ticket-е, проверка уже идёт по таймеру. `powerMonitor` не взят: просроченный таймер может сработать раньше события `resume`.
- Без него: восемь часов сна были бы восемью часами тишины.
- Требование: [Что делаем](../issues/420-sleep-is-not-quiet.md#что-делаем)
- Риски и пробелы test-ов: сон короче 2 минут остаётся в тишине, а до минуты бодрствования перед сном из неё выпадает. На настоящем сне Mac и Windows не проверено.

## 3. Сон вычитается из уже отмеченной тишины

Code: `src/main/agent/session.ts:1705-1714` · key lines: 1710, 1712

```ts
  private takeSleep(): void {
    const now = this.quietWatch.now()
    const slept = this.sleptSince(now)
    this.awakeAt = now
    if (slept === 0) return
    this.sleeps.push({ from: now - slept, to: now })
    if (this.quietSinceValue === null) return
    this.quietSinceValue += slept
    this.emit({ type: 'quiet', quietSince: this.quietSinceValue })
  }
```

- Что делает: запоминает сон для правила и сдвигает `quietSince` отмеченного хода на его длину. Окна и Autopilot получают `quiet` ещё раз.
- Почему здесь: функция идёт в начале каждой проверки, до чтения файлов, и ещё раз после него: компьютер мог уснуть, пока файлы читались.
- Без него: после сна чип показывал бы `quiet 500 min`.
- Требование: [Что делаем](../issues/420-sleep-is-not-quiet.md#что-делаем)
- Риски и пробелы test-ов: от пробуждения до первой проверки чип в окне ещё может показать время со сном.

## 4. Правило считает время без сна

Code: `src/shared/agent/quiet.ts:56-62` · key lines: 59, 60

```ts
export function quietFor(now: number, facts: QuietFacts, thresholdMs: number = QUIET_MARK_MS): number {
  if (facts.state !== 'busy' || facts.openHooks > 0 || facts.e2eLockHeld) return 0
  const outside = [facts.taskOutputAt, facts.gateOutputAt].filter((at): at is number => at !== null)
  const awakeSince = (at: number): number => facts.sleeps.reduce((left, sleep) => left - Math.max(0, sleep.to - Math.max(sleep.from, at)), now - at)
  if (outside.some((at) => awakeSince(at) < thresholdMs)) return 0
  return Math.max(0, awakeSince(Math.max(facts.lastSignAt, ...outside)))
}
```

- Что делает: из времени от признака жизни до `now` вычитает ту часть каждого сна, которая пришлась после этого признака. Так же считаются файлы вывода фоновой задачи и gate.
- Почему здесь: ticket называет `quiet.ts`; несколько снов складываются в одной сумме.
- Без него: файл, который менялся за минуту до сна, после пробуждения выглядел бы давно остановившимся.
- Требование: [Что делаем](../issues/420-sleep-is-not-quiet.md#что-делаем)
- Риски и пробелы test-ов: где внутри промежутка был сон, неизвестно, ошибка не больше шага проверки.

## 5. Autopilot перечитывает тишину, когда срок вышел

Code: `src/main/autopilot/run.ts:4286-4300` · key lines: 4293, 4297

```ts
  private hungTimer(run: Run): void {
    const clock = this.deps.tasksClock ?? realClock
    if (run.hungTimer !== null) clock.clearTimeout(run.hungTimer)
    run.hungTimer = null
    const left = this.quietLeft(run)
    if (left === null) return
    if (left <= 0) {
      void run.enqueue(() => ((this.quietLeft(run) ?? 1) <= 0 ? this.feed(run, { type: 'turn-quiet' }) : Promise.resolve()))
      return
    }
    const timer = clock.setTimeout(() => {
      if (run.hungTimer === timer) this.hungTimer(run)
    }, left)
    run.hungTimer = timer
  }
```

- Что делает: таймер, который сработал, считает остаток заново. Осталось время — ждёт дальше, не осталось — отдаёт циклу `turn-quiet`, проверив тишину ещё раз в очереди run-а.
- Почему здесь: `hungTimer` назван в ticket-е. После сна таймер run-а может сработать раньше проверки Session, а `controls()` вычитает сон и до неё.
- Без него: run, чей ход молчал 20 минут до сна, останавливался бы сразу после пробуждения.
- Требование: [Что делаем](../issues/420-sleep-is-not-quiet.md#что-делаем)
- Риски и пробелы test-ов: порядок таймеров проверен на часах test-а, не на настоящем пробуждении.

## 6. Что сознательно не меняли

- Срок `background-stalled` (тишина фоновых задач после хода) считается отдельным таймером, и сон в него по-прежнему может войти.
- Отметка `quiet` у Subagent-а считается по файлу его транскрипта другим кодом.

## 7. Как проверено

- Red test scan-а на базовом коммите: exit 1, run остановлен с `turn-hung`. С исправлением: exit 0.
- Новые test-ы с `--repeats 9`: exit 0. Test-файлы затронутых модулей, `pnpm typecheck`, `pnpm lint`: exit 0.
- 18 mutant-ов: 16 красные, 2 равносильны исходному коду.
- gate fast не запускался: полный run делает CI. Настоящий сон, e2e и Windows не проверялись.

## Проверить себя

### 1. Ход молчал 20 минут, Mac спал 8 часов. Через сколько после пробуждения run остановится, если ход так и молчит?
Ответ: через 10 минут. Из тишины вычтен только сон, 20 минут до него остались, а предел — 30.
Строки: `src/main/agent/session.ts:1705-1714`

### 2. Срок зависшего хода вышел во сне, и таймер run-а сработал раньше проверки Session. Почему run не остановится?
Ответ: таймер не верит старому сроку и считает остаток заново, а `controls()` уже вычитает сон, который проверка ещё не видела.
Строки: `src/main/autopilot/run.ts:4286-4300`

### 3. main process был занят 30 секунд. Станет ли это сном?
Ответ: нет. Промежуток между проверками будет около 90 секунд, а сном считается больше 2 минут.
Строки: `src/main/agent/session.ts:1699-1702`
