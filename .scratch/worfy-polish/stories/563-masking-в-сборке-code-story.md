# Code story — worfy-polish 563: Masking в сборке Code story

Kind: pr · Epic: worfy-polish · Ticket: 563 · PR: - · Language: ru

## 1. Что было не так

Кнопка Code story отправляла модели diff, текст PR, Ticket и verdict-ы как есть, а модель ещё и сама читала файлы checkout-а. Masking, включённый у
Project, на это не действовал.

- Требование: [Что делаем](../issues/563-masking-в-сборке-code-story.md#что-делаем)

## 2. Без Masking ничего не уходит

Code: `src/main/stories/build-masking.ts:70-76` · key lines: 72, 73

```ts
  const masker = new JiraMasker(root, read, WHOLE)
  const goes = masker.textGoes()
  if (goes.kind === 'nothing') throw new Error(goes.reason)
  if (goes.kind !== 'masked') return null

  const { texts, back } = textsOf(input)
  const material = mapTexts(texts, new Set(), wholeLines)
```

- Что делает: читает настройки Masking перед каждым запросом. Не читаются — ошибка с причиной, и сборка кончается до запроса. Masking выключен или «Detect only» — null, то есть прежний запрос.
- Почему здесь: ticket требует не отправлять текст при сбое Masking и не менять запрос, когда Masking выключен.
- Без него: испорченный файл настроек выглядел бы как выключенный Masking, и тексты ушли бы открытыми.
- Требование: [Что делаем](../issues/563-masking-в-сборке-code-story.md#что-делаем)
- Риски и пробелы test-ов: Masking находит только то, что знают его правила. Пароль, названный в обычной фразе без «password:», он не видит; так и в чате.

## 3. Модель не читает файлы сама

Code: `src/main/stories/one-shot.ts:248-257` · key lines: 250

```ts
        const answer = await this.deps.oneShot(request.vendor)(prompt, {
          cwd,
          ...(masked === null ? { readFolders: [request.folder], readOnlyTools: STORY_TOOLS } : withoutTools(cwd)),
          ephemeral: true,
          outputSchema,
          onActivity: (text) => {
            if (!stop.signal.aborted) onActivity(text)
          },
          signal: stop.signal,
        })
```

- Что делает: с Masking даёт запросу пустой список tool-ов и только собственную папку worfy. Повтор о шаге идёт через ту же функцию.
- Почему здесь: файл, прочитанный моделью напрямую, прошёл бы мимо Masking.
- Без него: секрет из любого файла checkout-а мог бы попасть к модели.
- Требование: [Что делаем](../issues/563-masking-в-сборке-code-story.md#что-делаем)
- Риски и пробелы test-ов: модель не видит кода, которого PR не менял. Test-ы идут с подставной моделью.

## 4. Какие файлы дать вместо чтения

Code: `src/main/stories/masked-code.ts:162-169` · key lines: 163, 166

```ts
  let room = most
  const place = (path: string): number => (path === first ? -1 : rankOf(path))
  const fits = new Set<string>()
  for (const [path, text] of [...texts].sort(([one, a], [other, b]) => place(one) - place(other) || a.length - b.length)) {
    if (text.length > room) continue
    room -= text.length
    fits.add(path)
  }
```

- Что делает: раздаёт место: не больше 200 000 символов и около 400 000 вместе с остальным запросом. Первым идёт файл, о котором вопрос, потом код, test-ы и документы, внутри группы меньшие первыми. Остальные файлы названы в запросе с причиной.
- Почему здесь: ticket просит изменённые файлы целиком до общего предела. Порядок выбран по сравнению на трёх PR: без групп документы вытесняли главный код.
- Без него: у PR с большими документами модель не получила бы ни одного изменённого модуля целиком.
- Требование: [Что делаем](../issues/563-masking-в-сборке-code-story.md#что-делаем)
- Риски и пробелы test-ов: группа угадана по имени файла и влияет только на порядок. У большого PR часть кода видна лишь строками diff-а.

## 5. Скрытое узнают раньше, чем маскируют

Code: `src/main/stories/key-lines.ts:30-44` · key lines: 32, 36, 42

```ts
  const take = (at: number): boolean => {
    const piece = PIECE.exec(lines[at] ?? '')?.[1]
    if (piece !== undefined && (piece.length >= LONG_CHARS || NOT_A_WORD.test(piece))) found.add(piece)
    return piece !== undefined
  }
  for (const [at, line] of lines.entries()) {
    if (isKey && (PIECE.exec(line)?.[1] ?? '').length >= LONG_CHARS) take(at)
    if (BEGIN.test(line)) {
      let next = at + 1
      while (next < lines.length && FIELD.test(lines[next]!)) next += 1
      while (take(next)) next += 1
    }
    if (END.test(line)) for (let above = at - 1; take(above); ) above -= 1
  }
  return [...found]
```

- Что делает: перед Masking worfy смотрит каждый изменённый файл, и не вошедший в запрос, и обе стороны diff-а. Найденное, которое стоит в запросе, попадает в таблицу. От приватного ключа скрываются его строки. Код на экране решает, что такое строка ключа: один кусок base64, длинный или стоящий в ряду у BEGIN или END. Обычный код между ними не в счёт.
- Почему здесь: review нашёл приватный ключ, открытый в diff-е: его начало осталось за краем куска. Второй review нашёл обратное: test с BEGIN и END в кавычках прятал `return null` во всех файлах.
- Без него: diff показывал бы пароль, который называет только файл.
- Требование: [Что делаем](../issues/563-masking-в-сборке-code-story.md#что-делаем)
- Риски и пробелы test-ов: если head нет в clone, worfy смотрит те же файлы в HEAD checkout-а. Новую строку из середины ключа, без BEGIN и END рядом, тогда узнать не по чему.

## 6. Один повтор ради одного шага

Code: `src/main/stories/masked-answer.ts:88-97` · key lines: 90, 93, 97

```ts
    let again: Raw
    try {
      again = recordOf(await sources.again(name, retryPrompt(name, written, code, sources), textsSchema(Object.keys(texts))))
    } catch {
      // Stop ends the build; any other failure of this request costs the texts of the part, not the story.
      sources.check()
      return null
    }
    const opened = Object.keys(texts).map((key) => [key, open(textOf(again[key]))] as const)
    if (opened.some(([, { text, strange }]) => strange || text.trim() === '')) return null
```

- Что делает: если в пояснении остался placeholder, за которым ничего нет, просит модель написать тексты этого шага ещё раз. Второй неудачи хватает, чтобы вернуть null: шаг покажет код и «не записано».
- Почему здесь: условие владельца — плохая маска не ломает работу.
- Без него: либо человек увидел бы непонятный placeholder, либо пропала бы вся story.
- Требование: [Что делаем](../issues/563-masking-в-сборке-code-story.md#что-делаем)
- Риски и пробелы test-ов: повторов столько, сколько испорченных шагов, и каждый стоит как отдельный запрос. Как часто модель портит placeholder-ы, не измерено.

## 7. Цитата сверяется с настоящим файлом

Code: `src/main/stories/masked-answer.ts:283-293` · key lines: 283, 291, 292

```ts
  const found = standing(runsOf(lines), { ...each, path })
  if (found !== null) return found
  const own: string[] = []
  for (let number = each.startLine; number <= each.endLine && lines.has(number); number++) own.push(lines.get(number) ?? '')
  // The end of a range may lie past the end of a file; a line in the middle the diff does not show leaves the quote as it is.
  const whole = own.length === each.endLine - each.startLine + 1 || text !== null
  const written = textOf(from.code)
  const { text: opened, strange } = open(written)
  const isMasked = strange || opened !== written || lostValue(own, written, sources.values)
  if (isMasked && whole && own.join('').trim() !== '') return { path, code: own.join('\n'), ...rangeOf(own.join('\n'), each.startLine, each.keyLines) }
  const cleaned = (value: unknown): string => open(textOf(value), NO_VALUE).text
```

- Что делает: после возврата настоящих слов ищет цитату в файле: как есть, потом без пробелов и без номеров строк. Не нашлась и в ней был placeholder (или он потерян) — берутся строки файла по номерам. Любая другая остаётся с прежней пометкой. Если файла в clone нет, строки берутся из diff-а.
- Почему здесь: ticket ставит сравнение после обратной замены.
- Без него: искажённый placeholder в цитате показывал бы код, которого в файле нет.
- Требование: [Что делаем](../issues/563-masking-в-сборке-code-story.md#что-делаем)
- Риски и пробелы test-ов: если модель испортила placeholder и ошиблась в номерах, строки будут настоящие, но не те.

## 8. Что остаётся на диске

Code: `src/main/stories/store.ts:97-103` · key lines: 99

```ts
  const texts: string[] = []
  mapTexts([file.stories[key], file.answers?.[key], file.checks?.[key]], new Set(), (text) => (texts.push(text), text))
  const kept = new Map([...known, ...more].filter(({ value }) => texts.some((text) => text.includes(value))).map((each) => [`${each.type}:${each.value}`, each]))
  const hidden = { ...file.hidden }
  delete hidden[key]
  if (kept.size > 0) hidden[key] = [...kept.values()]
  return { ...file, hidden }
```

- Что делает: рядом со story хранит только те скрытые значения, которые и так стоят в её сохранённом тексте.
- Почему здесь: другой машине и следующему вопросу о строках надо знать, что скрывать. Вся таблица хранила бы слова чужого PR, а это запрещает ADR-0105.
- Без него: пароль, который story цитирует без слова «password» рядом, ушёл бы модели в следующем вопросе.
- Требование: [Что делаем](../issues/563-masking-в-сборке-code-story.md#что-делаем)
- Риски и пробелы test-ов: у story, сохранённых до этого изменения, такого списка нет: там скрывается только то, что находят правила.

## 9. Другая машина видит placeholder-ы

Code: `src/main/stories/linked.ts:49-54` · key lines: 50, 53

```ts
    mapTexts(texts, new Set(), (text) => (table.noteForeign(text), text))
    for (const { type, value } of hidden) table.spelled(type, value)
    // Twice, as for the model: a value a later text names is hidden where an earlier one has it bare.
    const first = masker()
    mapTexts(texts, KEPT, (text) => first.text(text))
    this.masker = masker()
```

- Что делает: собирает таблицу для story из сохранённых скрытых значений и из того, что правила находят в её текстах. По ней маскируются story, ответы, «Check yourself» и строки полоски.
- Почему здесь: ticket просит те же правила, что в чате.
- Без него: окно на другой машине показало бы настоящие значения.
- Требование: [Что делаем](../issues/563-masking-в-сборке-code-story.md#что-делаем)
- Риски и пробелы test-ов: story-файл из git показывается как есть, как и остальные файлы Project-а. Две машины вживую не проверялись.

## 10. Что сознательно не меняли

- Запрос без Masking прежний байт в байт: четыре образца записаны до правок и сравниваются в test-е.
- Интерфейс одного запроса к Vendor-у (`oneShot`) не изменён.
- Таблица placeholder-ов не пишется на диск, хотя ticket называл образцом Jira. Причина в шаге 8 и в Amendment к ADR-0094.
- Вопрос о строках не повторяется: placeholder без значения становится «…».

## 11. Как проверено

- Test-ы story и Masking с `--repeats 9`: exit code 0. Типы и eslint: exit code 0.
- Правила сломаны по одному, все mutant-ы красные. После двух review 28 новых test-ов были красными на прежнем коде.
- Сравнение на трёх PR: все 15 строк-цитат их story есть в новом запросе.
- Не запускались: настоящая модель, e2e, Windows.

## Проверить себя

### 1. Почему модели не дали Read с Masking на каждом чтении?
Ответ: номера placeholder-ов должны быть одни на весь запрос, а сколько читать, решала бы модель. worfy даёт файлы сам и сразу замаскированными.
Строки: `src/main/stories/one-shot.ts:248-257`

### 2. Что увидит человек, если модель дважды испортила placeholder в одном шаге?
Ответ: код шага из файла и «не записано» вместо пояснений. Остальные шаги на месте.
Строки: `src/main/stories/masked-answer.ts:88-97`

### 3. Почему в stories.json вообще есть скрытые значения?
Ответ: только те, что уже стоят в тексте story. По ним другая машина и следующий вопрос знают, что скрывать.
Строки: `src/main/stories/store.ts:97-103`
