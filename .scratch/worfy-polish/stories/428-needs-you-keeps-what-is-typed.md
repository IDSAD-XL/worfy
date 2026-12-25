# Code story — worfy-polish 428: Needs you: набранный ответ не исчезает, и клавиши не отвечают на чужой вопрос

Kind: pr · Epic: worfy-polish · Ticket: 428 · PR: - · Language: ru

## 1. Что было не так

Раскрытой просьбой становилась первая в списке, если человек не щёлкнул по строке. Он печатал ответ, другая Session задавала
вопрос, и поле закрывалось вместе с текстом. Фокус уходил на вариант чужого вопроса: Space выбирал его, Enter отправлял.
Карточка вопроса в чате тоже теряла ответы, когда человек открывал Subagent и возвращался.

- Требование: [Что происходит и что делаем](../issues/428-needs-you-keeps-what-is-typed.md#что-происходит-и-что-делаем)

## 2. Человек в просьбе — просьба выбрана

Code: `src/renderer/project-panel/NeedsYou.tsx:412-416` · key lines: 414, 416

```ts
  const word = lineWord(ask)
  // The person is at the open Ask: it is their choice, and an Ask that comes does not close it.
  const hold = isOpen ? (choose ?? undefined) : undefined
  return (
    <li className="w-needs-you__ask" data-testid="needs-you-ask" data-ask={ask.id} data-kind={ask.kind} data-open={isOpen} onFocus={hold} onChange={hold}>
```

- Что делает: фокус или ввод в раскрытой просьбе, вместе с её строкой, выбирает её, как щелчок по строке.
- Почему здесь: ticket называет `NeedsYou.tsx`; пункт 1 просит считать выбором фокус или ввод.
- Без него: пришедший вопрос встаёт первым и закрывает поле, в котором печатают.
- Требование: [Что происходит и что делаем](../issues/428-needs-you-keeps-what-is-typed.md#что-происходит-и-что-делаем)
- Риски и пробелы test-ов: фокус проверен в jsdom, не в окне приложения.

## 3. Карточка на месте другой просьбы не берёт фокус

Code: `src/renderer/project-panel/NeedsYou.tsx:459-461` · key lines: 460, 461

```ts
  // Whether the open Ask took the place of another. Set while rendering, as React advises for state that follows other state.
  const [stood, setStood] = useState({ open, replaced: false })
  if (stood.open !== open) setStood({ open, replaced: stood.open !== null })
```

- Что делает: помнит, встала ли раскрытая просьба на место другой; такая карточка вопроса получает `takesFocus` `false`.
- Почему здесь: только список знает, какая просьба была раскрыта до этой. Пункты 3 и 4 ticket-а.
- Без него: просьбу закрыли в другом месте, поле исчезло, и следующие клавиши отвечают на соседний вопрос.
- Требование: [Что происходит и что делаем](../issues/428-needs-you-keeps-what-is-typed.md#что-происходит-и-что-делаем)
- Риски и пробелы test-ов: после своего ответа следующая карточка тоже открывается без фокуса. Если список успел опустеть, новый вопрос берёт фокус, как раньше.

## 4. Текст и выбор уходят вместе с просьбой

Code: `src/renderer/project-panel/ask-drafts.ts:53-62` · key lines: 55, 57, 58

```ts
export function followList(list: AskList, before: AskList | undefined): void {
  change(list.projectId, (held) => {
    const isSent = (asks: AskList['asks'] | undefined): boolean => asks?.find((ask) => ask.id === held.chosen)?.sent?.state === 'sent'
    const here = new Set(list.asks.map((ask) => ask.id))
    const chosen = held.chosen !== null && here.has(held.chosen) && !(isSent(list.asks) && !isSent(before?.asks)) ? held.chosen : null
    const kept = Object.entries(held.words).filter(([id]) => here.has(id))
    if (chosen === held.chosen && kept.length === Object.keys(held.words).length) return held
    return { ...held, chosen, words: Object.fromEntries(kept) }
  })
}
```

- Что делает: по новому списку убирает текст и выбор ушедших просьб; выбор кончается и тогда, когда ответ стал «Sent».
- Почему здесь: store стоит вне дерева панели, поэтому текст переживает другую просьбу, вкладку и Project, а убрать его может только новый список.
- Без него: Ticket спросит снова с тем же id, и в поле окажется ответ на прошлый вопрос.
- Требование: [Что происходит и что делаем](../issues/428-needs-you-keeps-what-is-typed.md#что-происходит-и-что-делаем)
- Риски и пробелы test-ов: у окна, которое перезагрузили, черновиков нет.

## 5. Выбор в вопросе один для чата и панели

Code: `src/renderer/session/store.ts:485-487` · key lines: 487

```ts
  const event: AgentEvent = received.at === undefined ? { ...received, at: Date.now() } : received
  // What was picked in a question and not sent goes with it (worfy-polish ticket 428).
  if (event.type === 'question_resolved') dropPicks(event.requestId)
```

- Что делает: когда запрос закрыт, убирает выбранные варианты и «Other» этого запроса.
- Почему здесь: событие приходит для каждой Session, открыта её карточка или нет. Список просьб для этого не годится: он может быть старше вопроса.
- Без него: выбор закрытых вопросов копится до конца работы окна.
- Требование: [Что происходит и что делаем](../issues/428-needs-you-keeps-what-is-typed.md#что-происходит-и-что-делаем)
- Риски и пробелы test-ов: уход и возврат в чат проверены на `Transcript`, а не через окно Subagent-а в `SessionView`.

## 6. Карточка читает выбор из store

Code: `src/renderer/session/QuestionCard.tsx:203-203` · key lines: 203

```ts
  const change = (next: QuestionPick): void => keepPicks(request.requestId, picks.map((each, index) => (index === step ? next : each)))
```

- Что делает: пишет каждый выбор и каждый знак «Other» под id запроса; карточка чата и карточка Needs you читают одно место.
- Почему здесь: ticket называет `QuestionCard.tsx` среди файлов, а пункт 5 просит id запроса и тот же store.
- Без него: выбор живёт в компоненте и пропадает вместе с ним.
- Требование: [Что происходит и что делаем](../issues/428-needs-you-keeps-what-is-typed.md#что-происходит-и-что-делаем)
- Риски и пробелы test-ов: шаг среди нескольких вопросов не хранится, карточка снова открывается на первом.

## 7. Tickets не прочитались — просьба остаётся

Code: `src/main/asks/sources.ts:350-351` · key lines: 351

```ts
      const [model, run, state] = await Promise.all([parts.workflow.model(project.path), lastRun(project.id), parts.autopilot(project.id)])
      if (model !== null && model.error == null) tickets.set(project.id, model.tickets)
```

- Что делает: Tickets берутся из последнего удачного чтения; чтение с ошибкой их не заменяет.
- Почему здесь: модель с ошибкой приходит с пустым списком Tickets, и только здесь видно, что это ошибка, а не ответ.
- Без него: сбой `epic-status` убирает просьбу Ticket-а на одно чтение, и вместе с ней уходит набранный ответ.
- Требование: [Итог](../issues/428-needs-you-keeps-what-is-typed.md#итог)
- Риски и пробелы test-ов: пока чтение не удаётся, просьба может быть уже неактуальной.

## 8. Что сознательно не меняли

- Вопрос, который пришёл, когда ничего не раскрыто и фокус нигде не стоит, по-прежнему берёт его.
- Черновики не пишутся на диск.
- Причина отказа отправки по-прежнему видна, только пока просьба не свёрнута.

## 9. Как проверено

- Новые test-ы на базовых исходниках: exit 1; с исправлением и с `--repeats 9`: exit 0.
- 25 mutant-ов, все красные. `pnpm typecheck`: exit 0; `pnpm lint` до правок review, после них `eslint` изменённых файлов: exit 0. Окно приложения, e2e и Windows не проверялись.

## Проверить себя

### 1. Почему выбор в вопросе не убирают по списку просьб, как текст ответа на Ticket?
Ответ: список обновляется не сразу и может ещё не знать вопроса, который карточка уже показывает; тогда выбор пропал бы под рукой.
Строки: `src/renderer/session/store.ts:485-487`

### 2. Ticket ответили, и позже он снова ждёт ответа с тем же id. Что в поле?
Ответ: пусто: список без этой просьбы убрал и текст, и выбор.
Строки: `src/renderer/project-panel/ask-drafts.ts:53-62`

### 3. Человек печатал в просьбе, её закрыли на другой машине, и открылся вопрос другой Session. Куда идут клавиши?
Ответ: никуда: карточка встала на место другой просьбы и фокус не берёт.
Строки: `src/renderer/project-panel/NeedsYou.tsx:459-461`
