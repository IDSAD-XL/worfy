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

Code: `src/renderer/project-panel/NeedsYou.tsx:68-81` · key lines: 72, 77, 80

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

Code: `src/renderer/project-panel/NeedsYou.tsx:111-137` · key lines: 113, 120, 125, 131, 135, 136

```tsx
  // Sent from here: «Sent» at once, but only until the hub's next list, which says itself whether the answer is kept: a
  // Ticket that waits for the owner again has the same Ask id, and must offer the field again.
  const sent = ask.sent?.state ?? (sentIn === revision ? 'sent' : null)

  const send = async (): Promise<void> => {
    if (sending || words.trim() === '') return
    if (orchestrator === null) {
      setProblem('The Orchestrator is not running: open it and send again')
      return
    }
    const shown = revision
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
    setWords('')
    setAgain(false)
    if (marked.ok) setSentIn(shown)
    else setProblem(`The answer went to the Orchestrator, but «Sent» was not kept: ${marked.error}`)
  }
```

- Что делает: сообщение уходит в Session Orchestrator-а обычным `agent.send` — Run пишет его в journal как `human-input`,
  как сообщение из поля разговора; только после удачной отправки окно зовёт `asks.answerSent`, и hub держит «Sent» до
  перемены `Status:` или `Blocked reason:`, через 24 часа — «Not recorded yet». Своё «Sent» окно показывает сразу, но
  только пока список hub-а тот же (`revision`), в котором его отметили: следующий список сам говорит, есть ли отметка.
  Отказ `asks.answerSent` — причина под полем, «Sent» нет.
- Почему здесь: spec, «Решения по реализации», «Ответы»: каналы, которые уже есть, и новая запись «Sent» hub-а. Почему
  запись — отдельный вызов после `agent.send`, а не один канал в main, — выбор, названный в «Итог». Привязка к revision —
  ревью, раунд 1: id просьбы Ticket-а не меняется, когда Ticket снова ждёт владельца.
- Без него: отказанное сообщение читалось бы «Sent»; без привязки к revision Ticket, снова ждущий ответа, остался бы
  «Sent» без поля ответа, пока раздел не смонтируется заново.
