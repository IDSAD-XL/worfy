# Code story — worfy-project-panel 08: Needs you — Resume и Product Session: Run, Session, side effects, Schedule

Kind: pr · Epic: worfy-project-panel · Ticket: 08 · PR: - · Language: ru

## 1. Что было не так

После Ticket-а 07 просьбы Resume в разделе Needs you показывали только слова и Open: Resume и Discard прерванного
перезапуском Run-а были лишь в строке Autopilot-а на Canvas, у Run-а со сбоем не было ни «Start again…», ни Dismiss, а
Session, прерванная перезапуском, и Product Session, которая ждёт владельца, просьб вовсе не давали — hub их не читал.

- Требование: [Что происходит](../issues/08-needs-you-resume-и-product-session.md#что-происходит)

## 2. Resume и Discard — каналы строки Canvas

Code: `src/renderer/project-panel/ResumeAsk.tsx:80-86` · key lines: 81, 82, 85

```tsx
async function decideCutOff(projectId: string, how: 'resume' | 'discard'): Promise<string | null> {
  const channel = how === 'resume' ? 'autopilot.resume' : 'autopilot.discard'
  const result = await invoke(channel, { projectId })
  if (!result.ok) return failureReason(channel, result.error)
  // Main did not continue it (a refusal of the checks of a start): the Ask stays, with main's words.
  return result.value.cutOff !== undefined && result.value.message !== null ? `Autopilot did not resume: ${result.value.message}` : null
}
```

- Что делает: зовёт `autopilot.resume` или `autopilot.discard` с одним `projectId`, как `decideCutOff` строки Autopilot-а
  на Canvas; ответ main, который Run не продолжил, становится строкой отказа под кнопками.
- Почему здесь: пункт 1 «Что строить» — ответ идёт существующими `autopilot.resume` и `autopilot.discard`; файл
  `AutopilotAction.tsx` назван в «Где в коде» как место нынешних кнопок. Почему функция не вынесена в общий модуль —
  не записано.
- Без него: Run, прерванный перезапуском, можно было бы продолжить только с Canvas, а старт окна на разговоре (Ticket 11)
  спрятал бы его от владельца.
- Требование: [Что строить](../issues/08-needs-you-resume-и-product-session.md#что-строить)
- Риски и пробелы test-ов: на Canvas успешный ответ сразу кладётся в store Autopilot-а (`take`); панель ждёт события
  `autopilot.changed` и следующего списка hub-а. Test это ожидание не проверяет.

## 3. Dismiss — запись hub-а через новый канал

Code: `src/main/ipc/asks.ts:48-52` · key lines: 50, 51

```ts
    // The hub's record of the Dismiss of a failed Run (worfy-project-panel ticket 08), a write as the one above.
    defineHandler(asksDismissRun, async ({ projectId, runId }, { event }) => {
      if (isRemoteCall(event) && localOnly().has(projectId)) throw new Error(`No Project with id ${projectId}`)
      hub().dismissRun(projectId, runId)
    }),
```

- Что делает: передаёт Dismiss окна в `dismissRun` hub-а (Ticket 04), который пишет его в папку данных Project-а; Linked
  machine не видит Project «только на этой Machine».
- Почему здесь: spec, «Решения по реализации»: новых записей две — «Sent» и Dismiss остановленного Run-а, в папке данных
  Project-а. Почему канал в домене `asks`, а не `autopilot`, — выбор этого Ticket-а, назван в «Итог».
- Без него: у hub-а была запись Dismiss, но окно не могло её вызвать — просьба о сбое Run-а висела бы до нового Run-а.
- Требование: [Решения по реализации](../spec.md#решения-по-реализации)
- Риски и пробелы test-ов: `dismissRun` принимает любой `runId`, даже не того Run-а, что дал просьбу; список
  `dismissedRuns` режется до последних, так что лишняя запись безвредна.

## 4. «Start again…» — окно Start Autopilot

Code: `src/renderer/project-panel/needs-you-actions.ts:76-87` · key lines: 77, 81, 82

```ts
    startAgain: (epic) =>
      void askStart({
        projectId,
        epics: [epic],
        from: 'canvas',
        start: (mode, epics) => startQueue(projectId, epics, mode),
        startAnyway: async (mode, epics) => {
          const result = await startQueue(projectId, epics, mode, true)
          return typeof result === 'object' ? result.elsewhere : result
        },
      }),
  }
```

- Что делает: открывает окно Start Autopilot над Epic-ом Run-а со сбоем; старт, режим Run-а, отказ и «Start anyway» —
  окна, как у кнопки Autopilot на рамке Epic-а.
- Почему здесь: таблица просьб spec-а — ответ Run-а со сбоем идёт в «окно Start Autopilot»; `needs-you-actions.ts`
  держит то, что открывают строки Needs you. Почему `from: 'canvas'` — выбор, назван в «Итог».
- Без него: «Start again…» стартовал бы без окна, мимо выбора режима Run-а и проверки других Run-ов.
- Требование: [Что строить](../issues/08-needs-you-resume-и-product-session.md#что-строить)
- Риски и пробелы test-ов: test проверяет, что окно открыто над нужным Epic-ом и ничего не стартовало; старт из окна —
  test-ы самого окна.

## 5. Continue Session, прерванной перезапуском

Code: `src/renderer/project-panel/ResumeAsk.tsx:180-183` · key lines: 181

```tsx
  const resume = async (): Promise<string | null> => {
    const result = await invoke('sessions.start', { projectId, nodeId: sessionNodeOf(nodes, sessionId) })
    return result.ok ? null : `Not continued: ${failureReason('sessions.start', result.error)}`
  }
```

- Что делает: запускает Session на её Node-е тем же `sessions.start`, что Continue Node-а на Canvas; main после этого сам
  отдаёт ей сообщение, сохранённое continuity.ts.
- Почему здесь: пункт 4 «Что строить»; `continuity.ts` назван в «Где в коде». Почему Node ищется по Layout, а не
  приходит в просьбе, — не записано: в цели просьбы hub держит только id Session.
- Без него: Session, которую worfy не продолжил сам, можно было бы продолжить только с её Node-а.
- Требование: [Что строить](../issues/08-needs-you-resume-и-product-session.md#что-строить)
- Риски и пробелы test-ов: если Layout окна ещё не прочитан, `sessionNodeOf` даёт id по правилу Node-а Session, и main
  может отказать — отказ виден под кнопкой; test этот случай не воспроизводит.

## 6. Hub: Session Node-ы, прерванные перезапуском

Code: `src/main/asks/sources.ts:266-269` · key lines: 268

```ts
  const cutOffOf = (projectId: string, live: ReadonlySet<string>): AskSourceSession[] =>
    (parts.nodes?.list(projectId) ?? []).flatMap((view) =>
      view.state === 'closed' && view.restart !== undefined && !live.has(view.sessionId) ? [{ id: view.sessionId, title: view.sessionId, requests: [], error: null, restart: view.restart, product: null }] : [],
    )
```

- Что делает: закрытый вид Node-а с отметкой `restart` (continuity.ts через NodeSessions) даёт источник просьбы «Session,
  прерванная перезапуском», пока её Session не запущена снова.
- Почему здесь: комментарий `sources.ts` Ticket-а 04 отдавал эту просьбу Ticket-у 08; правило просьбы — `asksOf`
  Ticket-а 02. Почему вид читается из NodeSessions, а не из `live-sessions.json`, — не записано.
- Без него: такая Session не давала просьбы вообще — её нельзя было увидеть из панели.
- Требование: [Что происходит](../issues/08-needs-you-resume-и-product-session.md#что-происходит)
- Риски и пробелы test-ов: отметка живёт в памяти NodeSessions; continuity.ts сам называет потерю отметки при втором
  перезапуске до Continue (`shortcut:` там).

## 7. Hub: ход Product Session

Code: `src/main/asks/sources.ts:88-113` · key lines: 93, 95, 106, 109

```ts
function productAfter(fold: ProductFold, event: AgentEvent, now: number): ProductFold {
  const at = event.at ?? now
  switch (event.type) {
    case 'prompt':
      // The owner wrote: a turn begins.
      return { ...fold, ownerMessageAt: at, turnEndedAt: null }
    case 'text':
      return event.parentToolUseId === null && !event.synthetic && event.text.trim() !== '' ? { ...fold, lastMessage: event.text } : fold
    case 'tool_use': {
      const topic = typeof event.input === 'object' && event.input !== null ? (event.input as { topic?: unknown }).topic : undefined
      if (event.parentToolUseId !== null || !TOPIC_TOOLS.has(event.name) || typeof topic !== 'string' || topic === '') return fold
      return { ...fold, calls: new Map(fold.calls).set(event.id, topic) }
    }
    case 'tool_result': {
      const topic = fold.calls.get(event.toolUseId)
      if (topic === undefined) return fold
      const calls = new Map(fold.calls)
      calls.delete(event.toolUseId)
      return { ...fold, calls, topic: event.isError ? fold.topic : topic }
    }
    case 'result':
      return { ...fold, turnEndedAt: at, lastMessage: event.text !== null && event.text.trim() !== '' ? event.text : fold.lastMessage }
    default:
      return fold
  }
}
```

- Что делает: из событий Product Session собирает время сообщения владельца, конец хода, последнее сообщение главного
  потока и тему последнего успешного `mind_map_*` с `topic`.
- Почему здесь: правило Q51 и «Product Session ждёт» spec-а — ход кончен, нет сообщения владельца после хода; тема — так
  же, как её берёт панель Mind map (worfy-polish 173). `topic.ts` и `product-session.ts` названы в «Где в коде»; почему
  тема не читается из папки темы — не записано.
- Без него: Product Session, которая задала вопросы и ждёт, не давала просьбы Answer.
- Требование: [Решено советником](../spec.md#решено-советником)
- Риски и пробелы test-ов: ход, кончившийся до того, как hub начал слушать, просьбы не даёт до следующего хода
  (`shortcut:` в `sources.ts`).

## 8. Hub: Subagent-ы и архив Node-а

Code: `src/main/asks/sources.ts:250-263` · key lines: 252, 253, 259, 261

```ts
  const turnOf = (projectId: string, node: AskNodeView): AskSourceSession['product'] => {
    const fold = turns.get(node.sessionId) ?? NO_FOLD
    const tasks = parts.sessions.find(node.sessionId)?.backgroundTasks() ?? []
    const subagents = tasks.filter((task) => task.taskType === 'local_agent').length
    return {
      topic: fold.topic ?? NO_TOPIC,
      lastMessage: firstLines(fold.lastMessage),
      turnEndedAt: fold.turnEndedAt,
      subagents,
      background: tasks.length - subagents,
      ownerMessageAt: fold.ownerMessageAt,
      archived: parts.nodes?.archived(projectId, node.nodeId) ?? false,
    }
  }
```

- Что делает: в момент сборки берёт живые фоновые задачи Session (Subagent — `local_agent`) и архив её Node-а по Layout.
- Почему здесь: история 27 spec-а — нет просьбы, пока Product Session ждёт своего Subagent-а; «Уходит … с архивом
  Node-а».
- Без него: просьба Answer появлялась бы, пока Product Session ждёт своего же Subagent-а в фоне.
- Требование: [Что строить](../issues/08-needs-you-resume-и-product-session.md#что-строить)
- Риски и пробелы test-ов: Subagent переднего плана держит ход открытым и до `result` просьбы не даёт и так; test
  проверяет фоновый Subagent и фоновую команду (`local_bash`) после него.

## 9. События Session: сворачиваются только у Product Session

Code: `src/main/asks/sources.ts:377-385` · key lines: 381, 382, 383

```ts
        if (PRODUCT_EVENTS.has(event.type)) {
          // Folded for a Product Session only: the text and calls of every other Session build nothing. Its Node's views,
          // published at each of these events too, tell only a change of its state (askNodeChanges).
          const projectId = projectOfSession.get(sessionId) ?? projectOfInfo(sessionId)
          if (projectId === null || productNode(projectId, sessionId) === undefined) return
          turns.set(sessionId, productAfter(turns.get(sessionId) ?? NO_FOLD, event, parts.now()))
          tell(projectId)
          return
        }
```

- Что делает: сворачивает текст, вызовы и конец хода только у Product Session; у любой другой Session сами события
  hub-у ничего не сообщают. Виды её Node-а, которые NodeSessions публикует при тех же событиях, проходят через фильтр
  шага 10.
- Почему здесь: spec, «Скорость» — hub держит бюджет main-потока ADR-0116; сборка на каждый `text` каждой Session его
  тратила бы зря.
- Без него: каждое сообщение любой Session запускало бы сборку списка просьб её Project-а.
- Требование: [Решения по реализации](../spec.md#решения-по-реализации)
- Риски и пробелы test-ов: сценарий бюджета main-потока (`main-thread-budget.test.ts`) Product Session не включает.

## 10. Виды Session Node-ов: hub-у — только смена того, что он читает

Code: `src/main/asks/sources.ts:127-138` · key lines: 131, 132, 133, 136

```ts
export function askNodeChanges(listener: (projectId: string) => void): { view: (view: AskViewChange) => void; forget: (nodeId: string) => void } {
  const last = new Map<string, string>()
  return {
    view: (view) => {
      const key = JSON.stringify([view.state, view.kind ?? null, view.sessionId, view.restart?.at ?? null, view.restart?.reason ?? null])
      if (last.get(view.nodeId) === key) return
      last.set(view.nodeId, key)
      listener(view.projectId)
    },
    forget: (nodeId) => void last.delete(nodeId),
  }
}
```

- Что делает: NodeSessions публикует вид Node-а при каждом событии его Session (`setView` в
  `src/main/agent/node-sessions.ts`); фильтр хранит для каждого Node-а последние state, kind, id Session и `restart` и
  сообщает hub-у Project, только когда одно из них поменялось. `appAskNodes` (`src/main/asks/app.ts:64-76`) подключает
  его к `onSessionNodeView` и забывает Node, который layout удалил (`remove`); архив и восстановление сообщают, как
  раньше.
- Почему здесь: ревью раунда 1 нашло, что каждое событие каждой Session Node-а (текст, `tool_use`) пересобирало
  просьбы её Project-а; hub читает из вида только эти поля (`cutOffOf`, `productNode`).
- Без него: поток текста любой Session на Canvas пересобирал список просьб раз в секунду, пока Session работает.
- Требование: [Решения по реализации](../spec.md#решения-по-реализации)
- Риски и пробелы test-ов: Node, закрытый без `remove` layout-а, остаётся в памяти фильтра одной строкой — NodeSessions
  свои виды тоже не удаляет. Contract test проверяет `appAskNodes` на подставных NodeSessions и layout, не на настоящих.

## 11. Что сознательно не меняли

Правило списка просьб (`src/shared/asks/asks.ts`) и hub (`hub.ts`) не правились: строки Resume и Product Session там уже
были. Schedule-ы hub читал из `src/main/schedules/store.ts` и раньше; файлы открытого PR #2596 (Schedule editor) не
тронуты — Resume открывает вид Schedules, пауза снимается там. Строки Review у Schedule и Answer у Product Session
остались строками Ticket-а 07. Перевод feature page в `docs/features/ru/` не правился (ADR-0088).

- Требование: [Где в коде](../issues/08-needs-you-resume-и-product-session.md#где-в-коде)

## 12. Как проверено

`node scripts/vitest-electron.mjs` по 25 файлам test-ов затронутых модулей — exit 0 (795 test-ов после раунда 1);
`pnpm typecheck` и `pnpm lint` — exit 0. Против кода origin/main 11 из 15 новых component test-ов и 3 новых contract
test-а были красными. Семь mutant-ов раунда 0, каждый красный в `test/unit/project-panel-resume.test.tsx` или
`test/contract/asks-hub.test.ts`. Раунд 1 — ещё пять, все красные в `test/contract/asks-hub.test.ts`: без сравнения
ключа, `forget` ничего не делает, state не входит в ключ, `remove` layout-а не подключён, `background: 0`. Весь
`pnpm test`, gate fast и e2e локально не запускались.

- Требование: [Готово, когда](../issues/08-needs-you-resume-и-product-session.md#готово-когда)

## Проверить себя

1. Product Session кончила ход, но её Subagent в фоне ещё работает. Почему просьбы нет, и что её вызовет потом?
   - Ответ: `turnOf` считает живые задачи `local_agent`, и правило не даёт просьбы; событие `background_tasks_changed`
     этой Session вызывает новую сборку, и без задач просьба приходит
   - Строки: `src/main/asks/sources.ts:250-263`
2. Почему сообщение обычной Session не запускает сборку списка просьб, хотя `text` входит в события, которые hub слушает?
   - Ответ: само событие сворачивается и сообщается hub-у, только если вид Node-а этой Session — Product Session;
     вид Node-а, опубликованный при том же событии, сообщает hub-у только смену state, kind, id Session или `restart`
   - Строки: `src/main/asks/sources.ts:377-385`, `src/main/asks/sources.ts:127-138`
3. Владелец нажал Resume у прерванного Run-а, а main Run не продолжил. Что увидит владелец?
   - Ответ: строку «Autopilot did not resume: …» со словами main под кнопками; просьба остаётся
   - Строки: `src/renderer/project-panel/ResumeAsk.tsx:80-86`

## 13. Что нашёл review и что осталось

> VERIFIED
>
> Round 2 (delta 6493f5fc6..0af2f074f). The med finding of round 1 is fixed in the real wiring: `appAskNodes` takes `APP_NODE_SOURCES` with `onView: onSessionNodeView` (`src/main/asks/app.ts:46-50`) and passes each view through `askNodeChanges` (`src/main/asks/sources.ts:127-138`), so the hub hears a node only when its `state`, `kind`, `sessionId` or `restart` changes. A Product Session's turn end still reaches the hub through its own Session events; error, restart, archive and restore are kept. The contract test calls `appAskNodes` itself (`test/contract/asks-hub.test.ts:846-905`); mutant "filter removed" is red.
>
> Not blocking (low):
> - `src/main/asks/sources.ts:131` — mutant "no `restart` in the key" survives: no case publishes a view whose only change is the restart mark.
> - From round 1, still open: the turn moved on `renamed`, `\r\n` in `firstLines`, `asks.dismissRun` with a made-up `runId`.
>
> Commands: `node scripts/vitest-electron.mjs test/unit/project-panel-resume.test.tsx test/contract/asks-hub.test.ts test/unit/link-access.test.ts` on 0af2f074f — exit 0 (62 tests).
>
> Review depth: medium — the ticket
> Review tokens: 118007

Code: `src/main/asks/app.ts:46-50` · key lines: 46

```ts
const APP_NODE_SOURCES: AskNodeSources = {
  list: (projectId) => sharedNodeSessions().list(projectId),
  onView: onSessionNodeView,
  layout: layoutStore,
}
```

Code: `src/main/asks/sources.ts:127-138` · key lines: 127

```ts
export function askNodeChanges(listener: (projectId: string) => void): { view: (view: AskViewChange) => void; forget: (nodeId: string) => void } {
  const last = new Map<string, string>()
  return {
    view: (view) => {
      const key = JSON.stringify([view.state, view.kind ?? null, view.sessionId, view.restart?.at ?? null, view.restart?.reason ?? null])
      if (last.get(view.nodeId) === key) return
      last.set(view.nodeId, key)
      listener(view.projectId)
    },
    forget: (nodeId) => void last.delete(nodeId),
  }
}
```

Code: `src/main/asks/sources.ts:131-131` · key lines: 131

```ts
      const key = JSON.stringify([view.state, view.kind ?? null, view.sessionId, view.restart?.at ?? null, view.restart?.reason ?? null])
```
