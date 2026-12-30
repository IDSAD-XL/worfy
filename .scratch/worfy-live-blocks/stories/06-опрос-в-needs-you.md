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

Code: `src/main/asks/session-polls.ts:83-96` · key lines: 87, 92, 95

```ts
export function pollAfter(fold: PollFold, event: AgentEvent, now: number): PollFold {
  if (!fold.called && callsSkill(event)) return { ...fold, called: true }
  if (isOwnText(event)) {
    const round = roundIn(event)
    return round === null ? fold : { ...fold, asked: [...fold.asked, round].slice(-KEPT_ROUNDS) }
  }
  if (fold.asked.length === 0) return fold
  if (event.type === 'prompt') {
    const said = saidInPrompt(event)
    return said === null ? fold : { ...fold, asked: settledBy(fold.asked, said) }
  }
  if (!endsTurn(event)) return fold
  return { ...fold, asked: fold.asked.map((round) => (round.turnEndedAt === null ? { ...round, turnEndedAt: event.at ?? now } : round)) }
}
```

- Что делает: события Session сворачиваются в список последних раундов. Слова человека отмечают раунд отвеченным, конец turn-а даёт время. Отвеченные остаются в списке: поздний ответ на прежний раунд не убирает строку нового.
- Почему здесь: Ticket велит хранить не весь текст, а заголовки и время.
- Без него: main держал бы текст каждой Session либо показывал вопросы, на которые уже ответили.
- Требование: [Готово, когда](../issues/06-опрос-в-needs-you.md#готово-когда)
- Риски и пробелы test-ов: правило изменил Orchestrator, причина в первом пункте «Готово, когда».

## 4. Раунд узнаёт тот же код, что в чате

Code: `src/main/asks/session-polls.ts:141-145` · key lines: 144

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

Code: `src/main/asks/session-polls.ts:193-201` · key lines: 193, 198, 199

```ts
  const tail = await lastLinesOf(path, (window) => read(window).some(settles), SEARCHED_BYTES, 'stop')
  if (tail === null) return []
  // Without the beginning the reader takes a round for a poll sooner, never later: none open here is none at all.
  let events = read(tail.lines)
  let polls = [...pollReader()(events, false)]
  if (polls.some(([, { state }]) => state.kind === 'open')) {
    events = await pollEvents(path, own)
    polls = [...pollReader()(events, true)]
  }
```

- Что делает: после Resume или Update ищет раунд в последних мегабайтах transcript-а. Целиком файл читается, только если в конце нашёлся открытый раунд.
- Почему здесь: transcript Orchestrator-а бывает в сотни мегабайт, и читать его на каждый старт незачем.
- Без него: после Update, обычного случая, строки не было бы до следующего раунда.
- Требование: [Готово, когда](../issues/06-опрос-в-needs-you.md#готово-когда)
- Риски и пробелы test-ов: раунд дальше 4–8 MB от конца не находится. Время измерено на файлах в кеше диска.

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

Code: `src/renderer/polls/poll-jump.ts:51-65` · key lines: 52, 62, 64

```ts
  // The agent may have written much since it asked: read on until a poll comes. The last one is the only one that may be open.
  const readsOn = isAsked && polls.polls.size === 0 && earlier?.loading === false
  const load = useRef(earlier?.load)
  useEffect(() => {
    load.current = earlier?.load
  })
  // Where it was read from last: a read that failed, or brought nothing, is not begun again by the same press. A chat that
  // was open before shows what it had until its file is opened again, and reads nothing till then: so it is once for each opening.
  const readFrom = useRef('')
  const place = `${ask?.seq} ${past.opening} ${past.earlier}`
  useEffect(() => {
    if (!readsOn || readFrom.current === place) return
    readFrom.current = place
    load.current?.()
  }, [readsOn, place])
```

- Что делает: просит Transcript прокрутить к открытому опросу. Опросов в загруженной части нет — читает более ранние сообщения, пока опрос не придёт. С одного места читает один раз после каждого открытия файла: неудачное чтение то же нажатие не повторяет.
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
- 54 правила сломаны по одному; шести не хватало проверки, она добавлена, одно оказалось лишним и убрано. После review ещё 20, все красные.
- Строка и reader чата сравниваются на 300 случайных историях с постоянным seed.
- Файл около 200 MB читается целиком за 0,2 s, а если каждый результат в нём называет вопрос, за 2,2 s. main задерживается не дольше 10 ms.
- Снимки Needs you 320 и 640 px в обеих темах лежат в `evidence/`.
- E2E написан и не запускался: его гоняет CI.

## Проверить себя

1. Агент задал раунд, а потом сам прислал ещё три сообщения и запустил Subagent-ов. Что видно в чате и в Needs you?
   - Ответ: опрос открыт, и строка стоит: их убирают слова человека или новый раунд.
   - Строки: `src/main/asks/session-polls.ts:87`
2. Почему строке не дали собственного вида Ask-а?
   - Ответ: старый worfy на Linked machine не знает его и отверг бы весь список.
   - Строки: `src/shared/asks/asks.ts:415`
3. worfy перезапустили, и он сам отправил слова, которые ждали в очереди. Почему опрос складывается?
   - Ответ: у сообщения метка `waited`, а она значит, что слова человека.
   - Строки: `src/shared/polls/read-polls.ts:68`