- Требование: [Что строить](../issues/07-needs-you-answer-allow-review-accept.md#что-строить)
- Риски и пробелы test-ов: два вызова не атомарны — сообщение ушло, а «Sent» не записан, если откажет второй; владелец
  видит причину, но повторная отправка уйдёт Orchestrator-у второй раз.

## 6. Просьба Orchestrator-а без карточки

Code: `src/renderer/project-panel/NeedsYou.tsx:41-53` · key lines: 47, 48

```tsx
function lead(ask: Ask, actions: NeedsYouActions, orchestrator: ReadonlySet<string>): (() => void) | null {
  const { target } = ask
  if (target.kind === 'session') {
    const { sessionId, requestId } = target
    // The Orchestrator's own request: its card in the conversation. Its own Ask without a request (its Session in
    // `error`): the Orchestrator, which main starts again if it is down.
    if (isOrchestratorAsk(ask, orchestrator)) return requestId === undefined ? actions.openOrchestrator : () => actions.showOrchestratorCard(sessionId, requestId)
    return () => actions.openSession(sessionId)
  }
  if (target.kind === 'ticket') return () => actions.openTicket(target)
  if (target.kind === 'view') return target.view === 'pull-requests' ? actions.openPullRequests : target.view === 'acceptance' ? actions.openAcceptance : actions.openSchedules
  return null
}
```

- Что делает: строка, которая не раскрывается, ведёт: просьба Orchestrator-а с запросом — к её карточке в разговоре, без
  запроса (его Session в `error`) — к Orchestrator-у через `openOrchestrator`, который просит main запустить его снова;
  остальные — к Session, Ticket-у или виду.
- Почему здесь: пункт 7 «Что строить» — просьба Orchestrator-а одной строкой; что делать с его просьбой без карточки,
  Ticket не говорит — решено в ревью, раунд 1.
- Без него: строка Session Orchestrator-а в `error` была бы кнопкой без действия.
- Требование: [Что строить](../issues/07-needs-you-answer-allow-review-accept.md#что-строить)
- Риски и пробелы test-ов: на Read only `openOrchestrator` только показывает разговор и ничего не запускает; test этого в
  панели не проверяет.

## 7. Канал записи «Sent» в main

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

## 8. Toast о вопросе молчит, пока панель на Work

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

## 9. Число на вкладке Work и на полосе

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

## 10. Что сознательно не меняли

Hub просьб (`src/main/asks/hub.ts`, `src/main/asks/sources.ts`) и правило списка (`src/shared/asks/asks.ts`) не
правились: их хватило. Просьбы Resume и Answer от Product Session показывают слова и Open — свои действия даст Ticket 08.
Перевод feature page в `docs/features/ru/` не правился (ADR-0088).

- Требование: [Где в коде](../issues/07-needs-you-answer-allow-review-accept.md#где-в-коде)

## 11. Как проверено

`node scripts/vitest-electron.mjs` по 20 файлам test-ов затронутых модулей — exit 0 (655 test-ов); `pnpm typecheck` —
exit 0; `pnpm lint` — exit 0. Против прежней проводки 6 новых test-ов были красными. Шесть mutant-ов, каждый красный в
`test/unit/project-panel-needs-you.test.tsx` или `test/contract/asks-hub.test.ts`. Раунд 1 ревью: четыре новых test-а
красные до правки («Sent» окна дважды, отказ записи «Sent», просьба Orchestrator-а в `error`), два test-а о toast — красные
на mutant-ах ревью; после правки 18 файлов test-ов затронутых модулей — exit 0 (559 test-ов), ещё три mutant-а красные.
Весь `pnpm test`, gate fast и e2e локально не запускались.

- Требование: [Готово, когда](../issues/07-needs-you-answer-allow-review-accept.md#готово-когда)

## Проверить себя

1. Владелец ответил на Ticket, а `asks.answerSent` отказал. Что он увидит и уйдёт ли сообщение?
   - Ответ: сообщение уже ушло через `agent.send`; «Sent» не показывается, под полем стоит причина отказа, и поле пусто
   - Строки: `src/renderer/project-panel/NeedsYou.tsx:125-136`
4. Владелец ответил, Orchestrator записал ответ и задал новый `Blocked reason:`. Почему панель снова даёт поле, хотя id
   просьбы тот же?
   - Ответ: своё «Sent» окно держит только для того revision списка, в котором его отметило; новый список без отметки
     его снимает
   - Строки: `src/renderer/project-panel/NeedsYou.tsx:111-113`
2. Почему просьба самого Orchestrator-а никогда не раскрывается в панели?
   - Ответ: её карточка уже стоит в разговоре рядом; `opensInPlace` отказывает ей, и строка ведёт прокруткой к карточке
   - Строки: `src/renderer/project-panel/needs-you.ts:32-35`
3. Почему «во время Run-а» в тексте ответа, а не только в строке под полем?
   - Ответ: строка под полем — для владельца; Orchestrator должен знать, что Ticket нельзя начинать в этой Wave, и это
     говорит только сообщение
   - Строки: `src/renderer/project-panel/needs-you.ts:58`

## 12. Что нашёл review и что осталось

> VERIFIED
>
> Round 2 of PR #2670 (worfy-project-panel 07: Needs you in the Project panel), head 69b61a3a7, the same two lenses on the delta ded10ec65..69b61a3a7.
> - Correctness: the window's «Sent» holds only for the hub list revision it was marked in (NeedsYou.tsx:113); a refused asks.answerSent shows its reason and no «Sent» (:135-136); tests at project-panel-needs-you.test.tsx:397, :408, :415. The toast of another Project's question (question-toast.ts:40, test :469) and the folded strip (ProjectPanel.tsx:140, test :476) are covered: the round-1 survivors are now red. The Orchestrator's error ask calls the same openOrchestrator as the Command palette (navigation.ts:196): read-only returns before the channel (:199), orchestrator.open is a write channel, and main starts the Orchestrator only when there is no record of it (src/main/agent/orchestrator.ts:311-319), so no restart loop.
> - Spec: sessions.md, «Итог» and the Code story match the code at this head; check-feature-docs, feature-docs-lag, story-check exit 0.
> - Low, not blocking: sessions.md:464 «started again if it is down» does not hold on a read-only screen (navigation.ts:199); the Code story's «Проверить себя» questions are numbered 1, 4, 2, 3; with In work row details open the toast is hidden while Needs you is not visible (ProjectPanel.tsx:140); the in-flight send guard (NeedsYou.tsx:116) has no test.
> - Ran: project-panel-needs-you, asks-hub, link-access, question-card 101 tests exit 0; four mutants all red.
>
> Review depth: medium — ticket «Кто:» line
> Review tokens: 239958

Code: `src/main/agent/orchestrator.ts:311-319` · key lines: 311

```ts
    let entry = this.entries.get(projectId)
    if (entry === undefined) {
      entry = this.begin(projectId, path, options.firstSettings)
      this.entries.set(projectId, entry)
    }
    await entry.ready
    const view = this.views.get(entry.nodeId)
    if (entry.cancelled || view === undefined) throw new Error(`the Orchestrator of ${projectId} was stopped`)
    return view
```
