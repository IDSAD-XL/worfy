# Code story — worfy-live-blocks 06: Опрос виден в Needs you

Kind: pr · Epic: worfy-live-blocks · Ticket: 06 · PR: - · Language: ru

## 1. Что было не так

Session, которая спросила текстом и ждёт, в Needs you не стояла: строку давали только вопросы карточкой и Product Session. Уведомление и Node показывали разметку раунда вместо слов.

- Требование: [Что получает человек](../issues/06-опрос-в-needs-you.md#что-получает-человек)

## 2. Строка в Needs you без нового вида Ask-а

Code: `src/shared/asks/asks.ts:422-425` · key lines: 423, 425

```ts
    // No kind of its own: an older worfy on a Linked machine refuses a whole list with a kind it does not know.
    if (product === null && poll !== null && turnWaits(poll)) {
      const words = roundInWords({ questions: poll.titles.map((title) => ({ title })) })
      push({ id: `session:${session.id}:poll`, kind: 'session-question', title: session.title, text: (mask) => mask(words), since: poll.turnEndedAt, target: { kind: 'session', sessionId: session.id }, answerHere: false, sent: null })
```

- Что делает: Session с раундом, которая ждёт, даёт строку «5 questions: Storage, Retries, …». Ждёт ли она, решает та же функция, что у Product Session. Слова проходят через `mask` читателя.
- Почему здесь: Ticket называет этот файл; здесь складываются все Ask-и Session.
- Без него: с новым видом старый worfy на Linked machine отверг бы весь список, а не одну строку.
- Требование: [Ask](../issues/06-опрос-в-needs-you.md#1-ask)
- Риски и пробелы test-ов: старый worfy не запускался; test проверяет список прежней схемой видов.

## 3. От раунда остаются заголовки и время

Code: `src/main/asks/session-polls.ts:54-68` · key lines: 59, 64, 66

```ts
export function pollAfter(fold: PollFold, event: AgentEvent, now: number): PollFold {
  if (!fold.called && callsSkill(event)) return { ...fold, called: true }
  if (isOwnText(event)) {
    const round = roundIn(event)
    // Claude Code tells a message block by block: what comes after the round in the same message is its end.
    if (round !== null || (fold.round !== null && fold.round.messageId !== event.messageId && event.text.trim() !== '')) return { ...fold, round }
    return fold
  }
  if (fold.round === null) return fold
  if (event.type === 'prompt') return saidInPrompt(event) === null ? fold : { ...fold, round: null }
  if (event.type === 'result' && fold.round.turnEndedAt === null) {
    return { ...fold, round: event.isError || event.interrupted === true ? null : { ...fold.round, turnEndedAt: event.at ?? now } }
  }
  return fold
}
```

- Что делает: события Session сворачиваются в одно: какой раунд задан последним и кончился ли его turn. Следующее сообщение агента и слова человека раунд убирают, прерванный turn и ошибка тоже.
- Почему здесь: Ticket велит хранить не весь текст, а заголовки и время.
- Без него: main держал бы текст каждой Session либо показывал вопросы, на которые уже ответили.
- Требование: [Ask](../issues/06-опрос-в-needs-you.md#1-ask)
- Риски и пробелы test-ов: в чате опрос остаётся открытым под следующим сообщением агента, а строки уже нет. Так решено в Ticket-е.

## 4. Раунд узнаёт тот же код, что в чате

Code: `src/main/asks/session-polls.ts:90-94` · key lines: 93

```ts
export async function showsPoll(path: string | null, event: TextEvent, called: boolean): Promise<boolean> {
  const before = path === null ? [] : await pollEvents(path)
  // The file may have the message already: the reader takes the later one of the two.
  return pollReader()([...(called ? [SKILL_CALLED] : []), ...before, event], true).get(quoteAnchor(event.messageId, event.text))?.state.kind === 'open'
}
```

- Что делает: читает transcript Session и спрашивает reader чата, открыт ли этот опрос: вызывали ли skill и не скопирован ли раунд из файла.
- Почему здесь: Ticket называет строку без опроса в чате ошибкой, а main истории Session не хранит.
- Без него: раунд, который агент процитировал из документа, стоял бы в Needs you, а в чате опроса не было бы.
- Требование: [Ask](../issues/06-опрос-в-needs-you.md#1-ask)
- Риски и пробелы test-ов: чат, который загрузил длинную историю не целиком, знает меньше main и может нарисовать опрос без строки.

## 5. Ответ, который ждёт в очереди, — тоже ответ

Code: `src/main/asks/sources.ts:334-344` · key lines: 340, 343

```ts
  const pollOf = (projectId: string, sessionId: string, state: SessionState): AskSourceSession['poll'] => {
    // Read again at the next event when nobody listens: nothing would tell of what is found.
    if (state === 'idle' && listening) polls.see(sessionId)
    const round = polls.of(sessionId)
    if (round === null) return null
    const queued = parts.sessions.find(sessionId)?.queued().items ?? []
    if (queued.some(({ text, own, run }) => own !== true && run === undefined && saidIn({ type: 'notice', kind: 'user', text }) !== null)) return null
    // The Orchestrator has no Session Node, and is in no archive.
    const node = parts.nodes?.list(projectId).find((view) => view.sessionId === sessionId)
    return { titles: round.titles, turnEndedAt: state === 'idle' ? round.turnEndedAt : null, ...atWork(sessionId), ownerMessageAt: null, archived: node !== undefined && isArchived(projectId, node.nodeId) }
  }
```

- Что делает: берёт раунд Session и убирает его, если в очереди лежит сообщение человека. Команды и слова самого worfy не считаются.
- Почему здесь: Ticket называет этот файл; очередь и задачи в фоне читаются в момент сборки списка.
- Без него: человек ответил, пока агент занят или стоит на паузе, а строка просила бы ответить ещё раз.
- Требование: [Ask](../issues/06-опрос-в-needs-you.md#1-ask)
- Риски и пробелы test-ов: проверено на подставных частях приложения, не в приложении.

## 6. Нажатие ведёт к открытому опросу

Code: `src/renderer/polls/poll-jump.ts:47-51` · key lines: 48, 50

```ts
  if (ask !== null && polls !== null && ask.sessionId === polls.sessionId && ask.seq !== mine?.ask) {
    const anchor = openPoll(polls)
    // Between the whole numbers: never the `seq` of a jump of the comments, nor of a call (session-mode.ts).
    if (anchor !== null) setMine({ ask: ask.seq, jump: { seq: ask.seq + 0.5, anchor }, over: otherJump })
  }
```

- Что делает: когда чат этой Session узнал свои опросы, просит Transcript прокрутить к открытому. Открытого нет — прокрутки нет.
- Почему здесь: чат открывается раньше, чем прочитает историю, поэтому просьба ждёт до десяти секунд.
- Без него: чат открывался бы в конце, и длинный раунд начинался бы выше экрана.
- Требование: [Переход](../issues/06-опрос-в-needs-you.md#2-переход)
- Риски и пробелы test-ов: сама прокрутка проверяется в E2E, которого здесь не запускали.

## 7. Слова человека, которые отправил worfy

Code: `src/shared/polls/read-polls.ts:67-70` · key lines: 68

```ts
export function saidIn(event: AgentEvent): string | null {
  if (event.type !== 'notice' || event.kind !== 'user' || (event.own === true && event.waited !== true && !isAnswer(event.text))) return null
  return INTERRUPT_NOTICE.test(event.text) || event.text.startsWith(COMPACTED) || COMMAND.test(event.text) ? null : event.text
}
```

- Что делает: сообщение, которое ждало в очереди и ушло после restart, worfy отправляет как своё. Метка `waited` говорит, что слова всё же человека, и опрос складывается.
- Почему здесь: это место решает, что сказал человек, и для чата, и для Needs you.
- Без него: после restart опрос и строка остались бы, хотя на вопросы уже ответили словами.
- Требование: [Ask](../issues/06-опрос-в-needs-you.md#1-ask)
- Риски и пробелы test-ов: сборка без метки узнаётся только по ответу кнопками, как раньше.

## 8. Что сознательно не меняли

- Ответа прямо в Needs you, нового звука и уведомления нет; Session Codex — Ticket 07.
- Поиск по transcript-ам показывает исходный текст: человек ищет именно его.
- Два остатка Ticket-а 04 отклонены с причиной в «Итог»: их правка создавала бы кнопки из фактов.

## 9. Как проверено

- Типы и lint изменённых файлов: exit 0. Test-ы, которые называют изменённые файлы, читают CSS или весь репозиторий: exit 0.
- 34 правила сломаны по одному; двум не хватало проверки, она добавлена, один mutant ничего не меняет.
- Снимки Needs you 320 и 640 px в обеих темах агент посмотрел; в ветке их нет, пока их не проверил человек.
- E2E написан и не запускался: его гоняет CI.

## Проверить себя

1. Агент задал раунд, потом сам прислал ещё одно сообщение. Что видно в чате и в Needs you?
   - Ответ: в чате опрос открыт, строки нет: агент пошёл дальше и не ждёт.
   - Строки: `src/main/asks/session-polls.ts:59`
2. Почему строке не дали собственного вида Ask-а?
   - Ответ: старый worfy на Linked machine не знает его и отверг бы весь список.
   - Строки: `src/shared/asks/asks.ts:422`
3. worfy перезапустили, и он сам отправил слова, которые ждали в очереди. Почему опрос складывается?
   - Ответ: у сообщения метка `waited`, а она значит, что слова человека.
   - Строки: `src/shared/polls/read-polls.ts:68`
