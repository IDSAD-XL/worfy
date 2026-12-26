# Code story — worfy-polish 481: Сложенная очередь Orchestrator-а помнит, почему ждёт, и два остатка «continue <epic>»

Kind: pr · Epic: worfy-polish · Ticket: 481 · PR: - · Language: ru

## 1. Что было не так

Очередь, которую удержал Interrupt, теряла эту отметку, когда её складывали с другой: заголовок говорил «Held» вместо «Held after Interrupt». Рядом были два остатка: в одной цепочке чат обещал про Epic две противоположные вещи, а Codex при любой причине советовал чинить Profile.

- Требование: [Что происходит и что делаем](../issues/481-a-joined-queue-keeps-why-it-waits.md#что-происходит-и-что-делаем)

## 2. Одно правило для сложенной очереди

Code: `src/main/agent/queue.ts:66-67` · key lines: 67

```ts
/** The mark of an Interrupt for a queue put together of `queues`: kept when one held any of them that brings messages. */
export const interruptIn = (queues: readonly (Pick<QueueSnapshot, 'interrupted'> & { items: readonly unknown[] })[]): Pick<QueueSnapshot, 'interrupted'> => (queues.some((queue) => queue.interrupted === true && queue.items.length > 0) ? { interrupted: true } : {})
```

- Что делает: даёт отметку Interrupt, если она была хотя бы у одной из очередей, в которой есть сообщения; иначе не добавляет ничего.
- Почему здесь: ticket просит одну общую функцию вместо четырёх правил. Тип очереди и её отметки описаны в этом же файле.
- Без него: каждое место складывает по-своему, и новое место снова забудет отметку.
- Требование: [Что происходит и что делаем](../issues/481-a-joined-queue-keeps-why-it-waits.md#что-происходит-и-что-делаем)
- Риски и пробелы test-ов: `MessageQueue.adopt` складывает по своему правилу, оно не менялось.

## 3. Запись Run-а и очередь, которая ждала

Code: `src/main/agent/continuity.ts:520-524` · key lines: 520, 523

```ts
    const joined = [...records.filter((each) => queueOnly(each) && each.nodeId === record.nodeId), record]
    return [
      { ...record, queue: { items: [], held: false } },
      { ...record, runId: null, state: 'idle', paused: true, queue: heldQueue(joined.flatMap((each) => each.queue.items), joined) },
    ]
```

- Что делает: очередь из записи Run-а встаёт за той, что ждала раньше; `heldQueue` считает отметку по обеим.
- Почему здесь: место названо в ticket-е. Соседняя `withWaiting` складывает так же.
- Без него: после перезапуска посреди Run-а человек видит «Held» над очередью, которую удержал сам.
- Требование: [Что происходит и что делаем](../issues/481-a-joined-queue-keeps-why-it-waits.md#что-происходит-и-что-делаем)
- Риски и пробелы test-ов: записи в test-е сделаны вручную; настоящий Run не запускался.

## 4. Очередь, которую отложил Start now

Code: `src/main/agent/orchestrator.ts:665-674` · key lines: 669, 670

```ts
  private keep(entry: Entry, queue: TakenQueue): void {
    if (queue.items.length === 0) return
    const { projectId, nodeId, vendor, account, savedSessionId } = entry
    const before = this.kept.get(projectId)
    const joined = before === undefined ? [queue] : [before, queue]
    const aside: SetAside = { projectId, nodeId, vendor, account, sessionId: savedSessionId, items: joined.flatMap(({ items }) => items), ...interruptIn(joined) }
    this.kept.set(projectId, aside)
    this.deps.setAside?.(aside)
  }

```

- Что делает: хранит отложенную очередь вместе с отметкой и сразу передаёт её в запись живых Session-ов.
- Почему здесь: ticket называет то, что кладёт в `kept` и `setAside`. Отдают очередь `giveKept` и `relaunch`, оба берут отметку отсюда.
- Без него: после Run-а очередь возвращается как «Held», хотя человек прервал ход до Start now.
- Требование: [Что происходит и что делаем](../issues/481-a-joined-queue-keeps-why-it-waits.md#что-происходит-и-что-делаем)
- Риски и пробелы test-ов: пройдены все четыре пути возврата, включая выход worfy посреди Run-а, на поддельном агенте.

## 5. Wave, отпущенная в этом запуске и придержанная человеком

Code: `src/main/agent/continuity.ts:740-751` · key lines: 741, 742

```ts
      // One let go in this run of worfy that a person holds by now is asked about like any other: the chat has told them so (queueChanged).
      if (nodeId === '' && again !== null && (each.tellsOnly !== true || this.outrun.has(projectId))) {
        const reason = this.behind(projectId)
        if (reason !== null) this.held.push(each)
        // Asked in both cases: the Orchestrator may run another Session by now, without that queue.
        this.queueChanged(projectId)
        if (reason !== null) {
          outcomes.push({ projectId, nodeId, kind, outcome: 'interrupted', reason: this.paused(projectId) ? PAUSED_REASON : reason })
          continue
        }
      }
      let outcome: ContinuityOutcome = { projectId, nodeId, kind, outcome: 'skipped', reason: why }
```

- Что делает: если человек держит Wave, отпущенную уже в этом запуске worfy, при снятии паузы она ждёт дальше, а не получает слова «не пойдёт сама».
- Почему здесь: ticket просит решать такую Wave как остальные. Остальные проходят это же условие, а потом `oneWave`.
- Без него: чат сказал «сними сообщение, и Epic пойдёт», потом «Epic сам не пойдёт», и Epic действительно ждал «continue» от руки.
- Требование: [Что происходит и что делаем](../issues/481-a-joined-queue-keeps-why-it-waits.md#что-происходит-и-что-делаем)
- Риски и пробелы test-ов: цепочка пройдена для сообщения и для Interrupt на Claude; на Codex её не гоняли.

## 6. Совет Codex по причине

Code: `src/main/vendors/codex/session.ts:1276-1277` · key lines: 1277

```ts
      const again = 'start the Codex Session again'
      const step = error instanceof AccountUnreadError ? unreadStep(error.unread, again) : `Sign gh in as the Project's GitHub account, then ${again}`
```

- Что делает: для непрочитанного Profile берёт тот же совет, что строка GitHub access, с концом «start the Codex Session again».
- Почему здесь: место названо в ticket-е; причину теперь несёт сама ошибка `AccountUnreadError`.
- Без него: при ненайденном node человек чинит исправный Profile.
- Требование: [Что происходит и что делаем](../issues/481-a-joined-queue-keeps-why-it-waits.md#что-происходит-и-что-делаем)
- Риски и пробелы test-ов: совет держится до следующей проверки строки, та даёт его же с концом «check again».

## 7. Что сознательно не меняли

Код `heldWave` верен, добавлен только test. Wave, которую держат только с прошлого запуска worfy, по-прежнему ждёт человека: так решил ticket 474. Masking и русские страницы не тронуты.

- Требование: [Чего не делаем](../issues/481-a-joined-queue-keeps-why-it-waits.md#чего-не-делаем)

## 8. Как проверено

- Прежний код: exit 1, 15 красных test-ов в пунктах 1, 2 и 4.
- 15 mutant-ов красные, среди них названный в пункте 3.
- Шесть изменённых test-файлов с `--repeats 9`: exit 0. 165 test-файлов затронутых модулей: exit 0.
- `pnpm typecheck`, eslint изменённых файлов, `check-feature-docs`, `check-personal`: exit 0.

- Требование: [Готово, когда](../issues/481-a-joined-queue-keeps-why-it-waits.md#готово-когда)

## Проверить себя

### 1. Человек прервал ход, нажал Start now, написал в Session Run-а ещё одно сообщение и снова нажал Start now. Что скажет заголовок очереди после Run-а?
Ответ: «Held after Interrupt» над обоими сообщениями: отметка первой отложенной очереди переходит на сложенную.
Строки: `src/main/agent/orchestrator.ts:669-670`

### 2. Человек держит Wave с прошлого запуска worfy и в этом ничего не писал. Update отпустил новую Wave на паузе. Пойдёт ли Epic при снятии паузы?
Ответ: нет. В `outrun` этого запуска Project-а нет, условие не выполняется, и чат скажет, что Epic сам не пойдёт.
Строки: `src/main/agent/continuity.ts:741`

### 3. Почему при снятии паузы Wave кладут обратно, а не решают сразу?
Ответ: сообщение человека ещё в очереди. Отправит он его — оно займёт место Epic-а, снимет — Epic пойдёт; решать раньше значит угадывать.
Строки: `src/main/agent/continuity.ts:742-743`
