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
      if (!this.turns.has(id)) return this.finish(id, agent.status ?? 'stopped')
      if (agent.background) return []
      agent.background = true
      agent.aliveAt = Date.now()
      return [{ type: 'task_activity', taskId: id, backgrounded: true }]
    })
```

- Что делает: в конце хода Session, до его `result`, решает судьбу каждого Subagent-а. Прерванный ход кончает всех. Тот, чей собственный ход идёт, становится background task-ом, остальные кончаются вместе с ходом. Само начало и обычный конец даёт этот же класс: из item-ов thread-а Session и из ходов thread-а Subagent-а.
- Почему здесь: ticket называет `items.ts`, `follow`; правило вынесено в отдельный файл, потому что те же слова об item-ах нужны истории, а `items.ts` не может читать `history.ts`.
- Без него: дорожек в идущем ходе нет, а Autopilot, Update и Close не знают о Subagent-е, который работает после хода. Если же просто дать события начала, Subagent без конца держал бы их вечно.
- Требование: [Что строить](../issues/601-чат-codex-subagent-ы-interrupt-модель.md#что-строить)
- Риски и пробелы test-ов: после прерванного хода Subagent считается остановленным, хотя что Codex делает с ним на самом деле, неизвестно. Subagent, которого запустил Subagent, событий не даёт, как и в истории.

## 3. Последний предел: конец, который не пришёл

Code: `src/main/vendors/codex/session.ts:911-917` · key lines: 914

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

## 4. Когда ход точно мёртв

Code: `src/main/vendors/codex/history.ts:136-138` · key lines: 138

```ts
function deadThread(thread: Thread, startedAt: number | null): boolean {
  const sign = startedAt === null || originOf(thread) !== 'worfy' ? null : lastSign(thread.turns ?? [])
  return sign !== null && startedAt !== null && sign < startedAt
```

- Что делает: thread начал worfy, а последнее время в его ходах и item-ах раньше запуска этого worfy — значит, его Codex ушёл вместе с прошлым процессом. Тогда открытый вызов прерван, ход кончен, открытые Subagent-ы остановлены.
- Почему здесь: ticket предлагал `thread.updatedAt`, время старта процесса или другой признак. `updatedAt` может сдвинуть Resume после перезапуска, поэтому взяты времена самих ходов.
- Без него: команда, убитая перезапуском, числится идущей до следующего хода.
- Требование: [Что строить](../issues/601-чат-codex-subagent-ы-interrupt-модель.md#что-строить)
- Риски и пробелы test-ов: thread worfy, который продолжили в терминале или в другом работающем worfy, с молчаливой командой покажется прерванным до следующего item-а. Для thread-ов терминала всё как раньше.

## 5. Interrupt раньше имени хода

Code: `src/main/vendors/codex/session.ts:890-894` · key lines: 891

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

Code: `src/main/vendors/codex/items.ts:602-607` · key lines: 604

```ts
    const turn = this.turnOf(turnId)
    // Only while the turn runs: an `init` makes the Session busy, and no result would follow one that came late.
    const runs = this.startedTurns.has(turnId) && turn !== this.endedLast
    const init = runs && this.turnModels.get(turn) !== toModel
    this.turnModels.set(turn, toModel)
    const events = init ? [this.init(turnId)] : []
```

- Что делает: запоминает модель, на которую Codex перевёл ход, и один раз за ход даёт `init` с ней; запись расхода берёт модель оттуда же. Следующий ход называет выбранную модель снова.
- Почему здесь: ticket просит хранить модель на каждый ход.
- Без него: шапка и usage ledger называют модель, которая не отвечала.
- Требование: [Что строить](../issues/601-чат-codex-subagent-ы-interrupt-модель.md#что-строить)
- Риски и пробелы test-ов: `init` делает Session занятой, поэтому после конца хода он не отправляется. Проверка по времени опоздания идёт только против последнего кончившегося хода.

## 7. Окно вопроса перед Interrupt

Code: `src/renderer/session/background-work.ts:29-38` · key lines: 33

```ts
export function workOf(tasks: readonly BackgroundTask[] = [], subagents: readonly SubagentInfo[]): BackgroundWork {
  const inTree = new Set(subagents.map((info) => info.agentId))
  return {
    sure: subagents.length === 0,
    tasks: tasks.length,
    items: [
      ...subagents.map((info): Work => ({ id: info.id, kind: 'agent', name: info.description ?? info.name ?? subagentTypeLabel(info.subagentType) })),
      ...tasks.filter((task) => !inTree.has(task.taskId)).map((task): Work => ({ id: task.taskId, kind: KIND_OF_TASK[task.taskType ?? ''] ?? 'other task', name: task.description })),
    ],
  }
```

- Что делает: соединяет дерево Subagent-ов Codex с background task-ами, каждого один раз, и отдельно говорит, сколько задач считает main.
- Почему здесь: ticket просит проверить всех, кто читает эти события; вопрос перед Interrupt — один из них.
- Без него: с появлением task-ов окно назвало бы только их, без Subagent-ов идущего хода, и обещало бы, что Interrupt их остановит.
- Требование: [Что строить](../issues/601-чат-codex-subagent-ы-interrupt-модель.md#что-строить)
- Риски и пробелы test-ов: дерево Codex читается раз в несколько секунд, поэтому только что кончившийся Subagent может ещё стоять в списке.

## 8. Что сознательно не меняли

Ожидание Autopilot-а в две минуты после конца последнего background task-а осталось и для Codex, хотя отчёта в новом ходе от него может и не быть. План хода Codex по-прежнему не показывается: ticket исключил его.

- Требование: [Что строить](../issues/601-чат-codex-subagent-ы-interrupt-модель.md#что-строить)

## 9. Как проверено

Vitest: 271 файл, который называет изменённый файл, в пяти частях, и ещё 20 файлов, которые сканируют репозиторий или читают события Subagent-ов, — exit code 0 с `WORFY_TEST_TIMEOUT_SCALE=6`. Одна из частей сначала была красной: форма ответа `thread/read` в новом скрипте расходилась с записью настоящего Codex; скрипт исправлен, и test-ы, которые его читают, прошли. Новые test-ы прошли с `--repeats 9`: первый запуск окна вопроса был красным по времени на загруженном Mac, повторный один — зелёный. eslint изменённых файлов и проверка типов — exit code 0. 17 mutants красные. Настоящий Codex, приложение, e2e, Windows и `gate fast` не запускались.

- Требование: [Готово, когда](../issues/601-чат-codex-subagent-ы-interrupt-модель.md#готово-когда)

## Проверить себя

### 1. Почему Subagent идущего хода не помечен background task-ом сразу?
Ответ: Пока идёт ход Session, ждут сам ход. Задачей Subagent становится в конце хода, и только если идёт его собственный ход: иначе конец, который не пришёл, держал бы всех.
Строки: `src/main/vendors/codex/subagent-events.ts:124-135`

### 2. Почему возраст thread-а терминала ничего не говорит о его последнем ходе?
Ответ: Codex терминала не уходит вместе с worfy. Долгая молчаливая команда там может идти, поэтому правило смотрит только на thread-ы, которые начал worfy.
Строки: `src/main/vendors/codex/history.ts:136-138`

### 3. Что сломалось бы, если `init` с новой моделью отправлять всегда?
Ответ: `init` делает Session занятой. Опоздавший `model/rerouted` после конца хода сделал бы её занятой навсегда: `result`, который это снимает, уже был.
Строки: `src/main/vendors/codex/items.ts:602-607`
