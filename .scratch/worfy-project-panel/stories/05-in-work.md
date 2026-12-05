# Code story — worfy-project-panel 05: In work — строки по работе, детали, Subagent и Session, пустой раздел

Kind: pr · Epic: worfy-project-panel · Ticket: 05 · PR: - · Language: ru

## 1. Что было не так

Rail Session view и Canvas показывают исполнителей — Session-ы и Subagent-ы, а не работу: какой Ticket идёт и где он
сейчас. Вкладка Work панели Project-а (Ticket 03) стояла пустой, а подсказка «Plan your first epic» была только на
Canvas.

- Требование: [Что происходит](../issues/05-in-work.md#что-происходит)

## 2. Какой Ticket — строка In work

Code: `src/renderer/project-panel/in-work.ts:95-98` · key lines: 96, 97

```ts
export function isInWork(ticket: Pick<PipelineTicket, 'kind' | 'blocked' | 'waits'>): boolean {
  if (stepOf(ticket.kind) === null || ticket.blocked !== null) return false
  return whoWaits({ kind: ticket.kind, blocked: false, waits: ticket.waits }) !== 'owner'
}
```

- Что делает: строка — Ticket на Stage с шагом Working, PR или Landing (`stepOf` Ticket-а 02 даёт `null` на Queued и
  Done), не blocked и не ждущий владельца по одному правилу `whoWaits`.
- Почему здесь: Ticket называет папку `src/renderer/project-panel/`; правило строки — пункт 1 «Что строить» и spec,
  «Решено советником», «In work». Почему ждущий team или Machine остаётся строкой — не записано: Ticket говорит только о
  владельце.
- Без него: в In work попали бы blocked Ticket-ы и те, что ждут ответа владельца, — то, что панель отдаёт Needs you.
- Требование: [Что строить](../issues/05-in-work.md#что-строить)
- Риски и пробелы test-ов: `Waits:` с именем Machine оставляет Ticket в In work; test это проверяет как выбор, spec о нём
  молчит.

## 3. Пять строк по Epic-ам, остальные — в Pipeline

Code: `src/renderer/project-panel/in-work.ts:150-170` · key lines: 153, 155, 157, 164, 169

```ts
export function inWorkOf(input: InWorkInput): InWorkView | null {
  const { model } = input
  if (model === undefined) return null
  const sessions = input.sessions.filter((each) => each.ticket === null && each.busy)
  // The rule of the Canvas's label (canvas/overlays/FirstEpic.tsx, noEpicsYet): read without an error, no Epic.
  if (model.error === null && model.epics.length === 0) return { firstEpic: true, groups: [], more: 0, sessions }
  const rows = inWorkRows(input)
  const shown = rows.slice(0, IN_WORK_ROWS)

  const groups: InWorkGroup[] = []
  for (const row of shown) {
    let group = groups.find((each) => each.epic === row.epic)
    if (group === undefined) {
      const tickets = model.tickets.filter((ticket) => ticket.epic === row.epic)
      group = { epic: row.epic, done: tickets.filter((ticket) => ticket.state === 'done').length, total: tickets.length, autopilot: input.autopilotEpic === row.epic, rows: [] }
      groups.push(group)
    }
    group.rows.push(row)
  }
  return { firstEpic: false, groups, more: rows.length - shown.length, sessions }
}
```

- Что делает: Session без Ticket-а остаётся, только пока идёт её ход; Project без Epic-ов получает «Plan your first epic
  →»; из строк, новейших первыми, берутся пять и группируются по Epic-у с «N of M done» и Autopilot у Epic-а, который
  ведёт Run; остальные — число «N more in Pipeline». Номера Wave в группе нет.
- Почему здесь: пункты 2–5 «Что строить», Q50 spec-а (номера Wave у взятых Ticket-ов нет). Почему «новейшие» — по
  времени строки `Status:`, не записано: это выбор, названный в «Итог».
- Без него: шестая и дальше строки раздували бы панель, а Session-ы в ожидании занимали бы место работы.
- Требование: [Что строить](../issues/05-in-work.md#что-строить)
- Риски и пробелы test-ов: предел в пять строк — только для Ticket-ов, Session-ы «Without a Ticket» его не считают;
  выбор, о котором Ticket молчит.

## 4. Кто работает: своя Session или Subagent Orchestrator-а

Code: `src/renderer/project-panel/in-work.ts:111-117` · key lines: 112, 113, 115

```ts
function workerOf(ticket: TicketRef, input: Pick<InWorkInput, 'subagents' | 'sessions'>): InWorkWorker | null {
  const session = input.sessions.find((each) => sameTicket(each.ticket, ticket))
  if (session !== undefined) return { kind: 'session', sessionId: session.sessionId, title: session.title, busy: session.busy }
  const bound = input.subagents.filter((each) => sameTicket(each.ticket, ticket))
  const subagent = bound.filter((each) => each.running).at(-1) ?? bound.at(-1)
  return subagent === undefined ? null : { kind: 'subagent', agentId: subagent.agentId, name: subagent.name, running: subagent.running }
}
```

- Что делает: живая Session, привязанная к Ticket-у, — работа в своей Session; иначе — Subagent Session
  Orchestrator-а, привязанный к Ticket-у, работающий первым. Привязки считает `resolveAgentBindings` над сигналами
  транскриптов (`in-work-sources.ts`), как Canvas.
- Почему здесь: Q37 spec-а — у Ticket-а из Wave своей Session нет, его строка ведёт к Subagent-у. Почему своя Session
  важнее Subagent-а — не записано.
- Без него: детали не знали бы, вести в Session или к Subagent-у.
- Требование: [Что строить](../issues/05-in-work.md#что-строить)
- Риски и пробелы test-ов: сами сигналы привязки в test-е заданы `ticket claim`; ветка, worktree и путь Ticket-а в задаче
  Subagent-а проверены test-ами Binding, не здесь.

## 5. «Open in the Orchestrator» отмечает строку Subagent-а

Code: `src/renderer/project-panel/in-work-actions.ts:33-36` · key lines: 34, 35

```ts
    openInOrchestrator: (agentId) => {
      markSubagent(agentId)
      chooseTab(projectId, 'session')
    },
```

- Что делает: ставит отметку в store `marked-subagent.ts` и открывает вкладку Session панели; `SubagentsRail.tsx` рисует
  отмеченную строку цветом выделения с `aria-current` и прокручивает её в вид.
- Почему здесь: Ticket называет `SubagentsRail.tsx` — «отмеченная строка Subagent-а»; store вынесен в `.ts`, потому что
  правило lint fast refresh не даёт `.tsx` с компонентом экспортировать store.
- Без него: «Open in the Orchestrator» открывал бы список Subagent-ов без указания, какой из них работает над Ticket-ом.
- Требование: [Что строить](../issues/05-in-work.md#что-строить)
- Риски и пробелы test-ов: прокрутку jsdom не проверяет — в нём нет `scrollIntoView`.

## 6. Отметка в группе «Done (N)» открывает группу

Code: `src/renderer/session/rail/SubagentsRail.tsx:155-164` · key lines: 158, 160, 161

```tsx
  const done = tree.filter(folds)
  // A row marked in the «Done (N)» group shows: the mark opens the group once, which the person may close again; the
  // tab Session drawn again (a remount) does not reopen it for the same mark.
  const holdsMark = marked !== null && flattenSubagents(done).some((info) => info.agentId === marked)
  useEffect(() => {
    if (!holdsMark || marked === null || openedForMark.get(sessionKey) === marked) return
    openedForMark.set(sessionKey, marked)
    if (!openGroups.has(sessionKey)) toggleGroup(sessionKey)
  }, [marked, holdsMark, sessionKey])
  const open = useSyncExternalStore(subscribe, () => openGroups.has(sessionKey))
```

- Что делает: если отмеченный Subagent уже закончил и стоит в закрытой группе «Done (N)», отметка открывает группу один
  раз на эту отметку (`openedForMark`); закрытая после этого группа не открывается снова, когда вкладку Session рисуют
  заново.
- Почему здесь: not recorded — Ticket не говорит о закончившемся Subagent-е; выбор назван в «Итог». «Один раз» — из
  ревью r1.
- Без него: отметка стояла бы на строке, которую не видно.
- Требование: [Что строить](../issues/05-in-work.md#что-строить)
- Риски и пробелы test-ов: нет.

## 7. Session view отдаёт панели id файлов Orchestrator-а

Code: `src/renderer/session/SessionView.tsx:483-483` · key lines: 483

```tsx
            <ProjectPanel blocks={blocks} workSections={workSections} projectId={projectId} nodeId={nodeId} sessionId={sessionId} claudeSessionId={claudeSessionId} />
```

- Что делает: панель получает оба id Orchestrator-а — для каналов `agent.*` и тот, которым Claude Code назвал его
  транскрипт и файлы Subagent-ов. In work и вкладка Session читают дерево Subagent-ов по второму, как
  `SubagentsRail.tsx` (`claudeSessionId ?? sessionId`).
- Почему здесь: ревью r1 — у живого Orchestrator-а id разные (`src/renderer/session/rail/index.ts`), и без этого
  строка Ticket-а из Wave не находила своего Subagent-а. Файла нет в «Где в коде».
- Без него: «Open in the Orchestrator» ничего не отмечал бы, а в деталях стояло бы «No agent seen on it».
- Требование: [Что строить](../issues/05-in-work.md#что-строить)
- Риски и пробелы test-ов: на живом приложении не проверено; test-ы идут через Session view с подменой каналов.

## 8. Что сознательно не меняли

`src/renderer/pipeline/usePipeline.ts`, `src/shared/workflow/pipeline.ts`, `src/shared/workflow/waves.ts` и
`src/renderer/canvas/overlays/FirstEpic.tsx` не правились: их данных хватило, а слова подсказки — константа
`FIRST_EPIC_LABEL` в `in-work.ts`. Перевод feature page в `docs/features/ru/` не правился (ADR-0088).

- Требование: [Где в коде](../issues/05-in-work.md#где-в-коде)

## 9. Как проверено

`node scripts/vitest-electron.mjs` по 17 файлам unit test-ов затронутых модулей — exit 0 (542 test-а); `pnpm typecheck` —
exit 0; `pnpm lint` — exit 0. Шестнадцать mutant-ов за два раунда, каждый красный в
`test/unit/project-panel-in-work.test.tsx`, `test/unit/project-panel-in-work-sources.test.tsx` или
`test/unit/project-panel.test.tsx`. Весь `pnpm test`, gate fast и e2e локально не запускались.

- Требование: [Готово, когда](../issues/05-in-work.md#готово-когда)

## Проверить себя

1. Ticket ждёт ответа владельца на Stage CI. Где он виден в панели?
   - Ответ: не в In work: `isInWork` отбрасывает Ticket, которого ждёт owner, — это просьба Needs you
   - Строки: `src/renderer/project-panel/in-work.ts:97`
2. Ticket взят Subagent-ом Wave, а владелец открыл ещё и свою Session на той же ветке. Куда ведут детали?
   - Ответ: «Open Session»: живая Session, привязанная к Ticket-у, важнее Subagent-а Orchestrator-а
   - Строки: `src/renderer/project-panel/in-work.ts:112-113`
3. Почему «N more in Pipeline» не считает Session-ы «Without a Ticket»?
   - Ответ: число берётся из строк Ticket-ов (`rows.length - shown.length`), а Session-ы идут отдельным списком
   - Строки: `src/renderer/project-panel/in-work.ts:153-169`

## 10. Что нашёл review и что осталось

> VERIFIED
>
> Round 2 of worfy-project-panel 05 (the «In work» section of the Work tab), head 6c921f630, two lenses (correctness, tests), delta fe9d57aba..6c921f630.
>
> - Round-1 med 1 fixed: SessionView.tsx:483 passes the Orchestrator's claudeSessionId to the panel; In work and the Session tab read the Subagent tree by the Claude Code file id. Live, resuming (`pending-…`), stopped, no-claude-id and Codex Orchestrators all checked by code; the SessionRail branch of other Sessions is untouched. Mutants `sessionId={null} claudeSessionId={null}` (ProjectPanel.tsx:288), `sessionId ?? claudeSessionId` (in-work-sources.ts:61) and SessionView.tsx:483 without claudeSessionId are red; the new component test runs the real useInWorkInput.
> - Round-1 med 2 fixed: «an own Session wins over a Subagent» (in-work.ts:113), two mutant variants red.
> - Lows fixed: a Ticket without a Subagent clears the old mark; a read error does not offer «Plan your first epic →»; «Done (N)» opens once per mark (SubagentsRail.tsx:158-163), no effect loop.
> - Low (not blocking): openedForMark is not reset when the mark is cleared, so opening the same finished Subagent again after a Ticket without one does not reopen «Done (N)»; the «details stay live» claim is still untested.
> - Ran (reviewers): 170 and 284 tests of the touched modules exit 0; pnpm typecheck exit 0 (both); 11 mutants, all red.
>
> Review depth: medium — ticket «Кто:» line
> Review tokens: 248410
