# Code story — worfy-polish 474: «continue <epic>» не теряется молча

Kind: pr · Epic: worfy-polish · Ticket: 474 · PR: - · Language: ru

## 1. Что было не так

worfy считал «continue <epic>» отправленным раньше, чем его получал агент: как только оно встало в очередь Orchestrator-а или было посчитано в файле состояния. Очередь потом удерживали, агент умирал, worfy падал — сообщение пропадало, а чат писал, что оно отправлено. Вторая половина ticket-а о человеке: Interrupt Epic не держал, а то, что его держало, забывалось после перезапуска или следующего Update-а.

- Требование: [Что происходит и что делаем](../issues/474-continue-of-the-epic-is-never-lost-silently.md#что-происходит-и-что-делаем)

## 2. Session говорит, уйдёт ли сообщение сразу

Code: `src/main/agent/session.ts:623-633` · key lines: 625, 633

```ts
  private get occupied(): boolean {
    const behind = this.stateValue === 'starting' && this.queue.first !== undefined
    return inTurn(this.stateValue) || this.stopping > 0 || behind || this.heldBack || this.holding
  }

  /**
   * Whether a message of worfy's own sent now goes at once, past the held ones, rather than into the queue, where an
   * Interrupt, a crash or a queue given back held could keep it (worfy-polish ticket 474).
   */
  get sendsNow(): boolean {
    return !this.closing && !this.halted && !this.occupied && this.queue.first === undefined
```

- Что делает: `send` кладёт сообщение в очередь по тому же условию `occupied`, поэтому ответ `sendsNow` не расходится с тем, что `send` сделает. Удержанная очередь не мешает: своё сообщение worfy уходит мимо неё.
- Почему здесь: файл назван в ticket-е: здесь сообщение попадало в удержанную очередь.
- Без него: «continue <epic>» ложится за чужим сообщением, и Epic стоит до «Send queued». То же, пока Orchestrator перезапускается и ждёт выхода старого процесса.
- Требование: [Что происходит и что делаем](../issues/474-continue-of-the-epic-is-never-lost-silently.md#что-происходит-и-что-делаем)
- Риски и пробелы test-ов: во время MCP Restart (`stopping`) отдельного test-а с Epic-ом нет.

## 3. Одно место решает, можно ли сейчас

Code: `src/main/agent/continuity.ts:1065-1076` · key lines: 1066, 1072, 1074, 1076

```ts
    const waveStops = (): string | null => {
      if (this.deps.untouched?.(projectId, null, null) === false) return WORKED_REASON
      // A newer one took its place, or the next Update became ready since and waits to restart: its restart tells the Orchestrator to go on.
      if (kept()?.at !== restart.at && !unread) return WAVE_GONE_REASON
      // One the pause held, and a Run with a claim on its Orchestrator by now; one not known yet, or not decided on, is waited for.
      const claim = heldBefore ? this.claim(projectId) : 'none'
      if (claim === 'owns') return 'an Autopilot run owns the Orchestrator'
      return this.paused(projectId) ? PAUSED_REASON : (claimHolds(claim) ?? this.behind(projectId))
    }
    let stop = waveStops()
    const brief = stop === null ? await wave.brief(projectId, epic) : null
    stop ??= waveStops()
```

- Что делает: спрашивает всё сразу: человек уже поработал, пришла новая Wave, пауза, Run, очередь и ход. До `wave-brief`, после него и ещё раз после открытия Orchestrator-а.
- Почему здесь: `oneWave` назван в ticket-е. Раньше после `wave-brief` спрашивали не всё, а после открытия — почти ничего.
- Без него: человек пишет, пока worfy до 60 с собирает `wave-brief`, а «continue» всё равно уходит.
- Требование: [Что происходит и что делаем](../issues/474-continue-of-the-epic-is-never-lost-silently.md#что-происходит-и-что-делаем)
- Риски и пробелы test-ов: сам `wave-brief` в test-ах подставной.

## 4. Ушло — только после отправки агенту

Code: `src/main/agent/continuity.ts:1082-1096` · key lines: 1083, 1087, 1090, 1096

```ts
        const session = await this.deps.orchestrator(projectId)
        stop = waveStops()
        if (stop === null) {
          // The Epic's name goes to the agent unmasked (worfy-prompt-privacy 03): `continue <epic>` and `wave-brief <epic>`.
          session.keepUnmasked?.([epic])
          session.send(waveContinueText({ version: restart.version, failed: restart.failed === true, epic, brief }), [], { own: true })
          // Gone, and only now: it went past the queue, straight to the agent (waveStops).
          sent = true
          wave.release?.(projectId)
          session.notice(`worfy: ${restart.failed === true ? 'not updated' : 'updated'} to ${restart.version} at ${at} (Wave boundary), sent "continue ${epic}"`)
          return waveOutcome(projectId, 'continued', null)
        }
      } finally {
        // It did not go: it is not to count.
        if (!sent) wave.forget?.(projectId, startedAt)
```

- Что делает: Wave лежит в `waveHeld` до этой отправки и снимается сразу за ней; строка чата «sent» появляется тогда же. Не ушло — счётчик двух продолжений в час возвращается.
- Почему здесь: файл назван в ticket-е. Счётчик ставится до открытия, как и раньше: он ограничивает и старт, который роняет worfy.
- Без него: worfy упал между счётчиком и отправкой, и следующий старт считает Epic продолженным.
- Требование: [Что происходит и что делаем](../issues/474-continue-of-the-epic-is-never-lost-silently.md#что-происходит-и-что-делаем)
- Риски и пробелы test-ов: падение между отправкой и снятием записи дало бы повтор; между ними нет ожидания.

## 5. Что держит Epic

Code: `src/main/agent/app-orchestrators.ts:615-626` · key lines: 620, 621, 622, 623, 625

```ts
    behind: (projectId) => {
      const session = sharedOrchestrators().liveSession(projectId)
      if (session === null) return null
      const old = (id: string): boolean => stood.get(projectId)?.has(id) === true
      const messages = session.queuedMarks().filter((each) => !(each.held && old(each.id)) && !carriesOn(projectId, each))
      const theirs = messages.filter((each) => each.update === undefined && each.run !== true).map((each) => each.id)
      const interrupt = session.interruptId !== null && !old(session.interruptId) ? [session.interruptId] : []
      if (continuity.waveWaits(projectId)) for (const id of [...interrupt, ...theirs]) heldWave.add(id)
      if (interrupt.length > 0) return 'interrupt'
      if (theirs.length > 0) return 'message'
      if (messages.length > 0) return messages.some((each) => each.update !== undefined) ? 'update' : 'run'
      return session.sendsNow ? null : 'turn'
```

- Что делает: Interrupt человека держит Epic так же, как его новое сообщение. Id того, чем человек держал Wave, запоминается в `heldWave`. Слово нового Update-а и сообщение Run-а отделены от сообщений человека.
- Почему здесь: `behind` и `stood` названы в ticket-е. `Interrupt` и сообщение отличаются от старых записок одним способом: по id.
- Без него: «continue» уходит сразу после Interrupt. После второго сорванного Update-а сообщение человека считается старой запиской, и Epic идёт мимо него.
- Требование: [Что происходит и что делаем](../issues/474-continue-of-the-epic-is-never-lost-silently.md#что-происходит-и-что-делаем)
- Риски и пробелы test-ов: Restart MCP-серверов тоже прерывает ход, но Epic не держит: человек работу не останавливал.

## 6. Что об этом помнит файл состояния

Code: `src/main/agent/continuity.ts:657-674` · key lines: 662, 665, 673

```ts
  queueChanged(projectId: string): boolean {
    const { wave } = this.deps
    try {
      const kept = this.keptWave(projectId)
      const behind = this.deps.behind?.(projectId) ?? null
      const byPerson = behind === 'message' || behind === 'interrupt'
      if (byPerson || behind === 'update') {
        if (kept === undefined || (kept.settled === true ? !this.outrun.has(projectId) : !this.waveWaits(projectId))) return false
        if (kept.settled !== true || (kept.outrun === true) !== byPerson) wave?.hold?.({ ...kept, settled: true, outrun: byPerson ? true : undefined })
        this.outrun.add(projectId)
        if (!byPerson) return false
        if (!this.wasTold(kept, behind)) this.deps.tell?.(projectId, HOLDS_LINE[behind](kept.epic))
        this.told.add(toldKey(kept, behind))
        return false
      }
      if (!this.outrun.delete(projectId) || kept?.settled !== true) return false
      wave?.hold?.({ ...kept, settled: undefined, outrun: undefined })
      return true
```

- Что делает: пока Epic держит человек, Wave в файле отложена (`settled`) и помечена `outrun`. Слово нового Update-а только откладывает. Сообщение Run-а в файле не отмечено.
- Почему здесь: `queueChanged` назван в ticket-е. Сюда приходит каждое изменение очереди и конец хода.
- Без него: слово «Update is ready» записано как человек: после «Restart now» Epic стоит, а чат говорит о сообщении, которого не было. Это нашёл review.
- Требование: [Что происходит и что делаем](../issues/474-continue-of-the-epic-is-never-lost-silently.md#что-происходит-и-что-делаем)
- Риски и пробелы test-ов: сообщение Run-а в test-е подано в очередь напрямую, без настоящего Run-а.

## 7. Конец хода, в том числе смертью агента

Code: `src/main/agent/app-orchestrators.ts:584-599` · key lines: 584, 591, 599

```ts
    const over = event.type === 'state' && (event.state === 'idle' || event.state === 'error')
    if (event.type !== 'queue' && event.type !== 'prompt' && !over && !(event.type === 'state' && event.state === 'busy')) return
    const projectId = projectOf(sessionId)
    if (projectId === undefined) return
    if (event.type === 'queue' || over) {
      // One about to go is out of the queue already: its `prompt` comes before the lift. Back with a person, after a Run: a
      // queue that waited for that goes back too.
      if (continuity.queueChanged(projectId) || over) queueMicrotask(() => lift(projectId))
      return
    }
    worked.add(projectId)
    // A turn no message began (the report of a background task) takes no Wave's place.
    if (event.type !== 'prompt' || carriesOn(projectId, event)) return
    const byPerson = event.update === undefined && sharedOrchestrators().liveSession(projectId)?.unattended !== true
    ledElsewhere.set(projectId, byPerson)
    continuity.tookPlace(projectId, byPerson)
```

- Что делает: ожидание снимает и `idle`, и `error`. Чужое сообщение занимает место Wave, и `tookPlace` говорит об этом в чате.
- Почему здесь: `lift` назван в ticket-е.
- Без него: агент умер в ходе, конца которого ждёт Epic, и Epic стоит до следующего хода.
- Требование: [Что происходит и что делаем](../issues/474-continue-of-the-epic-is-never-lost-silently.md#что-происходит-и-что-делаем)
- Риски и пробелы test-ов: ход, начатый без сообщения, места Wave больше не занимает никогда; раньше это зависело от того, было ли до него сообщение worfy.

## 8. После перезапуска чат не держит старых обещаний

Code: `src/main/agent/continuity.ts:981-1002` · key lines: 988, 990, 999, 1001

```ts
  private async staysWithPerson(wave: WaveContinuation, each: HeldWave, mayOpen: boolean): Promise<ContinuityOutcome> {
    const { projectId, epic } = each
    /** What the state keeps in this one's place by now. */
    const newer = (): HeldWave | undefined => {
      const now = this.keptWave(projectId)
      return now !== undefined && now.at > each.at ? now : undefined
    }
    if (mayOpen && this.paused(projectId)) {
      const again = async (opens: boolean): Promise<ContinuityOutcome> => {
        const now = newer()
        // One the person does not hold: they went on since, before it was let go.
        if (now !== undefined && now.outrun !== true) return this.oneWave(wave, now, this.deps.now(), true)
        return this.staysWithPerson(wave, now ?? each, opens)
      }
      this.held.push({ projectId, nodeId: '', kind: 'orchestrator', sessionId: null, queue: null, tellsOnly: true, again })
      return waveOutcome(projectId, 'interrupted', PAUSED_REASON)
    }
    if (mayOpen) await this.deps.orchestrator(projectId)
    if (this.deps.tell?.(projectId, STAYS_LINE(epic)) === false) throw new Error('its Orchestrator is not open')
    // One let go while the Orchestrator opened has its own way (goOn).
    if (newer() === undefined) wave.hold?.({ ...each, settled: true, outrun: undefined })
    return waveOutcome(projectId, 'skipped', STAYS_REASON)
```

- Что делает: Wave, которую держал человек, помечена в файле `outrun`. Старт её не шлёт и один раз говорит, что Epic сам не пойдёт. На паузе — при её снятии, и тогда Wave читается из файла заново. Отметка снимается после самих слов.
- Почему здесь: правило 462 оставлено: после перезапуска вернувшееся сообщение не отличить от остальных, из двух ошибок выбрана безопасная.
- Без него: чат обещал «removing it lets the Epic go on», человек убрал сообщение, а Epic стоит.
- Требование: [Что происходит и что делаем](../issues/474-continue-of-the-epic-is-never-lost-silently.md#что-происходит-и-что-делаем)
- Риски и пробелы test-ов: если Orchestrator не открылся, строки в этот раз нет, её скажет следующий старт.

## 9. Следующий Update помнит, что Epic держит человек

Code: `src/main/update/wave-boundary.ts:266-266` · key lines: 266

```ts
    const byPerson = (state: UpdateState, projectId: string): Pick<HeldWave, 'settled' | 'outrun'> => (state.waveHeld.some((each) => each.projectId === projectId && each.outrun === true) ? { settled: true, outrun: true } : {})
```

- Что делает: новая Wave берёт отметку `outrun` у прежней.
- Почему здесь: в списке ticket-а этого файла нет. Здесь прежняя запись заменяется новой, и отметка терялась бы.
- Без него: второй Update не состоялся, пока worfy был закрыт, и после старта Epic идёт мимо вернувшегося сообщения.
- Требование: [Что происходит и что делаем](../issues/474-continue-of-the-epic-is-never-lost-silently.md#что-происходит-и-что-делаем)
- Риски и пробелы test-ов: не записаны.

## 10. Что сознательно не меняли

- Правила 462 прежние. Сообщение, которое вернулось после перезапуска и о котором чат уже сказал, Wave ещё более позднего Update-а не держит.
- Epic, который не продолжен из-за правила часа или двух продолжений в час, в чате по-прежнему не назван: в пунктах ticket-а этого нет.

## 11. Как проверено

- `node scripts/vitest-electron.mjs test/contract/app-orchestrators-pause.test.ts test/unit/agent-queue.test.ts --repeats 9`: exit 0. На базе красные 21 из 25 test-ов первого раунда, на каждый пункт 1–7. На `50eb011b7` красные 13 из 16 test-ов раунда review.
- 34 mutant-а первого раунда и 30 второго красные. Семь из них сначала выжили, для них test-ы дополнены.
- 218 test-файлов вокруг изменённых модулей, typecheck, eslint изменённых файлов, `check-feature-docs`: exit 0.

## Проверить себя

### 1. Почему «continue <epic>» больше не ставится в очередь?
Ответ: очередь могут удержать Interrupt, смерть агента или возвращённая очередь, и сообщение останется там, хотя Wave уже считается продолженной. Теперь отправка и получение агентом — один момент.
Строки: `src/main/agent/session.ts:623-633`

### 2. Зачем спрашивать «можно ли» три раза?
Ответ: между вопросами есть ожидание. `wave-brief` длится до минуты, открытие Orchestrator-а — секунды, и за это время человек может написать, прервать ход или нажать паузу.
Строки: `src/main/agent/continuity.ts:1065-1076`

### 3. Человек прервал ход, потом Update отпустил Wave. Пойдёт ли Epic?
Ответ: да. Этот Interrupt старше Wave и попадает в `stood`. Держит только Interrupt, нажатый, пока Wave ждала; он держит и Wave следующего Update-а.
Строки: `src/main/agent/app-orchestrators.ts:615-626`
