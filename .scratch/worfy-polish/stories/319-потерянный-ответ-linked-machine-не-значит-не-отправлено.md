# Code story — worfy-polish 319: Потерянный ответ Linked machine не показан как «не отправлено»

Kind: pr · Epic: worfy-polish · Ticket: 319 · PR: - · Language: ru

## 1. Что было не так

Сообщение в Session на другой Machine могло дойти, а его ответ — потеряться в обрыве связи. Текст возвращался в поле с «… is unreachable»,
в Needs you — с «The answer did not go», и повторный Send отправлял его второй раз.

- Требование: [Что происходит](../issues/319-потерянный-ответ-linked-machine-не-значит-не-отправлено.md#что-происходит)

## 2. Одно правило и один текст

Code: `src/shared/ipc/linked.ts:38-48` · key lines: 38, 46, 48

```ts
export const MAY_HAVE_BEEN_SENT = 'May have been sent: check the transcript before sending again'
/** The same, over a field that holds another text by then. */
export const PREVIOUS_MAY_HAVE_BEEN_SENT = `Previous message: ${MAY_HAVE_BEEN_SENT}`
/**
 * The message may have reached its Session, though the send failed with `error`: the link lost the answer to `agent.send`
 * itself. A step before it that lost its answer (a start of the Session, a check of an attachment) sent nothing.
 * shortcut: a call made while the Machine is known to be away reads so too, redo when main tells the two apart.
 */
export const mayHaveBeenSent = (error: string): boolean => error.startsWith('agent.send: ') && LINK_LOST_ANSWER.test(error)
/** What to say of a send that failed with `error`: `refused` (the error, unless given) of a message that was not sent. */
export const sendProblem = (error: string, refused: string = error): string => (mayHaveBeenSent(error) ? MAY_HAVE_BEEN_SENT : refused)
```

- Что делает: узнаёт потерянный ответ самого `agent.send` и даёт текст для него; любая другая ошибка остаётся как есть.
- Почему здесь: Ticket называет этот файл и `LINK_LOST_ANSWER` и просит одно правило без копий regexp.
- Без него: экран говорит «не отправлено» о сообщении, которое Session уже взяла.
- Требование: [Что делаем](../issues/319-потерянный-ответ-linked-machine-не-значит-не-отправлено.md#что-делаем)
- Риски и пробелы test-ов: main не различает обрыв во время вызова и вызов без связи: во втором случае сообщение точно не ушло, а строка та же.

## 3. Отметка живёт с черновиком

Code: `src/renderer/session/drafts.ts:186-192` · key lines: 189, 190, 191

```ts
  const words = mayBeSent.get(key)
  if (words !== undefined) {
    const now = new Set(wordsOf(text))
    const left = words.filter((word) => now.has(word))
    if (left.length > 0) mayBeSent.set(key, left)
    else mayBeSent.delete(key)
  }
```

- Что делает: при каждой правке оставляет в отметке только те слова ушедшего сообщения, что ещё есть в поле; без слов отметка уходит. Она пишется в `localStorage` после текста.
- Почему здесь: Ticket просит, чтобы после перезагрузки окна черновик не выглядел ни разу не отправленным; черновик хранит этот файл.
- Без него: строка стояла бы и над другим текстом, набранным на месте старого, который никто не отправлял.
- Требование: [Готово, когда](../issues/319-потерянный-ответ-linked-machine-не-значит-не-отправлено.md#готово-когда)
- Риски и пробелы test-ов: сообщение из одних вложений или комментариев черновика не имеет: его строка держится до перезагрузки.

## 4. Поле после неудачной отправки

Code: `src/renderer/session/MessageInput.tsx:489-491` · key lines: 489, 490, 491

```ts
      const lost = mayHaveBeenSent(failure)
      const marked = (lost || earlier !== undefined) && draft !== undefined && markMayBeSent(draft, message, lost ? undefined : earlier)
      setError(!lost ? failure : marked ? null : message !== '' && typed !== '' ? PREVIOUS_MAY_HAVE_BEEN_SENT : MAY_HAVE_BEEN_SENT)
```

- Что делает: решает, что показать: отметку черновика, причину отказа или «Previous message: …», когда в поле уже другой текст. Сомнение о прошлой отправке переживает отказ новой.
- Почему здесь: файл назван в Ticket-е; то же решение стоит в `src/renderer/canvas/nodes/SessionNode.tsx`.
- Без него: после отказа второй отправки поле забыло бы, что первая могла дойти.
- Требование: [Что делаем](../issues/319-потерянный-ответ-linked-machine-не-значит-не-отправлено.md#что-делаем)
- Риски и пробелы test-ов: настоящие две Machine не проверены: contract test держит связь двух служб в одном процессе.

## 5. Места без черновика

Code: `src/renderer/project-panel/NeedsYou.tsx:216-221` · key lines: 219

```ts
    const result = await invoke('agent.send', { sessionId: orchestrator, text, attachments: [] })
    if (!result.ok) {
      setSending(false)
      setProblem(sendProblem(result.error, `The answer did not go: ${result.error}`))
      return
    }
```

- Что делает: даёт правилу обычный текст отказа; потерянный ответ его заменяет.
- Почему здесь: Ticket называет «The answer did not go» в этом файле; так же сделано в `ResumeAsk.tsx`, `line-comments.tsx` и, после review, в `DraftThread.tsx`.
- Без него: Needs you говорит, что ответ не ушёл, хотя Orchestrator его уже получил.
- Требование: [Что делаем](../issues/319-потерянный-ответ-linked-machine-не-значит-не-отправлено.md#что-делаем)
- Риски и пробелы test-ов: после перезагрузки окна строки здесь нет; комментарии Changes остаются в tray.

## 6. Что сознательно не меняли

Черновик не очищается сам. Transcript не говорит, из какой отправки пришёл текст, и такой же текст там может быть другим сообщением.
Точное знание требует id отправки в контракте `agent.send`, в событиях и в очереди main. Возврат выбора Masking из Ticket-а 309 прежний.

## 7. Как проверено

- `node scripts/vitest-electron.mjs <восемь изменённых файлов test-ов> --repeats 9` — exit 0.
- Файлы test-ов этих модулей, их пользователей и проверок исходников — exit 0.
- `pnpm lint`, `pnpm typecheck` — exit 0.
- 28 mutant-ов — каждый exit 1.
- gate fast не запускался: полный run делает CI.

## Проверить себя

### 1. Почему потерянный ответ `sessions.start` перед отправкой не даёт строку «May have been sent»?
Ответ: сообщение до `agent.send` не дошло, значит, точно не отправлено; правило смотрит на имя канала.
Строки: `src/shared/ipc/linked.ts:46-48`

### 2. Почему отметка хранит слова сообщения, а не только признак?
Ответ: по словам видно, осталось ли в поле что-то от ушедшего сообщения: правка отметку оставляет, другой текст снимает.
Строки: `src/renderer/session/drafts.ts:186-192`

### 3. Что увидит человек, если первая отправка потеряла ответ, а вторую main отклонил?
Ответ: обе строки: отметка остаётся с черновиком, рядом стоит причина отказа.
Строки: `src/renderer/session/MessageInput.tsx:489-491`
