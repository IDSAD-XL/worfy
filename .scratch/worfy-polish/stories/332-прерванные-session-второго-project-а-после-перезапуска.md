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

Code: `src/main/agent/continuity.ts:685-698` · key lines: 688, 691, 697, 698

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

Code: `src/main/agent/node-sessions.ts:465-473` · key lines: 471, 472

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
- Риски и пробелы test-ов: запись удалённого Node лежит в файле до следующего старта, он её и убирает.

## 6. В Session уже писали

Code: `src/main/agent/continuity.ts:869-877` · key lines: 869, 872, 875

```ts
    const worked = workedSince()
    if (worked !== null) {
      reason = worked
      held = false
    }
    if (worked !== null && record.kind === 'session-node') {
      if (queue.items.length + queue.lostImages > 0) return queueKept(worked)
      this.log(`worfy: the Session of ${record.nodeId} (${project.id}) was not continued: ${worked}`)
      return done('skipped', worked)
```

- Что делает: если Session получила сообщение или начала turn после старта, прежний turn не продолжается. Очередь возвращается удержанной.
- Почему здесь: проверка стоит и до чтения transcript-а, и здесь, перед самым стартом: ожидание старого процесса длится секунды.
- Без него: оборванный `git push` был бы уже не последним turn-ом, проверка его не увидела бы, и агент получил бы «продолжай с места остановки».
- Требование: [Что делаем](../issues/332-прерванные-session-второго-project-а-после-перезапуска.md#что-делаем)
- Риски и пробелы test-ов: Session, которую только открыли, но ничего ей не написали, идёт по общим правилам.

## 7. Orchestrator уже на другой session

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

## 8. Сообщение только с картинкой не отправляется

Code: `src/main/agent/continuity.ts:267-273` · key lines: 269, 273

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

## 9. Что сознательно не меняли

- Правило часа, cap и unknown side effects (ADR-0108). Уточнено одно: отказавший старт в cap не считается.
- Orchestrator с очередью, который не открылся: следующий старт отдаёт очередь без сообщения, как решено в тикете 183.
- Формат `live-sessions.json` и его версию: прежняя сборка читает файл.
- Потерю самой картинки: это записанный предел.
- `src/main/autopilot/` и `src/main/ipc/autopilot.ts`: Run-у ничего знать не нужно.

## 10. Как проверено

- `test/contract/continuity.test.ts`: chip через несколько перезапусков, отказ старта, cap, очередь один раз, Session, в которую писали. `test/contract/continuity-order.test.ts`: два Project-а, crash после первой из трёх Session, настоящий продолженный Run. `test/unit/live-sessions.test.ts`: файл. `test/contract/app-orchestrators-pause.test.ts`: сборка приложения. Exit 0, с `--repeats 9` тоже.
- Новые test-ы доработки на прежнем коде: 16 красных, exit 1.
- 48 mutant-ов, все красные; восемь сначала выжили: для семи test-ы дополнены, одна лишняя строка кода убрана.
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
Строки: `src/main/agent/continuity.ts:685-698`

### 4. Человек нажал Continue, Session приняла сообщение, но закрылась до очереди. Что останется в файле?
Ответ: одна очередь, удержанная. Turn из записи убран: сообщение Session могла получить, и второй раз оно не уйдёт.
Строки: `src/main/agent/node-sessions.ts:465-473`
