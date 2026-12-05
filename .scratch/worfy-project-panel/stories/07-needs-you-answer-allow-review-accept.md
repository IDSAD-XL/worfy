# Code story — worfy-project-panel 07: Needs you — Answer, Allow, Review, Accept; ответ на Ticket и «Sent»; toast

Kind: pr · Epic: worfy-project-panel · Ticket: 07 · PR: - · Language: ru

## 1. Что было не так

Hub просьб (Ticket 04) уже собирал в main список того, что ждёт владельца, но окно его не читало: вкладка Work
показывала только In work. Вопрос и запрос разрешения Session были видны на её Node-е и в её Session view, ответ на
Ticket группы Waits for you владелец писал Orchestrator-у руками, а описание journal-а называло такое сообщение во время
Run-а defect-ом.

- Требование: [Что происходит](../issues/07-needs-you-answer-allow-review-accept.md#что-происходит)

## 2. Какая просьба раскрыта

Code: `src/renderer/project-panel/needs-you.ts:32-36` · key lines: 33, 34, 35

```ts
export function openAsk(asks: readonly Ask[], orchestrator: ReadonlySet<string>, chosen: string | null): string | null {
  const opening = asks.filter((ask) => opensInPlace(ask, orchestrator))
  if (chosen !== null && opening.some((ask) => ask.id === chosen)) return chosen
  return (opening.find((ask) => ask.sent?.state !== 'sent') ?? opening[0])?.id ?? null
}
```

- Что делает: раскрытой может быть только просьба, на которую отвечают в панели и которая не своя у Orchestrator-а;
  выбранная владельцем держится, пока она в списке, иначе раскрыта первая не «Sent».
- Почему здесь: пункт 2 «Что строить» (Q30) — раскрыта одна, остальные по строке. Почему первой берётся не «Sent» —
  не записано: выбор назван в «Итог».
- Без него: две раскрытые карточки или ни одной; после ответа на просьбу раскрытой осталась бы уже отправленная.
- Требование: [Что строить](../issues/07-needs-you-answer-allow-review-accept.md#что-строить)
- Риски и пробелы test-ов: выбор хранится в состоянии компонента и теряется при уходе с вкладки Work; test этого не
  проверяет.

## 3. Answer и Allow — карточка самой Session

Code: `src/renderer/project-panel/NeedsYou.tsx:64-77` · key lines: 68, 73, 76

```tsx
function SessionRequest({ projectId, sessionId, requestId, text }: { projectId: string; sessionId: string; requestId: string; text: string }) {
  useEffect(ensureAgentEvents, [])
  const { events } = useSessionLog(sessionId)
  const request = useMemo(() => {
    for (const event of events) if ((event.type === 'question_request' || event.type === 'permission_request') && event.requestId === requestId) return event
    return null
  }, [events, requestId])
  const missing = request === null
  useEffect(() => {
    if (missing) void loadOpenRequests(sessionId)
  }, [missing, sessionId, requestId])
  if (request === null) return <p className="w-needs-you__text">{text}</p>
  return request.type === 'question_request' ? <QuestionCard request={request} sessionId={sessionId} projectId={projectId} /> : <PermissionCard request={request} sessionId={sessionId} />
}
```

- Что делает: находит событие запроса в журнале Session этого окна, а не видевшее его окно спрашивает у main
  (`loadOpenRequests`); рисует `QuestionCard` или `PermissionCard`, которые отвечают каналами `agent.answerQuestion` и
  `agent.permission` и сами делают себя неактивными на Read only.
- Почему здесь: Ticket называет `QuestionCard.tsx` и `PermissionCard.tsx` и требует ответ «существующим каналом» (пункты
  3, 4 «Что строить»).
- Без него: в панели был бы только текст вопроса без вариантов и кнопок, и ответ пришлось бы искать в Session view.
- Требование: [Что строить](../issues/07-needs-you-answer-allow-review-accept.md#что-строить)
- Риски и пробелы test-ов: карточка задумана для колонки разговора; в панели 320 px CSS прячет колонку «ask» — вид в
  узкой панели проверен только глазами кода, не снимком.

## 4. Текст ответа на Ticket

Code: `src/renderer/project-panel/needs-you.ts:52-60` · key lines: 54, 55, 56, 58, 59

```ts
export function ticketAnswerMessage(ticket: AnsweredTicket, words: string, running: boolean): string {
  const lines = [
    `The owner answers Ticket ${ticket.epic} ${nn(ticket.num)} «${ticket.title}», which waits for them.`,
    `Its Blocked reason: ${ticket.blockedReason ?? 'none given'}`,
    'Write this answer into the Ticket and set the Ticket back to open.',
  ]
  if (running) lines.push('An Autopilot run goes on: do not start this Ticket in this Wave.')
  return `${lines.join('\n')}\n\nThe owner's words:\n${words}`
}
```

- Что делает: первая часть — слова worfy (Ticket, его `Blocked reason:`, записать ответ и вернуть в open, во время Run-а
  ещё не начинать его в этой Wave), вторая — слова владельца как есть, без trim.
- Почему здесь: пункт 5 «Что строить» и spec, «Решено советником», «Ответ на Ticket»; «Риски» — Orchestrator не может
  переспросить во время Run-а, поэтому слова уходят целиком.
- Без него: Orchestrator получил бы голый ответ, не зная, к какому Ticket-у он и что с ним делать.
- Требование: [Что строить](../issues/07-needs-you-answer-allow-review-accept.md#что-строить)
- Риски и пробелы test-ов: точная формулировка английского текста не записана в spec-е; test фиксирует её строкой.

## 5. Отправка и «Sent»

Code: `src/renderer/project-panel/NeedsYou.tsx:107-128` · key lines: 116, 117, 122, 127

```tsx
  const send = async (): Promise<void> => {
    if (sending || words.trim() === '') return
    if (orchestrator === null) {
      setProblem('The Orchestrator is not running: open it and send again')
      return
    }
    setSending(true)
    setProblem(null)
    const text = ticketAnswerMessage({ epic: target.epic, num: target.num, title: ticket?.title ?? ask.title, blockedReason }, words, running)
    const result = await invoke('agent.send', { sessionId: orchestrator, text, attachments: [] })
    if (!result.ok) {
      setSending(false)
      setProblem(`The answer did not go: ${result.error}`)
      return
    }
    const marked = await invoke('asks.answerSent', { projectId, epic: target.epic, num: target.num })
    setSending(false)
    if (!marked.ok) console.error('asks.answerSent failed, the Ask will not read «Sent»:', marked.error)
    setWords('')
    setAgain(false)
    setSentHere(true)
  }
```

- Что делает: сообщение уходит в Session Orchestrator-а обычным `agent.send` — Run пишет его в journal как `human-input`,
  как сообщение из поля разговора; только после удачной отправки окно зовёт `asks.answerSent`, и hub держит «Sent» до
  перемены `Status:` или `Blocked reason:`, через 24 часа — «Not recorded yet».
- Почему здесь: spec, «Решения по реализации», «Ответы»: каналы, которые уже есть, и новая запись «Sent» hub-а. Почему
  запись — отдельный вызов после `agent.send`, а не один канал в main, — выбор, названный в «Итог».
- Без него: отказанное сообщение читалось бы «Sent», а отправленное — без отметки, и просьба висела бы в числе.
- Требование: [Что строить](../issues/07-needs-you-answer-allow-review-accept.md#что-строить)
- Риски и пробелы test-ов: два вызова не атомарны — сообщение ушло, а «Sent» не записан, если откажет второй; это видно
  только в console.

## 6. Канал записи «Sent» в main

Code: `src/main/ipc/asks.ts:44-47` · key lines: 45, 46

```ts
    defineHandler(asksAnswerSent, async ({ projectId, epic, num }, { event }) => {
      if (isRemoteCall(event) && localOnly().has(projectId)) throw new Error(`No Project with id ${projectId}`)
      await hub().markSent(projectId, { epic, num })
    }),
```

- Что делает: зовёт `markSent` hub-а Ticket-а 04; канал помечен `project`/`write`, так что Read only Linked machine
  получает отказ адаптера, а Project «только на этой Machine» для неё не существует, как у `asks.get`.
- Почему здесь: Ticket 04 оставил `markSent` без вызова из окна; spec, «Права» — ответы это запись.
- Без него: «Sent» и «Not recorded yet» никогда не появились бы.
- Требование: [Что строить](../issues/07-needs-you-answer-allow-review-accept.md#что-строить)
- Риски и пробелы test-ов: файлы `src/shared/ipc/asks.ts` и `src/main/ipc/asks.ts` не названы в «Где в коде»; это
  сказано в «Итог».

## 7. Toast о вопросе молчит, пока панель на Work

Code: `src/renderer/session/question-toast.ts:38-41` · key lines: 39, 40

```ts
function inNeedsYou(sessionId: string): boolean {
  const shown = workShownProject()
  return shown !== null && targetOf(sessionId)?.projectId === shown
}
```

- Что делает: toast не показывается, если панель Project-а этой Session стоит на Work в этом окне; Project Session
  берётся из её Node-а среди известных окну.
- Почему здесь: Ticket называет `question-toast.ts`; правило — пункт 9 «Что строить» и spec, «Toast о вопросе».
- Без него: один вопрос был бы виден дважды — в Needs you и в toast-е.
- Требование: [Что строить](../issues/07-needs-you-answer-allow-review-accept.md#что-строить)
- Риски и пробелы test-ов: Session, чей Node окно не знает, даёт toast как прежде; test этого не проверяет.

## 8. Число на вкладке Work и на полосе

Code: `src/renderer/project-panel/ProjectPanel.tsx:138-140` · key lines: 139, 140

```tsx
  const asks = useAsks(rail.projectId)
  const needYou = asks === null ? 0 : needYouCount(asks.asks)
  useShowWork(shown && tab === 'work' && (place.kind === 'panel' || shownOver) ? rail.projectId : null)
```

- Что делает: считает просьбы без «Sent» (`needYouCount` Ticket-а 02) для вкладки Work и полосы и отмечает Project,
  чья панель видна на Work, для toast-а.
- Почему здесь: пункт 1 «Что строить» — число на вкладке Work и на полосе узкого окна.
- Без него: в узком окне просьбы не было бы видно совсем.
- Требование: [Что строить](../issues/07-needs-you-answer-allow-review-accept.md#что-строить)
- Риски и пробелы test-ов: сложенная в полосу панель toast не прячет — выбор, названный в «Итог».

## 9. Что сознательно не меняли

Hub просьб (`src/main/asks/hub.ts`, `src/main/asks/sources.ts`) и правило списка (`src/shared/asks/asks.ts`) не
правились: их хватило. Просьбы Resume и Answer от Product Session показывают слова и Open — свои действия даст Ticket 08.
Перевод feature page в `docs/features/ru/` не правился (ADR-0088).

- Требование: [Где в коде](../issues/07-needs-you-answer-allow-review-accept.md#где-в-коде)

## 10. Как проверено

`node scripts/vitest-electron.mjs` по 20 файлам test-ов затронутых модулей — exit 0 (655 test-ов); `pnpm typecheck` —
exit 0; `pnpm lint` — exit 0. Против прежней проводки 6 новых test-ов были красными. Шесть mutant-ов, каждый красный в
`test/unit/project-panel-needs-you.test.tsx` или `test/contract/asks-hub.test.ts`. Весь `pnpm test`, gate fast и e2e
локально не запускались.

- Требование: [Готово, когда](../issues/07-needs-you-answer-allow-review-accept.md#готово-когда)

## Проверить себя

1. Владелец ответил на Ticket, а `asks.answerSent` отказал. Что он увидит и уйдёт ли сообщение?
   - Ответ: сообщение уже ушло через `agent.send`; окно на время покажет «Sent», но hub его не запишет, и в следующем
     списке просьба снова без «Sent»; ошибка — в console
   - Строки: `src/renderer/project-panel/NeedsYou.tsx:116-127`
2. Почему просьба самого Orchestrator-а никогда не раскрывается в панели?
   - Ответ: её карточка уже стоит в разговоре рядом; `opensInPlace` отказывает ей, и строка ведёт прокруткой к карточке
   - Строки: `src/renderer/project-panel/needs-you.ts:32-35`
3. Почему «во время Run-а» в тексте ответа, а не только в строке под полем?
   - Ответ: строка под полем — для владельца; Orchestrator должен знать, что Ticket нельзя начинать в этой Wave, и это
     говорит только сообщение
   - Строки: `src/renderer/project-panel/needs-you.ts:58`
