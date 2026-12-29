# Code story — worfy-polish 592: Поле Session: сообщения после Close и после потери связи

Kind: pr · Epic: worfy-polish · Ticket: 592 · PR: - · Language: ru

## 1. Что было не так

Все шесть пунктов ticket-а в описанном виде уже закрыл batch 64 (ticket-ы 580, 581, 584). Рядом с первыми тремя остались случаи, где
сообщение после Close всё ещё пропадало, меняло порядок или стояло дважды: когда человек поправил вернувшийся текст, поставил в очередь те же слова
ещё раз или когда link потерял ответ и на отправку с файлом, и на Close.

- Требование: [Что получает человек](../issues/592-поле-session-после-close.md#что-получает-человек)

## 2. Черновик с записью не читается по тексту

Code: `src/renderer/session/drafts.ts:538-543` · key lines: 539

```ts
      // What such a draft has beside the messages known to be back is the person's own text.
      if (backs.has(draft.key) || !draft.marked(one.text)) continue
      const place = freePlace(draft.all, one.text, [...draft.units, ...draft.taken])
      if (place === undefined) continue
      draft.taken.push(place)
      return { key: draft.key }
```

- Что делает: по словам текста ищет сообщение только в черновике без записи о вернувшихся, то есть в черновике старой версии worfy.
- Почему здесь: ticket называет `drafts.ts` и случай «абзац помеченного текста совпал с сообщением очереди»; это последнее место, где абзац мог сойти за сообщение.
- Без него: человек поправил длинное сообщение, и короткое, равное его абзацу, считается вернувшимся и пропадает.
- Требование: [Что случилось](../issues/592-поле-session-после-close.md#что-случилось)
- Риски и пробелы test-ов: черновик версии старше ticket-а 581 по-прежнему читается по тексту. Правленое сообщение, которое ещё в очереди, придёт и как было.

## 3. Сообщение, которого у main больше нет

Code: `src/renderer/session/drafts.ts:554-559` · key lines: 556

```ts
/** Notes that main has `message`, back in the draft of `key`, no more. */
function settle(key: string, message: BackMessage): BackMessage {
  const settled = { ...message, settled: true as const }
  backs.set(key, (backs.get(key) ?? []).map((each) => (each === message ? settled : each)))
  changed(key)
  return settled
```

- Что делает: отмечает вернувшееся сообщение, когда ответ на Close пришёл: в очереди его больше нет. Отметка хранится в записи черновика.
- Почему здесь: запись о вернувшихся сообщениях живёт в этом файле с ticket-а 581.
- Без него: те же слова, поставленные в очередь позже, следующий Close принял бы за уже вернувшиеся и выбросил.
- Требование: [Что получает человек](../issues/592-поле-session-после-close.md#что-получает-человек)
- Риски и пробелы test-ов: старая сборка worfy запись с этой отметкой не прочтёт и прочитает черновик по тексту.

## 4. Место в порядке отправки

Code: `src/renderer/session/drafts.ts:660-666` · key lines: 662

```ts
  const stand = standing(key)
  const back = stand.map((each) => each.message)
  const count = back.findLastIndex((each) => each.turn <= turn) + 1
  const end = stand[count - 1]?.end ?? 0
  const at = count === 0 ? 0 : Math.min(end + EMPTY_LINE.length, now.length)
  const next = withReturned(withReturned(now.slice(0, end), message), now.slice(at))
  backs.set(key, [...back.slice(0, count), { turn, text: message, ...(settled ? { settled } : {}) }, ...back.slice(count)])
```

- Что делает: ставит сообщение после последнего из отправленных раньше, которое ещё стоит в поле как было.
- Почему здесь: ticket требует, чтобы порядок не менялся; место вернувшегося текста выбирает только эта функция.
- Без него: после правки первого сообщения третье вставало бы перед ним: «три, одно, два».
- Требование: [Что случилось](../issues/592-поле-session-после-close.md#что-случилось)
- Риски и пробелы test-ов: если человек поправил все вернувшиеся сообщения, следующее встаёт первым, как перед любым набранным текстом.

## 5. Сообщение с файлом известно и по строке «Attached files»

Code: `src/renderer/session/drafts.ts:528-535` · key lines: 532

```ts
    // The send lost its answer, and then the close: the message is back with its files, and the window's queue names them in its text.
    for (const draft of one.chips.length > 0 ? [] : drafts) {
      const chips = draft.chips.filter(({ attachment }) => one.text.includes(attachment.kind === 'file' ? attachment.path : attachment.name))
      if (chips.length === 0) continue
      const message = unitOf(draft, (text) => namesFilesOf(one.text, { text, chips }))
      if (message === undefined && !namesFilesOf(one.text, { text: '', chips })) continue
      draft.chips = draft.chips.filter((chip) => !chips.includes(chip))
      return { key: draft.key, ...(message === undefined ? {} : { message }), withFiles: true }
```

- Что делает: очередь, какой её видит окно, называет файлы в тексте. Если этот текст равен вернувшемуся сообщению вместе с его chip-ами, это оно и есть.
- Почему здесь: ticket называет «Attached files» в тексте человека и файл, показанный дважды.
- Без него: после двух потерянных ответов текст стоит дважды, один раз со строкой про файл.
- Требование: [Что случилось](../issues/592-поле-session-после-close.md#что-случилось)
- Риски и пробелы test-ов: проверено с запятой в имени файла и со своей строкой «Attached files» в тексте. Изображение проверено только общим кодом.

## 6. Файл приходит один раз

Code: `src/renderer/session/drafts.ts:596-600` · key lines: 597, 600

```ts
    const isBack = (chip: Chip): boolean => {
      const at = chip.attachment.kind === 'image' && chip.ref === undefined ? -1 : chipsBack.findIndex((each) => each.key === to && each.token === chipToken(chip))
      return at !== -1 && chipsBack.splice(at, 1).length > 0
    }
    const missing = one.chips.filter((chip) => !isBack(chip))
```

- Что делает: файл, который уже вернулся с отправкой без ответа, второй раз не добавляет; каждый chip в поле отвечает за один файл очереди.
- Почему здесь: файлы очереди попадают в поле только через `returnQueue`.
- Без него: следующий Close добавил бы второй такой же chip.
- Требование: [Что случилось](../issues/592-поле-session-после-close.md#что-случилось)
- Риски и пробелы test-ов: изображение, копии которого main не сохранил, с вернувшимся не сравнивается и может встать дважды. Сообщение, которому в поле нет места, уходит ждать рядом со всеми своими файлами.

## 7. Что сознательно не меняли

`SessionNode.tsx`, `view.ts`, `start-there.ts` и `forward.ts` не правились: их пункты закрыты раньше, и test-ы на них краснеют, если исправление убрать. В
`assistant-home-acts.ts` только соединены две стороны merge с worfy-assistant-home/05.

## 8. Как проверено

Новые test-ы были красными на прежнем коде. Правила ломали по одному, вместе с исправлениями пунктов 4–6: каждый раз краснел свой test. Test-ы
этого ticket-а с `--repeats 9`, eslint по изменённым файлам, `types.sh`, `check-feature-docs` — exit 0. Настоящее окно, e2e и gate fast не запускались.

## Проверить себя

1. Человек поправил вернувшееся длинное сообщение. Почему короткое из очереди, равное его абзацу, не пропадёт?
   - Ответ: у черновика есть запись о вернувшихся, поэтому по тексту он не читается; короткого в записи нет, и оно придёт.
   - Строки: `src/renderer/session/drafts.ts:538-543`
2. Close вернул «run it», и человек поставил «run it» в очередь ещё раз. Почему следующий Close добавит его?
   - Ответ: первое отмечено как то, которого у main больше нет, и за новое не принимается.
   - Строки: `src/renderer/session/drafts.ts:554-559`
