# Code story — worfy-polish 524: Вставка из Windows, ссылки на строку файла и поиск по скрытым значениям в чате

Kind: pr · Epic: worfy-polish · Ticket: 524 · PR: - · Language: ru

## 1. Что было не так

Текст из Windows приходил в поле с `\r\n`, а поле считает каждый конец строки за один знак: каретка и следующая вставка вставали не туда. Ссылка агента `src/store.ts:42` искала файл с таким именем, а `store.ts:42` не была ссылкой вовсе: `store.ts:` читалось как схема адреса. ⌘F искал placeholder-ы Masking, хотя чат показывает настоящие значения. ↑ после перезапуска ничего не возвращал, а ⌘Z не отменял вставку.

- Требование: [Что делаем](../issues/524-chat-paste-links-find.md#что-делаем)

## 2. Одни концы строк на каждом входе в черновик

Code: `src/renderer/session/drafts.ts:296-304` · key lines: 297

```ts
export function keepDraft(key: string, given: string): void {
  const text = lineFeeds(given)
  const map = known()
  if ((map.get(key) ?? '') === text) return
  if (text === '') map.delete(key)
  else map.set(key, text)
  trimMark(key)
  changed(key)
}
```

- Что делает: любой текст черновика хранится только с `\n`. То же делают `putAt`, возврат сообщения и чтение сохранённого черновика; вставка приводится к `\n` ещё до Masking.
- Почему здесь: ticket называет `drafts.ts` и `putAt` и требует правила на каждом пути в поле; через этот файл проходят все.
- Без него: `putAt` считает места в тексте длиннее, чем показывает поле, и вторая вставка разрывает слово.
- Требование: [Что делаем](../issues/524-chat-paste-links-find.md#что-делаем)
- Риски и пробелы test-ов: jsdom приводит значение поля к `\n` сам, как браузер; настоящая вставка из Windows не проверялась.

## 3. Имя файла с местом не принимается за схему

Code: `src/renderer/markdown/links.ts:26-26` · key lines: 26

```ts
const FILE_WITH_PLACE = /^[^\\/:]*\.[A-Za-z][^\\/:.]*:\d+(?:[:-]\d+)?$/
```

- Что делает: пропускает к открытию голое имя с расширением и местом: `store.ts:42`, `store.ts:42:7`, `store.ts:42-50`. Место потом отрезается, файл открывается с начала.
- Почему здесь: ticket называет `classifyLink` и требует, чтобы `store.ts:42` была ссылкой, а настоящая схема осталась запрещённой. Номер строки не передаётся: `shell.openInEditor` его не принимает.
- Без него: react-markdown стирает такой адрес как неизвестную схему.
- Требование: [Что делаем](../issues/524-chat-paste-links-find.md#что-делаем)
- Риски и пробелы test-ов: схема с точкой и буквой после неё, за которой идут одни цифры (`x.y:42`), теперь читается как файл Project-а и в систему не уходит. `Makefile:12` без расширения ссылкой не станет, `./Makefile:12` станет.

## 4. Папка Session и отказ рядом со ссылкой

Code: `src/renderer/markdown/Markdown.tsx:125-129` · key lines: 126, 127

```ts
    void invoke('shell.openInEditor', { projectId, path: target.path }).then((result) => {
      if (!result.ok && otherwise !== undefined && result.error.endsWith(FILE_MISSING)) open({ kind: 'file', path: otherwise }, projectId, note)
      else if (!result.ok) note(result.error)
      else if (result.value.revealedIn !== undefined) note(revealedNote(result.value.revealedIn))
    })
```

- Что делает: ссылка Session из worktree сначала ищется в папке этой Session, а если файла там нет — в корне Project-а. Любой отказ пишется рядом со ссылкой, раньше он шёл только в console.
- Почему здесь: ticket называет `Markdown.tsx` и просит показать отказ как `revealedNote`; пункт 7 просит считать путь от папки Session, если подозрение подтвердится, и оно подтвердилось.
- Без него: файл, который агент только что создал в worktree, не открывался или открывался в старой версии из корня.
- Требование: [Что делаем](../issues/524-chat-paste-links-find.md#что-делаем)
- Риски и пробелы test-ов: если worktree уже удалён, откроется файл корня, и он может отличаться от того, о котором писал агент.

## 5. Find считает то, что показывает строка

Code: `src/shared/transcript/find.ts:47-52` · key lines: 48, 49, 51

```ts
export function textMatches(field: FindText, needle: string, values?: MaskedValues): number {
  const shown = field.masked === true ? values : undefined
  if (field.markdown !== true) return countMatches(unmask(field.text, shown), needle)
  if (needle === '' || !mayShow(field.text, needle, shown)) return 0
  return countMatches(markdownText(field.text, shown), needle)
}
```

- Что делает: ставит настоящие значения на место placeholder-ов там, где их ставит чат: в сообщениях человека, тексте агента и thinking. Ссылка, сырой HTML и сообщение с комментариями к цитатам остаются с placeholder-ами. Значения Transcript отдаёт поиску сам, поэтому с «As the model saw it» поиск переходит на placeholder-ы.
- Почему здесь: ticket называет `src/shared/transcript/find.ts` и требует, чтобы подсветка совпадала со счётом; этой функцией считают и окно, и main.
- Без него: email, который человек видит на экране, не находился, а невидимый `EMAIL_1` находился.
- Требование: [Что делаем](../issues/524-chat-paste-links-find.md#что-делаем)
- Риски и пробелы test-ов: счёт сверен с подсветкой в jsdom, не в окне. Разобранный markdown хранится в памяти окна отдельно для каждой таблицы значений; test на 3000 сообщений считает разборы: один на сообщение за пять запросов.

## 6. Незагруженную часть main считает по своей таблице

Code: `src/main/ipc/claude-home.ts:596-604` · key lines: 597, 600

```ts
  const shownValues = async (event: { readonly sender?: unknown }, sessionId: string): Promise<MaskedValues | undefined> => {
    if (isRemoteCall(event)) return undefined
    const masking = await historyMasking()
    try {
      return masking?.store.values?.({ vendor: 'claude', id: sessionId })
    } catch {
      return undefined
    }
  }
```

- Что делает: берёт значения из таблицы Session в самом main. `values` отдаёт одну и ту же Map, пока значения не изменились, поэтому разобранный markdown переживает следующую букву запроса. Окно передаёт только признак `asModel`, а не значения; ответ — смещения строк и счёт.
- Почему здесь: незагруженную часть файла читает только main, и таблица лежит у него; настоящие значения из окна в main или в log поиск не передаёт.
- Без него: в длинном чате значение находилось бы только в загруженной части.
- Требование: [Что делаем](../issues/524-chat-paste-links-find.md#что-делаем)
- Риски и пробелы test-ов: сам запрос, который человек набрал, уходит в main, как и раньше; если это настоящее значение, main его видит, но не пишет. Linked machine значений не получает: test проверяет счёт 0.

## 7. ↑ возвращает сообщения до перезапуска, но не скрытые значения

Code: `src/renderer/session/MessageInput.tsx:417-420` · key lines: 417, 419

```ts
  const recalled = (prompt: string): string => hideKnown(prompt, masking)
  // The prompt brought back by ↑/↓ the field still shows. New ones come at the end; «Load earlier» puts older ones before.
  const shownAt = at === null ? undefined : [at.index, at.index + history.length - at.of].find((index) => history[index] !== undefined && text === recalled(history[index]))
  const browsing = shownAt !== undefined
```

- Что делает: история берётся из всего загруженного чата, и место в ней не теряется, когда спереди догружены старые сообщения. Значение, которое ушло агенту через «Send as is», возвращается своим placeholder-ом.
- Почему здесь: ticket требует истории после перезапуска; transcript агента хранит такое значение открытым, а поле и черновик по правилу Masking хранят только placeholder-ы.
- Без него: ↑ положил бы ключ в поле и в файл черновиков открытым текстом.
- Требование: [Что делаем](../issues/524-chat-paste-links-find.md#что-делаем)
- Риски и пробелы test-ов: заменяются только значения из таблицы этой Session. Секрет, которого Masking не нашёл, вернётся как был. Пока таблица не пришла, ↑ не работает; если main её не отдал, не заработает.

## 8. Summary сжатия — не сообщение человека

Code: `src/shared/transcript/parse.ts:184-184` · key lines: 184

```ts
  return [record.isMeta === true || record.isCompactSummary === true ? { type: 'notice', kind: 'synthetic', text } : { type: 'notice', kind: 'user', text: withoutModelLine(text) }]
```

- Что делает: даёт summary сжатия из файла тот же вид, что и живой чат. Команды терминала через `!` остаются сообщениями человека, их пропускает только история для ↑ (`history.ts`).
- Почему здесь: ticket требует, чтобы ↑ возвращал прежние сообщения человека. С тем же видом перестали ошибаться границы turn-ов и название Session.
- Без него: после сжатия ↑ ставил в поле длинный текст, который написал Claude Code.
- Требование: [Что делаем](../issues/524-chat-paste-links-find.md#что-делаем)
- Риски и пробелы test-ов: поиск по Project-у больше не находит слова, которые есть только в summary.

## 9. Вставка как набранный текст

Code: `src/renderer/session/type-into.ts:13-21` · key lines: 19

```ts
  if (field === null || document.activeElement !== field || field.disabled || field.readOnly) return false
  if (field.value !== shows || text.length > TYPED_LIMIT || typeof document.execCommand !== 'function') return false
  if (text === '' && start === end) return true
  const [from, to] = [field.selectionStart, field.selectionEnd]
  field.setSelectionRange(start, end)
  // The one way to put a text into a field and keep its undo history: no other API of the browser does.
  if (document.execCommand(text === '' ? 'delete' : 'insertText', false, text)) return true
  field.setSelectionRange(from, to)
  return false
```

- Что делает: вставляет текст в поле так, как если бы его набрали, и браузер запоминает шаг для ⌘Z. Если поле не в фокусе, показывает другой текст или текст длиннее 20 000 символов, значение ставится по-старому.
- Почему здесь: ticket называет `insertText` для поля в фокусе.
- Без него: ⌘Z не отменяет вставку.
- Требование: [Что делаем](../issues/524-chat-paste-links-find.md#что-делаем)
- Риски и пробелы test-ов: в jsdom нет `execCommand`, test подставляет свой. Само ⌘Z проверяет человек в окне. Вставка из листа проверки не отменяется.

## 10. Что сознательно не меняли

- Номер строки в открытом файле: для него нужен выбор редактора и другой вызов в main.
- Материалы Epic overview: там путь с местом (`notes.md:42`) по-прежнему ищется целиком.
- Сообщение с комментариями к цитатам показывает placeholder-ы, как и раньше; поиск это повторяет.

## 11. Как проверено

- Новые test-ы красные на mutant-ах своих правил; список в «Итог» Ticket-а.
- Test-ы тронутых модулей, проверка типов и eslint: exit 0.
- Окно Electron, e2e и Windows не запускались.

## Проверить себя

### 1. Почему main не получает от окна значений, хотя Find их ищет?
Ответ: таблица Session лежит в main, и для незагруженной части он берёт значения оттуда. Окно говорит только, показывает ли чат placeholder-ы. Для Linked machine значений нет вовсе.
Строки: `src/main/ipc/claude-home.ts:596-604`

### 2. Почему `store.ts:42` — файл, а `javascript:1` и `localhost:5173` нет?
Ответ: у имени файла должно быть расширение, которое начинается с буквы, а после двоеточия — только цифры места. У схемы и у адреса с портом расширения нет.
Строки: `src/renderer/markdown/links.ts:26-26`

### 3. Зачем ↑ прогоняет сообщение через Masking, если его уже отправляли?
Ответ: в transcript-е агента значение, отправленное через «Send as is», лежит открытым. Поле и сохранённый черновик его видеть не должны.
Строки: `src/renderer/session/MessageInput.tsx:417-420`
