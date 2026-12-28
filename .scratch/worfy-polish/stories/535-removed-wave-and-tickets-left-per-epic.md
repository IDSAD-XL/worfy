# Code story — worfy-polish 535: Autopilot не зависает без своей Wave и помнит остановленные Tickets каждого Epic

Kind: pr · Epic: worfy-polish · Ticket: 535 · PR: - · Language: ru

## 1. Что было не так

Человек убирал «Run wave» из очереди, и run ждал её хода без конца. Run другого Epic стирал Tickets и пометки, которые оставил предыдущий. Ошибка API в разговоре человека заменяла ожидание Start window на короткий retry. Cancel во время проверок старта всё равно прерывал ход человека.

- Требование: [Что делаем](../issues/535-removed-wave-and-tickets-left-per-epic.md#что-делаем)

## 2. Своё сообщение ушло из очереди

Code: `src/main/autopilot/run.ts:4825-4836` · key lines: 4834

```ts
  private queueChanged(run: Run, items: QueueSnapshot['items']): void {
    const id = run.journal?.run
    const now = items.filter((item) => item.run !== undefined && item.run === id).map((item) => ({ id: item.id, text: item.text }))
    const left = run.waiting.filter((each) => !now.some((item) => item.id === each.id))
    run.waiting = now
    if (left.length === 0) return
    const session = run.session
    const turns = run.turns
    queueMicrotask(() => {
      if (run.turns === turns) void run.enqueue(() => this.messageRemoved(run, session, left.map((each) => each.text)))
    })
  }
```

- Что делает: сравнивает свои сообщения в очереди с прошлым событием `queue`. Если сообщение ушло, а новый ход в том же вызове не начался, его убрал человек.
- Почему здесь: ticket называет `src/main/autopilot/run.ts` и требует конца, когда сообщения нет ни в очереди, ни в ходе. Session шлёт `queue` и `prompt` одним синхронным вызовом, поэтому хватает одного microtask.
- Без него: run оставался бы «running», а компьютер не засыпал бы.
- Требование: [Что делаем](../issues/535-removed-wave-and-tickets-left-per-epic.md#что-делаем)
- Риски и пробелы test-ов: сообщение узнаётся по id run-а. Test с настоящим Session есть для продолжения после Limits; «Run wave» проверена на stand-in с тем же порядком событий.

## 3. Чем заканчивается run без своего сообщения

Code: `src/main/autopilot/run.ts:4846-4862` · key lines: 4850, 4855

```ts
  private async messageRemoved(run: Run, session: RunSession | null, texts: readonly string[]): Promise<void> {
    if (run.cycle.phase === 'stopped' || run.cycle.suspended === true || session === null || run.session !== session) return
    // The end of the Session ends the run, by its own event.
    if (session.state === 'closed' || session.state === 'error') return
    if (texts.every((text) => text === STOP_TEXT)) return
    if (run.gateQueue !== null) return this.endGateQueue(run, null)
    if (run.waveTurn !== null && !run.cycle.stopping && this.liveTasks(run).length === 0) {
      // A claim the Wave made and no watch has seen yet is the run's (claims.ts).
      for (const fields of statusChanges(run, await this.freshTickets(run))) await this.write(run, fields)
      run.queued = claimedOf(run, run.cycle.tickets)
      run.claims.leave(run.queued)
    }
    run.message = REMOVED_MESSAGE
    // As a Stop from here on: a crash before the end does not start the run again.
    run.requestStop()
    await this.feed(run, { type: 'stop', reason: 'user-stop' })
  }
```

- Что делает: останавливает run как Stop и говорит почему. Tickets в работе достаются следующему run-у, если над ними никто не работает.
- Почему здесь: ticket требует понятной причины и того же для продолжений. Отдельной причины в журнале нет: сообщение убрал человек, и это его остановка.
- Без него: после убранного продолжения Tickets Wave остались бы в работе без хозяина.
- Требование: [Что делаем](../issues/535-removed-wave-and-tickets-left-per-epic.md#что-делаем)
- Риски и пробелы test-ов: с живой фоновой задачей Tickets следующему run-у не передаются, она может над ними работать. Убранное сообщение очереди gate отдельным test-ом не проверено.

## 4. Остаток отдельно для каждого Epic

Code: `src/shared/autopilot/checkpoint.ts:489-495` · key lines: 492

```ts
    others: [...new Set([...parts.keys(), ...[...marks.values()].map((mark) => mark.epic)])].flatMap((name) => {
      if (name === epic) return []
      const part = partOf(name)
      const leftThere = [...(begun.has(name) ? [] : part.left()), ...giveBackOn(name)]
      const other = leftOver(name, leftThere, marksOn(name), part)
      return other.resumable.length === 0 && other.marks === undefined ? [] : [other]
    }),
```

- Что делает: для каждого Epic, на котором run не стоит, собирает Tickets и пометки, которые там остались. Epic, который run уже начал, отдаёт только то, что человек вернул через «Checked, include».
- Почему здесь: ticket называет `src/shared/autopilot/checkpoint.ts` и требует, чтобы run B не стирал остаток A.
- Без него: следующий run любого Epic читал бы только остаток последнего run-а.
- Требование: [Что делаем](../issues/535-removed-wave-and-tickets-left-per-epic.md#что-делаем)
- Риски и пробелы test-ов: остаток берётся из 30 последних журналов; более старый пропадает. Test-а на этот предел нет.

## 5. Чей Ticket, пока работает другой Epic

Code: `src/main/autopilot/run.ts:1006-1018` · key lines: 1013, 1015

```ts
function readLeft(left: LeftOver, tickets: WorkflowModel['tickets']): { left: LeftOver; lines: JournalEventFields[] } {
  const lines: JournalEventFields[] = []
  const claims = [...(left.claims ?? [])]
  const gone = new Set<string>()
  for (const num of new Set(claimUnknown([...left.resumable, ...(left.marks ?? []).map((mark) => mark.ticket)].map(Number), left.claims))) {
    const status = statusIn(tickets, left.epic, num)
    if (status === null || status.unread || status.read.state === null) continue
    lines.push(...statusLine(num, status.read, false))
    if (status.read.state === 'claimed') claims.push({ ticket: ticketNumber(num), claim: statusKey(status.read) })
    else gone.add(ticketNumber(num))
  }
  return { left: { ...left, resumable: left.resumable.filter((ticket) => !gone.has(ticket)), ...(claims.length === 0 ? {} : { claims }) }, lines }
}
```

- Что делает: при старте run-а B читает Tickets, оставшиеся на A, и записывает claim тех, чей claim не знает ни один журнал. Ticket, который уже не в работе, из остатка уходит.
- Почему здесь: по правилу Ticket-а 511 первый прочитанный claim считается claim-ом run-а. Без записи на старте B таким стал бы claim, который человек сделал во время B.
- Без него: следующий run A забрал бы Ticket, над которым уже работает человек.
- Требование: [Что делаем](../issues/535-removed-wave-and-tickets-left-per-epic.md#что-делаем)
- Риски и пробелы test-ов: claim, сделанный между Force stop и стартом B, по-прежнему считается claim-ом run-а, как решил 511.

## 6. Кнопка Autopilot на первом Epic

Code: `src/renderer/canvas/actions/AutopilotAction.tsx:699-700` · key lines: 699

```tsx
  const left = mine ? state?.resumable : state?.left?.find((each) => each.epic === epic.epic)?.tickets
  const wave = useRunWaveState(projectId, epic.epic, tickets, true, running ? [] : (left ?? []))
```

- Что делает: берёт остаток своего Epic из нового поля `left`, когда последним работал другой Epic или worfy перезапускался.
- Почему здесь: ticket называет эту строку и требует активной кнопки, когда есть что продолжить.
- Без него: кнопка говорила бы «No ready wave», и забрать Tickets из окна было бы нельзя.
- Требование: [Что делаем](../issues/535-removed-wave-and-tickets-left-per-epic.md#что-делаем)
- Риски и пробелы test-ов: состояние с Linked machine прежней сборки поля не имеет, там кнопка ведёт себя как раньше.

## 7. Ошибка API между двумя Waves

Code: `src/main/autopilot/run.ts:4505-4507` · key lines: 4507

```ts
    // Between two Waves a turn is a person's, as for a refusal by the Limits (limitsHit): there is nothing of the run to try again,
    // and its wait for the Start window or the budget goes on (worfy-polish ticket 535).
    if (retry === null || run.cycle.phase === 'sending') return { waits: false, message }
```

- Что делает: не повторяет ход, который закончился, пока run ждёт между Waves.
- Почему здесь: ticket требует смотреть на фазу, как это делает `limitsHit`.
- Без него: run менял бы ожидание Start window на минутный retry и писал бы в разговор человека.
- Требование: [Что делаем](../issues/535-removed-wave-and-tickets-left-per-epic.md#что-делаем)
- Риски и пробелы test-ов: проверено ожидание Start window; ожидание бюджета идёт по той же фазе и отдельно не проверено.

## 8. Cancel во время проверок старта

Code: `src/main/autopilot/run.ts:2030-2034` · key lines: 2031

```ts
    // Cancel, or a Force stop, while the checks ran: the Orchestrator is left alone, whatever they say (worfy-polish ticket 535).
    if (run.stopRequested || run.forceRequested) {
      await this.feed(run, { type: 'stop', reason: 'start-cancelled' })
      return
    }
```

- Что делает: после проверок смотрит, не отменил ли человек старт, и только потом берёт Orchestrator.
- Почему здесь: ticket называет `src/main/autopilot/run.ts` и требует `start-cancelled` без прерванного хода.
- Без него: Start now прерывал бы ход человека уже после Cancel.
- Требование: [Что делаем](../issues/535-removed-wave-and-tickets-left-per-epic.md#что-делаем)
- Риски и пробелы test-ов: проверены оба пути старта, с ответом проверок и с их отказом. Force stop в этот момент отдельно не проверен.

## 9. Очередь, которую держит сам Session

Code: `src/main/autopilot/run.ts:4801-4803` · key lines: 4803

```ts
      const queue = run.session.queued()
      if (!queue.paused || !queue.items.some((item) => item.text === prompt)) return null
      return queue.interrupted === true ? 'interrupted' : 'held'
```

- Что делает: отличает очередь после Interrupt от очереди, которую Session остановил сам, например когда настройки Masking не читаются.
- Почему здесь: ticket просит проверить это подозрение; оно подтвердилось.
- Без него: run заканчивался бы с `interrupted`, хотя человек ничего не прерывал.
- Требование: [Что делаем](../issues/535-removed-wave-and-tickets-left-per-epic.md#что-делаем)
- Риски и пробелы test-ов: проверено на stand-in, не с настоящими настройками Masking.

## 10. Что сознательно не меняли

«Start again…» по-прежнему открывает весь Epic: так написано в страницах документации. `session-closed` не называет Tickets следующему run-у: это записано в дополнении к ADR-0050 от 2026-11-06. Правило, чей Ticket, осталось тем, что принял Ticket 511.

## 11. Как проверено

- `node scripts/vitest-electron.mjs test/unit/autopilot test/unit/canvas-actions test/unit/start- test/unit/flight-recorder …` — exit 0, 1656 test-ов.
- `node scripts/vitest-electron.mjs test/contract/autopilot …` — все test-ы Autopilot зелёные.
- `pnpm lint` — exit 0; проверка типов четырёх проектов — exit 0.
- 11 mutant-ов, все красные. gate fast, e2e, Windows, Linked machine и Codex не запускались.

## Проверить себя

### 1. «Run wave» ушла агенту, а не была убрана. Почему run не останавливается?
Ответ: Session шлёт `queue` и `prompt` в одном вызове. К microtask-у счётчик ходов уже вырос, и сообщение не считается убранным.
Строки: `src/main/autopilot/run.ts:4832-4835`

### 2. После Force stop на Epic A работал run B, и в это время человек взял Ticket 01 из A. Возьмёт ли его следующий run A?
Ответ: Нет. Старт B записал прежний claim, поэтому новый claim — чужой.
Строки: `src/main/autopilot/run.ts:1010-1016`

### 3. Человек убрал из очереди текст Stop-а. Что изменится?
Ответ: Ничего. Run уже останавливается и закончится с текущим ходом.
Строки: `src/main/autopilot/run.ts:4850`
