# Code story — worfy-polish 443: Session: сообщение не теряется при Restart, Start now и Force stop, а Interrupt действует и во время старта

Kind: pr · Epic: worfy-polish · Ticket: 443 · PR: - · Language: ru

## 1. Что было не так

Interrupt во время старта процесса ничего не делал, и агент потом выполнял текст. Сообщение, посланное во время Restart,
уходило в процесс, который вот-вот закроют, и возвращалось held. Сообщение, на которое процесс не успел начать ход, пропадало при
Start now и Force stop.

- Требование: [Что происходит и что делаем](../issues/443-session-message-between-processes.md#что-происходит-и-что-делаем)

## 2. Interrupt, когда процесса ещё нет

Code: `src/main/agent/session.ts:698-704` · key lines: 699, 702

```ts
  async interrupt(): Promise<boolean> {
    if (!this.interruptible) return false
    const handle = this.run?.handle
    if (!handle) {
      this.interruptStart()
      return true
    }
```

- Что делает: если ход идёт, а процесса ещё нет, забирает сообщение обратно в очередь, держит её и отвечает true. False значит, что хода нет.
- Почему здесь: ticket называет это место и просит сделать то же, что `stopNow()`.
- Без него: Interrupt отвечал false, а текст выполнялся, как только процесс вставал.
- Требование: [Что происходит и что делаем](../issues/443-session-message-between-processes.md#что-происходит-и-что-делаем)
- Риски и пробелы test-ов: у настоящего Claude Code `handle` есть раньше, чем процесс готов; Interrupt в эти секунды идёт прежним путём и здесь не проверен.

## 3. Конец хода выдаёт сама worfy

Code: `src/main/agent/session.ts:721-735` · key lines: 727, 732, 734

```ts
    this.emit({
      type: 'result',
      subtype: 'interrupted',
      isError: true,
      error: 'The turn was interrupted before the agent started.',
      text: null,
      costUsd: 0,
      durationMs: 0,
      numTurns: 0,
      usage: { inputTokens: 0, outputTokens: 0, cacheCreationInputTokens: 0, cacheReadInputTokens: 0 },
      terminalReason: 'interrupted',
      interrupted: true,
    })
    this.setState('starting')
  }
```

- Что делает: сообщает о прерванном ходе всем, кто за ним следит, и возвращает состояние `starting`.
- Почему здесь: состояние названо в ticket-е. `result` в ticket-е не назван: он нужен, потому что конца хода ждёт и run Schedule-а, а агента, который выдал бы `result`, ещё нет.
- Без него: run Schedule-а, прерванный во время старта, ждал бы конца хода, которого не будет.
- Требование: [Что происходит и что делаем](../issues/443-session-message-between-processes.md#что-происходит-и-что-делаем)
- Риски и пробелы test-ов: `stopNow()` на том же месте `result` не выдаёт, это не менялось.

## 4. Нулевая стоимость не сбивает счёт

Code: `src/main/agent/orchestrator.ts:162-164` · key lines: 164

```ts
  result(costUsd: number): number {
    // One that told no cost (a turn interrupted before its agent started) keeps the last total, or the next one counts whole.
    if (costUsd === 0 && this.totalValue > 0) return this.totalValue
```

- Что делает: на `result` без стоимости оставляет прежний итог.
- Почему здесь: счётчик получает итог всей беседы, а не цену хода; `result` из прошлого шага называет ноль.
- Без него: следующий настоящий `result` добавил бы всю сумму беседы второй раз.
- Требование: [Где в коде](../issues/443-session-message-between-processes.md#где-в-коде)
- Риски и пробелы test-ов: проверен сам счётчик, без Orchestrator-а вокруг.

## 5. Пока Restart ждёт, очередь стоит

Code: `src/main/agent/session.ts:1209-1225` · key lines: 1212, 1216, 1223

```ts
    if (!atOnce && inTurn(this.stateValue)) {
      this.queue.pause()
      this.permissions.cancelAll()
      this.stopping += 1
      try {
        await this.interruptTurn(handle, HALT_TURN_MS)
      } finally {
        this.stopping -= 1
      }
    }
    // Closed (close() clears the run), halted or restarted by another Restart while the turn was
    // ending: a new process here would be a second one on the same conversation (ADR-0064).
    if (this.halted || this.run !== run) return true
    if (!atOnce && this.liveTaskList.length > 0) {
      if (this.stateValue === 'idle') this.next()
      return false
    }
```

- Что делает: пока прерванный ход кончается, ничего из очереди не уходит. Если процесс остаётся из-за фоновой задачи, очередь идёт дальше в нём.
- Почему здесь: ticket просит держать в `restartProcess` тот же признак, что в `stopNow`. Признак стал счётчиком: Restart и остановка работы могут ждать одновременно.
- Без него: сообщение уходило старому процессу за миг до закрытия.
- Требование: [Что происходит и что делаем](../issues/443-session-message-between-processes.md#что-происходит-и-что-делаем)
- Риски и пробелы test-ов: ход, который не кончается за отведённое Restart-у время, с посланным сообщением отдельно не проверен.

## 6. Что остановленная Session отдаёт следующей

Code: `src/main/agent/session.ts:662-670` · key lines: 664, 669

```ts
  handOverQueue(): { items: QueueEntry[]; paused: boolean } {
    if (this.closing) return { items: [], paused: false }
    const unbegun = this.halted ? (this.run?.given.splice(0) ?? []).filter((message) => message.own !== true) : []
    // Taken only while the run has no handle: consume() hands them to the process once it has one.
    const sent = this.run?.waiting.splice(0) ?? []
    const queued = this.queue.takeAll()
    const items = [...[...unbegun, ...sent].map((message) => ({ id: randomUUID(), ...message })), ...queued.items].filter((message) => message.run === undefined)
    return { items, paused: queued.paused || unbegun.length > 0 }
  }
```

- Что делает: добавляет сообщения человека, которые процесс взял, но хода на них не начал, первыми и held. Сообщения самой worfy не добавляет.
- Почему здесь: ticket называет `handOverQueue()`. Не `halt()`: пока Session останавливают, ход ещё может начаться, и тогда сообщение уже в беседе.
- Без него: сообщение пропадало, хотя в chat стояло как отправленное.
- Требование: [Что происходит и что делаем](../issues/443-session-message-between-processes.md#что-происходит-и-что-делаем)
- Риски и пробелы test-ов: взял ли процесс сообщение в беседу, не начав хода, worfy не знает, поэтому снова его посылает только человек.

## 7. Нажатие, которое ничего не прервало

Code: `src/renderer/session/interrupt.ts:8-12` · key lines: 11

```ts
export async function interruptTurn(sessionId: string): Promise<string | null> {
  const result = await invoke('agent.interrupt', { sessionId })
  if (!result.ok) return `Interrupt did not go through: ${readableReason(failureReason('agent.interrupt', result.error))}`
  return result.value.interrupted ? null : NOTHING_TO_INTERRUPT
}
```

- Что делает: отвечает, почему ничего не прервано; Session и Node показывают эту строку.
- Почему здесь: ticket просит, чтобы человек это видел. Ответ main-а раньше никто не читал.
- Без него: кнопка молчала бы.
- Требование: [Что происходит и что делаем](../issues/443-session-message-between-processes.md#что-происходит-и-что-делаем)
- Риски и пробелы test-ов: проверено в jsdom, не в окне приложения.

## 8. Второе прерванное сообщение встаёт за первым

Code: `src/main/agent/queue.ts:111-117` · key lines: 113, 114

```ts
  adopt(taken: { items: readonly QueueEntry[]; paused: boolean }, after: ReadonlySet<string> = new Set()): void {
    if (taken.items.length === 0) return
    const at = this.items.findLastIndex((item) => after.has(item.id)) + 1
    this.items = [...this.items.slice(0, at), ...taken.items, ...this.items.slice(at)]
    this.held = this.held || taken.paused
    this.changed()
  }
```

- Что делает: ставит вернувшееся сообщение за теми, что держались в очереди, когда его посылали, и перед теми, что пришли позже.
- Почему здесь: нашёл review; очередь одна знает, что в ней стоит. Какие сообщения были раньше, Session запоминает при отправке.
- Без него: два Interrupt-а за один старт отдавали сообщения в обратном порядке.
- Требование: [Что происходит и что делаем](../issues/443-session-message-between-processes.md#что-происходит-и-что-делаем)
- Риски и пробелы test-ов: правило действует, пока сообщение ждёт процесса. При Restart и после сбоя процесса сообщение без хода по-прежнему встаёт первым.

## 9. Что сознательно не меняли

- Очередь, что лежала до Restart, по-прежнему держится до «Send queued».
- Сообщение самой worfy (Wave, continue), отданное процессу, не возвращается.
- Session, которую run Schedule-а отдаёт человеку живой, отданное процессу не возвращает: процесс может начать этот ход сам.

## 10. Как проверено

- Test-ы на оба Vendor-а красные на прежнем коде и зелёные на новом; что получил агент, читается у fake agent-а, процесс за процессом.
- Соседние test-файлы Session, очереди, Orchestrator-а и Autopilot-а, `pnpm typecheck`, `eslint`: exit 0. Mutant-ы новых правил красные.
- e2e, окно приложения, настоящие Claude Code и Codex и Windows не проверялись. gate fast не запускался: полный run делает CI.

## Проверить себя

### 1. Почему сообщения, отданные процессу, возвращает только остановленная Session?
Ответ: у остановленной процесс сейчас закроют. У живой он может начать ход сам, и сообщение ушло бы дважды.
Строки: `src/main/agent/session.ts:662-670`

### 2. Restart остался без нового процесса: живёт фоновая задача. Что с сообщением, посланным во время ожидания?
Ответ: очередь идёт дальше, и его получает тот же процесс. Без вызова `next()` оно стояло бы в очереди, хотя её никто не держит.
Строки: `src/main/agent/session.ts:1209-1225`

### 3. Зачем worfy сама выдаёт `result`, если агент не запускался?
Ответ: конца хода ждут другие, например run Schedule-а. Одной смены состояния им мало.
Строки: `src/main/agent/session.ts:721-735`
