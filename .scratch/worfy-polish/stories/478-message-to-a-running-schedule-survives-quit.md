# Code story — worfy-polish 478: Сообщение в Session идущего запуска Schedule переживает выход из worfy

Kind: pr · Epic: worfy-polish · Ticket: 478 · PR: - · Language: ru

## 1. Что было не так

Человек пишет в Session запуска Schedule, пока запуск идёт; сообщение ждёт конца хода в очереди. Запись живых Session-ов такую Session не берёт, запись запуска очередь не хранит, поэтому после выхода, падения или Update запуск продолжался без сообщения. Рядом были ещё три неточности: Interrupt во время передачи Session не держал очередь, заголовок «Held after Interrupt» стоял и без Interrupt, а «Quit and lose the changes» терял Canvas, которого человек в списке не видел.

- Требование: [Что происходит и что делаем](../issues/478-message-to-a-running-schedule-survives-quit.md#что-происходит-и-что-делаем)

## 2. Очередь запуска записывается отдельно от Session-ов человека

Code: `src/main/agent/live-sessions.ts:536-541` · key lines: 536, 537, 541

```ts
      const ofRun = (this.deps.scheduled ?? isRunSession)(sessionId) || (owner.kind === 'session-node' && session?.unattended === true && !isRunSessionGiven(sessionId))
      if (ofRun && track.queue.items.length === 0) continue
      if (!ofRun) this.workedAgain(held, owner)
      const unconfirmed = session?.unconfirmed?.() ?? []
      const run = owner.kind === 'orchestrator' && session?.unattended === true ? (this.runs.get(projectId) ?? null) : null
      const into = ofRun ? runs : records
```

- Что делает: Session запуска с сообщением в очереди попадает в `runs`, а не в `sessions`; без сообщения не попадает никуда.
- Почему здесь: ticket просит не заводить второго хранилища очереди. Отдельное поле в том же файле не видит `continuity.ts`, которая продолжила бы Session как обычную, и пропускает старая версия worfy.
- Без него: текст человека есть только в памяти, и выход worfy его теряет.
- Требование: [Что происходит и что делаем](../issues/478-message-to-a-running-schedule-survives-quit.md#что-происходит-и-что-делаем)
- Риски и пробелы test-ов: старая версия, записав файл сама, поле `runs` теряет; test проверяет только чтение.

## 3. Запуск продолжается вместе с сообщением

Code: `src/main/schedules/run.ts:1731-1742` · key lines: 1732, 1736, 1738

```ts
    runSessionOf((events) => {
      const started = nodes.resumeScheduled(projectId, { ...rest, launch, events })
      try {
        // In the step that sent worfy's message, whose turn runs from then on: a queue given to an idle Session would start an
        // unattended turn.
        queues?.give(projectId, rest.nodeId, started.session)
      } catch (error) {
        started.session.close()
        throw error
      }
      return started
    })
```

- Что делает: возобновляет Session запуска, где worfy сразу отправляет «continue», и в том же синхронном шаге кладёт в очередь сообщение человека. Отказала Session — она закрывается, а сообщение остаётся в файле.
- Почему здесь: в этот момент ход worfy уже занял Session, поэтому сообщение ждёт его конца, и запуск кончается так же, как без выхода.
- Без него: запуск идёт до своего конца, а сообщения в Session нет.
- Требование: [Что происходит и что делаем](../issues/478-message-to-a-running-schedule-survives-quit.md#что-происходит-и-что-делаем)
- Риски и пробелы test-ов: весь путь пройден на поддельных агентах Claude Code и Codex; настоящие не запускались.

## 4. Запуск не продолжился: сообщение ждёт у Node

Code: `src/main/schedules/run-queue.ts:53-64` · key lines: 57, 58, 61

```ts
    hold: (projectId, nodeId) => {
      try {
        const record = live.runQueue(projectId, nodeId)
        if (record === null) return
        const queue = { ...queueEntries(record.queue), paused: true }
        nodes.interrupted(projectId, nodeId, { at: now(), reason: RUN_NOT_CONTINUED, sessionId: record.vendorSessionId, run: true, delivery: { text: null, queue, before: [`worfy: not continued: ${RUN_NOT_CONTINUED}`], after: [] } })
      } catch (error) {
        // Removed from the Canvas: nobody can open the Session there. Any other failure leaves the message to the next start.
        if (error instanceof NodeGoneError) live.releaseRun(projectId, nodeId)
        log(`[schedules] the message of before the restart at ${nodeId} ${error instanceof NodeGoneError ? 'goes with its Node' : 'waits for the next start'}`, error)
      }
    },
```

- Что делает: отдаёт очередь Node удержанной: chip «Interrupted by restart», Continue открывает Session человеку. Удалённая Node забирает сообщение с собой, при другой ошибке оно ждёт следующего старта.
- Почему здесь: ticket требует, чтобы сообщение стояло в очереди этой Session удержанным; chip и Continue у Node для этого уже есть.
- Без него: запуск кончается Interrupted, а о сообщении не говорит ничто.
- Требование: [Что происходит и что делаем](../issues/478-message-to-a-running-schedule-survives-quit.md#что-происходит-и-что-делаем)
- Риски и пробелы test-ов: chip проверен по данным, которые получает окно, а не на экране.

## 5. Interrupt во время передачи держит очередь

Code: `src/main/schedules/run.ts:1771-1779` · key lines: 1772, 1777

```ts
      const queue = session.handOverQueue()
      if (session.state !== 'closed') session.adoptQueue({ ...queue, paused: true })
      const answer = (async () => started.giveBack())()
      // Refused, or an agent that hangs: the Session is unattended still, and the messages stay, held for "Send queued".
      const given = await within(answer, GIVE_BACK_WAIT_MS)
      // Held for this wait alone, they go now; an Interrupt of the person meanwhile holds them on.
      if (given && !queue.paused && queue.items.length > 0 && session.state !== 'closed' && session.queued().interrupted !== true) session.adoptQueue({ items: session.handOverQueue().items, paused: false })
      // An answer after the limit gives the Session back all the same; the queue is there already, once.
      await answer
```

- Что делает: пока агент отвечает на передачу, очередь удержана. После ответа удержание снимается, только если за это время не было Interrupt.
- Почему здесь: ticket называет `giveBack`. Признак Interrupt хранит сама очередь, и по нему же окно выбирает заголовок «Held after Interrupt» или «Held».
- Без него: человек нажал Interrupt, а его сообщение через секунду уходит само.
- Требование: [Что происходит и что делаем](../issues/478-message-to-a-running-schedule-survives-quit.md#что-происходит-и-что-делаем)
- Риски и пробелы test-ов: сообщение, написанное в эту минуту при пустой очереди, идёт в Session, которую агент ещё не подтвердил; так было и раньше.

## 6. «Да» относится к списку, который человек видел

Code: `src/main/quit-grace.ts:303-309` · key lines: 304, 306, 308

```ts
    if (lose) {
      const known = new Set(seen ?? question.canvases.map(({ projectId }) => projectId))
      this.checking = true
      const canvases = this.unsaved()
      this.checking = false
      if (canvases.some(({ projectId }) => !known.has(projectId))) return this.ofCanvases(question, canvases)
    }
```

- Что делает: перед согласием пишет все Canvas ещё раз. Не записался тот, которого не было в списке на экране, — вопрос остаётся с новым списком.
- Почему здесь: ticket просит, чтобы нажатие относилось к списку, который человек видел; окно присылает его вместе с ответом.
- Без него: Canvas, переставший записываться при открытом окне, теряет правки без вопроса.
- Требование: [Что происходит и что делаем](../issues/478-message-to-a-running-schedule-survives-quit.md#что-происходит-и-что-делаем)
- Риски и пробелы test-ов: сравниваются Project-ы, а не правки: новые правки в уже показанном Canvas вопроса не повторяют.

## 7. Что сознательно не меняли

ADR не менялись. Версия формата `live-sessions.json` прежняя, иначе старая worfy не прочитала бы и обычные Session-ы. Настоящие 2 часа без выхода worfy закрывают Session вместе с очередью, как написано в `docs/features/schedules.md`. Файлы ticket-а 474 (`session.ts`, `continuity.ts`, `queue.ts`) тронуты только ради признака Interrupt и двух вынесенных функций.

- Требование: [Что происходит и что делаем](../issues/478-message-to-a-running-schedule-survives-quit.md#что-происходит-и-что-делаем)

## 8. Как проверено

- 208 test-файлов затронутых модулей: exit 0. 11 изменённых с `--repeats 9`: exit 0.
- На прежнем коде красные 9 test-ов из 39 в `schedule-run-handover.test.ts`, 8 test-ов вопроса о Canvas и test заголовка очереди. 18 mutant-ов красные.
- `pnpm typecheck`, `pnpm lint`, `check-feature-docs`: exit 0.

- Требование: [Готово, когда](../issues/478-message-to-a-running-schedule-survives-quit.md#готово-когда)

## Проверить себя

### 1. Почему очередь запуска лежит в `runs`, а не среди обычных записей `sessions`?
Ответ: обычную запись после старта берёт `continuity.ts` и продолжает как Session человека, а здесь продолжать должен запуск. Старая версия worfy сделала бы то же.
Строки: `src/main/agent/live-sessions.ts:536-541`

### 2. Почему сообщение возвращается в очередь в том же шаге, что и «continue» от worfy, а не позже?
Ответ: в свободной Session неудержанная очередь ушла бы сразу и начала ход без хозяина. Пока идёт ход worfy, она ждёт его конца, а там запуск отдаёт Session человеку.
Строки: `src/main/schedules/run.ts:1732-1736`

### 3. Человек увидел в списке один Canvas и нажал «Quit and lose the changes», а за секунду до этого перестал записываться второй. Что будет?
Ответ: worfy запишет всё ещё раз, найдёт Canvas не из показанного списка и оставит вопрос с новым списком.
Строки: `src/main/quit-grace.ts:304-308`
