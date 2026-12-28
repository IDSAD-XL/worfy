# Code story — worfy-polish 529: Чат Codex виден после перезапуска, обновляется сам и заканчивает прерванные вызовы

Kind: pr · Epic: worfy-polish · Ticket: 529 · PR: - · Language: ru

## 1. Что было не так

Окно читало thread Codex один раз, при открытии. Сразу после старта worfy main ещё не знал thread-ов Codex, поэтому чат оставался пустым, а добавленное
в терминале не появлялось. Вызов MCP tool, прерванный через Interrupt, показывался как «running» всегда. Упавший ход после перезапуска не говорил причину.

- Требование: [Что получает человек](../issues/529-codex-chat-after-restart-and-from-a-terminal.md#что-получает-человек)

## 2. Когда читать снова

Code: `src/renderer/claude-home/reread.ts:40-47` · key lines: 41, 42, 44

```ts
    due: (modifiedAt, got) => {
      const news = seen === undefined ? got !== 'found' || readAt < modifiedAt + TOLD_IN_MS : seen !== modifiedAt || !sure
      const due = news || stale || got === 'missing'
      // Another read of the same `modifiedAt` comes a whole poll later, also by the clock of a Linked machine that runs ahead.
      if (due) sure = seen === modifiedAt || Date.now() >= modifiedAt + TOLD_IN_MS
      seen = modifiedAt
      return due
    },
```

- Что делает: по `modifiedAt` из истории решает, читать ли thread ещё раз. Поводы: история впервые назвала Session, время изменилось, прошлое чтение не удалось или main ещё не знал thread.
- Почему здесь: ticket просит одно и то же для чата и для Sequence, поэтому правило лежит отдельно от обоих.
- Без него: либо чат остаётся таким, каким его прочли при открытии, либо каждый список раз в 30 секунд читает thread целиком.
- Требование: [Что делаем](../issues/529-codex-chat-after-restart-and-from-a-terminal.md#что-делаем)
- Риски и пробелы test-ов: Codex говорит время целыми секундами. Чтение, начатое в ту же секунду, повторяется один раз; это проверено на поддельных часах, не на живом Codex.

## 3. Что делает открытый чат

Code: `src/renderer/claude-home/useClaudeHome.ts:643-653` · key lines: 646, 651, 652

```ts
  const recorded = (modifiedAt: number): void => {
    // What the read under way gets decides.
    if (running) {
      waiting = modifiedAt
      return
    }
    const { found, error } = current()
    // Codex gives a killed turn no end until another turn follows it: its call shows as running until then.
    if (found && pastOnly.has(key) && !openCall(whole)) return
    if (rule.due(modifiedAt, found ? 'found' : error === undefined ? 'missing' : 'failed')) follow()
  }
```

- Что делает: получает от истории время изменения thread-а. Пока идёт чтение, время ждёт его конца. У Session, которую чат ведёт живыми событиями, прошлое перечитывается, только пока в нём есть вызов без конца; ещё одно чтение делает `wentLive`, когда Session становится живой.
- Почему здесь: ticket называет этот файл; `refreshAll` в нём же раздаёт время изменения открытым чатам.
- Без него: список Codex обновляется, а чат об этом не узнаёт.
- Требование: [Что делаем](../issues/529-codex-chat-after-restart-and-from-a-terminal.md#что-делаем)
- Риски и пробелы test-ов: добавленное в терминале видно примерно через минуту, потому что main отвечает прошлым списком и спрашивает Codex следом.

## 4. Строки остаются на местах

Code: `src/renderer/claude-home/reread.ts:58-75` · key lines: 62, 69, 74

```ts
export function inShownOrder(shown: readonly AgentEvent[], fresh: readonly AgentEvent[]): readonly AgentEvent[] {
  if (shown.length === 0) return fresh
  const results = new Map<string, AgentEvent>()
  for (const event of fresh) if (event.type === 'tool_result') results.set(event.toolUseId, event)
  const others = fresh.filter((event) => event.type !== 'tool_result')
  const ordered: AgentEvent[] = []
  const placed = new Set<AgentEvent>()
  const calls = new Set<string>()
  let next = 0
  for (const event of shown) {
    const now = event.type === 'tool_result' ? (calls.has(event.toolUseId) ? results.get(event.toolUseId) : undefined) : others[next++]
    if (now === undefined || placed.has(now)) return fresh
    if (now.type === 'tool_use') calls.add(now.id)
    placed.add(now)
    ordered.push(now)
  }
  return [...ordered, ...fresh.filter((event) => !placed.has(event))]
}
```

- Что делает: ставит заново прочитанный thread в том порядке, в котором окно его уже показывает. Результат вызова, который закончился позже, идёт после показанного, а строка находит его по id.
- Почему здесь: ticket требует, чтобы место чтения не прыгало, а результат параллельного вызова не терялся. Ключ строки — номер её события.
- Без него: результат, вставший сразу за своим вызовом, сдвигает номера всех строк ниже, и окно теряет место чтения.
- Требование: [Что делаем](../issues/529-codex-chat-after-restart-and-from-a-terminal.md#что-делаем)
- Риски и пробелы test-ов: если thread урезали, порядок не сходится, и берётся новый текст как есть. Прокрутка в настоящем окне не снималась: test проверяет ключи строк и то, что transcript не открыт заново.

## 5. Конец вызова, который Codex не прислал

Code: `src/main/vendors/codex/items.ts:359-377` · key lines: 364, 371, 373

```ts
  private endCalls(notification: ServerNotification): ThreadItem[] {
    let turn: string | null = null
    let all = true
    if (notification.method === 'turn/completed') {
      turn = notification.params.turn.id
      all = notification.params.turn.status === 'interrupted' || notification.params.turn.status === 'failed'
    } else if (notification.method === 'error' && !notification.params.willRetry) turn = notification.params.turnId
    else if (notification.method !== 'thread/closed') return []
    const { threadId } = notification.params
    const cut: ThreadItem[] = []
    for (const [id, each] of this.started) {
      if (each.threadId !== threadId || (turn !== null && this.turnOf(each.turnId) !== this.turnOf(turn))) continue
      if (!all && each.item.type !== 'mcpToolCall') continue
      this.started.delete(id)
      this.cutOff.add(id)
      cut.push(each.item)
    }
    return cut
  }
```

- Что делает: когда ход кончился, забирает его открытые вызовы; каждый получает `tool_result` с `cutOff`. После завершённого хода так кончаются только вызовы MCP.
- Почему здесь: ticket называет `endCalls`; раньше она забывала вызовы молча.
- Без него: вызов крутится в чате, хотя ход давно окончен. Без `cutOff` поздний конец дал бы второй результат.
- Требование: [Что делаем](../issues/529-codex-chat-after-restart-and-from-a-terminal.md#что-делаем)
- Риски и пробелы test-ов: записи прерванного вызова MCP от живого Codex нет, test идёт на сценарии fake app-server. Вывод прерванной команды, пришедший позже, живой чат не покажет.

## 6. Почему ход кончился, после перезапуска

Code: `src/main/vendors/codex/history.ts:203-208` · key lines: 204, 206, 207

```ts
function turnEnd(thread: Thread, turn: Turn, items: CodexItems): AgentEvent[] {
  if ((turn.status !== 'failed' && turn.status !== 'interrupted') || mayRun(thread.turns, turn)) return []
  const root = turn.rootTurnId === turn.id ? undefined : thread.turns.find(({ id }) => id === turn.rootTurnId)
  if (root?.items.some(({ type }) => type === 'enteredReviewMode') === true) return []
  return items.take({ method: 'turn/completed', params: { threadId: thread.id, turn } })
}
```

- Что делает: для упавшего или прерванного хода из истории строит тот же `result`, что даёт живой чат.
- Почему здесь: ticket называет `history.ts`, `turn.error` и `turn.status`.
- Без него: под сообщением человека пусто. Без проверки `/review` каждый удачный review читался бы как прерванный: так Codex записывает его внутренний ход.
- Требование: [Что делаем](../issues/529-codex-chat-after-restart-and-from-a-terminal.md#что-делаем)
- Риски и пробелы test-ов: проверено на записях упавшего и прерванного хода и на записи целого thread-а с `/review`.

## 7. Ход, который ещё идёт в терминале

Code: `src/main/vendors/codex/history.ts:190-195` · key lines: 191, 194

```ts
function mayRun(turns: readonly Turn[], turn: Turn): boolean {
  const open = (each: Turn): boolean => each.status === 'inProgress' || (each.status === 'interrupted' && typeof each.completedAt !== 'number' && (each.error ?? null) === null)
  const root = turns.find(({ id }) => id === turn.rootTurnId) ?? turn
  const last = turns.at(-1)
  return open(turn) && open(root) && (turn === last || root === last)
}
```

- Что делает: последний ход thread-а, конец которого не записан, считает идущим. Ход внутри `/review` идёт, пока идёт сам review.
- Почему здесь: worfy читает thread своим app-server-ом, а тот отдаёт чужой идущий ход как `interrupted` без времени конца. Это нашёл review, форма видна в `threads.jsonl`.
- Без него: под работающим чатом при каждом чтении стоит «Interrupted», а команда читается как «Cut off».
- Требование: [Что делаем](../issues/529-codex-chat-after-restart-and-from-a-terminal.md#что-делаем)
- Риски и пробелы test-ов: ход, убитый вместе с Codex, выглядит так же. Его вызов показан идущим до следующего хода. Живой Codex в терминале не проверялся.

## 8. Упавший ход и то же сообщение после Resume

Code: `src/renderer/session/store.ts:936-947` · key lines: 940

```ts
  for (let at = cut - 1; at >= 0; at -= 1) {
    const event = past[at] as AgentEvent
    if (identity(event) !== null) break
    // Codex tells the end of a turn in whole seconds: one of the second the live events began in may be theirs.
    if (event.type === 'result' && event.at !== undefined && event.at + 1000 <= liveFrom) break
    const text = typed(event)
    if (text === null) continue
    const left = opening.get(text) ?? 0
    if (left === 0) break
    opening.set(text, left - 1)
    start = at
  }
```

- Что делает: идёт назад от живых событий и убирает из прошлого сообщения, которые уже есть среди живых. На конце хода, который старше живых событий, останавливается.
- Почему здесь: правило склейки прошлого и живого живёт в этой функции; случай нашёл review.
- Без него: человек повторил то же сообщение, и прошлый ход вместе с причиной пропадает из чата.
- Требование: [Что делаем](../issues/529-codex-chat-after-restart-and-from-a-terminal.md#что-делаем)
- Риски и пробелы test-ов: Codex даёт конец хода целыми секундами, поэтому конец в ту же секунду считается живым.

## 9. Что сознательно не меняли

- План хода, модель после `model/rerouted` в шапке и ledger, `warning` и Interrupt сразу после `/compact` только описаны в «Итоге».
- Claude Code Session по-прежнему следует за событиями своего файла: правило касается только Vendor-а без файлов.

## 10. Как проверено

- `node scripts/vitest-electron.mjs` на test-ах изменённых модулей и правил repository: 162 файла в первом круге, exit 0 (19 сначала упали по времени на перегруженном Mac и прошли при повторе); 92 файла после правок review, exit 0.
- Проверка типов четырёх проектов TypeScript 7 exit 0; eslint изменённых файлов exit 0.
- Пункты 1–4 красные без исправления; 8 mutant-ов первого круга и 9 второго, все пойманы.
- Не запускались gate целиком, e2e, окно приложения, Windows и настоящий Codex.

## Проверить себя

### 1. Почему открытая Session, которая стоит, не создаёт новых чтений, хотя окно спрашивает список каждые 30 секунд?
Ответ: список несёт `modifiedAt`. Пока время то же, а прошлое чтение удалось, правило отвечает «нет».
Строки: `src/renderer/claude-home/reread.ts:40-47`

### 2. Ход завершился, а его команда ещё идёт. Почему она не получает «Cut off», а вызов MCP получает?
Ответ: команда может работать в фоне, и Codex пришлёт её конец позже. Вызов MCP вне своего хода жить не может.
Строки: `src/main/vendors/codex/items.ts:359-377`

### 3. Почему прерванный ход внутри `/review` не показывает «Interrupted»?
Ответ: Codex записывает этот ход прерванным и тогда, когда review прошёл. Его узнают по корневому ходу с `enteredReviewMode`.
Строки: `src/main/vendors/codex/history.ts:203-208`
