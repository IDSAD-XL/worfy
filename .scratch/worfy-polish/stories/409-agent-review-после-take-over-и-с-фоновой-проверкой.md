# Code story — worfy-polish 409: После Take over с Agent review можно говорить, а review с фоновой проверкой не считается законченным

Kind: pr · Epic: worfy-polish · Ticket: 409 · PR: - · Language: ru

## 1. Что было не так

После Stop или Take over Session навсегда переставала принимать сообщения. А review считался законченным в конце хода, хотя Subagent
ещё проверял в фоне: новые комментарии в открытом окне не появлялись.

- Требование: [Что происходит](../issues/409-agent-review-после-take-over-и-с-фоновой-проверкой.md#что-происходит)

## 2. Остановить работу, а не Session

Code: `src/main/agent/session.ts:720-743` · key lines: 723, 734, 741

```ts
  private async stopNow(timeoutMs: number): Promise<void> {
    if (this.closing || this.halted) return
    this.takeBack(this.run?.waiting.splice(0) ?? [], true)
    this.queue.pause()
    this.permissions.cancelAll()
    const run = this.run
    if (!run?.handle) {
      // No turn runs: the process is still being started, and what waited for it is back in the queue.
      if (inTurn(this.stateValue)) this.setState('starting')
      return
    }
    if (inTurn(this.stateValue)) {
      this.stopping = true
      try {
        await this.interruptTurn(run.handle, timeoutMs)
      } finally {
        this.stopping = false
      }
    }
    // Closed, or its process replaced meanwhile. After a halt (worfy quits) neither line below does anything.
    if (this.run !== run) return
    if (inTurn(this.stateValue) || run.hadTasks) await this.restartProcess({ atOnce: true })
    else if (this.stateValue === 'idle') this.next()
  }
```

- Что делает: держит очередь, отказывает открытым запросам, прерывает ход. Если после этого ход всё ещё идёт или у процесса была фоновая задача, меняет процесс агента, разговор остаётся. `stopWork()` отдаёт одну и ту же остановку на повторный Stop.
- Почему здесь: ticket называет `session.ts` и требует не менять `halt()` для Autopilot, поэтому это отдельный метод рядом, без флага `halted`.
- Без него: `halt()` ставит `halted`, который нигде не снимается, и сообщение человека остаётся в очереди навсегда.
- Требование: [Что делаем](../issues/409-agent-review-после-take-over-и-с-фоновой-проверкой.md#что-делаем)
- Риски и пробелы test-ов: проверено на fake agent, не на Claude Code; новый процесс ждёт выхода старого, поэтому Stop после фоновых задач может занять несколько секунд, даже если уведомление задачи агент уже получил.

## 3. Замена процесса сразу

Code: `src/main/agent/session.ts:1134-1148` · key lines: 1134, 1138

```ts
  private async restartProcess({ atOnce = false } = {}): Promise<boolean> {
    const run = this.run
    const handle = run?.handle ?? null
    if (run === null || handle === null) throw new Error("The Session's agent is not running")
    if (!atOnce && this.liveTaskList.length > 0) return false
    if (!atOnce && inTurn(this.stateValue)) {
      this.queue.pause()
      this.permissions.cancelAll()
      await this.interruptTurn(handle, HALT_TURN_MS)
    }
    // Closed (close() clears the run), halted or restarted by another Restart while the turn was
    // ending: a new process here would be a second one on the same conversation (ADR-0064).
    if (this.halted || this.run !== run) return true
    if (!atOnce && this.liveTaskList.length > 0) return false
    this.returnUnbegun(run)
```

- Что делает: с `atOnce` прежний Restart не ждёт конца хода и не отказывает из-за живых фоновых задач.
- Почему здесь: порядок «закрыть старый процесс, дождаться выхода, продолжить разговор» уже есть в этом методе.
- Без него: Restart отказал бы при живой задаче, и её конец сам начал бы новый ход агента после Stop.
- Требование: [Что делаем](../issues/409-agent-review-после-take-over-и-с-фоновой-проверкой.md#что-делаем)
- Риски и пробелы test-ов: остальные вызовы идут без `atOnce`, их прежние test-ы не менялись.

## 4. Review идёт, пока жива фоновая задача

Code: `src/main/github/pr-review-agent.ts:406-421` · key lines: 411, 417, 419

```ts
    let state: SessionState | null = null
    let tasks = 0
    try {
      const session = this.session(entry.sessionId)
      state = session.state
      tasks = session.backgroundTasks().length
    } catch {
      // Gone: its Node closed.
    }
    if (state !== null && IN_TURN.has(state)) {
      entry.turned = true
      entry.tasksAt = null
    }
    if (tasks > 0) entry.tasksAt = Date.now()
    // A scheduled run writes several drafts in its turns: closeRun says when they are over.
    const over = entry.run !== null ? null : state === null || state === 'closed' || state === 'error' ? 'stopped' : state === 'idle' && this.workOver(entry) ? 'done' : null
```

- Что делает: помнит, когда у Session в последний раз видели живую задачу. `done` ставится, когда задач нет и ход после последней из них прошёл или не пришёл за `TASKS_GRACE_MS`.
- Почему здесь: ticket называет это место, которое не смотрело на `backgroundTasks()`.
- Без него: review кончался бы вместе с первым ходом, пока Subagent ещё пишет.
- Требование: [Что делаем](../issues/409-agent-review-после-take-over-и-с-фоновой-проверкой.md#что-делаем)
- Риски и пробелы test-ов: задача, за которой хода не было, держит review ещё 2 минуты; в test-е это время укорочено.

## 5. Что сознательно не меняли

`halt()`, Autopilot и их test-ы. Черновики run-ов по расписанию: их конец по-прежнему решает сам run. Команда `done` самого агента кончает review сразу.

- Требование: [Готово, когда](../issues/409-agent-review-после-take-over-и-с-фоновой-проверкой.md#готово-когда)

## 6. Как проверено

Test-ы Agent review и `Session.stopWork` красные без исправления, зелёные с ним и с `--repeats 9`; 165 файлов test-ов Session, Autopilot,
Schedules и PR review, `pnpm typecheck`, `pnpm lint` — exit 0. Каждый mutant нового кода красный. После review добавлены test-ы на задачу, которая кончилась до Stop, и на два Stop подряд.

- Требование: [Готово, когда](../issues/409-agent-review-после-take-over-и-с-фоновой-проверкой.md#готово-когда)

## Проверить себя

### 1. Почему прервать ход мало, даже если фоновая задача уже кончилась?
Ответ: Уведомление задачи ждёт в очереди самого Claude Code, переживает прерывание и начинает новый ход; поэтому процесс закрывается, а разговор продолжает новый.
Строки: `src/main/agent/session.ts:741`

### 2. Почему review не кончается сразу, когда фоновых задач больше нет?
Ответ: Конец задачи начинает ещё один ход, в котором агент пишет найденное; его ждут не дольше `TASKS_GRACE_MS`.
Строки: `src/main/github/pr-review-agent.ts:392`
