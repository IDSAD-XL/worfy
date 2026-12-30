# Code story — worfy-polish 601: Чат Codex: Subagent-ы идущего хода, убитая команда, Interrupt после /compact, сменённая модель

Kind: pr · Epic: worfy-polish · Ticket: 601 · PR: - · Language: ru

## 1. Что было не так

Идущий ход Codex не показывал дорожек своих Subagent-ов, и никто не ждал тех, кто работает после хода. Команда, убитая перезапуском worfy, числилась идущей. Interrupt сразу после `/compact` пропадал. Шапка и расход называли выбранную модель, даже когда отвечала другая.

- Требование: [Что строить](../issues/601-чат-codex-subagent-ы-interrupt-модель.md#что-строить)

## 2. Кого ждать после конца хода

Code: `src/main/vendors/codex/subagent-events.ts:124-135` · key lines: 130

```ts
  turnEnded(interrupted: boolean): AgentEvent[] {
    this.inTurn = false
    return [...this.known].flatMap(([id, agent]): AgentEvent[] => {
      if (agent.over) return []
      if (interrupted) return this.finish(id, 'stopped')
      // One that ended and was only told something since (send_message) has ended as it did.
      if (!this.turns.has(id)) return this.finish(id, this.ends.get(id) ?? 'stopped')
      if (agent.background) return []
      agent.background = true
      agent.aliveAt = Date.now()
      return [{ type: 'task_activity', taskId: id, backgrounded: true }]
    })
```

- Что делает: в конце хода Session, до его `result`, решает судьбу каждого Subagent-а. Прерванный ход кончает всех. Тот, чей собственный ход идёт, становится background task-ом, остальные кончаются вместе с ходом тем словом, которым кончился их собственный ход. Само начало и обычный конец даёт этот же класс: из item-ов thread-а Session и из ходов thread-а Subagent-а.
- Почему здесь: ticket называет `items.ts`, `follow`; правило вынесено в отдельный файл, потому что те же слова об item-ах нужны истории, а `items.ts` не может читать `history.ts`.
- Без него: дорожек в идущем ходе нет, а Autopilot, Update и Close не знают о Subagent-е, который работает после хода. Если же просто дать события начала, Subagent без конца держал бы их вечно.
- Требование: [Что строить](../issues/601-чат-codex-subagent-ы-interrupt-модель.md#что-строить)
- Риски и пробелы test-ов: после прерванного хода Subagent считается остановленным, хотя что Codex делает с ним на самом деле, неизвестно. Subagent, которого запустил Subagent, событий не даёт, как и в истории.

## 3. Последний предел: конец, который не пришёл

Code: `src/main/vendors/codex/session.ts:913-919` · key lines: 916

```ts
    this.subagentWatch = setInterval(() => {
      this.quietLooks = this.subagentApprovals.size > 0 ? 0 : this.quietLooks + 1
      if (this.quietLooks < SUBAGENT_LOOKS) return
      for (const event of this.items.subagents.endAll()) this.out.push(event)
      this.unwatchSubagents()
    }, SUBAGENT_LOOK_MS)
    this.subagentWatch.unref()
```

- Что делает: раз в минуту Session смотрит на Subagent-ов, которые работают после хода. 90 взглядов подряд без единого уведомления из других thread-ов — и worfy кончает их сам. Пока открыт запрос разрешения Subagent-а, счёт не идёт.
- Почему здесь: brief решил: Subagent не держит Autopilot, Update и Close вечно; почему предел именно 90 минут: он длиннее часа, который ждёт Autopilot, чтобы первым сработало его правило, которое говорит об этом человеку.
- Без него: живой процесс Codex, который потерял конец Subagent-а, держал бы «Restart when idle» и Close, пока Session не закроют.
- Требование: [Что строить](../issues/601-чат-codex-subagent-ы-interrupt-модель.md#что-строить)
- Риски и пробелы test-ов: молчаливая команда Subagent-а дольше 90 минут будет принята за потерянную: Subagent-а перестанут ждать, хотя сам он продолжит.

## 4. Какие ходы точно мёртвы

Code: `src/main/vendors/codex/history.ts:143-147` · key lines: 146

```ts
function deadTurns(thread: Thread, startedAt: number | null): number {
  const turns = thread.turns ?? []
  if (startedAt === null || originOf(thread) !== 'worfy' || lastSign(turns) === null) return 0
  const since = turns.findIndex((turn) => (lastSign([turn]) ?? -Infinity) >= startedAt)
  return since < 0 ? turns.length : since
```

- Что делает: считает первые ходы thread-а, последнее время которых раньше запуска этого worfy: их Codex ушёл вместе с прошлым процессом. Открытые Subagent-ы кончаются вместе с последним из этих ходов, даже если разговор пошёл дальше. Если такие ходы все, прерван и открытый вызов последнего. Правило действует только на thread-ы, которые начал worfy.
- Почему здесь: ticket предлагал `thread.updatedAt`, время старта процесса или другой признак. `updatedAt` может сдвинуть Resume после перезапуска, поэтому взяты времена самих ходов.
- Без него: команда, убитая перезапуском, числится идущей до следующего хода, а убитый Subagent — и после него.
- Требование: [Что строить](../issues/601-чат-codex-subagent-ы-interrupt-модель.md#что-строить)
- Риски и пробелы test-ов: thread worfy, который продолжили в терминале или в другом работающем worfy, с молчаливой командой покажется прерванным до следующего item-а. Для thread-ов терминала всё как раньше.

## 5. Interrupt раньше имени хода

Code: `src/main/vendors/codex/session.ts:892-896` · key lines: 893

```ts
      if (this.compactStarting && this.interruptCompact) {
        this.stopTurn(this.activeTurn).catch((error: unknown) => this.out.push({ type: 'notice', kind: 'notification', text: messageOf(error) }))
      }
      this.compactStarting = false
      this.interruptCompact = false
```

- Что делает: `thread/compact/start` имени хода не возвращает, его называет только `turn/started`. Interrupt до этого запоминается и уходит здесь. Отказ Codex виден в чате как notice.
- Почему здесь: ticket называет `session.ts` и просит запомнить Interrupt.
- Без него: Interrupt сразу после `/compact` пропадает, и сжатие идёт до конца.
- Требование: [Что строить](../issues/601-чат-codex-subagent-ы-interrupt-модель.md#что-строить)
- Риски и пробелы test-ов: сколько на самом деле длится этот промежуток, настоящий Codex не спрошен. Если Codex так и не назвал ход, желание забывается со следующим сообщением.

## 6. Модель хранится на ход

Code: `src/main/vendors/codex/items.ts:615-622` · key lines: 619

```ts
    const turn = this.turnOf(turnId)
    // Only while the turn runs: an `init` makes the Session busy, and no result would follow one that came late. A
    // /review runs in the turn inside it, the only one `turn/started` names. Not by startedTurns: a turn that ended stays
    // there, for the usage told after its end.
    const runs = this.runningTurn !== null && this.turnOf(this.runningTurn) === turn
    const init = runs && this.turnModels.get(turn) !== toModel
    this.turnModels.set(turn, toModel)
    const events = init ? [this.init(turnId)] : []
```

- Что делает: запоминает модель, на которую Codex перевёл ход, и один раз за ход даёт `init` с ней; запись расхода берёт модель оттуда же. Следующий ход называет выбранную модель снова. `/review` идёт в ходе внутри своего хода, поэтому годится имя любого из двух.
- Почему здесь: ticket просит хранить модель на каждый ход.
- Без него: шапка и usage ledger называют модель, которая не отвечала.
- Требование: [Что строить](../issues/601-чат-codex-subagent-ы-interrupt-модель.md#что-строить)
- Риски и пробелы test-ов: `init` делает Session занятой, поэтому после конца хода он не отправляется. Какой ход идёт, хранит `runningTurn`: `startedTurns` помнит и кончившиеся, ради расхода, о котором Codex сообщил позже.

## 7. Окно вопроса перед Interrupt

Code: `src/renderer/session/background-work.ts:31-40` · key lines: 34

```ts
export function workOf(tasks: readonly BackgroundTask[] = [], subagents: readonly SubagentInfo[], vendor: string | null = null): BackgroundWork {
  const inTree = new Set(subagents.map((info) => info.agentId))
  return {
    sure: vendor === UNNAMED_VENDOR,
    tasks: tasks.length,
    items: [
      ...subagents.map((info): Work => ({ id: info.id, kind: 'agent', name: info.description ?? info.name ?? subagentTypeLabel(info.subagentType) })),
      ...tasks.filter((task) => !inTree.has(task.taskId)).map((task): Work => ({ id: task.taskId, kind: KIND_OF_TASK[task.taskType ?? ''] ?? 'other task', name: task.description })),
    ],
  }
```

- Что делает: соединяет дерево Subagent-ов Codex с background task-ами, каждого один раз, и отдельно говорит, сколько задач считает main. Обещать, что Interrupt остановит всех, окно может только для Claude Code: это решает Vendor, а не пустое дерево. Если окно не знает Vendor-а Session, оно тоже пишет «may stop».
- Почему здесь: ticket просит проверить всех, кто читает эти события; вопрос перед Interrupt — один из них.
- Без него: с появлением task-ов окно назвало бы только их, без Subagent-ов идущего хода, и обещало бы, что Interrupt их остановит.
- Требование: [Что строить](../issues/601-чат-codex-subagent-ы-interrupt-модель.md#что-строить)
- Риски и пробелы test-ов: дерево Codex читается раз в несколько секунд, поэтому только что кончившийся Subagent может ещё стоять в списке.

## 8. Второе задание того же Subagent-а

Code: `src/renderer/session/store.ts:984-993` · key lines: 992

```ts
  const lasting = new Set<string>()
  for (const event of live) {
    const id = identity(event)
    if (id !== null) ids.add(id)
    if (id !== null && event.type === 'subagent' && event.taskId === event.toolUseId) lasting.add(id)
  }
  let cut = past.findIndex((event) => {
    const id = identity(event)
    return id !== null && ids.has(id) && !(lasting.has(id) && older(event))
  })
```

- Что делает: ищет в прошлом место, с которого начинаются события живой Session. Id Subagent-а Codex — это его thread, он один на все задания. Поэтому старт раньше первого живого события места не указывает. У Claude Code id новый на каждый запуск, и он указывает место, как раньше.
- Почему здесь: review нашёл, что прошлое обрезалось по первому старту Subagent-а; место стыка выбирает только `joinPastAndLive`. Второй старт в строке самого Subagent-а стирает прежний конец в `fold.ts`, а в открытом Sequence убирает его из списка кончившихся.
- Без него: после перезагрузки окна из чата пропадают ходы между первым и вторым заданием Subagent-а.
- Требование: [Что строить](../issues/601-чат-codex-subagent-ы-interrupt-модель.md#что-строить)
- Риски и пробелы test-ов: у Codex признак — равенство `taskId` и `toolUseId` живого события. Времена сравниваются с запасом в секунду: Codex пишет конец хода целыми секундами.

## 9. Что сознательно не меняли

Ожидание Autopilot-а в две минуты после конца последнего background task-а осталось и для Codex, хотя хода с отчётом Codex не начинает. Scheduled run и сообщение человека, который взял run на себя, такого хода у Codex больше не ждут. План хода Codex по-прежнему не показывается: ticket исключил его.

- Требование: [Что строить](../issues/601-чат-codex-subagent-ы-interrupt-модель.md#что-строить)

## 10. Как проверено

Vitest после второго review: 300 файлов, которые называют или импортируют изменённый файл, вместе со всеми test-ами Codex, в шести частях — exit code 0 с `WORFY_TEST_TIMEOUT_SCALE=6`. Пять изменённых файлов test-ов прошли отдельно с `--repeats 9`. После первого review так же прошли 407 файлов и девять изменённых. eslint изменённых файлов и проверка типов — exit code 0. Mutants красные все: 17 первого круга, 11 второго, 3 третьего. Настоящий Codex, приложение, e2e, Windows и `gate fast` не запускались.

- Требование: [Готово, когда](../issues/601-чат-codex-subagent-ы-interrupt-модель.md#готово-когда)

## Проверить себя

### 1. Почему Subagent идущего хода не помечен background task-ом сразу?
Ответ: Пока идёт ход Session, ждут сам ход. Задачей Subagent становится в конце хода, и только если идёт его собственный ход: иначе конец, который не пришёл, держал бы всех.
Строки: `src/main/vendors/codex/subagent-events.ts:124-135`

### 2. Почему возраст thread-а терминала ничего не говорит о его последнем ходе?
Ответ: Codex терминала не уходит вместе с worfy. Долгая молчаливая команда там может идти, поэтому правило смотрит только на thread-ы, которые начал worfy.
Строки: `src/main/vendors/codex/history.ts:143-147`

### 3. Что сломалось бы, если `init` с новой моделью отправлять всегда?
Ответ: `init` делает Session занятой. Опоздавший `model/rerouted` после конца хода сделал бы её занятой навсегда: `result`, который это снимает, уже был.
Строки: `src/main/vendors/codex/items.ts:615-622`
