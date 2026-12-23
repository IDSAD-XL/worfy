# Code story — worfy-polish 332: После перезапуска прерванные Session не теряются ни в одном Project-е

Kind: pr · Epic: worfy-polish · Ticket: 332 · PR: - · Language: ru

## 1. Что было не так

`Continuity.run()` читал `live-sessions.json` каждого Project-а только тогда, когда доходил до него. Тем временем новый
запуск уже писал в тот же файл: стоило человеку написать Orchestrator-у второго Project-а, и записи его прерванных
Session пропадали вместе с очередями. Orchestrator, наоборот, выглядел прерванным. Ещё сообщение из одной картинки уходило
агенту пустым.

- Требование: [Что происходит](../issues/332-прерванные-session-второго-project-а-после-перезапуска.md#что-происходит)

## 2. Файл прошлого запуска читается до первой записи в него

Code: `src/main/agent/live-sessions.ts:268-285` · key lines: 269, 270, 279, 283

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

Code: `src/main/agent/live-sessions.ts:161-178` · key lines: 161, 162, 167, 168, 175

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

## 4. Continuity берёт всё сразу и отмечает решённое

Code: `src/main/agent/continuity.ts:655-667` · key lines: 655, 659, 665

```ts
    for (const { project, records } of found) {
      for (const [index, record] of records.entries()) {
        if (record.kind === 'orchestrator' && (inTurn(record) || record.runId !== null)) leftToRecord.add(project.id)
        try {
          outcomes.push(await this.one(project, record, startedAt, updatedAt))
        } catch (error) {
          this.log(`worfy: the Session of ${record.nodeId} (${project.id}) was not continued: ${messageOf(error)}`)
          outcomes.push({ projectId: project.id, nodeId: record.nodeId, kind: record.kind, outcome: 'skipped', reason: messageOf(error) })
        }
        // The queue of a Run's record stands behind it, as a record of the same Node (runQueuesApart).
        if (!records.slice(index + 1).some((each) => each.nodeId === record.nodeId)) this.deps.decided?.(project.id, record.nodeId)
      }
    }
```

- Что делает: идёт по записям, взятым у всех Project-ов до первого продолжения, и после последней записи Node говорит, что решение есть.
- Почему здесь: `src/main/agent/continuity.ts` назван в «Где в коде».
- Без него: запись с chip-ом осталась бы рядом с той же очередью, которую Continue уже отдал Session.
- Требование: [Что делаем](../issues/332-прерванные-session-второго-project-а-после-перезапуска.md#что-делаем)
- Риски и пробелы test-ов: запись Session Node с chip-ом уходит из файла со следующей записью в него: второй перезапуск до Continue теряет chip, как и раньше.

## 5. Orchestrator уже на другой session

Code: `src/main/agent/app-orchestrators.ts:589-592` · key lines: 590, 591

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

## 6. Сообщение только с картинкой не отправляется

Code: `src/main/agent/continuity.ts:263-269` · key lines: 265, 269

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

## 7. Что сознательно не меняли

- Правило часа, cap и unknown side effects (ADR-0108).
- Формат `live-sessions.json` и его версию: прежняя сборка читает файл.
- Потерю самой картинки: это записанный предел.
- `src/main/autopilot/` и `src/main/ipc/autopilot.ts`: Run-у ничего знать не нужно.

## 8. Как проверено

- `test/contract/continuity-order.test.ts`: два Project-а, crash после первой из трёх Session, настоящий продолженный Run. `test/unit/live-sessions.test.ts`: запись без решения. `test/contract/app-orchestrators-pause.test.ts`: другая session и Run в сборке приложения. Exit 0, с `--repeats 9` тоже.
- Probe-ы на прежнем коде: 3 красных test-а, exit 1.
- 17 mutant-ов, все красные; два сначала выжили, test-ы дополнены.
- `pnpm lint`, `pnpm typecheck` — exit 0. gate fast не запускался: полный run — CI. Настоящий crash приложения не проверялся.

## Проверить себя

### 1. Почему мало было прочитать файлы всех Project-ов в начале `Continuity.run()`?
Ответ: второй crash посреди восстановления стёр бы записи, до которых очередь не дошла, а Run мог записать файл ещё до `run()`. Поэтому читает и хранит их тот, кто пишет файл.
Строки: `src/main/agent/live-sessions.ts:268-285`

### 2. Человек начал новый разговор в Orchestrator-е, а старый turn был оборван. Что он получит?
Ответ: только прежнюю очередь, удержанную. Сообщения о перезапуске нет: turn этой session никто не обрывал.
Строки: `src/main/agent/app-orchestrators.ts:589-592`

### 3. Почему `decided` вызывается только после последней записи Node?
Ответ: у Orchestrator-а под Run-ом очередь человека стоит второй записью того же Node, и решение по первой убрало бы из файла обе.
Строки: `src/main/agent/continuity.ts:655-667`
