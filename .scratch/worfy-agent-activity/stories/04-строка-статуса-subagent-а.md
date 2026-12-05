# Code story — worfy-agent-activity 04: Строка статуса работающего Subagent-а: Subagent Node, Subagents rail, строка Subagent-а в transcript

Kind: pr · Epic: worfy-agent-activity · Ticket: 04 · PR: - · Language: ru

## 1. Что было не так

Subagent Node, Subagents rail и строка Subagent-а в transcript показывали только `running` и время. Что Subagent
делает сейчас, не было видно, хотя его шаги уже приходят в поток Session (spike, Ticket 01). Шаги Subagent-а Codex
worfy получал, но отбрасывал.

- Требование: [Что происходит](../issues/04-строка-статуса-subagent-а.md#что-происходит)

## 2. Codex: шаги thread-а Subagent-а выходят наружу под его id

Code: `src/main/vendors/codex/items.ts:264-284` · key lines: 275, 280, 283

```ts
  follow(notification: ServerNotification): AgentEvent[] {
    if (notification.method === 'turn/started') this.startedTurns.add(notification.params.turn.id)
    if (notification.method === 'item/started' || notification.method === 'item/completed') this.rememberModel(notification.params.item)
    if (notification.method === 'thread/tokenUsage/updated') {
      const thread = notification.params.threadId
      this.usage(notification.params, thread, this.subagentModels.get(thread)?.model ?? this.context.model())
    }
    if (notification.method === 'item/started') {
      const use = toolUse(notification.params.item)
      if (use === null) return []
      this.started.set(notification.params.item.id, notification.params.item)
      return SUBAGENT_STEPS.has(notification.params.item.type) ? [{ ...use, parentToolUseId: notification.params.threadId }] : []
    }
    if (notification.method !== 'item/completed') return []
    const { item, threadId } = notification.params
    const wasStarted = this.started.delete(item.id)
    const result = SUBAGENT_STEPS.has(item.type) ? toolResult(item) : null
    if (result === null) return []
    const use = wasStarted ? null : toolUse(item)
    return [...(use === null ? [] : [{ ...use, parentToolUseId: threadId }]), { ...result, parentToolUseId: threadId }]
  }
```

- Что делает: команда, правка файла или вызов MCP в thread-е Subagent-а становится `tool_use` при старте и
  `tool_result` при конце, с `parentToolUseId` = id thread-а. Item, который кончился без старта, даёт оба события
  сразу, как у `take()`. Approvals по-прежнему находят свой item: `started` ведётся как раньше. `CodexSession.notified`
  шлёт эти события дальше (`src/main/vendors/codex/session.ts:686`).
- Почему здесь: Ticket называет `items.follow` и `notified` в «Где в коде»; «Итог» Ticket-а 01: «`items.follow` должен
  отдавать эти item-ы наружу». Почему id thread-а: дерево Subagent-ов Codex знает Subagent-а по `agentId` — это id его
  thread-а (`src/main/vendors/codex/subagents.ts`).
- Без него: у Subagent-а Codex не было бы ни одного шага в окне, и строки тоже.
- Требование: [Что строить](../issues/04-строка-статуса-subagent-а.md#что-строить), пункт 1
- Риски и пробелы test-ов: `collabAgentToolCall` Subagent-а шагом не считается (`SUBAGENT_STEPS`). Main-модули, которые
  читают `tool_use` без проверки `parentToolUseId`, теперь видят и шаги Subagent-ов Codex — как давно видят шаги
  Subagent-ов Claude Code. Настоящий Codex не запускался: test-ы идут на скрипте fake и на записи `subagent.jsonl`.

## 3. Строки Session-а: по одному новому событию, объект строки сохраняется

Code: `src/renderer/claude-home/subagents.ts:355-363` · key lines: 355, 359, 362

```ts
export const subagentLineKey = (info: Pick<SubagentInfo, 'toolUseId' | 'agentId'>): string | null => info.toolUseId ?? info.agentId

/** What the Subagent `info` of the Session `sessionId` does now; null when it does not run or its Session sent no step. */
export function useSubagentLine(sessionId: string | null | undefined, info: Pick<SubagentInfo, 'toolUseId' | 'agentId' | 'status'>): AgentStatusLine | null {
  const id = info.status === 'running' ? (sessionId ?? null) : null
  const key = subagentLineKey(info)
  const ids = useMemo(() => (id === null ? [] : [id]), [id])
  return useSessions(ids, (logs) => (id === null || key === null ? null : (subagentLinesOf(id, logs[id]).get(key) ?? null)))
}
```

- Что делает: Node берёт строку своего Subagent-а из событий Session в store окна. Ключ — id вызова Agent (Claude
  Code) или id thread-а (Codex). Строка есть только у `running`: шаг без ответа не переживает конец Subagent-а.
  `subagentLinesOf` держит на каждую Session свой `statusTracker` и отдаёт тот же объект строки, пока она не
  изменилась, поэтому Node перерисовывается только от своей строки. Session, чьё последнее событие — `state: closed`,
  свой tracker отпускает (review r1). Rail проверяет `running` так же (`SubagentsRail.tsx:151`).
- Почему здесь: Ticket называет `src/renderer/claude-home/subagents.ts` («Subagent-ы на Canvas»); там же уже строится
  дерево из тех же событий. Источник по «Итог» Ticket-а 01.
- Без него: Subagent Codex, у которого `toolUseId` нет, остался бы без строки; без проверки `running` строка
  Subagent-а Codex висела бы после его конца — у Codex в live нет события «Subagent кончил».
- Требование: [Что строить](../issues/04-строка-статуса-subagent-а.md#что-строить), пункты 1 и 2
- Риски и пробелы test-ов: события store — только пришедшие в это окно. Окно, открытое посреди шага, видит строку со
  следующего шага. Session вне worfy строк не получает, как и требует Ticket.

## 4. Subagent Node: строка на месте последней строки

Code: `src/renderer/canvas/nodes/SubagentNode.tsx:159-169` · key lines: 162, 163

```tsx
              <StatusChip status={agent.verdict === 'VERIFIED' ? 'done' : 'blocked'} label={agent.verdict} />
            </span>
          ) : null}
          {step !== null ? (
            <SubagentStatusLine line={step} testId="subagent-line" style={styles.step} />
          ) : (
            <span style={styles.clip} title={agent.summary ?? undefined}>
              {summaryText}
            </span>
          )}
        </div>
```

- Что делает: пока Subagent работает, последняя строка Node-а — его строка статуса, обрезанная по ширине; полный
  текст в tooltip. Метка `quiet N min` остаётся перед ней. Без строки — то, что было: что поручили или ответ.
- Почему здесь: Ticket называет `SubagentNode.tsx`. Почему на месте последней строки, а не новой: размер Node-а
  260 на 84 не менялся — это выбор этого Ticket-а.
- Без него: Node не показывал бы строку.
- Требование: [Что строить](../issues/04-строка-статуса-subagent-а.md#что-строить), пункты 1 и 2
- Риски и пробелы test-ов: jsdom не меряет ширину — обрезку по ширине Node-а test не видит; обрезку аргумента до 48
  знаков видит.

## 5. Transcript: строка на месте `running`, только у live Session

Code: `src/renderer/session/Transcript.tsx:866-874` · key lines: 870, 872, 874

```tsx
  // tracker takes in only the events that came since the last render (agent-status.ts, worfy-agent-activity 02).
  // The same status gives the line of each working Subagent of a live Session (worfy-agent-activity ticket 04); a
  // transcript read from a file has none.
  const [trackStatus] = useState(statusTracker)
  const live = sessionId !== null
  const agentStatus = useMemo(() => (live || (inProduct && working) ? trackStatus(events, firstIndex) : null), [live, inProduct, working, events, firstIndex, trackStatus])
  const status = useMemo(() => (inProduct && working && agentStatus !== null ? advisorLine(agentStatus) : null), [inProduct, working, agentStatus])
  // A row's line redraws only when its own text or step changes (SubagentStatusLine).
  const subagentLines = useMemo(() => (live && agentStatus !== null ? agentStatusLines(agentStatus).subagents : NO_SUBAGENT_LINES), [live, agentStatus])
```

- Что делает: тот же `statusTracker`, что даёт строку Product Session, теперь даёт и строки Subagent-ов — у live
  Session (`sessionId` задан). Строки идут в context, и `SubagentStatus` ставит строку на место `running` у вызова
  Agent и у строки `subagent`: ищет по id вызова, потом по id задачи.
- Почему здесь: Ticket называет `Transcript.tsx` («строка Subagent-а в transcript»). Почему только live: transcript из
  файла — Session вне worfy, а для неё «статус, как сейчас» («Что происходит»).
- Без него: строка в transcript не появилась бы; без проверки `live` transcript из файла показал бы «Thinking…» у
  Subagent-а, который мог давно кончиться.
- Требование: [Что строить](../issues/04-строка-статуса-subagent-а.md#что-строить), пункты 1 и 2
- Риски и пробелы test-ов: строка задачи `local_bash` строки не получает — её `toolUseId` не thread шагов; сама эта
  строка в transcript остаётся до Ticket-а 05.

## 6. Что сознательно не меняли

- Ответ `claudeHome.subagents` для Linked machine: строк в нём нет. Linked machine получает события Session-а по
  `agent.event` и рисует те же строки сама; так ответ не меняется и помещается в сообщение Link, как раньше. Ticket
  просил строки в ответе — расхождение записано в «Итог».
- Разбор `task_progress` (`src/shared/vendors/claude/events.ts`): строка строится из `tool_use` и `tool_result`;
  отдельное событие на шаг удвоило бы события Subagent-ов в окне.
- Отдельная строка задачи `local_bash` в transcript — Ticket 05.

## 7. Как проверено

- Новые test-ы до правки: 6 из 7 в `test/unit/subagent-nodes.test.tsx` упали (седьмой, Session вне worfy, зелёный),
  2 в `test/unit/codex-items.test.ts` и 1 в `test/contract/codex-session.test.ts` — exit 1. После правки — exit 0.
- Семь mutant-ов своего кода, каждый красный: нет проверки `running`; строки и у transcript-а из файла; ключ без
  `agentId`; в rail нет переноса; `collabAgentToolCall` как шаг; `tool_result` Codex без thread-а; таймер не
  начинается заново с новым шагом.
- Review r1 (`REJECTED`, одна находка medium): в rail mutant без проверки `running` выживал — test был только для
  Claude Code, где строку снимает и событие `subagent finished`. Добавлен test rail-а с Subagent-ами Codex `done` и
  `running`, у обоих live-шаг thread-а. Ещё три test-а по находкам low: строка `subagent` из истории Codex находится
  по id thread-а; шаг `mcpToolCall` Subagent-а Codex; закрытая Session отпускает tracker строк, а после resume строки
  снова есть. Четыре mutant-а, каждый роняет свой test: в rail нет проверки `running`; нет запасного поиска по
  `run.taskId`; `mcpToolCall` не шаг; закрытая Session держит tracker.
- Все unit и contract test-ы затронутых модулей — 51 файл, 1412 test-ов, exit 0. `pnpm typecheck`, `pnpm lint` —
  exit 0. Gate fast не запускался по брифу; `pnpm test` целиком гонит CI.

## Проверить себя

1. Почему строка Subagent-а Codex ищется по `agentId`, а Claude Code — по `toolUseId`?
   - Ответ: шаги Claude Code несут id вызова Agent, а Codex-шаги main отдаёт с id thread-а Subagent-а, и именно этот
     id дерево Codex хранит в `agentId`.
   - Строки: `src/renderer/claude-home/subagents.ts:355`, `src/main/vendors/codex/items.ts:283`
2. Что убирает строку Subagent-а Codex, если в live нет события о его конце?
   - Ответ: статус дерева: строка видна только у `running`, а дерево Codex main перечитывает, пока Subagent работает.
   - Строки: `src/renderer/claude-home/subagents.ts:359`, `src/renderer/session/rail/SubagentsRail.tsx:151`
3. Почему transcript из файла не показывает строк, хотя его события тоже можно провести через `statusTracker`?
   - Ответ: это Session вне worfy; её шаг без ответа мог давно кончиться, и Ticket требует для неё прежний вид.
   - Строки: `src/renderer/session/Transcript.tsx:870`, `src/renderer/session/Transcript.tsx:874`

## 8. Что нашёл review и что осталось

> VERIFIED
>
> Narrow round 2 of worfy-agent-activity 04 (the status line of a working Subagent), head 7a98141d4, two lenses.
>
> Round-1 finding fixed and confirmed: the med — no rail test that a finished Codex Subagent's line goes. The new test test/unit/subagent-nodes.test.tsx:1060 goes red on the mutant that survived round 1 (no `info.status === 'running'` check in SubagentsRail.tsx), both lenses.
> Round-1 lows fixed, each with a red mutant: a Codex history row finds its line by `run.taskId` (Transcript.tsx, test subagent-nodes.test.tsx:1126); `mcpToolCall` steps of a Codex Subagent pass out under the thread id (codex-items.test.ts:396).
> New behaviour in the delta, checked: subagentLinesOf drops the line tracker of a Session whose last event is `state: closed` (src/renderer/claude-home/subagents.ts:317-321); no lines are lost (a `closed` event already cleared Subagent lines in agent-status), a resumed Session rebuilds the tracker once and then counts per event; while closed the call is O(1). Test «a closed Session lets its lines go; resumed…» goes red without the check.
> Deviations of round 1 stay accepted: (a) a Linked machine draws the lines from `agent.event`, the `claudeHome.subagents` answer is unchanged; (b) task_progress counters are not parsed.
>
> Ran: node scripts/vitest-electron.mjs on the unit and contract tests of the touched modules (subagent-nodes, codex-items, codex-session, agent-status, subagent-trees, session-view, session-rail-discovery and others; 572/572 in the correctness lens) exit 0; pnpm typecheck exit 0; 6 mutants exit 1, trees restored. Not run: real Codex or Claude Code, Electron, a Linked machine (by rule); the full suite runs in CI.
>
> Review depth: medium — ticket «Кто:» line
> Review tokens: 345642

Code: `test/unit/subagent-nodes.test.tsx:1060-1060` · key lines: 1060

```tsx
  it('the rail: a Codex Subagent the tree says is done shows no line, though a step of its thread came; a running one beside it does', async () => {
```

Code: `src/renderer/claude-home/subagents.ts:317-321` · key lines: 317

```ts
const closed = (events: readonly AgentEvent[]): boolean => {
  const last = events.at(-1)
  return last?.type === 'state' && last.state === 'closed'
}

```
