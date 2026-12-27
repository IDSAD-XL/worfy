# Code story — worfy-polish 513: Masking: «Пароль: …», «API key: …» и «Passwort: …» считаются именем секрета

Kind: pr · Epic: worfy-polish · Ticket: 513 · PR: - · Language: ru

## 1. Что было не так

Masking узнавал секрет по английскому имени в одно слово: `Password: Zx81…` скрыто, а `Пароль: Zx81…`, `API key: …` и `Passwort: …`
уходили модели открытыми, и в тексте, и в поле Jira. От review Ticket-а 512 остались ещё четыре места: строка кода с номером
принималась за строку таблицы, пароль из букв был виден в трёх формах таблицы, скрытое рукой слово терялось при переходе таблицы,
а пароль «слово.слово» не узнавался даже один в поле с именем секрета.

- Требование: [Что видит человек](../issues/513-masking-names-of-secrets-other-languages.md#что-видит-человек)

## 2. Новые находки только добавляются

Code: `src/shared/masking/pairs.ts:566-579` · key lines: 572, 577

```ts
export function findAllValues(text: string, categories: ReadonlySet<MaskingCategory>, ownWords: readonly string[]): Found[] {
  const found = findOfDetectors(text, categories, ownWords)
  if (!categories.has('secrets')) return found
  const names = [...namesIn(text)]
  if (names.length === 0) return found
  const whole = withoutSpaces(text, found)
  const named: readonly Found[] = [...findNamed(whole, names, (lines) => findOfDetectors(lines, ONE_CATEGORY, [])), ...findNamedColumns(whole, names)]
  if (named.length === 0) return found
  const taken = new Uint8Array(text.length)
  for (const { start, end } of found) taken.fill(1, start, end)
  for (const { 0: placeholder, index } of text.matchAll(PLACEHOLDER)) taken.fill(1, index, index + placeholder.length)
  const more = named.flatMap((find) => untakenParts(text, taken, [find]).map((part) => (find.rest ? { ...part, rest: true as const } : part)))
  return [...found, ...more].sort(inTextOrder)
}
```

- Что делает: прежний поиск идёт первым и не меняется. Потом ищутся значения после новых имён и в колонках таблицы с такими именами; берётся только то, чего нет в прежних находках и placeholder-ах.
- Почему здесь: Ticket называет этот файл и требует один список имён на все detector-ы. Прежняя функция осталась рядом под именем `findOfDetectors`.
- Без него: новые имена не работают ни в тексте, ни в таблице.
- Требование: [Что делаем](../issues/513-masking-names-of-secrets-other-languages.md#что-делаем)
- Риски и пробелы test-ов: сравнение с прежним кодом на придуманных текстах лежит вне репозитория; в test-ах есть одна проверка, что прежние находки на месте.

## 3. Имя говорит о своём значении или о чём-то другом

Code: `src/shared/masking/names.ts:155-171` · key lines: 159, 170

```ts
function isOwnName(text: string, start: number, name: string): boolean {
  // Longer than any of the patterns takes; the line is all that is asked about.
  const before = text.slice(Math.max(0, start - 80), start).split(/[\n\r]/).at(-1) ?? ''
  if (IN_A_WORD.test(before) && !JOINS.test(name)) return false
  if (GENITIVE.test(name)) {
    // What a comma or another mark ends is no part of the phrase the name stands in.
    const words = before.split(/[ \u00a0\u202f]+/)
    const mark = words.pop() ?? ''
    const last = /[\p{L}\p{M}]*$/u.exec(words.findLast((word) => !GENITIVE_ADJECTIVE.test(word)) ?? '')?.[0] ?? ''
    return mark !== '' || last === '' || BEFORE_GENITIVE.test(last) || (IS_HASLA.test(name) && POLISH_PLURAL.test(last))
  }
  const near = before.slice(-16)
  const of = OF.exec(near)
  if (of === null) return true
  const said = before.slice(0, before.length - near.length + of.index)
  return VALUE_OF.test(said) || (DER.test(near) && !PLURAL.test(name) && !SAID_OF.test(said))
}
```

- Что делает: отбрасывает имя внутри другого слова, родительный падеж после существительного («Длина пароля: 12abc») и `of` перед именем (`length of the API key: 32ab`). После предлога и слова «значение» имя остаётся именем секрета. Немецкое `der` чаще артикль, поэтому отбрасывает имя только после слова о секрете (`Länge der API-Schlüssel`) и перед множественным числом (`Menge der Passwörter`).
- Почему здесь: Ticket просит русские имена с падежами и требует, чтобы обычные предложения не менялись. Причина именно этого правила записана в комментариях к коду.
- Без него: скрываются длина, срок и формат секрета вместо самого секрета.
- Требование: [Что делаем](../issues/513-masking-names-of-secrets-other-languages.md#что-делаем)
- Риски и пробелы test-ов: родительный падеж после другого слова («Формат пароля: Zx81…») оставляет значение видимым, даже когда это пароль.

## 4. Похоже ли значение на секрет

Code: `src/shared/masking/names.ts:336-356` · key lines: 345, 352

```ts
export function looksLikeSecret(value: string, type: ValueType, digits = type === 'PASSWORD' ? SHORTEST : LONG_NUMBER): boolean {
  // The start of a long value says it all, and a pattern over it would take quadratic time. A placeholder in it says nothing.
  const read = value.slice(0, 512).replace(PLACEHOLDER, '').replace(AROUND, '')
  const isPassword = type === 'PASSWORD'
  if (read.length < SHORTEST || SERVICE.test(read) || KEYS.test(read) || (ADDRESS.test(read) && !BASE64.test(read))) return false
  if (/^\d+$/.test(read)) return read.length >= digits
  if (/\d/.test(read)) {
    if (AMOUNT.test(read) || AMOUNTS.test(read) || TEXT_WITH_DIGIT.test(read) || isClassOfCharacters(read) || ISSUE.test(read)) return false
    // Its own closing bracket tells a call or a type from a password.
    if (value.length <= 512 && isCode(value.replace(MARKS_AROUND, ''))) return false
    // No name of a file has an address in it, and a password may end with one.
    const file = read.replace(LINE_IN_FILE, '')
    if (!read.includes('@') && (FILE_OR_VERSION_OR_TIME.test(file) || FILE_NAME.test(file))) return false
    return !(VARIABLE.test(read) && read.split('_').some(isNameOfSecret))
  }
  const words = read.split(JOINED).filter((word) => word !== '')
  if (words.some(isWild)) return true
  // `correct-horse-battery-staple`: a sentence joins no four words.
  if (words.length > 3 && isPassword && /^[\p{L}\p{M}]+(?:([-_.])[\p{L}\p{M}]+)(?:\1[\p{L}\p{M}]+)+$/u.test(read)) return true
  return /[\p{L}\p{M}][^\p{L}\p{M}\s]*[#!@$%^*~?&+\u00a7][^\s]*[\p{L}\p{M}]/u.test(read) && !read.split(/[&+]/).some((word) => isNameOfSecret(word) || secretNameOf(word) !== null)
}
```

- Что делает: секретом считает значение с цифрой, со знаком внутри слова или с буквами, смешанными не как в имени из кода. Суммы, даты, версии, классы символов, клавиши, пути, адреса, типы и имена из кода с теми же признаками остаются видны. Одни цифры скрыты после имени пароля, а от 16 знаков после любого имени.
- Почему здесь: правило задаёт Ticket: значение берётся, только если похоже на секрет, а одно обычное слово остаётся видно.
- Без него: `API key: required` и `Passwort: Zwei-Faktor` превращаются в placeholder, и слово интерфейса пропадает, как в Ticket-е 512.
- Требование: [Что делаем](../issues/513-masking-names-of-secrets-other-languages.md#что-делаем)
- Риски и пробелы test-ов: пароль из одних букв (`Passwort: sonnenschein`, `Passwort: SunShine`) виден: это цена, она названа на странице Masking.

## 5. Колонка таблицы с новым именем

Code: `src/shared/masking/dumps.ts:751-773` · key lines: 769

```ts
export function findNamedColumns(text: string, names: readonly Name[]): DumpValue[] {
  const out: DumpValue[] = []
  let end = 0
  for (const name of names) {
    if (name.start < end) continue
    COLUMN_AFTER.lastIndex = name.end
    if (!COLUMN_AFTER.test(text) || !COLUMN_BEFORE.test(text.slice(Math.max(0, name.start - 160), name.start))) continue
    // From the line above the name's: it may say that this is no header (isBelowRow).
    const lineStart = text.lastIndexOf('\n', name.start - 1) + 1
    const start = Math.max(end, lineStart < 2 ? 0 : text.lastIndexOf('\n', lineStart - 2) + 1)
    EMPTY_LINE.lastIndex = name.end
    end = EMPTY_LINE.exec(text)?.index ?? text.length
    const values: DumpValue[] = []
    const table = text.slice(start, end)
    findLineTables(table, values, secretTypeOf)
    findInserts(table, values, secretTypeOf)
    for (const value of values) {
      const cell = table.slice(value.start, value.end)
      if (!/\s/.test(cell) && looksLikeSecret(cell, value.type)) out.push({ start: start + value.start, end: start + value.end, type: value.type })
    }
  }
  return out
}
```

- Что делает: читает CSV, таблицу Markdown, вывод psql и `INSERT` прежними функциями, но тип колонки берёт из нового списка. Скрывает ячейку из одного слова, похожую на секрет. Начинает со строки над именем: когда каждая её ячейка — одно слово и их столько же, имя стоит не в заголовке, а в словаре.
- Почему здесь: в «Готово, когда» названы заголовки таблиц; почему ячейка с пробелом не берётся: при замере такие ячейки дали три ложные находки.
- Без него: в таблице с колонкой «Пароль» пароли видны.
- Требование: [Что делаем](../issues/513-masking-names-of-secrets-other-languages.md#что-делаем)
- Риски и пробелы test-ов: пароль с пробелом в такой колонке остаётся виден.

## 6. Строка кода с номером и строка таблицы

Code: `src/shared/masking/detectors.ts:216-220` · key lines: 219

```ts
function isFrame(frame: RegExpExecArray, lineBefore: string, lineAfter: string): boolean {
  const [, number = '', code = ''] = frame
  const isNext = (line: string, by: number): boolean => Number(FRAME.exec(line)?.[1] ?? Number.NaN) === Number(number) + by
  return (DECLARES.test(code) && !code.includes(';')) || (/^[ \t]{3}/.test(code) && (isNext(lineBefore, -1) || isNext(lineAfter, 1)))
}
```

- Что делает: отличает `12 | type SecretKind = …` из вывода eslint и Babel от первой ячейки таблицы: после черты стоит объявление, или код с отступом, а на соседней строке соседний номер.
- Почему здесь: Ticket называет это место первым из остатков review.
- Без него: слово `signing` в такой строке скрыто как пароль.
- Требование: [Что делаем](../issues/513-masking-names-of-secrets-other-languages.md#что-делаем)
- Риски и пробелы test-ов: таблица с номером в первой колонке и отступом в три пробела во второй тоже примется за код; пароль из одних букв в ней виден.

## 7. Три формы строки таблицы с паролем из букв

Code: `src/shared/masking/detectors.ts:233-247` · key lines: 244, 246

```ts
function isInUnion(text: string, end: number, value: string): boolean {
  if (!/^[\p{L}\p{M}_-]+$/u.test(value) || !matchesAt(text, NEXT_OF_UNION, end)) return false
  const next = NEXT_OF_UNION.lastIndex
  // The row may be the line of the value or the next one, where the `|` stands.
  if (matchesAt(text, ROW_END, next)) return false
  const start = end - value.length
  const from = Math.max(0, start - LINE_AROUND)
  const before = text.slice(from, start).split('\n')
  // Of a longer line the start is not known: what is read of it starts with no mark of a row.
  const line = before.length === 1 && from > 0 ? `x${before[0] ?? ''}` : (before.at(-1) ?? '')
  const after = text.slice(end, end + LINE_AROUND).split('\n')
  if (isRow(line, before.at(-2) ?? '', after[1] ?? '')) return false
  // On the next line a type goes on behind an indent; a row stands as far left as the value's line, and may have no bar at its end.
  return !text.slice(end, next).includes('\n') || /\btype[ \t]/.test(line) || indentOf(after[1] ?? '') > indentOf(line)
}
```

- Что делает: строкой таблицы считает и строку без черты по краям, и строку со скобкой в более ранней ячейке, и следующую строку без черты в конце, если её отступ не больше.
- Почему здесь: Ticket перечисляет эти три формы.
- Без него: `| db (main) | password: 'battery' | 'note'` показывает пароль.
- Требование: [Что делаем](../issues/513-masking-names-of-secrets-other-languages.md#что-делаем)
- Риски и пробелы test-ов: пароль из одних букв между кавычками, за которым в той же строке кода стоит `| 'слово'`, виден, как и раньше.

## 8. Скрытое рукой не теряется

Code: `src/shared/masking/placeholders.ts:288-294` · key lines: 293

```ts
    for (const placeholder of byHand) {
      const value = snapshot.values[placeholder]
      const type = parsePlaceholder(placeholder)?.type
      if (value === undefined || type === undefined || this.values.get(placeholder) === value) continue
      const own = [...this.values].filter(([, each]) => each === value).map(([each]) => each)
      for (const each of own.length > 0 ? own : [this.placeholderFor(type, value)]) this.noteByHand(each)
    }
```

- Что делает: когда номер слова занят другим значением, а самого слова в таблице нет, слово получает новый номер и отметку «скрыто рукой».
- Почему здесь: Ticket называет файл и случай: переход в Session, где номер занят.
- Без него: слово, которое человек скрыл сам, снова видно на Linked machine.
- Требование: [Что делаем](../issues/513-masking-names-of-secrets-other-languages.md#что-делаем)
- Риски и пробелы test-ов: значение, которое нашёл detector, а не человек, при занятом номере в таблицу по-прежнему не переходит.

## 9. Пароль «слово.слово» в объекте агента

Code: `src/main/agent/session/masking.ts:373-384` · key lines: 383, 381, 376

```ts
function typeUnder(name: string, value: string): ValueType | null {
  if (WORD_PASS.test(name) && /\s/.test(value)) return null
  const plain = value.replace(/[\s"'`\\]/g, '_')
  const find = /\s/.test(value.trim()) ? findOfDetectors : findAllValues
  for (const before of [`"${name}": "`, ...(name === name.toUpperCase() ? [`${name}="`] : []), `${name}: "`]) {
    const found = find(`${before}${plain}"`, SECRETS, []).find(({ start }) => start >= before.length)
    if (found !== undefined) return found.type
  }
  if (!DOTTED_IDENTIFIER.test(value) || WORD_PASS.test(name) || isPathUnder(name, value) || HOST_OR_FILE.test(value)) return null
  const type = typeUnder(name, NO_VALUE)
  return type === 'PASSWORD' || (type === 'SECRET' && value.split('.').length === 2) ? type : null
}
```

- Что делает: `horse.battery` под именем пароля или секрета скрыт, а путь из кода (`config.password`), имя файла, адрес и значение под именем token нет. Текст из нескольких слов под новым именем не скрывается целиком.
- Почему здесь: Ticket называет функцию. В объекте значение целое, поэтому такое правило возможно здесь и не возможно в обычном тексте.
- Без него: пароль из двух слов виден на Linked machine, а `{ "API key": "Change it by 2026" }` скрыто целиком.
- Требование: [Что делаем](../issues/513-masking-names-of-secrets-other-languages.md#что-делаем)
- Риски и пробелы test-ов: в обычном тексте `password: horse.battery` остаётся видно, как раньше.

## 10. Поле Jira

Code: `src/main/jira/masking.ts:156-161` · key lines: 159

```ts
    mapTexts(value, kept, (text, path, name) => {
      // A placeholder that stands in the text of Jira is nobody's value: no value of the table may get its number.
      table.noteForeign(text)
      texts.push({ text, path, ...(name !== undefined && mayBeValue(text) ? { name: secretNameOf(name) ?? name } : {}) })
      return text
    })
```

- Что делает: имя поля из нового списка читается как `password`, `token` или `secret`, и дальше работает прежнее правило: текст, который может быть значением, скрыт целиком, проза нет.
- Почему здесь: Ticket называет имя поля Jira в «Что видит человек» и этот файл среди мест в коде.
- Без него: текст поля «Пароль тестовой учётки» уходит модели.
- Требование: [Что видит человек](../issues/513-masking-names-of-secrets-other-languages.md#что-видит-человек)
- Риски и пробелы test-ов: настоящая Jira не проверялась, только придуманные поля.

## 11. Что сознательно не меняли

- Отдельные слова «ключ», `Schlüssel`, `clé`, `clave`, `klucz`, а также `identifiants` именами не стали: ими называют многое кроме секретов.
- Английские имена в одно слово работают, как раньше, в том числе там, где они значение не находят (`**password:** Zx81`).
- Русская страница `docs/features/ru/masking.md`: её обновляет отдельный Ticket.

## 12. Как проверено

- `node scripts/vitest-electron.mjs` на 79 файлах, где назван Masking: exit 0. `pnpm typecheck`, `pnpm lint`: exit 0.
- Скан `src`, `harness`, `docs`: 134 находки до и после, те же самые. Русские страницы: 21 и 21. `node_modules` (245 MB): 1043 и 1048, новые пять — пароли и ключи в примерах `got` и `aws4`.
- 600 000 придуманных текстов до второго review: открылось одно слово, член типа в строке кода с номером, как и требует Ticket. 100 000 на последнем коде: ни одного.
- Время на 1 MB: от 2 до 14 % больше по видам текста Ticket-а 512.
- 134 mutant-а, все красные; для выживших сначала дописаны test-ы. После второго review ещё 30 на изменённых строках, все красные.

## Проверить себя

### 1. Почему новые имена не дописаны в прежний список detector-ов?
Ответ: после них чаще стоит обычное слово, чем пароль, и значение нужно проверять строже. Прежние находки при этом не должны меняться, поэтому новые только добавляются к ним.
Строки: `src/shared/masking/pairs.ts:566-579`

### 2. Почему «Длина пароля: 12abc» остаётся как есть, а «для пароля: Zx81…» скрыто?
Ответ: родительный падеж после существительного говорит о свойстве секрета, а после предлога называет сам секрет.
Строки: `src/shared/masking/names.ts:155-171`

### 3. Почему `horse.battery` скрыто в объекте агента, а в тексте после `password: ` видно?
Ответ: в объекте значение стоит целиком под своим ключом, и путь из кода узнаётся по словам. В тексте та же запись чаще всего путь в коде.
Строки: `src/main/agent/session/masking.ts:373-384`
