# Code story — worfy-polish 426: Masking: пароль со знаком внутри скрыт целиком, а заголовок ключа не съедает остальной текст

Kind: pr · Epic: worfy-polish · Ticket: 426 · PR: - · Language: ru

## 1. Что было не так

Значение из `.env` без кавычек кончалось на `)`, `&`, `,`, `;`, `|` или `}`, и хвост пароля уходил модели. Заголовок приватного ключа без конца, наоборот, скрывал всё до конца текста. Четыре обычные формы секрета не скрывались совсем.

- Требование: [Что происходит и что делаем](../issues/426-masking-values-with-signs-and-half-a-key.md#что-происходит-и-что-делаем)

## 2. Значение строки NAME= читается целиком

Code: `src/shared/masking/detectors.ts:436-448` · key lines: 439, 443, 448

```ts
  for (const match of text.matchAll(LINE_ASSIGNMENT)) {
    const [line, name = '', read = ''] = match
    const upper = name === name.toUpperCase()
    const type = secretType(name, upper)
    if (!type) continue
    // A quote or a backtick at the end closes one opened on a line before; a cut text ends with an ellipsis.
    const inner = trimEnd(read, `${MARKS_AT_END}\u2026`)
    const value = /["'`]/.test(inner.slice(-1)) ? trimEnd(inner, '"\'`') : trimEnd(read, '\u2026')
    if (value.length < 4) continue
    const end = match.index + line.length
    const cutBySpace = /^[ \t]+[^\s#]/.test(text.slice(end, end + 64))
    const start = end - read.length
    if (!isLineOfCode(name, read, upper, cutBySpace)) found.push({ start, end: start + value.length, type })
```

- Что делает: берёт каждую строку, которая начинается с имени секрета, и читает значение до пробела. Кавычку или `…` в конце оставляет в тексте, код и ссылки пропускает.
- Почему здесь: файл назван в ticket-е. Прежний поиск присваиваний остался без изменений.
- Без него: от `DB_PASSWORD=Tr0u)…` скрывалась бы только часть до `)`, а при знаке среди первых четырёх — ничего.
- Требование: [Что происходит и что делаем](../issues/426-masking-values-with-signs-and-half-a-key.md#что-происходит-и-что-делаем)
- Риски и пробелы test-ов: значение вида `слово.слово` по-прежнему читается как код и не скрыто.

## 3. Что в такой строке остаётся текстом

Code: `src/shared/masking/detectors.ts:416-430` · key lines: 417, 421, 428, 430

```ts
  const whole = trimEnd(value, ',;!')
  if (HAS_OWN_END.test(value) || isCode(whole) || CALL.test(whole)) return true
  const word = trimEnd(whole, MARKS_AT_END)
  if (word !== whole && isCode(word)) return true
  const first = SHELL_GOES_ON.exec(value)?.[1]
  if (first && isEmpty(first)) return true
  // `issue(a, b)` and the array `(a b)`, cut at their space.
  if (cutBySpace && /^[\w.]*\([^()]*$/.test(value)) return true
  if (upper) return false
  // In code, a form body or a connection string a name in lower case may start a line too: `token=make(x)`,
  // `password=pw,`, `password=abc1&user=bob`. A name with a dot is of a .properties file, unless its value is a word.
  if (/^[A-Za-z_]+$/.test(word) || /[,;&|][A-Za-z_][\w.-]*=/.test(value)) return true
  if (name.includes('.')) return false
  const head = /^[^,;&|)}]*/.exec(value)?.[0] ?? ''
  return /[([]|^[{<]/.test(value) || /^[A-Za-z_]+!*$/.test(head) || isCode(head)
```

- Что делает: узнаёт ссылку, вызов, `null` и продолжение shell-строки. Для имени строчными буквами смотрит строже. Имя с точкой читает как строку `.properties`.
- Почему здесь: ticket требует не скрывать обычный код.
- Без него: скрывались бы `TOKEN=$X;export TOKEN`, `API_KEY=os.environ["API_KEY"]` и `password=pw,`.
- Требование: [Что происходит и что делаем](../issues/426-masking-values-with-signs-and-half-a-key.md#что-происходит-и-что-делаем)
- Риски и пробелы test-ов: правила угадывают по виду. Сравнение на 26 689 файлах лишних находок не дало, но это одна проверка, не test.

## 4. Новые находки только добавляются к прежним

Code: `src/shared/masking/detectors.ts:886-887` · key lines: 886, 887

```ts
  const joined = categories.has('secrets') ? [...findCommandForms(text, bareEnd), ...JOINED_DETECTORS.flatMap((detector) => detector.find(text, bareEnd))] : []
  const forms = joined.filter(({ start, end }) => !taken.subarray(start, end).includes(1))
```

- Что делает: находки новых правил соединяются с теми, которые они пересекают. Ни одна прежняя находка из-за них не пропадает.
- Почему здесь: review показал, что новая находка, задев начало номера карты, отменяла её находку целиком.
- Без него: в `A_TOKEN=…;CARD=4111 1111 1111 1111` три последние группы номера ушли бы модели.
- Требование: [Итог](../issues/426-masking-values-with-signs-and-half-a-key.md#итог)
- Риски и пробелы test-ов: соединённая находка получает один placeholder, и модель не видит, что там было два значения.

## 5. Ключ без конца: кусок за куском

Code: `src/shared/masking/detectors.ts:650-665` · key lines: 650, 652, 657, 661

```ts
  let end = keyLinesEnd(text, start, pgp, false)
  let gap: string | null = null
  for (let piece = nextKeyPiece(text, end, limit); piece !== -1; piece = nextKeyPiece(text, end, limit)) {
    if (gap === null || piece - end < gap.length) gap = text.slice(end, piece)
    end = keyLinesEnd(text, readOn(text, piece, BASE64_RUN), pgp, true)
  }
  if (!gap) return end
  const between = sameGap(gap)
  while (matchesAt(text, between, end)) {
    const at = between.lastIndex
    const last = readOn(text, at, BASE64_RUN)
    if (last === at || PLAIN_WORDS.test(text.slice(at, last)) || !(gap.startsWith(text.slice(last, last + 2)) || matchesAt(text, AFTER_KEY_LINE, last))) break
    end = last
  }
  return end
}
```

- Что делает: сначала идёт по строкам, которые сами похожи на ключ. Потом ищет следующий длинный кусок base64, что бы ни стояло между ними. Последнюю короткую строку узнаёт по тому же тексту перед ней.
- Почему здесь: ticket просит, чтобы оборванный ключ был скрыт; review нашёл ключи из `grep -n`, логов контейнера и с `[...]` в середине.
- Без него: ключ из `grep -n -A3 BEGIN a.pem` ушёл бы модели почти целиком.
- Требование: [Итог](../issues/426-masking-values-with-signs-and-half-a-key.md#итог)
- Риски и пробелы test-ов: короткая строка из одного слова с цифрой сразу после ключа скрывается с ним.

## 6. Как далеко ищется следующий кусок

Code: `src/shared/masking/detectors.ts:630-635` · key lines: 631, 632

```ts
function nextKeyPiece(text: string, from: number, limit: number): number {
  for (const { 0: run, index } of text.slice(from, Math.min(limit, from + KEY_GAP + 40)).matchAll(LONG_BASE64)) {
    if (readsAsKey(run)) return from + index
  }
  return -1
}
```

- Что делает: смотрит не дальше 500 знаков и не дальше следующего `-----BEGIN`. Git SHA и путь куском ключа не считает.
- Почему здесь: предел назвал review: base64 далеко в том же сообщении к ключу не относится.
- Без него: заголовок во фразе скрывал бы текст до любого base64 ниже.
- Требование: [Итог](../issues/426-masking-values-with-signs-and-half-a-key.md#итог)
- Риски и пробелы test-ов: если такой base64 стоит близко к заголовку во фразе, слова между ними скрыты. Число 500 выбрано с запасом для строк лога, не измерено.

## 7. Конец блока ищется до следующего заголовка

Code: `src/shared/masking/detectors.ts:675-682` · key lines: 679, 680

```ts
  for (let match = header.exec(text); match; match = header.exec(text)) {
    const bodyStart = header.lastIndex
    marker.lastIndex = bodyStart
    const next = marker.exec(text)
    const end = next?.[1] !== undefined ? marker.lastIndex : keyBodyEnd(text, bodyStart, next?.index ?? text.length, match[1] !== undefined)
    if (end > bodyStart) found.push({ start: match.index, end, type: 'PRIVATE_KEY' })
    header.lastIndex = end
  }
```

- Что делает: если следующая отметка — конец ключа, скрывает блок целиком, иначе зовёт поиск из шага 5. Заголовок без ключа не скрывает.
- Почему здесь: ticket требует, чтобы заголовок в коде или фразе ничего не съедал.
- Без него: заголовок во фразе соединялся бы с концом настоящего ключа ниже и скрывал текст между ними.
- Требование: [Что происходит и что делаем](../issues/426-masking-values-with-signs-and-half-a-key.md#что-происходит-и-что-делаем)
- Риски и пробелы test-ов: код, где стоят и начало, и конец ключа, скрыт между ними, как раньше.

## 8. Что сознательно не меняли

`secretName: …` и `PASSWORD_RESET_TIMEOUT=3600` скрываются с запасом, как и были: так решено в ticket-е. Скрытие в Terminal AI (`redact.ts`) — другой код, его ticket не называет.

- Требование: [Что происходит и что делаем](../issues/426-masking-values-with-signs-and-half-a-key.md#что-происходит-и-что-делаем)

## 9. Как проверено

- `node scripts/vitest-electron.mjs` на двух изменённых файлах test-ов с `--repeats 9`: exit 0. Без исправления красные 71 test первой версии; 33 test-а второго круга красные на первой.
- `pnpm typecheck`: exit 0; `pnpm lint`: exit 0. Ещё 27 mutant-ов кода второго круга красные.
- 747 текстов review на прежнем и новом коде: ни одного секрета, который раньше был скрыт, а теперь открыт.

- Требование: [Готово, когда](../issues/426-masking-values-with-signs-and-half-a-key.md#готово-когда)

## Проверить себя

### 1. Почему `password=abc1&user=bob` скрыто не так, как `DB_PASSWORD=abc1&user=bob`?
Ответ: имя строчными буквами бывает в теле формы и в коде, поэтому пара `&имя=` после значения оставляет его прежнему поиску.
Строки: `src/shared/masking/detectors.ts:424-427`

### 2. Что скроется, если фраза называет заголовок ключа, а через 100 знаков стоит base64 из 64 знаков?
Ответ: всё от заголовка до конца base64, вместе со словами между ними: отличить это от ключа с чужим текстом между строками нельзя.
Строки: `src/shared/masking/detectors.ts:630-635`

### 3. Почему новые находки не могут открыть то, что раньше было скрыто?
Ответ: прежние находки выбираются без них, а новые только соединяются с ними или добавляются.
Строки: `src/shared/masking/detectors.ts:886-887`
