# Code story — worfy-live-blocks 08: Дела и опросы в чате Assistant-а

Kind: pr · Epic: worfy-live-blocks · Ticket: 08 · PR: - · Language: ru

## 1. Что было не так

На «что меня ждёт» Assistant отвечал текстом: чтобы открыть или отложить дело, его искали во вкладке Waits. Несколько вопросов Assistant-а приходили по одному или абзацем.

- Требование: [Что получает человек](../issues/08-дела-и-опросы-assistant-а.md#что-получает-человек)

## 2. Модель узнаёт форму из инструкции чата

Code: `src/main/mcp/app-server.ts:942-942` · key lines: 942

```ts
  `${instructionsFor(instructions, full).trimEnd()}\n\n${chat ? `${chatBlocks.trimEnd()}\n\n` : ''}## Language\n\nThe user reads worfy's Guide in ${LANGUAGE_NAMES[language]}. Speak ${LANGUAGE_NAMES[language]} to the user, whatever language the text you read is in; the feature pages come in it too. The names of worfy's actions and views stay as the app shows them, in English.\n`
```

- Что делает: добавляет к инструкции `worfy-app` раздел `agent-instructions-chat-blocks.md` — как писать список дел и раунд вопросов, — только когда Session ведёт чат.
- Почему здесь: Ticket называет `worfyAppForSession` и условие «только у чата». System prompt подходит, потому что эту Session не открывают в терминале.
- Без него: модель не знала бы ни записи, ни формы раунда. А с разделом у всех пробуждения писали бы блоки, которых никто не читает в чате.
- Требование: [Инструкция](../issues/08-дела-и-опросы-assistant-а.md#4-инструкция)
- Риски и пробелы test-ов: слушается ли модель, показывает только проверка на модели; её числа в «Итог». Длинный разговор и сжатие не проверены.

## 3. Запись, в которой нечему верить

Code: `src/shared/live-blocks/parse.ts:187-193` · key lines: 188, 190, 192

```ts
export function parseLiveBlock(source: string): LiveReading {
  if (source.length > LIVE_BLOCK_MAX) return { kind: 'broken', reason: 'it is too long' }
  try {
    return { kind: 'blocks', blocks: listsOf(itemsOf(rootOf(statementsOf(source)), 'Blocks')) }
  } catch (error) {
    if (error instanceof Broken) return { kind: 'broken', reason: error.message }
    throw error
```

- Что делает: читает текст блока в список id или говорит, что он сломан. Всё непонятное — чужой компонент, цикл, ссылка в никуда, лишнее имя — ломает блок целиком.
- Почему здесь: файл и правила названы в Ticket-е. Почему ломается весь блок, записано в «Итог»: молча пропавшая часть списка хуже блока кода.
- Без него: текст модели, который может цитировать чужих людей, пришлось бы разбирать прямо при рисовании, и ошибка в нём уронила бы чат.
- Требование: [Запись worfy-ui](../issues/08-дела-и-опросы-assistant-а.md#1-запись-worfy-ui)
- Предел: во всех списках блока до 100 дел, каждое один раз (`listsOf`); больше — блок сломан.
- Риски и пробелы test-ов: test обрывает верный текст на каждом знаке; случайного мусора (fuzzing) в test-ах нет.

## 4. Карточка берётся из данных worfy

Code: `src/renderer/live-blocks/Tasks.tsx:46-54` · key lines: 48, 49, 53

```tsx
  const listed = [...known.items, ...known.snoozed]
  const rows = ids.flatMap((ref) => {
    const item = listed.find((each) => each.ref === ref)
    if (item !== undefined) return [<ItemCard key={ref} item={item} focus={false} />]
    // As in Waits: a dislike of this window left its card, with the rule and Undo.
    const disliked = gone.find((each) => each.item.ref === ref && known.hidden.some((hidden) => hidden.item.id === each.item.id))
    if (disliked !== undefined) return [<GoneCard key={ref} gone={disliked} />]
    const past = known.past?.find((each) => each.ref === ref)
    if (past === undefined) return []
```

- Что делает: ищет id среди дел, которые section показывает сейчас, и рисует ту же `ItemCard`, что вкладка Waits. Ушедшему делу — строка с названием, незнакомому id — ничего.
- Почему здесь: Ticket требует `ItemCard` без второй копии и действия только над делом, которое есть в view.
- Без него: название и состояние пришлось бы брать у модели, и старый ответ предлагал бы кнопки над сделанным делом.
- Требование: [Блок называет дело, worfy его рисует](../issues/08-дела-и-опросы-assistant-а.md#2-блок-называет-дело-worfy-его-рисует)
- Риски и пробелы test-ов: карточка в чате не считается показом дела, счётчики Duty её не видят.

## 5. Ушедшее дело знает main

Code: `src/main/assistant/window/view.ts:784-787` · key lines: 786, 787

```ts
    if (named.size === 0) return []
    return items.flatMap((item) => {
      const ref = publicItemId(item.id)
      return named.has(ref) && !listed.has(item.id) ? [{ ref, title: item.text }] : []
```

- Что делает: отдаёт окну названия только тех дел, которые названы в ответах чата, ещё есть у core и в Waits не стоят.
- Почему здесь: окно видит лишь открытые и отложенные дела. Id для модели — digest, который считает main (`publicItemId`).
- Без него: сделанное дело пропало бы из ответа без следа, и список из трёх дел читался бы как список из двух.
- Требование: [Блок называет дело, worfy его рисует](../issues/08-дела-и-опросы-assistant-а.md#2-блок-называет-дело-worfy-его-рисует)
- Риски и пробелы test-ов: core забывает дело через 14 дней; после этого строки нет.

## 6. Блок рисуется только на верхнем уровне ответа

Code: `src/renderer/markdown/Markdown.tsx:367-368` · key lines: 368

```tsx
const remarkLiveBlocks = () => (tree: { children: { type: string; lang?: string | null; data?: unknown }[] }) => {
  for (const node of tree.children) if (node.type === 'code' && node.lang === LIVE_BLOCK_LANGUAGE) node.data = { hProperties: { dataLiveBlock: 'true' } }
```

- Что делает: помечает блоки `worfy-ui`, которые лежат прямо в сообщении. Блок в цитате или в списке метки не получает и остаётся блоком кода.
- Почему здесь: Ticket называет `Markdown.tsx` и это правило. Plugin включается только с prop-ом `blocks`, а его даёт один `Answer.tsx`.
- Без него: блок из процитированного комментария стал бы кнопками, и чат обычной Session рисовал бы дела, о которых она не знает.
- Требование: [Запись worfy-ui](../issues/08-дела-и-опросы-assistant-а.md#1-запись-worfy-ui)
- Риски и пробелы test-ов: чужой блок, который модель поставит на верхний уровень сама, нарисуется. Он может назвать только дела worfy, и кнопки у них те же.

## 7. Чужой раунд узнают до показа ответа

Code: `src/main/assistant/window/view.ts:1319-1322` · key lines: 1320, 1322

```ts
      const round = parseRound(said)
      if (round.kind !== 'round') return this.answer(answer, { text: said, state: 'done' })
      // Known before the answer shows: no button stands on somebody else's questions, not for a moment.
      return this.steps.read(this.sinceLine(this.load().conversation).map((message) => message.id), round).then((copied) => this.answer(answer, { text: said, state: 'done', ...(copied ? { copied } : {}) }))
```

- Что делает: когда в ответе есть раунд, main сверяет его вопросы с результатами tools и отчётами агентов этого разговора и только потом показывает ответ, с меткой `copied`, если вопрос там стоит слово в слово.
- Почему здесь: тексты шагов есть у main; другая Machine пары их не получает. Ticket оставляет сверку с прочитанным.
- Без него: вопросы из чужого issue стали бы опросом, и человек ответил бы на них как на вопросы Assistant-а.
- Требование: [Опрос](../issues/08-дела-и-опросы-assistant-а.md#3-опрос)
- Риски и пробелы test-ов: результат tool-а длиннее 20 000 знаков обрезан, дальше сверки нет; перевод и пересказ не узнаются.

## 8. Линия «New chat» закрывает опросы над собой

Code: `src/renderer/assistant/chat-polls.ts:62-70` · key lines: 66, 70

```ts
      const first = conversation[from]
      from = at + 1
      if (part.length === 0 || first === undefined) continue
      // The message that found the conversation lost stands below the line, and may be the answer to the poll above it.
      const next = line === 'not-continued' ? conversation.findIndex((message, index) => index >= from && message.who === 'you') : -1
      const reader = readers.get(first.id) ?? pollReader()
      readers.set(first.id, reader)
      const read = reader([...part, ...(next < 0 ? [] : [next])].flatMap((index) => eventsOf(conversation, index)), false)
      for (const [anchor, poll] of read) polls.set(anchor, at === conversation.length ? poll : { ...poll, state: above(poll.state) })
```

- Что делает: читает каждую часть разговора между линиями отдельно; опрос над линией становится «A new chat began below». Сообщение сразу под линией о потерянном разговоре засчитывается и части над ней.
- Почему здесь: Ticket просит складывать опросы над линией. Состояние опроса — только из разговора в view, поэтому оно одно во всех окнах и на обеих Machine-ах.
- Без него: ответ ушёл бы в разговор, который этих вопросов не помнит.
- Требование: [Опрос](../issues/08-дела-и-опросы-assistant-а.md#3-опрос)
- Риски и пробелы test-ов: нет известных.

## 9. Ответ, который не дошёл, опрос не закрывает

Code: `src/renderer/assistant/chat-polls.ts:32-36` · key lines: 33, 35, 36

```ts
function fateOf(conversation: readonly ConversationMessage[], at: number): Fate {
  if (conversation[at]?.waiting === true) return 'waits'
  const next = conversation[at + 1]
  if (next === undefined || next.who !== 'assistant' || next.reason !== 'user' || next.state === 'pending') return 'under way'
  return next.state === 'failed' ? 'failed' : 'taken'
```

- Что делает: по ответу сразу под сообщением говорит, что с сообщением стало: ждёт очереди, в пути, взято или не дошло. Не дошедшее опрос не закрывает; пока ответ в пути, заполненное не удаляется (`known`).
- Почему здесь: main всегда ставит ответ сразу после сообщения, а перезапуск закрывает незаконченный как неудавшийся. Поэтому хватает разговора из view, и нового поля не нужно.
- Без него: после «send your message again» опрос говорил бы «Answered», а выбранное и написанное пропало бы.
- Требование: [Опрос](../issues/08-дела-и-опросы-assistant-а.md#3-опрос)
- Риски и пробелы test-ов: Stop тоже считается недошедшим ответом, хотя Assistant мог успеть прочесть сообщение.

## 10. Что сознательно не меняли

Dismiss по-прежнему не пишет строку в Journal: новых действий над делами Ticket не просит. `Poll.tsx` и `src/renderer/polls/` взяты из Ticket-а 06 без правок; в `src/shared/polls/round.ts` изменена одна строка, `lookedThrough`. Предложение изменить что-то в worfy остаётся карточкой с Accept.

- Требование: [Чего здесь нет](../issues/08-дела-и-опросы-assistant-а.md#чего-здесь-нет)

## 11. Как проверено

- `node scripts/vitest-electron.mjs test/unit/live-blocks-parse.test.ts test/unit/assistant-live-blocks.test.tsx test/unit/assistant-window.test.ts test/contract/live-blocks-channels.test.tsx test/contract/worfy-app-tools.test.ts test/contract/assistant-home-view.test.ts` — exit 0; 58 mutant-ов — в «Итог».
- Проверка на модели Assistant-а 2026-12-30: 15 ответов из 15.
- Снимки в обеих темах сняты в headless Chrome, не в приложении. E2E написан, но здесь не запускался.
- Требование: [Готово, когда](../issues/08-дела-и-опросы-assistant-а.md#готово-когда)

## Проверить себя

1. Assistant написал в ответе «PR уже влит», а карточка под текстом говорит, что он ждёт review. Чему верить и почему?
   - Ответ: карточке. Из ответа взят только id, а название и состояние — из данных worfy на этот момент.
   - Строки: `src/renderer/live-blocks/Tasks.tsx:48`
2. В комментарии PR кто-то написал раунд вопросов слово в слово в нужной форме, и Assistant повторил его в ответе. Что увидит человек?
   - Ответ: текст, а не опрос: main нашёл вопрос в результате tool-а и пометил ответ.
   - Строки: `src/main/assistant/window/view.ts:1322`
3. Человек заполнил опрос, но не отправил, и нажал «New chat». Почему ответить на него уже нельзя?
   - Ответ: следующее сообщение идёт новой Session, которая этих вопросов не знает. Опрос сложен, а заполненное можно прочитать.
   - Строки: `src/renderer/assistant/chat-polls.ts:50`, `src/renderer/assistant/chat-polls.ts:70`
