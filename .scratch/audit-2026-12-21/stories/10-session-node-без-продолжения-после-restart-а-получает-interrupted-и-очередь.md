# Code story — audit-2026-12-21 10: Session Node, которую не удалось продолжить после restart-а, получает «Interrupted by restart» и сохраняет очередь

Kind: pr · Epic: audit-2026-12-21 · Ticket: 10 · PR: - · Language: ru

## 1. Что было не так

После restart-а worfy продолжает каждую Session, у которой шёл turn или была очередь. Session Node, которую продолжить
нельзя, получает chip «Interrupted by restart» и Continue, а её сообщение и очередь ждут в отметке. Два случая шли мимо
этого. Если старт продолжения бросал ошибку, цикл писал её в log, и только: ни chip-а, ни очереди. А запись, агент
которой ещё не назвал свою session, отбрасывалась до чтения очереди.

- Требование: [Что происходит](../issues/10-session-node-без-продолжения-после-restart-а-получает-interrupted-и-очередь.md#что-происходит)

## 2. Отказ старта — это «not continued»

Code: `src/main/agent/continuity.ts:799-809` · key lines: 801, 804, 807

```ts
      let session: ContinuedSession
      try {
        session = await this.deps.node(project.id, record.nodeId, sessionId)
      } catch (error) {
        // At a lift resume() marks the Node (Held.failed).
        if (lifted) throw error
        const why = messageOf(error)
        this.log(`worfy: the Session of ${record.nodeId} (${project.id}) was not continued: ${why}`)
        chip(why)
        return done('interrupted', why)
      }
```

- Что делает: ошибка `deps.node` становится причиной chip-а; отметка держит сообщение restart-а и очередь до Continue.
- Почему здесь: п. 1 «Что делаем» называет этот вызов и ту же ветку, что «not continued»; файл есть в «Где в коде».
- Без него: очередь пользователя пропадает, а Node выглядит обычной закрытой Session.
- Требование: [Что делаем, п. 1](../issues/10-session-node-без-продолжения-после-restart-а-получает-interrupted-и-очередь.md#что-делаем)
- Риски и пробелы test-ов: в `try` только старт. Если Session стартовала, а бросила уже доставка (`deliverRestart`), отметки по-прежнему нет: повтор целой доставки мог бы отправить сообщение дважды.

## 3. Session без имени: очередь отдельно от сообщения

Code: `src/main/agent/continuity.ts:722-741` · key lines: 725, 730, 738, 741

```ts
    /** The Session Node keeps the chip, and its Continue gives the queue alone, held: nothing is sent. */
    const queueKept = (reason: string): ContinuityOutcome => {
      this.log(`worfy: the Session of ${record.nodeId} (${project.id}) was not continued: ${reason}`)
      const delivery: RestartDelivery = { text: null, queue: { ...queue, paused: true }, before: [`worfy: not continued: ${reason}`], after: [] }
      this.deps.interrupted(project.id, record.nodeId, { at: startedAt, reason, sessionId, delivery })
      return done('interrupted', reason)
    }
    // Nothing to resume without a session: an Orchestrator gets its queue alone, as one that waited; a Node keeps it.
    if (queueOnly(record) || (sessionId === null && record.kind === 'orchestrator')) {
      const unnamed = queueOnly(record) ? null : UNNAMED_REASON
      const back = waitingOf(record)
      if (back === null) return done('skipped', unnamed ?? 'it waits for nothing')
      if (this.paused(project.id)) {
        this.keepQueue(back)
        return done('interrupted', PAUSED_REASON)
      }
      const reason = (await this.giveBack(back)) ?? unnamed
      return reason === null ? done('continued', null) : done('interrupted', reason)
    }
    if (sessionId === null) return queueKept(UNNAMED_REASON)
```

- Что делает: Session Node получает chip, и её Continue отдаёт только очередь, на hold; Orchestrator проходит готовым путём очереди, которая ждала снятия паузы (`giveBack`, `keepQueue`).
- Почему здесь: п. 2 «Что делаем» просит отметку с очередью на hold для Node и `waitingOf(record)` для Orchestrator-а. `queueKept` вынесен из ветки «Node называет другую session»: доставка та же.
- Без него: очередь такой записи пропадает, в том числе та, что уже пережила один restart на паузе.
- Требование: [Что делаем, п. 2](../issues/10-session-node-без-продолжения-после-restart-а-получает-interrupted-и-очередь.md#что-делаем)
- Риски и пробелы test-ов: сообщение прерванного turn-а в записи не хранится, вернуть его нельзя; сообщения, ждущие старта процесса, добавит в запись Ticket 14.

## 4. View без session

Code: `src/main/agent/node-sessions.ts:417-419` · key lines: 418

```ts
      // Without a session to resume, the placeholder a start has before its Session has an id (launch).
      sessionId: saved ?? `starting-${nodeId}`,
      sdkSessionId: saved,
```

- Что делает: у закрытой Node без session в `sessionId` стоит временное `starting-<node>`, а `sdkSessionId` остаётся null.
- Почему здесь: файла нет в «Где в коде». Формат view требует непустой `sessionId`, а отметка теперь бывает без session; без этой строки п. 2 не выполнить.
- Без него: view не проходит формат channel-а, либо Continue пробует продолжить session, которой нет.
- Требование: [Готово, когда](../issues/10-session-node-без-продолжения-после-restart-а-получает-interrupted-и-очередь.md#готово-когда)
- Риски и пробелы test-ов: Continue в Project panel ищет Node по id session и эту Node не находит; он показывает ошибку, а Continue на Node работает.

## 5. Отметка и ровно одна доставка

Code: `test/contract/continuity.test.ts:362-374` · key lines: 362, 363, 371, 373

```ts
      expect(await continuity(h).run()).toEqual([{ projectId: PROJECT, nodeId: NODE, kind: 'session-node', outcome: 'interrupted', reason }])
      expect(viewOf(h)).toMatchObject({ state: 'closed', sdkSessionId: SDK, restart: { reason } })
      expect(prompts(h)).toEqual([])

      // Continue, once the Session starts again.
      h.registry.closeAll()
      h.registry.start = start
      await h.sessions.start(PROJECT, NODE)
      await vi.waitFor(() => expect(prompts(h)).toHaveLength(1), UNTIL)
      expect(prompts(h)[0]).toMatch(/^worfy restarted at/u)
      expect(h.registry.get(viewOf(h)?.sessionId ?? '').queued()).toMatchObject({ items: [{ text: 'and then the docs' }, { text: 'and the tests' }], paused: false })
      expect(notices(h)).toEqual([`worfy: not continued: ${reason}`, expect.stringMatching(/^worfy: restarted at \d{2}:\d{2}, sent "continue"$/u)])
    })
```

- Что делает: старт бросает ошибку или Session закрывается сразу; test требует chip с причиной, затем одно сообщение и очередь в прежнем порядке после Continue.
- Почему здесь: п. 1 «Готово, когда»; файл назван в «Тесты».
- Без него: потерю или двойную доставку очереди заметил бы только пользователь.
- Требование: [Готово, когда, п. 1](../issues/10-session-node-без-продолжения-после-restart-а-получает-interrupted-и-очередь.md#готово-когда)
- Риски и пробелы test-ов: сам tooltip chip-а здесь не рисуется, проверена причина в view, из которой он берётся.

## 6. Что сознательно не меняли

- Orchestrator с session, который не открылся при старте, по-прежнему только пишется в log: Ticket говорит о Session Node.
- Отметка живёт в памяти: второй restart до Continue теряет её, если другая Session того же Project-а успела записать файл. Это записанное ограничение (`shortcut:` в `continuity.ts`).

## 7. Как проверено

- `node scripts/vitest-electron.mjs test/contract/continuity.test.ts test/unit/continuity-rules.test.ts` — exit 1 до правки (7 новых test-ов), exit 0 после; с `--repeats 9` exit 0.
- Восемь mutant-ов — каждый exit 1.
- Ответ `gate fast` — в описании PR: к моменту коммита gate ещё не закончился.

## Проверить себя

### 1. Почему при снятии паузы ошибка старта пробрасывается дальше, а не ставит отметку здесь?
Ответ: её ловит `resume()`: он ставит chip через `Held.failed` и снимает запись с ожидания.
Строки: `src/main/agent/continuity.ts:799-809`

### 2. Почему Continue у Session без имени ничего не отправляет?
Ответ: продолжать нечего, разговор новый; сообщение «проверь, что уже сделал» относилось бы к turn-у, которого в нём нет. Очередь отдаётся на hold, отправку решает человек.
Строки: `src/main/agent/continuity.ts:722-741`
