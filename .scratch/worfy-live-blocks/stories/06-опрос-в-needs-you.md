# Code story — worfy-live-blocks 06: Опрос виден в Needs you

Kind: pr · Epic: worfy-live-blocks · Ticket: 06 · PR: - · Language: ru

## 1. Что было не так

Session, которая спросила текстом и ждёт, в Needs you не стояла: строку давали только вопросы карточкой и Product Session. Уведомление и Node показывали разметку раунда вместо слов.

- Требование: [Что получает человек](../issues/06-опрос-в-needs-you.md#что-получает-человек)

## 2. Строка в Needs you без нового вида Ask-а

Code: `src/shared/asks/asks.ts:415-419` · key lines: 416, 418

```ts
    // No kind of its own: an older worfy on a Linked machine refuses a whole list with a kind it does not know.
    if (product === null && poll !== null) {
      const words = roundInWords(poll)
      push({ id: `session:${session.id}:poll`, kind: 'session-question', title: session.title, text: (mask) => mask(words), since: poll.since, target: { kind: 'session', sessionId: session.id }, answerHere: false, sent: null })
    }
```

- Что делает: Session, чей чат показывает открытый опрос, даёт строку «5 questions: Storage, Retries, …». Слова проходят через `mask` читателя. У Product Session строка своя, второй нет.
- Почему здесь: Ticket называет этот файл; здесь складываются все Ask-и Session.
- Без него: с новым видом старый worfy на Linked machine отверг бы весь список, а не одну строку.
- Требование: [Ask](../issues/06-опрос-в-needs-you.md#1-ask)
- Риски и пробелы test-ов: старый worfy не запускался; test проверяет список прежней схемой видов.

## 3. Раунд стоит, пока человек не ответил

Code: `src/main/asks/session-polls.ts:65-78` · key lines: 69, 74, 77

```ts
export function pollAfter(fold: PollFold, event: AgentEvent, now: number): PollFold {
  if (!fold.called && callsSkill(event)) return { ...fold, called: true }
  if (isOwnText(event)) {
    const round = roundIn(event)
    return round === null ? fold : { ...fold, asked: [...fold.asked, round] }
  }
  if (fold.asked.length === 0) return fold
  if (event.type === 'prompt') {
    const said = saidInPrompt(event)
    return said === null ? fold : { ...fold, asked: leftAfter(fold.asked, said) }
  }
  if (!endsTurn(event)) return fold
  return { ...fold, asked: fold.asked.map((round) => (round.turnEndedAt === null ? { ...round, turnEndedAt: event.at ?? now } : round)) }
}
```

- Что делает: события Session сворачиваются в список раундов, на которые не ответили. Слова человека их убирают, конец turn-а даёт время. Всё остальное, что пишет агент, ничего не меняет.
- Почему здесь: Ticket велит хранить не весь текст, а заголовки и время.
- Без него: main держал бы текст каждой Session либо показывал вопросы, на которые уже ответили.
- Требование: [Готово, когда](../issues/06-опрос-в-needs-you.md#готово-когда)
- Риски и пробелы test-ов: правило изменил Orchestrator, причина в первом пункте «Готово, когда».

## 4. Раунд узнаёт тот же код, что в чате

Code: `src/main/asks/session-polls.ts:123-127` · key lines: 126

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

## 5. Раунд, который worfy не слышало

Code: `src/main/asks/session-polls.ts:175-179` · key lines: 175, 177

```ts
  const tail = await lastLinesOf(path, (window) => read(window).some(settles), SEARCHED_BYTES, 'stop')
  // Without the beginning the reader takes a round for a poll sooner, never later: none here is none at all.
  if (tail === null || ![...pollReader()(read(tail.lines), false).values()].some(({ state }) => state.kind === 'open')) return []
  const turns = turnsOf(tail.lines)
  const events = await pollEvents(path, own)
```

- Что делает: после Resume или Update ищет раунд в последних мегабайтах transcript-а. Целиком файл читается, только если в конце нашёлся открытый раунд.
- Почему здесь: transcript Orchestrator-а бывает в сотни мегабайт, и читать его на каждый старт незачем.
- Без него: после Update, обычного случая, строки не было бы до следующего раунда.
- Требование: [Готово, когда](../issues/06-опрос-в-needs-you.md#готово-когда)
- Риски и пробелы test-ов: раунд дальше 4–8 MB от конца не находится. Время измерено на файле в кеше диска.

## 6. Ответ, который ждёт в очереди, — тоже ответ

Code: `src/main/asks/sources.ts:330-338` · key lines: 334, 337

```ts
  const pollOf = (projectId: string, sessionId: string, state: SessionState): AskSourceSession['poll'] => {
    // Read again at the next event when nobody listens: nothing would tell of what is found. A Session that starts has no id
    // of its transcript yet.
    if (state !== 'starting' && listening) polls.see(sessionId, state === 'busy' || state === 'needs_permission')
    const round = polls.of(sessionId, personsQueued(parts.sessions.find(sessionId)?.queued() ?? null).map(({ text }) => text))
    if (round === null || round.turnEndedAt === null) return null
    // The Orchestrator has no Session Node, and is in no archive.
    const node = parts.nodes?.list(projectId).find((view) => view.sessionId === sessionId)
    return node !== undefined && isArchived(projectId, node.nodeId) ? null : { questions: round.questions, since: round.turnEndedAt }
```

- Что делает: берёт открытый раунд Session с учётом сообщений человека в очереди. Команды и слова самого worfy не считаются. До конца turn-а и у Node-а в архиве строки нет.
- Почему здесь: Ticket называет этот файл; очередь и архив читаются в момент сборки списка.
- Без него: человек ответил, пока агент занят или стоит на паузе, а строка просила бы ответить ещё раз.
- Требование: [Ask](../issues/06-опрос-в-needs-you.md#1-ask)
- Риски и пробелы test-ов: проверено на подставных частях приложения, не в приложении.

## 7. Нажатие ведёт к открытому опросу, даже далеко вверху

Code: `src/renderer/polls/poll-jump.ts:51-63` · key lines: 52, 58, 61

```ts
  // The agent may have written much since it asked: read on until a poll comes. The last one is the only one that may be open.
  const readsOn = isAsked && polls.polls.size === 0 && earlier?.loading === false
  const load = useRef(earlier?.load)
  useEffect(() => {
    load.current = earlier?.load
  })
  useEffect(() => {
    if (readsOn) load.current?.()
  }, [readsOn])
  if (isAsked) {
    const anchor = openPoll(polls)
    // Between the whole numbers: never the `seq` of a jump of the comments, nor of a call (session-mode.ts).
    if (anchor !== null) setMine({ ask: ask.seq, jump: { seq: ask.seq + 0.5, anchor }, over: otherJump })
```

- Что делает: просит Transcript прокрутить к открытому опросу. Опросов в загруженной части нет — читает более ранние сообщения, пока опрос не придёт.
- Почему здесь: чат открывается на конце истории, а отчёты агентов стоят под вопросами. Просьба живёт до десяти секунд.
- Без него: чат открывался бы в конце, и опрос человек искал бы сам.
- Требование: [Переход](../issues/06-опрос-в-needs-you.md#2-переход)
- Риски и пробелы test-ов: сама прокрутка проверяется в E2E, которого здесь не запускали.

## 8. Слова человека, которые отправил worfy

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

## 9. Что сознательно не меняли

- Ответа прямо в Needs you, нового звука и уведомления нет; Session Codex — Ticket 07.
- Product Session живёт по своему правилу, как раньше.
- Поиск по transcript-ам показывает исходный текст: человек ищет именно его.
- Два остатка Ticket-а 04 отклонены с причиной в «Итог»: их правка создавала бы кнопки из фактов.

## 10. Как проверено

- Типы и lint изменённых файлов: exit 0. Test-ы, которые называют изменённые файлы: exit 0.
- 54 правила сломаны по одному; шести не хватало проверки, она добавлена, одно оказалось лишним и убрано.
- Файл 201 MB читается целиком за 170 ms, main задерживается не дольше 6 ms.
- Снимки Needs you 320 и 640 px в обеих темах лежат в `evidence/`.
- E2E написан и не запускался: его гоняет CI.

## Проверить себя

1. Агент задал раунд, а потом сам прислал ещё три сообщения и запустил Subagent-ов. Что видно в чате и в Needs you?
   - Ответ: опрос открыт, и строка стоит: их убирают слова человека или новый раунд.
   - Строки: `src/main/asks/session-polls.ts:69`
2. Почему строке не дали собственного вида Ask-а?
   - Ответ: старый worfy на Linked machine не знает его и отверг бы весь список.
   - Строки: `src/shared/asks/asks.ts:415`
3. worfy перезапустили, и он сам отправил слова, которые ждали в очереди. Почему опрос складывается?
   - Ответ: у сообщения метка `waited`, а она значит, что слова человека.
   - Строки: `src/shared/polls/read-polls.ts:68`
