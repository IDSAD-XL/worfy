# Code story — worfy-agent-activity 06: Строка статуса на карточке Ticket-а через Binding, в любом режиме: Autopilot run, ручная волна, Session, привязанная вручную

Kind: pr · Epic: worfy-agent-activity · Ticket: 06 · PR: - · Language: ru

## 1. Что было не так

Карточка Ticket-а весь ход стояла на Implementing. Что делает агент, на ней не было видно, хотя строка статуса уже
есть у Session (Ticket 03) и у Subagent-а (Ticket 04), а Binding уже связывает агента с Ticket-ом.

- Требование: [Что происходит](../issues/06-строка-статуса-на-карточке-ticket-а.md#что-происходит)

## 2. Какие агенты привязаны к Ticket-у: те же Binding-и, что у линий Canvas-а

Code: `src/renderer/canvas/sources/workflow-bindings.ts:106-117` · key lines: 109, 113, 115

```ts
export function ticketAgentsOf(bindings: ReadonlyMap<string, Binding>, subagents: readonly PresentSubagent[]): Record<string, BoundAgent[]> {
  const byTicket: Record<string, BoundAgent[]> = {}
  const add = (binding: Binding | undefined, agent: BoundAgent) => {
    if (binding?.target.kind !== 'ticket') return
    const key = ticketKey(binding.target.epic, binding.target.num)
    ;(byTicket[key] ??= []).push(agent)
  }
  for (const [key, binding] of bindings) if (!key.includes('/')) add(binding, { sessionId: key, agentId: null, lineKey: null })
  for (const subagent of subagents)
    if (subagent.running && subagent.lineKey !== undefined) add(bindings.get(agentKey(subagent.sessionId, subagent.agentId)), { sessionId: subagent.sessionId, agentId: subagent.agentId, lineKey: subagent.lineKey })
  return byTicket
}
```

- Что делает: из разрешённых Binding-ов собирает по каждому Ticket-у список агентов: каждую привязанную Session и
  каждый работающий Subagent с Node-ом на Canvas, с id, по которому у Subagent-а идут шаги. Binding к Epic-у Ticket-у
  агента не даёт. Источник публикует этот список в store (`setTicketAgents`, строка 255) в effect-е.
- Почему здесь: Ticket называет `workflow-bindings.ts` в «Где в коде» и требует «Нового источника связи нет»; этот
  файл уже разрешает Binding-и агентов на плоскости для линий.
- Без него: карточке неоткуда узнать своих агентов, кроме второго разрешения Binding-ов на каждую карточку.
- Требование: [Что строить](../issues/06-строка-статуса-на-карточке-ticket-а.md#что-строить), пункт 1
- Риски и пробелы test-ов: Subagent без Node-а (скрыт, его Session не на плоскости) строки не даёт. Путь Subagent-а
  от его Node-а (`presentSubagents`, id шагов — вызов Agent) до строки на карточке проверяет unit test (review r1);
  сам effect публикации (`setTicketAgents` в `useBindingAnchors`) в unit test-ах не исполняется — его проверяет e2e.

## 3. Строка одного агента и выбор между двумя

Code: `src/renderer/canvas/ticket-agent-line.ts:90-110` · key lines: 91, 92, 94, 97, 108

```ts
function agentLine(agent: BoundAgent, views: Readonly<Record<string, SessionNodeView>>, logs: SessionLogs): AgentStatusLine | null {
  if (agent.agentId !== null) return agent.lineKey === null ? null : (subagentLinesOf(agent.sessionId, logs[agent.sessionId]).get(agent.lineKey) ?? null)
  const view = turnView(views, agent.sessionId)
  if (view === undefined) return null
  const status = mainStatus(view.sessionId, logs[view.sessionId])
  // A window opened during the wait has no event of the open request: main's state says the Session waits. With no
  // event at all, a running turn reads «Thinking…» (advisorLine).
  if (view.state === 'needs_permission' && status.waiting.length === 0) return { key: 'unseen-wait', text: UNSEEN_WAIT, since: null }
  return advisorLine(status)
}

/**
 * The line a Ticket's card shows for the agents bound to it: the line of the working agent whose step began later (a
 * step of unknown start counts as the oldest), and how many more work now; null when none works.
 */
export function ticketAgentLine(agents: readonly BoundAgent[], views: Readonly<Record<string, SessionNodeView>>, logs: SessionLogs): TicketAgentLine | null {
  const lines = agents.map((agent) => agentLine(agent, views, logs)).filter((line): line is AgentStatusLine => line !== null)
  if (lines.length === 0) return null
  const newest = lines.reduce((best, line) => ((line.since ?? -Infinity) > (best.since ?? -Infinity) ? line : best))
  return { line: newest, more: lines.length - 1 }
}
```

- Что делает: у Subagent-а строка — из `subagentLinesOf` Ticket-а 04. У Session строка есть, пока main говорит `busy`
  или `needs_permission` (`turnView`); это главный поток модуля Ticket-а 02, со своим `statusTracker` на Session.
  Окно без события запроса пишет `Waiting for your permission`, как Session Node. Окно, где лога Session нет совсем
  (открыто или перезагружено во время ожидания или одного долгого шага), читает его как пустой, как Session Node:
  `mainStatus` отдаёт `EMPTY_AGENT_STATUS` (review r1). Из всех строк берётся та, чей шаг начался позже, остальные
  считаются в `more`.
- Почему здесь: Ticket требует строку «из модуля Ticket-а 02, та же, что у Session (Ticket 03) или Subagent-а (Ticket
  04)» и «двое — строка того, чей шаг новее, и «+1»». Отдельный файл — потому что строку читают и карточка, и
  раскладка; почему не в `binding/store.ts` — not recorded, решение реализации.
- Без него: Session между ходами (`idle`) показывала бы старый шаг; из двух агентов показывался бы случайный.
- Требование: [Что строить](../issues/06-строка-статуса-на-карточке-ticket-а.md#что-строить), пункты 2–4
- Риски и пробелы test-ов: главный поток Orchestrator-а строки не даёт — у него нет вида Session Node. Шаг с
  неизвестным началом (`Thinking…` до первого события) проигрывает любому шагу с временем.

## 4. Карточка: строка под заголовком и «+N»

Code: `src/renderer/canvas/nodes/TicketNode.tsx:127-139` · key lines: 130, 131, 133

```tsx
function AgentLine({ agent, keepOut }: { agent: TicketAgentLine; keepOut: KeepOut }) {
  const others = agent.more === 1 ? '1 more agent works' : `${agent.more} more agents work`
  return (
    <div className="w-ticket__agent" style={AGENT_ROW} data-testid="ticket-agent" {...keepOut}>
      <SubagentStatusLine line={agent.line} testId="ticket-agent-line" style={AGENT_STEP} />
      {agent.more > 0 ? (
        <span style={AGENT_MORE} title={`${others} on this Ticket`} data-testid="ticket-agent-more">
          +{agent.more}
        </span>
      ) : null}
    </div>
  )
}
```

- Что делает: рисует строку тем же компонентом, что у Subagent Node и Session Node: текст обрезан до ширины карточки,
  полный текст в tooltip, время — от общего таймера окна. Ряд — одна строка 16 px (`AGENT_ROW`), не растёт и не
  сжимается. Без работающего агента `useTicketAgentLine` отдаёт null, и ряда нет.
- Почему здесь: Ticket называет `TicketNode.tsx` — карточку Ticket-а. Место под заголовком — not recorded, выбрано в
  «Итог».
- Без него: строки на карточке нет.
- Требование: [Что строить](../issues/06-строка-статуса-на-карточке-ticket-а.md#что-строить), пункты 1, 3 и 4
- Риски и пробелы test-ов: правило карточки «ничего не обрезается» (worfy-canvas 18) для этой строки нарушено
  сознательно; test «no inline style cuts them» рисует карточки без агентов.

## 5. Высота: место только у карточки со строкой

Code: `src/renderer/canvas/ticket-agent-line.ts:147-160` · key lines: 154, 157, 158

```ts
export function useTicketsWithAgentLine(projectId: string): string {
  // Whether a Session's turn runs is main's view of it: asked for once per Project, then followed.
  useEffect(() => {
    ensureProject(projectId)
  }, [projectId])
  const byTicket = useTicketAgentsStore((state) => state.byProject[projectId] ?? NO_TICKETS)
  const views = useSessionNodeViews()
  const ids = useMemo(() => logIds(Object.values(byTicket).flat(), views), [byTicket, views])
  return useSessions(ids, (logs) => {
    const shown: Record<string, true> = {}
    for (const key of Object.keys(byTicket).sort()) if (ticketAgentLine(byTicket[key]!, views, logs) !== null) shown[key] = true
    return JSON.stringify(shown)
  })
}
```

- Что делает: отдаёт раскладке Ticket-ы, у которых строка есть сейчас, той же функцией `ticketAgentLine`, что и
  карточка. Ответ — строка JSON, поэтому новый шаг агента раскладку не трогает, а появление и уход строки — трогают.
  `sources/epics.ts` кладёт его в `CardContext.agentLines`, `epic-layout.ts` передаёт `agentLine` в `cardHeight`, а
  тот добавляет `AGENT_LINE` = 16 + 4 px (`ticket-card.ts:84`, `ticket-card.ts:392`).
- Почему здесь: Ticket требует «Высота карточки учитывает строку» и называет `ticket-card.ts`. Высоту карточки на
  Canvas считает раскладка, поэтому правлены и `epic-layout.ts`, и `sources/epics.ts` — их нет в «Где в коде».
- Без него: карточка со строкой была бы на 20 px выше места, которое ей дала раскладка, и строка блокеров уходила бы под
  край карточки (`.w-ticket` — `overflow: hidden`).
- Требование: [Что строить](../issues/06-строка-статуса-на-карточке-ticket-а.md#что-строить), пункт 5
- Риски и пробелы test-ов: каждое появление и уход строки — новый запрос раскладки ELK для Epic-а. Нагрузку на
  `test:frames` и `test:perf` этот Ticket не мерил.

## 6. Что сознательно не меняли

- `src/renderer/binding/store.ts` и `src/main/claude-home/binding-signals.ts` из «Где в коде»: Binding берётся готовым из
  `workflow-bindings.ts`, новых признаков нет.
- Русский перевод страницы `docs/features/ru/workflow.md`: по правилу `rules.md` в PR правится только английская.
- `scripts/e2e-specs.table.json`: новый spec на PR гонит себя сам; таблица — путь проверки, не в «Где в коде».

## 7. Как проверено

- Новые test-ы `test/unit/ticket-card.test.tsx` до правки карточки и раскладки: 4 из 8 упали — exit 1. После правки —
  36 из 36, exit 0.
- Шесть mutant-ов своего кода, каждый красный: старший шаг вместо новейшего; Subagent без проверки `running`; Session
  работает в любом состоянии, кроме `closed`; раскладка не передаёт `agentLines`; нет строки ожидания без события
  запроса; `cardHeight` без `AGENT_LINE`.
- Review r1 (`REJECTED`, две находки medium). (1) Окно без лога Session не давало строки во время ожидания или
  долгого шага: test ожидания теперь идёт без событий Session и проверяет и `busy` (`Thinking…`) — до правки красный,
  после зелёный. (2) Mutant `toolUseId: null` в `presentSubagents` выживал: новый test ведёт Subagent Orchestrator-а
  от Node-а (`buildSubagentNodes` → `presentSubagents` → `ticketAgentsOf`) до строки на карточке, на mutant-е красный.
  По находке low: test повторной раскладки того же Project-а без строки и со строкой — красный на ключе кэша кадра без
  `agentLines`.
- Unit test-ы затронутых модулей — 36 файлов, 860 test-ов, exit 0. `pnpm typecheck`, `pnpm lint` — exit 0.
- e2e `test/e2e/ticket-agent-line.spec.ts` локально не запускался (по брифу); его и `pnpm test` целиком гонит CI.
  Gate fast не запускался по брифу.

## Проверить себя

1. Почему раскладка получает от `useTicketsWithAgentLine` строку JSON, а не саму строку статуса?
   - Ответ: высоте важно только, есть ли строка; строка JSON не меняется от нового шага, и раскладка не пересчитывается
     на каждое событие агента.
   - Строки: `src/renderer/canvas/ticket-agent-line.ts:157`, `src/renderer/canvas/ticket-agent-line.ts:158`
2. Session привязана к Ticket-у, её процесс жив, но ход кончился. Будет ли строка на карточке и почему?
   - Ответ: нет. Session работает, только пока main говорит `busy` или `needs_permission`; между ходами вид — `idle`.
   - Строки: `src/renderer/canvas/ticket-agent-line.ts:92`, `src/renderer/canvas/ticket-agent-line.ts:93`
3. Почему у Subagent-а, привязанного к Ticket-у, может не быть строки, хотя он работает?
   - Ответ: его берут только с Node-а на Canvas и только с id шагов; у скрытого Subagent-а Node-а нет, и в список
     Ticket-а он не попадает.
   - Строки: `src/renderer/canvas/sources/workflow-bindings.ts:115`

## 8. Что нашёл review и что осталось

> VERIFIED
>
> Narrow check of a CI fix (not a review round), head c242697b0, delta 5e00f32e9..c242697b0: test/e2e/ship-ticket.spec.ts and the ticket's «Итог».
>
> Land 669 was red on windows-e2e (6/8), run 47458037766: ship-ticket.spec.ts:334 expected the Epic frame rect unchanged after Ship ticket, but its height grew from 744 to 764 px — exactly AGENT_LINE (20 px), because the Ticket's card now shows the running Session's status line, the behaviour of this ticket. The spec now keeps x, y and w of the frame equal (the column did not move, ADR-0032) and polls until the height is exactly the earlier height + AGENT_LINE (the line appears once the launch Binding is written), then compares the whole rect. The check is not loosened to any height. No code changed. The implementer found no other e2e that compares a frame or card size before and after a Session starts.
>
> Implementer's checks: pnpm typecheck exit 0; pnpm lint exit 0; ticket-card.test.tsx and epic-layout.test.ts exit 0 (86 tests); story-check exit 0. Round 2 VERIFIED stands for the rest of the diff.
>
> Review depth: medium — ticket «Кто:» line
> Review tokens: not measured
