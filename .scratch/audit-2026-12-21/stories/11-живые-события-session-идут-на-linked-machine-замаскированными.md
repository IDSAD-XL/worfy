# Code story — audit-2026-12-21 11: Живые события Session, side answer и запросы идут на Linked machine замаскированными

Kind: pr · Epic: audit-2026-12-21 · Ticket: 11 · PR: - · Language: ru

## 1. Что было не так

Живые события Session уходили всем клиентам main одинаково, и клиент link-а — такой же клиент. Поэтому вывод tool-а с
ключом, который агент прочитал сам, попадал на Linked machine как есть; маскировалась только история. Ticket называл
одного отправителя, `agent.start`, но `agent.event` рассылали ещё Session Node-ы и Orchestrator, каждый своей строкой.

- Требование: [Что происходит](../issues/11-живые-события-session-идут-на-linked-machine-замаскированными.md#что-происходит)

## 2. Один sink для трёх отправителей

Code: `src/main/agent/client-events.ts:241-256` · key lines: 246, 250, 251

```ts
export function everyClientSink(clients: Broadcast, sessions: () => MaskedSessions = sharedRegistry): EventSink {
  const blocks = new LinkedBlocks()
  const linked = (sessionId: string, event: AgentEvent): AgentEvent | null => {
    const registry = sessions()
    const session = registry.get(sessionId)
    if (event.type !== 'delta') return maskedForLinked(registry, session, event, shapeOf(event))
    return masks(registry) ? blocks.next(sessionId, event, () => linkedMasking(registry, session)) : event
  }
  return (sessionId, event) => {
    blocks.take(sessionId, event)
    sendToClients(clients, agentEvent, { sessionId, event }, () => {
      const masked = linked(sessionId, event)
      return masked === null ? null : { sessionId, event: masked }
    })
  }
}
```

- Что делает: окно получает событие без изменений, Linked machine — событие, замаскированное таблицей Session и detector-ами Project-а. `delta` идёт отдельным путём (шаг 4).
- Почему здесь: Ticket требует тот же путь, что у истории (`historyMaskers`). Отдельный модуль нужен, чтобы `src/main/agent` не импортировал handler-ы из `src/main/ipc/agent.ts`; два других отправителя добавлены по решению Orchestrator-а.
- Без него: маскировались бы только Session из `agent.start`, а события Session Node-ов и Orchestrator-а шли бы с реальными значениями.
- Требование: [Что делаем, п. 1](../issues/11-живые-события-session-идут-на-linked-machine-замаскированными.md#что-делаем)
- Риски и пробелы test-ов: новый отправитель, который вызовет `emit` сам, обойдёт sink; test проверяет только три известных.

## 3. Ошибка маскировки не доходит до других клиентов

Code: `src/main/agent/client-events.ts:139-157` · key lines: 142, 150, 154

```ts
export function sendToClients<C extends IpcContract[EventName]>(clients: Broadcast, channel: C, payload: Parameters<typeof emit<C>>[2], linked: () => typeof payload | null): void {
  let made: { payload: typeof payload | null } | undefined
  clients((target) => {
    if (!isRemoteCall({ sender: target })) {
      emit(target, channel, payload)
      return
    }
    try {
      if (made === undefined) {
        // Set first: what failed once is not tried again for the next Linked machine.
        made = { payload: null }
        made = { payload: linked() }
      }
      if (made.payload !== null) emit(target, channel, made.payload)
    } catch (error) {
      console.warn(`[masking] an event of ${channel.name} was not sent to a Linked machine`, error)
    }
  })
}
```

- Что делает: маскирует один раз, сколько бы Linked machine ни слушало; ошибка пишется в log, событие на Linked machine не уходит. Пока Linked machine нет, маскировка не вызывается.
- Почему здесь: п. 2 «Что делаем»; тем же путём уходит side answer.
- Без него: ошибка хранилища либо останавливала бы рассылку, либо отдавала бы реальное значение.
- Требование: [Что делаем, п. 2](../issues/11-живые-события-session-идут-на-linked-machine-замаскированными.md#что-делаем)
- Риски и пробелы test-ов: пропущенное событие на Linked machine ничем не показано, только строкой в log этой Machine.

## 4. Значение, разрезанное между двумя событиями

Code: `src/main/agent/client-events.ts:222-237` · key lines: 225, 229, 232

```ts
  next(sessionId: string, event: DeltaEvent, masking: () => LinkedMasking): DeltaEvent | null {
    const block = this.bySession.get(sessionId)?.get(this.key(event.parentToolUseId, event.kind))
    if (block === undefined) return null
    const whole = block.text.slice(0, block.text.lastIndexOf('\n') + 1)
    if (whole.length === block.read) return null
    block.read = whole.length
    const { masker, values } = masking()
    if (longValueBegan(whole, values)) return null
    // Not saved: a key still being written would leave one value in the table for each of its lines.
    const masked = masker.text(whole)
    const settled = masked.slice(0, masked.lastIndexOf('\n', masked.length - 2) + 1)
    if (settled.length <= block.sent.length || !settled.startsWith(block.sent)) return null
    const text = settled.slice(block.sent.length)
    block.sent = settled
    return { ...event, text }
  }
```

- Что делает: берёт целые строки блока с самого начала, маскирует их вместе и отдаёт новое, придержав последнюю строку. Если могло начаться значение на несколько строк, остаток ждёт события `text`.
- Почему здесь: `delta` — тоже живое событие с текстом, а половину ключа ни один detector не узнаёт.
- Без него: ключ, разрезанный между двумя `delta`, собирался бы в окне Linked machine целиком.
- Требование: [Что делаем, п. 1](../issues/11-живые-события-session-идут-на-linked-machine-замаскированными.md#что-делаем)
- Риски и пробелы test-ов: печатающийся текст на Linked machine отстаёт на строку. Блок маскируется с начала на каждой новой строке; на блоке в тысячи строк время не измерено.

## 5. Выбранное имя возвращается настоящим

Code: `src/main/agent/client-events.ts:110-114` · key lines: 111, 112, 113

```ts
function fromLinked(sessions: MaskedSessions, session: Session, name: string, real: readonly string[]): string {
  const [found, ...others] = new Set(real.filter((each) => maskedForLinked(sessions, session, each, TEXT_SHAPE) === name))
  if (others.length > 0) throw new Error(`${name} names more than one thing of this Session once masked: choose it in worfy on the Machine of the Session`)
  return found ?? name
}
```

- Что делает: имя, которое Linked machine видела замаскированным, заменяет настоящим. Им пользуются `picksFromLinked` (подпись варианта ответа) и `serversFromLinked` (имя MCP server-а в `agent.mcpAction` и `agent.mcpAllowAll`). Два одинаковых после маскировки имени — отказ.
- Почему здесь: Session ищет вариант и server по настоящему имени. Имена маскируются заново в момент ответа, поэтому server, который за это время исчез, просто не найдётся.
- Без него: с Linked machine нельзя было бы выключить server, в имени которого есть слово из списка Project-а, или ответить на вопрос с таким вариантом.
- Требование: [Готово, когда, п. 2](../issues/11-живые-события-session-идут-на-linked-machine-замаскированными.md#готово-когда)
- Риски и пробелы test-ов: текст в поле Other не переводится обратно: placeholder, вписанный туда рукой, уйдёт агенту как есть.

## 6. Что сознательно не меняли

- `masking.ts` и `model-line.ts`: их правит PR #3217.
- `asks.changed` и `asks.get`, уведомления link-а (`src/main/notify.ts`), ошибка Session в `sessions.changed` и `orchestrator.changed`: файлы вне Ticket-а. Эти тексты идут на Linked machine без маскировки; так сказано в `masking.md` и в «Итог».

## 7. Как проверено

- `node scripts/vitest-electron.mjs test/contract/masking-link.test.ts test/contract/client-events-senders.test.ts` — на коде `main` exit 1 (38 test-ов красные, значение есть на обоих клиентах), после правки exit 0, с `--repeats 9` тоже exit 0.
- Каждый вид события в test-е обязателен по типу: новый вид не компилируется, пока его не добавят в список.
- 29 mutant-ов, каждый exit 1; среди них пять, которые пережили первый review.
- `gate fast` не запускался: полный прогон на трёх системах делает CI.

## Проверить себя

### 1. Почему `delta` копится и тогда, когда Linked machine не подключена?
Ответ: она может подключиться посреди значения. Без начала блока остаток ключа не узнал бы ни один detector, и он ушёл бы открытым текстом.
Строки: `src/main/agent/client-events.ts:241-256`

### 2. Хранилище Masking не отвечает. Что получат окно и Linked machine?
Ответ: окно — событие как всегда, Linked machine — ничего; в log этой Machine появится строка.
Строки: `src/main/agent/client-events.ts:139-157`

### 3. Почему последняя целая строка блока придерживается?
Ответ: значение из списка слов Project-а может продолжиться на следующей строке; отданную строку уже не вернуть.
Строки: `src/main/agent/client-events.ts:222-237`
