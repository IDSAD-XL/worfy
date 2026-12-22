# Code story — audit-2026-12-21 14: Сообщение, ждущее старта процесса, не пропадает при сбое resume и при выходе из worfy

Kind: pr · Epic: audit-2026-12-21 · Ticket: 14 · PR: - · Language: ru

## 1. Что было не так

Сообщение, посланное Session, процесс которой ещё поднимается, сразу видно в чате как отправленное, но лежит в
`Run.waiting`. Если resume не удавался, список обнулялся: ни у агента, ни в очереди сообщения не было. При выходе из
worfy его не было и в `live-sessions.json`, потому что туда попадали только события `queue`.

- Требование: [Что происходит](../issues/14-сообщение-в-ожидании-не-пропадает-при-сбое-resume-и-выходе.md#что-происходит)

## 2. Процесс умер до начала turn-а: сообщение возвращается на hold

Code: `src/main/agent/session.ts:1361-1381` · key lines: 1361, 1378, 1379

```ts
    const unbegun = [...run.given.splice(0), ...run.waiting.splice(0)]
    this.run = null
    // The process may still be alive: a subscriber threw on one of its events. It is closed before
    // anything here can throw, or the next message would resume its Vendor session in a second
    // live process beside it (ADR-0064). Closing a handle whose process is gone does nothing.
    try {
      run.handle?.close()
    } catch (closeError) {
      console.warn(`[agent] closing ${this.current} failed`, closeError)
    }
    this.interrupted = false
    // The process is gone, and its background tasks with it.
    this.resetTasks()
    // A message whose turn never began goes back to the queue: the process may have taken it, so worfy does not send it
    // again. A run sends its own prompts and decides itself what follows; a held one would stand in the way of the next.
    // shortcut: a person's message to an unattended Session is not told from the run's own, so it only gets the notice;
    // redo when send() names its sender.
    if (!this.unattended) this.takeBack(unbegun, true)
    else if (unbegun.length > 0) this.notice('worfy: the agent stopped before it began a turn on the last message; it was not sent again')
    // What waits in the queue goes when the user asks ("Send queued"), not into a new process by itself.
    this.queue.pause()
```

- Что делает: собирает сообщения, turn которых агент не начал, — отданные процессу и ещё ждущие его — и ставит их в начало очереди на hold.
- Почему здесь: п. 1 «Что делаем» называет `fail()`. Отданные процессу (`given`) добавлены сверх буквы Ticket-а: процесс, который умер до `init`, мог сообщение взять, а мог и не взять; повторять его worfy не вправе, терять тоже.
- Без него: сообщение видно как отправленное, но его нет нигде.
- Требование: [Что делаем, п. 1](../issues/14-сообщение-в-ожидании-не-пропадает-при-сбое-resume-и-выходе.md#что-делаем)
- Риски и пробелы test-ов: в unattended Session вместо очереди только notice: сообщение человека там неотличимо от prompt-а Run-а.

## 3. Выход: сообщение без процесса уходит в очередь до записи файла

Code: `src/main/agent/session.ts:1215-1221` · key lines: 1217, 1219, 1221

```ts
  hold(): void {
    this.holding = true
    const unsent = this.run?.waiting.splice(0) ?? []
    if (unsent.length === 0) return
    this.takeBack(unsent, false)
    // No turn runs: the process is still being started.
    this.setState('starting')
```

- Что делает: на первом шаге выхода возвращает ждущее сообщение в очередь, не на hold, и говорит, что turn-а нет.
- Почему здесь: `hold()` вызывается раньше, чем останавливается запись живых Session (`quit-grace.ts`, порядок шагов в «Где в коде»). Порядок шагов поэтому не менялся.
- Без него: процесс, поднявшийся между записью файла и остановкой, получил бы сообщение, а следующий старт отправил бы его второй раз.
- Требование: [Что делаем, п. 2](../issues/14-сообщение-в-ожидании-не-пропадает-при-сбое-resume-и-выходе.md#что-делаем)
- Риски и пробелы test-ов: не записано.

## 4. Запись живых Session

Code: `src/main/agent/live-sessions.ts:304-310` · key lines: 304, 306, 310

```ts
        state: unconfirmed.length > 0 ? 'starting' : track.state,
        queue: {
          items: [...unconfirmed, ...track.queue.items.map((item) => item.text)].map((text) => {
            const lines = attachmentLines(text)
            return { text: lines.typed, files: lines.files, images: lines.images }
          }),
          held: track.queue.paused || unconfirmed.length > 0,
```

- Что делает: ставит неподтверждённые сообщения первыми в `queue.items`, а очередь при них — на hold.
- Почему здесь: п. 2 «Что делаем» просит писать `run.waiting` в `queue.items`. Файл может быть старше процесса, который сообщение уже получил, поэтому после падения worfy решает человек.
- Без него: сообщение пропадает при падении, а запись `busy` велела бы продолжать turn, которого не было.
- Требование: [Что делаем, п. 2](../issues/14-сообщение-в-ожидании-не-пропадает-при-сбое-resume-и-выходе.md#что-делаем)
- Риски и пробелы test-ов: собственное сообщение worfy «worfy restarted…» подчиняется тому же правилу: после второго restart-а подряд оно ждёт на hold.

## 5. Session приняла старт, но не доставку

Code: `src/main/agent/continuity.ts:254-265` · key lines: 257, 258, 261

```ts
  const { text, queue } = delivery
  for (const line of delivery.before) tell(line)
  try {
    if (text !== null) session.send(text)
    if (queue.items.length > 0) session.adoptQueue({ items: queue.items, paused: queue.paused })
  } catch (error) {
    const reason = messageOf(error)
    return { reason, rest: queueAlone(delivery, [`worfy: not given after the restart: ${reason}`]) }
  }
  for (const line of delivery.after) tell(line)
  if (queue.lostImages > 0) tell(`worfy: ${queue.lostImages} image${queue.lostImages === 1 ? '' : 's'} of the queue did not survive the restart`)
  return null
```

- Что делает: отдаёт сообщение и очередь; при отказе возвращает остаток — очередь на hold, без сообщения.
- Почему здесь: файла нет в «Где в коде»; его разрешил brief по заметкам Ticket-а 10, story которого называет этот пробел.
- Без него: очередь пропадает, когда Session закрылась между стартом и доставкой.
- Требование: [Что происходит](../issues/14-сообщение-в-ожидании-не-пропадает-при-сбое-resume-и-выходе.md#что-происходит)
- Риски и пробелы test-ов: сообщение worfy после отказа не повторяется, даже если Session его не взяла.

## 6. Поздняя отметка не отдаётся дважды

Code: `src/main/agent/node-sessions.ts:407-414` · key lines: 407, 411

```ts
    if (this.settled.has(nodeId)) return
    if (this.runs.has(nodeId)) {
      // A mark still there goes to the Session that is starting (start()).
      if (this.marks.has(nodeId) || mark.delivery.queue.items.length === 0) return
      this.marks.set(nodeId, { ...mark, delivery: queueAlone(mark.delivery, mark.delivery.before) })
      this.deliverMark(nodeId)
      return
    }
```

- Что делает: Node, которую человек запустил раньше решения, получает очередь на hold; Node, уже получившая отметку, не получает ничего.
- Почему здесь: файла нет в «Где в коде»; разрешён brief-ом. Прежний код в этом случае молча выходил.
- Без него: очередь записи пропадает либо, при повторной отметке, приходит второй раз.
- Требование: [Что происходит](../issues/14-сообщение-в-ожидании-не-пропадает-при-сбое-resume-и-выходе.md#что-происходит)
- Риски и пробелы test-ов: отметка живёт в памяти, это записанное ограничение (`shortcut:` в `continuity.ts`).

## 7. Orchestrator не продолжен, очередь остаётся

Code: `src/main/agent/continuity.ts:818-821` · key lines: 819, 820, 821

```ts
        // No message goes to an Orchestrator, but its queue is not lost: back now, held, or at the next occasion.
        const back = waitingOf(record)
        if (back !== null && this.paused(project.id)) this.keepQueue(back)
        else if (back !== null) await this.giveBack(back)
```

- Что делает: Orchestrator, которого правила не продолжают (больше часа, предел, call без результата), получает свою очередь на hold; на паузе она ждёт снятия.
- Почему здесь: файла нет в «Где в коде»; разрешён brief-ом. С п. 2 Ticket-а сюда попадают и сообщения, ждавшие процесса.
- Без него: очередь такой записи пропадает, об этом говорит только log.
- Требование: [Что происходит](../issues/14-сообщение-в-ожидании-не-пропадает-при-сбое-resume-и-выходе.md#что-происходит)
- Риски и пробелы test-ов: пока session ведёт другая программа или Orchestrator не открылся, очередь видна только в log-е.

## 8. Как это проверяет test

Code: `test/unit/quit-grace.test.ts:458-468` · key lines: 464, 467, 468

```ts
  it('worfy quits while a message waits for the process: the record has it first in the queue, not held; the process that comes up meanwhile does not get it', async () => {
    const h = resumed()
    expect(h.session.send('fix the test')).toBe('sent')
    expect(h.session.send('then push')).toBe('queued')
    const steps = h.quit()
    // The process is up before the halt: what the record keeps must not go into it.
    h.up()
    await flush()
    await steps.halt()
    expect(h.agent.sent).toEqual([])
    expect(await h.record()).toMatchObject({ vendorSessionId: SDK, state: 'starting', queue: { items: items('fix the test', 'then push'), held: false } })
```

- Что делает: поднимает процесс уже после начала выхода и требует, чтобы он ничего не получил, а запись держала оба сообщения по порядку.
- Почему здесь: п. 2 «Готово, когда»; файл назван в «Тесты».
- Без него: двойную отправку после restart-а заметил бы только пользователь.
- Требование: [Готово, когда, п. 2](../issues/14-сообщение-в-ожидании-не-пропадает-при-сбое-resume-и-выходе.md#готово-когда)
- Риски и пробелы test-ов: настоящий Claude Code здесь не запускается.

## 9. Что сознательно не меняли

- Формат `live-sessions.json` и событие `queue`: файл прежней версии читается, окна и Linked machine получают то же.
- `src/main/quit-grace.ts`: порядок шагов прежний.
- `src/main/autopilot/run.ts`: prompt Wave-а убирает из очереди он, но файл принадлежит другим Ticket-ам.

## 10. Как проверено

- `node scripts/vitest-electron.mjs test/contract/agent-session.test.ts test/unit/quit-grace.test.ts test/unit/agent-queue.test.ts test/contract/continuity.test.ts test/unit/continuity-rules.test.ts` — exit 1 до правки (13 новых test-ов), exit 0 после.
- `gate fast` не запускался: полный прогон — CI.

## Проверить себя

### 1. Почему сообщение, отданное процессу, после его смерти не отправляется само?
Ответ: без `init` нельзя узнать, взял ли его агент; второй раз оно могло бы повторить действие. Поэтому hold, и отправляет человек.
Строки: `src/main/agent/session.ts:1361-1381`

### 2. Почему при выходе очередь не на hold, а при падении — на hold?
Ответ: при выходе `hold()` забрал сообщение раньше, чем его получил процесс, это известно точно. При падении файл мог отстать от процесса.
Строки: `src/main/agent/live-sessions.ts:304-310`

### 3. Почему Node со второй отметкой не получает очередь ещё раз?
Ответ: первая отметка уже отдана или сознательно отброшена, повтор дал бы те же сообщения дважды.
Строки: `src/main/agent/node-sessions.ts:407-414`
