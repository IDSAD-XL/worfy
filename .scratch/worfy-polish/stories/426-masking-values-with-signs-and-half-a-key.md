# Code story — worfy-polish 426: Masking: пароль со знаком внутри скрыт целиком, а заголовок ключа не съедает остальной текст

Kind: pr · Epic: worfy-polish · Ticket: 426 · PR: - · Language: ru

## 1. Что было не так

Значение из `.env` без кавычек кончалось на `)`, `&`, `,`, `;`, `|` или `}`, и хвост пароля уходил модели. Заголовок приватного ключа без конца, наоборот, скрывал всё до конца текста. Четыре обычные формы секрета не скрывались совсем.

- Требование: [Что происходит и что делаем](../issues/426-masking-values-with-signs-and-half-a-key.md#что-происходит-и-что-делаем)

## 2. Значение строки NAME= читается целиком

Code: `src/shared/masking/detectors.ts:440-454` · key lines: 443, 449, 454

```ts
  for (const match of text.matchAll(LINE_ASSIGNMENT)) {
    const [line, name = '', read = ''] = match
    const upper = name === name.toUpperCase()
    const type = secretType(name, upper)
    if (!type) continue
    // A quote or a backtick at the end closes one opened on a line before; a cut text ends with an ellipsis.
    const inner = trimEnd(read, `${MARKS_AT_END}\u2026`)
    const whole = /["'`]/.test(inner.slice(-1)) ? trimEnd(inner, '"\'`') : trimEnd(read, '\u2026')
    if (whole.length < 4) continue
    const bare = trimEnd(whole, SEPARATORS)
    const value = bare.length < 4 ? whole : bare
    const end = match.index + line.length
    const cutBySpace = /^[ \t]+[^\s#]/.test(text.slice(end, end + 64))
    const start = end - read.length
    if (!isLineOfCode(name, read, upper, cutBySpace)) found.push({ start, end: start + value.length, type })
```

- Что делает: берёт каждую строку, которая начинается с имени секрета, и читает значение до пробела. Знаки, кавычку и `…` в конце оставляет в тексте, код и ссылки пропускает.
- Почему здесь: файл назван в ticket-е. Прежний поиск присваиваний остался без изменений.
- Без него: от `DB_PASSWORD=Tr0u)…` скрывалась бы только часть до `)`, а при знаке среди первых четырёх — ничего.
- Требование: [Что происходит и что делаем](../issues/426-masking-values-with-signs-and-half-a-key.md#что-происходит-и-что-делаем)
- Риски и пробелы test-ов: у пароля, который сам кончается на `;` или `)`, этот знак виден. Значение вида `слово.слово` по-прежнему читается как код и не скрыто.

## 3. Что в такой строке остаётся текстом

Code: `src/shared/masking/detectors.ts:420-434` · key lines: 421, 425, 432, 434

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
  if (/^[A-Za-z_]+$/.test(word) || /[,;&|][A-Za-z_][\w.-]*=/.test(value) || /^\{\w+:/.test(value)) return true
  if (name.includes('.') && !/^(?:this|self)\./.test(name)) return false
  const head = /^[^,;&|)}]*/.exec(value)?.[0] ?? ''
  return /[([]|^[{<]/.test(value) || /^[A-Za-z_]+!*$/.test(head) || isCode(head)
```

