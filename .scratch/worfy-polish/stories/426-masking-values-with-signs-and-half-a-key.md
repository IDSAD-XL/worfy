# Code story — worfy-polish 426: Masking: пароль со знаком внутри скрыт целиком, а заголовок ключа не съедает остальной текст

Kind: pr · Epic: worfy-polish · Ticket: 426 · PR: - · Language: ru

## 1. Что было не так

Значение из `.env` без кавычек кончалось на `)`, `&`, `,`, `;`, `|` или `}`, и хвост пароля уходил модели. Заголовок приватного ключа без конца, наоборот, скрывал всё до конца текста. Четыре обычные формы секрета не скрывались совсем.

- Требование: [Что происходит и что делаем](../issues/426-masking-values-with-signs-and-half-a-key.md#что-происходит-и-что-делаем)

## 2. Значение строки NAME= читается целиком

Code: `src/shared/masking/detectors.ts:403-414` · key lines: 407, 411, 413

```ts
  for (const match of text.matchAll(LINE_ASSIGNMENT)) {
    const [, name = '', read = ''] = match
    const span = match.indices?.[2]
    const environment = name === name.toUpperCase()
    const type = secretType(name, environment)
    if (!type || !span) continue
    // A quote or a backtick at the end closes one opened on a line before; a cut text ends with an ellipsis.
    const inner = trimEnd(read, `${MARKS_AT_END}\u2026`)
    const value = /["'`]$/.test(inner) ? trimEnd(inner, '"\'`') : trimEnd(read, '\u2026')
    const cutBySpace = /^[ \t]+[^\s#]/.test(text.slice(span[1], span[1] + 64))
    if (value.length >= 4 && !isLineOfCode(name, read, environment, cutBySpace)) found.push({ start: span[0], end: span[0] + value.length, type })
  }
