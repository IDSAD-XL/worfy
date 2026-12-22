# Code story — audit-2026-12-21 14: Сообщение, ждущее старта процесса, не пропадает при сбое resume и при выходе из worfy

Kind: pr · Epic: audit-2026-12-21 · Ticket: 14 · PR: - · Language: ru

## 1. Что было не так

Сообщение, посланное Session, процесс которой ещё поднимается, сразу видно в чате как отправленное, но лежит в
`Run.waiting`. Если resume не удавался, список обнулялся: ни у агента, ни в очереди сообщения не было. При выходе из
worfy его не было и в `live-sessions.json`, потому что туда попадали только события `queue`.

- Требование: [Что происходит](../issues/14-сообщение-в-ожидании-не-пропадает-при-сбое-resume-и-выходе.md#что-происходит)

## 2. Процесс умер до начала turn-а: сообщение возвращается на hold

Code: `src/main/agent/session.ts:1140-1144` · key lines: 1141, 1142, 1143, 1144

```ts
  private returnUnbegun(run: Run): void {
    const unbegun = [...run.given.splice(0), ...run.waiting.splice(0)]
    const persons = this.unattended ? [] : unbegun.filter((message) => message.own !== true)
    this.takeBack(persons, true)
    if (persons.length < unbegun.length) this.notice('worfy: the agent stopped before it began a turn on the last message; it was not sent again')
```

- Что делает: собирает сообщения, turn которых агент не начал, — отданные процессу и ещё ждущие его. Сообщения человека ставит в начало очереди на hold, о собственных сообщениях worfy только показывает notice.
- Почему здесь: п. 1 «Что делаем» называет `fail()`, он и вызывает этот метод; Restart вызывает его же. Отданные процессу (`given`) добавлены сверх буквы Ticket-а: процесс, который умер до `init`, мог сообщение взять, а мог и не взять; повторять его worfy не вправе, терять тоже.
- Без него: сообщение видно как отправленное, но его нет нигде.
- Требование: [Что делаем, п. 1](../issues/14-сообщение-в-ожидании-не-пропадает-при-сбое-resume-и-выходе.md#что-делаем)
- Риски и пробелы test-ов: в unattended Session вместо очереди только notice: `autopilot/run.ts` свои prompt-ы не помечает, и сообщение человека там от них неотличимо.

## 3. Выход: сообщение без процесса уходит в очередь до записи файла

Code: `src/main/agent/session.ts:1231-1239` · key lines: 1233, 1235, 1237, 1239

```ts
  hold(): void {
    this.holding = true
    const waiting = this.run?.waiting.splice(0) ?? []
    const own = waiting.filter((message) => message.own === true)
    this.run?.waiting.push(...own)
    if (own.length === waiting.length) return
    this.takeBack(waiting.filter((message) => message.own !== true), false)
    // No turn runs: the process is still being started.
    if (own.length === 0) this.setState('starting')
```

- Что делает: на первом шаге выхода возвращает ждущее сообщение человека в очередь, не на hold, и говорит, что turn-а нет. Собственное сообщение worfy остаётся ждать, и Session остаётся `busy`.
- Почему здесь: `hold()` вызывается раньше, чем останавливается запись живых Session (`quit-grace.ts`, порядок шагов в «Где в коде»). Порядок шагов поэтому не менялся.
- Без него: процесс, поднявшийся между записью файла и остановкой, получил бы сообщение, а следующий старт отправил бы его второй раз.
- Требование: [Что делаем, п. 2](../issues/14-сообщение-в-ожидании-не-пропадает-при-сбое-resume-и-выходе.md#что-делаем)
- Риски и пробелы test-ов: процесс, поднявшийся во время выхода, получит собственное сообщение worfy, как и до этого PR; следующий старт пошлёт своё «continue» снова.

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

- Что делает: ставит неподтверждённые сообщения человека первыми в `queue.items`, а очередь при них — на hold. Собственных сообщений worfy в `unconfirmed()` нет: запись с ними остаётся `busy`, и следующий старт решает по правилу часа и пределу.
- Почему здесь: п. 2 «Что делаем» просит писать `run.waiting` в `queue.items`. Файл может быть старше процесса, который сообщение уже получил, поэтому после падения worfy решает человек.
- Без него: сообщение пропадает при падении, а запись `busy` велела бы продолжать turn, которого не было.
- Требование: [Что делаем, п. 2](../issues/14-сообщение-в-ожидании-не-пропадает-при-сбое-resume-и-выходе.md#что-делаем)
- Риски и пробелы test-ов: пометка «своё» ставится отправителем; пометка в `src/main/ipc/update.ts` (просьба закончить Wave) test-ом не закрыта.

## 5. Session приняла старт, но не доставку

Code: `src/main/agent/continuity.ts:255-266` · key lines: 258, 259, 262

```ts
  const { text, queue } = delivery
  for (const line of delivery.before) tell(line)
  try {
    if (text !== null) session.send(text, [], { own: true })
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

Code: `src/main/agent/continuity.ts:819-822` · key lines: 820, 821, 822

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

## 8. Orchestrator начинает новую session

Code: `src/main/agent/orchestrator.ts:1045-1056` · key lines: 1049, 1050, 1054

```ts
  private startOver(entry: Entry, failed: Run): void {
    console.warn(`[orchestrator] ${failed.resume ?? ''} cannot be resumed; ${entry.projectId} starts a new session`)
    failed.current = false
    // Before the close: a closed Session gives nothing.
    const queue = failed.session?.handOverQueue() ?? { items: [], paused: false }
    failed.session?.close()
    this.forgetSession(entry)
    this.launch(entry, undefined, { model: null, statusBlock: null })
    try {
      entry.run?.session?.adoptQueue({ items: queue.items, paused: true })
    } catch (error) {
      console.warn(`[orchestrator] could not carry the queue of ${entry.projectId} over`, error)
```

- Что делает: берёт очередь у прежней Session до закрытия и отдаёт новой на hold, порядок сохраняется.
- Почему здесь: файла нет в «Где в коде»; его назвал review этого PR. `fail()` кладёт сообщения в очередь и тут же, внутри `setState('error')`, попадает сюда.
- Без него: очередь закрывалась вместе с прежней Session, и сообщения пропадали.
- Требование: [Что делаем, п. 1](../issues/14-сообщение-в-ожидании-не-пропадает-при-сбое-resume-и-выходе.md#что-делаем)
- Риски и пробелы test-ов: если новая Session не запустилась совсем, очередь отдать некому; этот случай test-ом не закрыт.

## 9. Как это проверяет test

Code: `test/unit/quit-grace.test.ts:460-470` · key lines: 466, 469, 470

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

## 10. Что сознательно не меняли

- Формат `live-sessions.json` и событие `queue`: файл прежней версии читается, окна и Linked machine получают то же.
- `src/main/quit-grace.ts`: порядок шагов прежний.
- `src/main/autopilot/run.ts`: prompt Wave-а убирает из очереди он, но файл принадлежит другим Ticket-ам.
- Ожидание Run-а Autopilot-а: очередь на hold держит его, как и раньше; `docs/features/autopilot.md` говорит, что делать человеку.

## 11. Как проверено

- `node scripts/vitest-electron.mjs test/contract/agent-session.test.ts test/unit/quit-grace.test.ts test/unit/agent-queue.test.ts test/contract/continuity.test.ts test/unit/continuity-rules.test.ts` — exit 1 до правки (13 новых test-ов), exit 0 после.
- Rework: `node scripts/vitest-electron.mjs test/unit/quit-grace.test.ts test/contract/continuity.test.ts test/contract/orchestrator.test.ts` — exit 1 до правки (14 новых test-ов), exit 0 после.
- `gate fast` не запускался: полный прогон — CI.

## Проверить себя

### 1. Почему сообщение, отданное процессу, после его смерти не отправляется само?
Ответ: без `init` нельзя узнать, взял ли его агент; второй раз оно могло бы повторить действие. Поэтому hold, и отправляет человек.
Строки: `src/main/agent/session.ts:1140-1144`

### 2. Почему при выходе очередь не на hold, а при падении — на hold?
Ответ: при выходе `hold()` забрал сообщение раньше, чем его получил процесс, это известно точно. При падении файл мог отстать от процесса.
Строки: `src/main/agent/live-sessions.ts:304-310`

### 3. Почему «worfy restarted…» не ждёт на hold, как сообщение человека?
Ответ: оно только просит продолжить, и следующий старт пошлёт его заново. На hold оно остановило бы продолжение, которое ADR-0108 ограничивает часом и пределом двух раз.
Строки: `src/main/agent/session.ts:1140-1144`

### 4. Почему Node со второй отметкой не получает очередь ещё раз?
Ответ: первая отметка уже отдана или сознательно отброшена, повтор дал бы те же сообщения дважды.
Строки: `src/main/agent/node-sessions.ts:407-414`