- Что делает: узнаёт ссылку, вызов, `null` и продолжение shell-строки. Для имени строчными буквами смотрит строже. Имя с точкой читает как строку `.properties`.
- Почему здесь: ticket требует не скрывать обычный код.
- Без него: скрывались бы `TOKEN=$X;export TOKEN`, `API_KEY=os.environ["API_KEY"]` и `password=pw,`.
- Требование: [Что происходит и что делаем](../issues/426-masking-values-with-signs-and-half-a-key.md#что-происходит-и-что-делаем)
- Риски и пробелы test-ов: правила угадывают по виду. Сравнение на 26 689 файлах лишних находок не дало, но это одна проверка, не test.

## 4. Новое правило берёт только то, что осталось от прежних

Code: `src/shared/masking/detectors.ts:862-874` · key lines: 867, 868, 869

```ts
function untakenParts(text: string, taken: Uint8Array, more: readonly Found[]): Found[] {
  const parts: Found[] = []
  for (const { start, end, type } of more) {
    for (let at = start; at < end; at++) {
      const from = at
      while (at < end && taken[at] === 0) at++
      if (MARKS_ONLY.test(text.slice(from, at))) continue
      parts.push(from === start && at === end ? { start, end, type } : { start: from, end: at, type, rest: true })
      taken.fill(1, from, at)
    }
  }
  return parts
}
```

- Что делает: из находки нового правила берёт части, которых нет в прежних находках и в placeholder-ах. Одни знаки препинания находкой не считает. Остаток помечает `rest`: когда history соединяет находки двух чтений, отдельно в таблицу идёт пароль, а не остаток.
- Почему здесь: review показал, что таблица Session получала только `пароль;сосед`, и история Linked machine открывала пароль, который прежний код скрывал.
- Без него: после `export DB_PASSWORD=…;./run` строка `login with … was refused` показала бы пароль.
- Требование: [Итог](../issues/426-masking-values-with-signs-and-half-a-key.md#итог)
- Риски и пробелы test-ов: у пароля со знаком в середине два placeholder-а, и модель видит два значения рядом.

## 5. Ключ без конца: кусок за куском

Code: `src/shared/masking/detectors.ts:659-674` · key lines: 659, 661, 666, 670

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

- Что делает: сначала идёт по строкам, которые сами похожи на ключ. Потом ищет следующий длинный кусок base64, что бы ни стояло между ними. Последнюю короткую строку узнаёт по такому же тексту перед ней: число или слово с цифрой может быть другим.
- Почему здесь: ticket просит, чтобы оборванный ключ был скрыт; review нашёл ключи из `grep -n`, логов контейнера и с `[...]` в середине.
- Без него: ключ из `grep -n -A3 BEGIN a.pem` ушёл бы модели почти целиком.
- Требование: [Итог](../issues/426-masking-values-with-signs-and-half-a-key.md#итог)
- Риски и пробелы test-ов: короткая строка из одного слова с цифрой сразу после ключа скрывается с ним.

## 6. Как далеко ищется следующий кусок

Code: `src/shared/masking/detectors.ts:636-641` · key lines: 637, 638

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

Code: `src/shared/masking/detectors.ts:684-691` · key lines: 688, 689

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

- `node scripts/vitest-electron.mjs` на трёх изменённых файлах test-ов с `--repeats 9`: exit 0. Без исправления красные 71 test первой версии, 33 test-а второго круга на первой и test-ы истории на второй.
- `pnpm typecheck`: exit 0; `pnpm lint`: exit 0. Красные 27 mutant-ов кода второго круга и 21 mutant третьего.
- 747 текстов review и 200 000 составленных на прежнем и новом коде: ни одного секрета, который раньше был скрыт, а теперь открыт, ни в сообщении, ни в таблице.

- Требование: [Готово, когда](../issues/426-masking-values-with-signs-and-half-a-key.md#готово-когда)

## Проверить себя

### 1. Почему `password=abc1&user=bob` скрыто не так, как `DB_PASSWORD=abc1&user=bob`?
Ответ: имя строчными буквами бывает в теле формы и в коде, поэтому пара `&имя=` после значения оставляет его прежнему поиску.
Строки: `src/shared/masking/detectors.ts:428-431`

### 2. Что скроется, если фраза называет заголовок ключа, а через 100 знаков стоит base64 из 64 знаков?
Ответ: всё от заголовка до конца base64, вместе со словами между ними: отличить это от ключа с чужим текстом между строками нельзя.
Строки: `src/shared/masking/detectors.ts:636-641`

### 3. Почему новые находки не могут открыть то, что раньше было скрыто?
Ответ: прежние находки выбираются без них, а новое правило берёт только то, что они оставили.
Строки: `src/shared/masking/detectors.ts:921-925`
