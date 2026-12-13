# Code story — mutation-2026-12-13-r12 08: «continue» не уходит, пока Session Orchestrator-а ждёт ответа о разрешении

Kind: pr · Epic: mutation-2026-12-13-r12 · Ticket: 08 · PR: - · Language: ru

## 1. Что было не так

Код верен, но правило «continue уходит только в `idle` Session» охранял только test с `busy`. Mutant S20-M3 заменил
`session.state !== 'idle'` на `session.state === 'busy'` в `ready`, и все test-ы остались зелёными. С ним «Retry now»
или таймер, сработавшие, пока Session ждёт ответа человека о разрешении (`needs_permission`) или ещё стартует
(`starting`), отправляют «continue», и оно потом идёт ходом, которого никто не просил.

- Требование: [Что происходит](../issues/08-continue-не-уходит-пока-session-ждёт-ответа-о-разрешении.md#что-происходит)

## 2. Опция harness-а: модуль читает Session в заданном состоянии

Code: `test/contract/orchestrator-continue.test.ts:180-198` · key lines: 182, 196

```ts
  let forceUnattended = false
  /** The state the module reads for the Session instead of its own (null: its own state, the default). */
  let forceState: SessionState | null = null
  const settingsListeners = new Set<() => void>()
  /** The paused Projects (worfy-polish ticket 183), and who hears of a change of them. */
  const paused = new Set<string>()
  const pauseListeners = new Set<() => void>()
  const moduleTimers = timers()
  const continuer = new OrchestratorContinue({
    observe: (sink) => registry.observe(sink),
    session: (sessionId) => {
      const live = registry.get(sessionId)
      return {
        send: (text: string, attachments?: Parameters<typeof live.send>[1]) => live.send(text, attachments),
        notice: (text: string) => live.notice(text),
        get state() {
          return forceState ?? live.state
        },
        get unattended() {
```

- Что делает: deps `session` модуля отдаёт `forceState`, когда он задан, и настоящее состояние Session иначе.
  `setState` harness-а задаёт или снимает его.
- Почему здесь: Ticket называет harness и `forceUnattended` как образец, способ (б) шага 2. Почему выбран (б), а не
  новый fixture-script: оба дают `ready` один и тот же вход, (б) не добавляет сценария fake query.
- Без него: живая Session harness-а после 529 стоит в `idle`, и `needs_permission` в момент «Retry now» не получить
  без нового fixture-а.
- Требование: [Что делаем, шаг 2](../issues/08-continue-не-уходит-пока-session-ждёт-ответа-о-разрешении.md#что-делаем)
- Риски и пробелы test-ов: состояние подменено только для модуля; сама Session при этом `idle` и могла бы принять
  сообщение. Поэтому test ловит именно решение `ready`, а не очередь Session. По умолчанию `null`, существующие
  test-ы читают Session как раньше.

## 3. Test: Retry now в `needs_permission` и `starting`

Code: `test/contract/orchestrator-continue.test.ts:704-721` · key lines: 713, 714, 716, 719

```ts
  it.each(['needs_permission', 'starting'] as const)('Retry now while the Session is %s: nothing is sent, the wait ends, a line says a turn is under way', async (state) => {
    const h = harness({ script: 'orchestrator-continue-overloaded' })
    await h.open()
    h.write(PERSON)
    await until(() => h.timers.live().length === 1, 'the wait for the continuation')
    const timer = h.timers.live()[0]!
    await tick()

    // Not idle and not busy: a permission request waits for the person, or the Session is still starting.
    h.setState(state)
    h.continuer.retryNow(PROJECT)
    await tick(200)
    expect(h.messages()).toEqual([PERSON])
    expect(h.continuer.wait(PROJECT)).toBeNull()
    expect(timer.cancelled).toBe(true)
    expect(h.notices().at(-1)).toBe('worfy: a turn is under way; nothing was sent, its end decides')
    expect(h.results()).toEqual([true])
  })
```

- Что делает: после 529 ждёт таймер retry, переводит Session для модуля в `needs_permission` или `starting`, жмёт
  «Retry now». Требует: в Session ушло только сообщение человека, ожидание снято, таймер отменён, последняя строка —
  «a turn is under way», нового хода нет.
- Почему здесь: Ticket называет блок «Retry now, Cancel and the wait's changes for the countdown» и образцы — test
  Retry now и test «a turn under way». `starting` добавлен, потому что находка S20-M3 называет и его.
- Без него: mutant S20-M3 выживает, и «continue» уходит Session-у, которая ждёт ответа о разрешении.
- Требование: [Готово, когда, п. 1](../issues/08-continue-не-уходит-пока-session-ждёт-ответа-о-разрешении.md#готово-когда)
- Риски и пробелы test-ов: проверен только путь «Retry now»; таймер и Limits-ожидание идут через тот же `ready`, но
  отдельно в этих состояниях не проверены. Что Session делает после конца хода с разрешением, test не смотрит.

## 4. Что сознательно не меняли

Код продукта `src/main/agent/orchestrator-continue.ts` уже верен. Существующие test-ы файла не тронуты; fixture-script
не добавлен.

## 5. Как проверено

- Без mutant-а `node scripts/vitest-electron.mjs test/contract/orchestrator-continue.test.ts` — exit 0, 41 из 41.
- С S20-M3 (`session.state === 'busy'`, `:434`) — exit 1: оба новых случая красные, «continue» ушло.
- Строка «a turn is under way» убрана (`:437`) — exit 1; `entry.retry.cancel()` убран (`:435`) — exit 1.
- `pnpm typecheck` — exit 0; `pnpm lint` — exit 0.

## Проверить себя

1. Почему test подменяет состояние только для модуля, а не доводит Session до настоящего запроса разрешения?
   Ответ: правило живёт в `ready`, который читает `state` через deps `session`; подмена даёт тот же вход без нового
   сценария fake query, а живая Session при этом стоит `idle`, так что отправка с mutant-ом действительно доходит.
   Строки: `test/contract/orchestrator-continue.test.ts:196-196`
2. Что именно с mutant-ом S20-M3 делает test красным?
   Ответ: `h.messages()` получает второе сообщение — «continue» ушло, потому что `needs_permission` не равно `busy`.
   Строки: `test/contract/orchestrator-continue.test.ts:713-716`