```

- Что делает: берёт каждую строку, которая начинается с имени секрета, и читает значение до пробела. Кавычку или `…` в конце оставляет в тексте, код и ссылки пропускает.
- Почему здесь: файл назван в ticket-е. Прежний поиск присваиваний остался и находит то, что это правило пропустило.
- Без него: от `DB_PASSWORD=Tr0u)…` скрывалась бы только часть до `)`, а при знаке среди первых четырёх — ничего.
- Требование: [Что происходит и что делаем](../issues/426-masking-values-with-signs-and-half-a-key.md#что-происходит-и-что-делаем)
- Риски и пробелы test-ов: значение вида `слово.слово` по-прежнему читается как код и не скрыто.

## 3. Что в такой строке остаётся текстом

Code: `src/shared/masking/detectors.ts:385-397` · key lines: 386, 388, 390, 397

```ts
  const whole = trimEnd(value, ',;!')
  if (HAS_OWN_END.test(value) || isCode(whole) || CALL.test(whole) || isCode(trimEnd(value, MARKS_AT_END))) return true
  const first = SHELL_GOES_ON.exec(value)?.[1]
  if (first && isEmpty(first)) return true
  // The quoted value of a next name may go on after the space: `A_TOKEN=1234;B_PASSWORD="two words"`.
  if (/[,;&|][A-Za-z_][\w.-]*=["']/.test(value)) return true
  // `issue(a, b)` and the array `(a b)`, cut at their space.
  if (cutBySpace && /^[\w.]*\([^()]*$/.test(value)) return true
  if (environment) return false
  // In code, a form body or a connection string a name in lower case may start a line too: `token=make(x)`,
  // `password=pw,`, `password=abc1&user=bob`.
  const head = /^[^,;&|)}]*/.exec(value)?.[0] ?? ''
  return /[([]|^[{<]/.test(value) || /^[A-Za-z_]+!*$/.test(head) || isCode(head) || /[,;&|][A-Za-z_][\w.-]*=/.test(value)
```

- Что делает: узнаёт ссылку, вызов, `null` и продолжение shell-строки. Для имени строчными буквами смотрит строже: тело формы и аргументы кода остаются прежнему поиску.
- Почему здесь: ticket требует не скрывать обычный код.
- Без него: скрывались бы `TOKEN=$X;export TOKEN`, `API_KEY=os.environ["API_KEY"]` и `password=pw,`.
- Требование: [Что происходит и что делаем](../issues/426-masking-values-with-signs-and-half-a-key.md#что-происходит-и-что-делаем)
- Риски и пробелы test-ов: правила угадывают по виду. На 26 687 файлах репозитория и `node_modules` лишних находок это правило не дало, но это одна проверка, не test.

## 4. Где кончается ключ без конца

Code: `src/shared/masking/detectors.ts:566-584` · key lines: 570, 575, 581

```ts
  for (;;) {
    let at = end
    let onNewLine = false
    // An empty line stands before the body only.
    while (matchesAt(text, KEY_LINE_END, at) && !(inBody && onNewLine)) {
      at = KEY_LINE_END.lastIndex
      onNewLine = true
    }
    if (!onNewLine) at = readOn(text, end, /[ \t]{0,8}/y)
    const field = inBody || !onNewLine ? undefined : [PEM_FIELD, ...(pgp ? [PGP_FIELD] : [])].find((each) => matchesAt(text, each, at))
    if (field) {
      end = field.lastIndex
      continue
    }
    const last = readOn(text, at, BASE64_RUN)
    if (!isKeyLine(text, at, last, inBody, onNewLine)) return end
    end = last
    inBody = true
  }
```

- Что делает: идёт от заголовка по строкам, пока они похожи на ключ: сначала поля PEM, потом base64. На первой другой строке останавливается.
- Почему здесь: ticket просит скрывать без `-----END` только строки, похожие на тело ключа.
- Без него: просьба человека после оборванного ключа не дошла бы до модели.
- Требование: [Что происходит и что делаем](../issues/426-masking-values-with-signs-and-half-a-key.md#что-происходит-и-что-делаем)
- Риски и пробелы test-ов: короткая строка из одного слова с цифрой сразу после ключа скрывается с ним. Кусок ключа после пропуска не скрывается.

## 5. Конец блока ищется до следующего заголовка

Code: `src/shared/masking/detectors.ts:595-601` · key lines: 598, 599

```ts
  for (let match = header.exec(text); match; match = header.exec(text)) {
    const bodyStart = header.lastIndex
    marker.lastIndex = bodyStart
    const end = marker.exec(text)?.[1] !== undefined ? marker.lastIndex : keyBodyEnd(text, bodyStart, match[1] !== undefined)
    if (end > bodyStart) found.push({ start: match.index, end, type: 'PRIVATE_KEY' })
    header.lastIndex = end
  }
```

- Что делает: если следующая отметка — конец ключа, скрывает блок целиком, иначе зовёт поиск из шага 4. Заголовок без ключа не скрывает.
- Почему здесь: ticket требует, чтобы заголовок в коде или фразе ничего не съедал.
- Без него: заголовок во фразе соединялся бы с концом настоящего ключа ниже и скрывал текст между ними.
- Требование: [Что происходит и что делаем](../issues/426-masking-values-with-signs-and-half-a-key.md#что-происходит-и-что-делаем)
- Риски и пробелы test-ов: код, где стоят и начало, и конец ключа, скрыт между ними, как раньше.

## 6. Тип между именем и значением

Code: `src/shared/masking/detectors.ts:331-334` · key lines: 334

```ts
    const [, , name = '', before, separator = '', after, doubleQuoted, singleQuoted, bare] = match
    // A rejected match searches on after the first mark of its separator: its value may itself be the name of the next
    // assignment, and so may what reads as a type (`run: API_TOKEN="…"`).
    pattern.lastIndex = (indices?.[4]?.[0] ?? pattern.lastIndex) + separator.search(/[:=]/) + 1
```

- Что делает: после отказа ищет дальше сразу за первым знаком разделителя, а не за всем разделителем с типом.
- Почему здесь: новый разделитель `: Тип =` может захватить имя следующего присваивания.
- Без него: в `run: API_TOKEN="…"` имя `API_TOKEN` сошло бы за тип, и секрет, который раньше скрывался, ушёл бы модели.
- Требование: [Что происходит и что делаем](../issues/426-masking-values-with-signs-and-half-a-key.md#что-происходит-и-что-делаем)
- Риски и пробелы test-ов: тип узнаётся по списку слов или по заглавной букве; свой тип строчными буквами не узнаётся.

## 7. Что сознательно не меняли

`secretName: …` и `PASSWORD_RESET_TIMEOUT=3600` скрываются с запасом, как и были: так решено в ticket-е. Скрытие в Terminal AI (`redact.ts`) — другой код, его ticket не называет.

- Требование: [Что происходит и что делаем](../issues/426-masking-values-with-signs-and-half-a-key.md#что-происходит-и-что-делаем)

## 8. Как проверено

- `node scripts/vitest-electron.mjs` на двух изменённых файлах test-ов с `--repeats 9`: exit 0; без исправления 71 test красный.
- `node scripts/vitest-electron.mjs` на 86 файлах, где есть Masking: exit 0; один файл пропускает себя сам.
- `pnpm typecheck`: exit 0; `pnpm lint`: exit 0. 38 mutant-ов красные.

- Требование: [Готово, когда](../issues/426-masking-values-with-signs-and-half-a-key.md#готово-когда)

## Проверить себя

### 1. Почему `password=abc1&user=bob` скрыто не так, как `DB_PASSWORD=abc1&user=bob`?
Ответ: имя строчными буквами бывает в теле формы и в коде, поэтому пара `&имя=` после значения оставляет его прежнему поиску.
Строки: `src/shared/masking/detectors.ts:393-397`

### 2. Что станет с фразой «expected -----BEGIN … PRIVATE KEY----- in cert.pem», если ниже в тексте лежит целый ключ?
Ответ: фраза останется: следующая отметка — новое начало, а за заголовком нет строк ключа. Целый ключ скроется отдельно.
Строки: `src/shared/masking/detectors.ts:598-599`

### 3. Почему после отказа поиск идёт от первого знака разделителя?
Ответ: то, что похоже на тип, может быть именем следующего присваивания с секретом.
Строки: `src/shared/masking/detectors.ts:332-334`
