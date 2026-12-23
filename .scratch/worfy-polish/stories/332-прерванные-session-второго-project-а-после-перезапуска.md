# Code story — worfy-polish 332: После перезапуска прерванные Session не теряются ни в одном Project-е

Kind: pr · Epic: worfy-polish · Ticket: 332 · PR: - · Language: ru

## 1. Что было не так

`Continuity.run()` читал `live-sessions.json` каждого Project-а только тогда, когда доходил до него. Тем временем новый
запуск уже писал в тот же файл: стоило человеку написать Orchestrator-у второго Project-а, и записи его прерванных
Session пропадали вместе с очередями. Orchestrator, наоборот, выглядел прерванным. Ещё сообщение из одной картинки уходило
агенту пустым.

- Требование: [Что происходит](../issues/332-прерванные-session-второго-project-а-после-перезапуска.md#что-происходит)

## 2. Файл прошлого запуска читается до первой записи в него

Code: `src/main/agent/live-sessions.ts:288-305` · key lines: 289, 290, 299, 303

```ts
  before(projectId: string): readonly LiveSession[] {
    const known = this.left.get(projectId)
    if (known !== undefined) return known
    let file: string
    try {
      file = join(this.deps.dirOf(projectId), LIVE_SESSIONS_FILE)
    } catch {
      return []
    }
    let left: LiveSession[] = []
    try {
      left = parseLiveSessions(readFileSync(file, 'utf8'), (line) => console.warn(`[agent] ${line} (${projectId})`))
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT') console.warn(`[agent] ${LIVE_SESSIONS_FILE} of ${projectId} could not be read; no Session of it is continued`, error)
    }
    this.left.set(projectId, left)
    return left
  }
```

- Что делает: при первом обращении читает файл Project-а и запоминает его записи. `schedule` обращается сюда перед каждой записью файла, `Continuity` — при старте.
- Почему здесь: `src/main/agent/live-sessions.ts` назван в «Где в коде»; в файл пишет только этот модуль.
- Без него: порядок зависел бы от того, кто начал первым: Continuity, человек или Run.
- Требование: [Что делаем](../issues/332-прерванные-session-второго-project-а-после-перезапуска.md#что-делаем)
- Риски и пробелы test-ов: чтение синхронное, по одному файлу на Project за запуск. Файл, который не прочитался, даёт строку в log-е и ни одной записи, как и раньше.

## 3. Одна запись на Node, пока решения нет

Code: `src/main/agent/live-sessions.ts:169-186` · key lines: 169, 170, 174, 175, 183

```ts
    const items = [...before, ...(aside === undefined ? [] : [aside])].flatMap((record) => record.queue.items)
    if (own === undefined || own.runId !== null) {
      const queue: LiveSession = { ...(aside ?? oldest), runId: null, state: 'idle', paused: true, queue: { items, held: true } }
      return [...(own === undefined ? [] : [own]), ...(items.length === 0 ? [] : [queue])]
    }
    const goesOn = (record: LiveSession): boolean => record.runId === null && (own.vendorSessionId === null || record.vendorSessionId === null || record.vendorSessionId === own.vendorSessionId)
    const turn = inTurn(own.state) ? undefined : before.find((record) => goesOn(record) && inTurn(record.state))
    const held = own.queue.held || aside !== undefined || before.some((record) => record.queue.items.length > 0 && (record.queue.held || !goesOn(record)))
    return [
      {
        ...own,
        vendorSessionId: own.vendorSessionId ?? oldest.vendorSessionId,
        // The turn cut off keeps its age.
        ...(turn === undefined ? {} : { state: turn.state, lastEventAt: turn.lastEventAt, ...(turn.paused === undefined ? {} : { paused: turn.paused }) }),
        queue: { items: [...items, ...own.queue.items], held: held && items.length + own.queue.items.length > 0 },
        continuedAt: [...new Set([...before.flatMap((record) => record.continuedAt), ...own.continuedAt])],
      },
    ]
```

- Что делает: если Node прерванной Session снова работает, складывает обе записи: старые сообщения впереди, turn свой или оборванный с его возрастом. Другая session получает только очередь, удержанную. При Run-е очередь стоит отдельной записью.
- Почему здесь: `src/main/agent/live-sessions.ts` назван в «Где в коде»; почему записи складываются при записи файла, а не при чтении, не записано.
- Без него: после второго crash-а в файле было бы две записи одного Node, и следующий старт продолжил бы его дважды.
- Требование: [Что делаем](../issues/332-прерванные-session-второго-project-а-после-перезапуска.md#что-делаем)
- Риски и пробелы test-ов: новый разговор, которому агент ещё не дал id, считается прежней session.

## 4. Continuity отмечает только то, что решено

Code: `src/main/agent/continuity.ts:723-736` · key lines: 726, 729, 735, 736

```ts
          const outcome = await this.one(project, record, startedAt, updatedAt)
          outcomes.push(outcome)
          // Its record is what the chip gives: NodeSessions says when it is done with.
          waits = record.kind === 'session-node' && outcome.outcome === 'interrupted'
          if (waits && !HELD_REASONS.has(outcome.reason)) this.deps.keep?.(project.id, record.nodeId)
        } catch (error) {
          if (record.kind === 'orchestrator') refused.add(record.nodeId)
          else waits = this.nodeStays(project.id, record.nodeId)
          this.log(`worfy: the Session of ${record.nodeId} (${project.id}) was not continued: ${messageOf(error)}`)
          outcomes.push({ projectId: project.id, nodeId: record.nodeId, kind: record.kind, outcome: 'skipped', reason: messageOf(error) })
        }
        // The queue of a Run's record stands behind it, as a record of the same Node (runQueuesApart).
        const last = !records.slice(index + 1).some((each) => each.nodeId === record.nodeId)
        if (last && !waits && !refused.has(record.nodeId)) this.deps.decided?.(project.id, record.nodeId)
```

- Что делает: после последней записи Node говорит, что решение есть. Кроме двух случаев: у Session Node остался chip, или старт Orchestrator-а отказал.
- Почему здесь: `src/main/agent/continuity.ts` назван в «Где в коде».
- Без него: запись отказавшего старта ушла бы со следующей записью файла, и второй перезапуск потерял бы сообщение и очередь.
- Требование: [Что делаем](../issues/332-прерванные-session-второго-project-а-после-перезапуска.md#что-делаем)
- Риски и пробелы test-ов: каждый следующий старт решает по такой записи заново. Причина могла уйти, и тогда Session продолжится сама, но только в пределах часа.

## 5. Session Node говорит, что chip отдал своё

Code: `src/main/agent/node-sessions.ts:471-479` · key lines: 477, 478

```ts
  private deliverMark(projectId: string, nodeId: string): void {
    const mark = this.marks.get(nodeId)
    const session = this.runs.get(nodeId)?.session
    if (mark === undefined || session === null || session === undefined) return
    this.marks.delete(nodeId)
    this.settled.add(nodeId)
    const refused = deliverRestart(session, mark.delivery)
    this.deps.restartSettled?.(projectId, nodeId, refused !== null)
    if (refused === null) return
```

- Что делает: сразу после выдачи сообщает, что запись больше не нужна. Если Session отказалась от очереди, в файле остаётся одна очередь, без turn-а.
- Почему здесь: `node-sessions.ts` нет в «Где в коде», но только этот модуль знает момент, когда Continue или запущенная руками Session получила очередь.
- Без него: одна и та же очередь стояла бы в файле дважды: из старой записи и из живой Session.
- Требование: [Что делаем](../issues/332-прерванные-session-второго-project-а-после-перезапуска.md#что-делаем)
- Риски и пробелы test-ов: запись Node, который удалён или ушёл в архив, лежит в файле до следующего старта, он её и убирает. Поэтому возврат из архива в том же запуске вернёт и chip, и очередь.

## 6. В Session уже писали

Code: `src/main/agent/continuity.ts:912-921` · key lines: 912, 915, 919, 920

```ts
    worked = workedSince() ?? worked
    if (worked !== null) {
      reason = worked
      held = false
    }
    if (worked !== null && record.kind === 'session-node') {
      // Its queue is all a later start gives, and nothing without one: work in a terminal is known from this record alone.
      this.deps.keep?.(project.id, record.nodeId, true)
      return queueKept(worked)
    }
```

- Что делает: если Session получила сообщение или начала turn после старта, прежний turn не продолжается. Очередь возвращается удержанной, а строка с причиной приходит и без очереди.
- Почему здесь: проверка стоит и до чтения transcript-а, и здесь, перед самым стартом: ожидание старого процесса длится секунды.
- Без него: оборванный `git push` был бы уже не последним turn-ом, проверка его не увидела бы, и агент получил бы «продолжай с места остановки».
- Требование: [Что делаем](../issues/332-прерванные-session-второго-project-а-после-перезапуска.md#что-делаем)
- Риски и пробелы test-ов: Session, которую только открыли, но ничего ей не написали, идёт по общим правилам.

## 7. В Session писали мимо worfy

Code: `src/main/agent/continuity.ts:137-143` · key lines: 139, 141, 142

```ts
export function personWroteSince({ entries, since }: SessionTranscript, lastEventAt: number): boolean {
  const starts = entries.filter((entry) => !entry.sidechain && startsTurn(entry.event))
  const message = starts.findLast((entry) => entry.compactSummary !== true)
  // The start of a turn longer than what was read of it is not among the entries.
  const at = starts.length === 0 ? (since ?? Number.NaN) : Date.parse(message?.timestamp ?? '')
  return at > lastEventAt + NEWER_MESSAGE_MS
}
```

- Что делает: сравнивает время последнего сообщения человека в transcript-е с последним событием, которое записал worfy. Если сообщение новее больше чем на 35 с, с Session работали в терминале, и это тот же случай, что в шаге 6.
- Почему здесь: правило считается по transcript-у, который `Continuity` и так читает перед resume; Codex даёт те же записи.
- Без него: `cutOffTurn` видел бы только более позднее сообщение, а push без результата остался бы незамеченным.
- Требование: [Что делаем](../issues/332-прерванные-session-второго-project-а-после-перезапуска.md#что-делаем)
- Риски и пробелы test-ов: сообщение из терминала в первые 35 с после последнего события считается частью оборванного turn-а. Запас нужен, потому что время события worfy пишет раз в 30 с.

## 8. Orchestrator уже на другой session

Code: `src/main/agent/app-orchestrators.ts:598-601` · key lines: 599, 600

```ts
    replaced: (projectId, sessionId) => {
      const session = sharedOrchestrators().liveSession(projectId)
      return session !== null && (session.unattended || session.sdkId !== sessionId)
    },
```

- Что делает: отвечает, что Orchestrator сейчас ведёт Run или другую session, чем оборванная. Тогда сообщения нет, а очередь возвращается удержанной.
- Почему здесь: это модуль, который запускает `Continuity`; только он знает живую Session Orchestrator-а.
- Без него: записи теперь читаются заранее, и «worfy restarted» ушло бы в новый разговор или в Session Run-а.
- Требование: [Что делаем](../issues/332-прерванные-session-второго-project-а-после-перезапуска.md#что-делаем)
- Риски и пробелы test-ов: Session Node проверяется отдельно, по session в `layout.json`, это правило не менялось.

## 9. Сообщение только с картинкой не отправляется

Code: `src/main/agent/continuity.ts:290-296` · key lines: 292, 296

```ts
  const { text, queue } = delivery
  // A message of images alone has nothing left to send: they are counted in lostImages.
  const items = queue.items.filter((item) => item.text.trim() !== '' || item.attachments.length > 0)
  for (const line of delivery.before) tell(line)
  try {
    if (text !== null) session.send(text, [], { own: true })
    if (items.length > 0) session.adoptQueue({ items, paused: queue.paused })
```

- Что делает: отдаёт Session только сообщения, в которых остались текст или файл. Счёт картинок `lostImages` не трогает.
- Почему здесь: через `deliverRestart` идёт каждая выдача очереди после перезапуска, и Continue тоже.
- Без него: агент получал бы пустое сообщение: `adoptQueue` не проверяет его, в отличие от `send`.
- Требование: [Что делаем](../issues/332-прерванные-session-второго-project-а-после-перезапуска.md#что-делаем)
- Риски и пробелы test-ов: notice «the queue is back» показывается и тогда, когда в очереди была одна картинка.

## 10. Автоматический архив не берёт Node, который ждёт

Code: `src/main/layout/archive.ts:643-647` · key lines: 645, 646

```ts
  private ruleNodes(projectId: string): LayoutNode[] {
    const { nodes } = this.deps.store.get(projectId).layout
    const waiting = this.deps.waiting?.(projectId)
    return waiting === undefined || waiting.size === 0 ? nodes : nodes.filter((node) => !waiting.has(node.id))
  }
```

- Что делает: правило архива не видит Node, запись которого в `live-sessions.json` ждёт решения, снятия паузы или Continue. Список даёт `LiveSessions.waitingNodes`; он читает файл при первом вопросе, поэтому известен уже первому run-у архива.
- Почему здесь: `archive.ts` нет в «Где в коде», но решает, кого убрать, только он. Список отдельный от `running`: Session из `running` нельзя убрать в архив руками, а её Node архив возвращает на Canvas. Сверка по id Node, а не Session: Node может называть другую session или ещё никакой.
- Без него: worfy закрыли в пятницу посреди turn-а, открыли в понедельник, и Node ушёл в архив при первом чтении Layout. Ни chip-а, ни Ask, а запись с очередью удалялась.
- Требование: [Что делаем](../issues/332-прерванные-session-второго-project-а-после-перезапуска.md#что-делаем)
- Риски и пробелы test-ов: Node с chip-ом сам больше не уходит никогда, только своей кнопкой Archive. Chip, за которым нет ни turn-а, ни очереди, Node не удерживает.

## 11. Что сознательно не меняли

- Правило часа, cap и unknown side effects (ADR-0108). Уточнено одно: отказавший старт в cap не считается.
- Orchestrator с очередью, который не открылся: следующий старт отдаёт очередь без сообщения, как решено в тикете 183.
- Формат `live-sessions.json` и его версию: прежняя сборка читает файл.
- Потерю самой картинки: это записанный предел.
- `src/main/autopilot/` и `src/main/ipc/autopilot.ts`: Run-у ничего знать не нужно.

## 12. Как проверено

- `test/contract/continuity.test.ts`: chip через несколько перезапусков, отказ старта, cap, очередь один раз, Session, в которую писали, в том числе в терминале, Node в архиве. `test/contract/continuity-order.test.ts`: два Project-а, crash после первой из трёх Session, настоящий продолженный Run. `test/unit/live-sessions.test.ts`: файл. `test/contract/app-orchestrators-pause.test.ts`: сборка приложения. Exit 0, с `--repeats 9` тоже.
- Новые test-ы доработок на прежнем коде: 16 и 13 красных, exit 1.
- 65 mutant-ов, все красные. Те, что сначала выжили, закрыты test-ами; одна лишняя строка кода убрана.
- Последняя доработка: 7 новых test-ов красные на прежнем коде, 15 mutant-ов красные. `layout-archive.test.ts`, `archive-ticks.test.ts` и `main-archive-wiring.test.ts` проверяют архив и его сборку в приложении.
- `pnpm lint`, `pnpm typecheck` — exit 0. gate fast не запускался: полный run — CI. Настоящий crash приложения не проверялся.

## Проверить себя

### 1. Почему мало было прочитать файлы всех Project-ов в начале `Continuity.run()`?
Ответ: второй crash посреди восстановления стёр бы записи, до которых очередь не дошла, а Run мог записать файл ещё до `run()`. Поэтому читает и хранит их тот, кто пишет файл.
Строки: `src/main/agent/live-sessions.ts:288-305`

### 2. Человек начал новый разговор в Orchestrator-е, а старый turn был оборван. Что он получит?
Ответ: только прежнюю очередь, удержанную. Сообщения о перезапуске нет: turn этой session никто не обрывал.
Строки: `src/main/agent/app-orchestrators.ts:598-601`

### 3. Почему `decided` вызывается только после последней записи Node?
Ответ: у Orchestrator-а под Run-ом очередь человека стоит второй записью того же Node, и решение по первой убрало бы из файла обе.
Строки: `src/main/agent/continuity.ts:723-736`

### 4. Человек нажал Continue, Session приняла сообщение, но закрылась до очереди. Что останется в файле?
Ответ: одна очередь, удержанная. Turn из записи убран: сообщение Session могла получить, и второй раз оно не уйдёт.
Строки: `src/main/agent/node-sessions.ts:471-479`

### 5. Turn оборвался на `git push` без результата, а человек продолжил Session в терминале. Почему worfy не шлёт «продолжай»?
Ответ: последний turn в transcript-е уже другой, и push в нём не виден. Поэтому сообщение новее последнего события worfy считается работой после перезапуска, и возвращается только очередь.
Строки: `src/main/agent/continuity.ts:137-143`

### 6. Почему ждущие Node не добавлены в `running` архива?
Ответ: `running` значит «Session живая». Тогда Archive руками был бы отклонён, а Node, убранный в архив раньше, вернулся бы на Canvas.
Строки: `src/main/layout/archive.ts:643-647`
