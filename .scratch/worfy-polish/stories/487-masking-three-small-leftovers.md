# Code story — worfy-polish 487: Masking: три мелких остатка ticket-а 482

Kind: pr · Epic: worfy-polish · Ticket: 487 · PR: - · Language: ru

## 1. Что было не так

После ticket-а 482 остались три мелочи. Пароль из Markdown попадал в таблицу вместе с закрывающими `**`, пароль из блока
YAML вместе с кавычкой, и в следующем тексте тот же пароль был виден. Слово `Summer*` в блоке YAML не скрывалось. Номер
карты прямо в списке, который и есть весь `input`, уходил на Linked machine открытым.

- Требование: [Что происходит и что делаем](../issues/487-masking-three-small-leftovers.md#что-происходит-и-что-делаем)

## 2. Где кончается пароль

Code: `src/shared/masking/pairs.ts:357-360` · key lines: 358, 359

```ts
function upToMark(read: string, word: string, marks: RegExp): string {
  const at = read.slice(word.length).search(marks)
  return at === -1 ? read : read.slice(0, word.length + at)
}
```

- Что делает: режет прочитанное на первом закрывающем знаке после самого слова. В блоке YAML это кавычка или backtick, в Markdown кавычка или `*`.
- Почему здесь: файл назван в ticket-е. Знак ищется только после слова, поэтому кавычка в середине пароля его не режет.
- Без него: в таблице стоит `Tr0u.Kq9**`, и `login with Tr0u.Kq9` в следующем тексте виден.
- Требование: [Что происходит и что делаем](../issues/487-masking-three-small-leftovers.md#что-происходит-и-что-делаем)
- Риски и пробелы test-ов: пароль, который сам кончается на `*`, в Markdown показывает звёздочку.

## 3. Блок YAML

Code: `src/shared/masking/pairs.ts:372-380` · key lines: 376, 377, 379

```ts
function valueOfBlock(text: string, name: string, start: number): Span | null {
  const end = readOn(text, start, VALUE_OF_LINE)
  const read = text.slice(start, end)
  const word = wordOf(read)
  const hasStar = read[word.length] === '*' && WORD_BEFORE_STAR.test(word) && !NOT_A_SECRET.test(word) && !isNameOrFolder(name, word)
  if (!matchesAt(text, REST_IS_EMPTY, end) || OTHER_SETTING.test(read) || !isSecretWord(name, hasStar ? `${word}*` : word)) return null
  // A bracket the value opens takes the one of the text for its own: `['Tr0u[Kq9xWm']` leaves the quote.
  return { start, end: start + trimEnd(valueOfLine(upToMark(read, word, /["'`]/)), '"\'`').length }
}
```

- Что делает: если после слова из букв или `$слова` стоит `*`, спрашивает о слове вместе со звёздочкой, как detectors читают его на одной строке. Кавычку на конце самого значения снимает ещё раз: скобка пароля `Tr0u[Kq9xWm` забирает себе `]` текста. Типы и само имя (`string*`, `password*`) остаются.
- Почему здесь: ticket называет эту форму и строку `password: Summer*`, где то же значение скрыто.
- Без него: `Summer*` и `$ecret*` под `password: |` видны.
- Требование: [Что происходит и что делаем](../issues/487-masking-three-small-leftovers.md#что-происходит-и-что-делаем)
- Риски и пробелы test-ов: `char*` и `$DB_PASSWORD*` в блоке тоже скрыты, как на одной строке.

## 4. Число в списке без имени

Code: `src/main/agent/session/masking.ts:403-412` · key lines: 409

```ts
export function maskedData(value: unknown, mask: MaskText, name?: string, keyed: KeyText = (key) => mask(key)): unknown {
  if (typeof value === 'string') return mask(value, name)
  if (typeof value === 'number' && name !== undefined && (isLongNumber(value) || (saysSecret(name) && !(WORD_PASS.test(name) && value < 100_000)))) {
    const masked = mask(String(value), name)
    return masked === String(value) ? value : masked
  }
  if (Array.isArray(value)) return value.map((item) => maskedData(item, mask, name ?? (typeof item === 'number' ? '' : undefined), keyed))
  if (typeof value === 'object' && value !== null) return Object.fromEntries(Object.entries(value).map(([key, item], at) => [keyed(key, at), maskedData(item, mask, key, keyed)]))
  return value
}
```

- Что делает: число в списке без имени получает пустое имя, и длинное целое проверяется, как под обычным именем. Список под именем секрета сохраняет своё имя.
- Почему здесь: ticket называет `maskedData` и требует не трогать числа самих записей worfy: у них нет ни имени, ни списка.
- Без него: `input: [4111111111111111]` уходит на Linked machine открытым.
- Требование: [Что происходит и что делаем](../issues/487-masking-three-small-leftovers.md#что-происходит-и-что-делаем)
- Риски и пробелы test-ов: если в запись worfy добавят список чисел, длинное число в нём сможет стать placeholder-ом; сейчас таких полей нет.

## 5. Как проверено

- Против кода `d6e58642a` красных test-ов 25. С исправлением пять test-файлов Masking с `--repeats 9`: exit 0.
- 30 test-файлов Masking и того, что его вызывает, `pnpm typecheck`, eslint, `check-feature-docs`: exit 0.
- 35 490 придуманных текстов против `d6e58642a`: все буквы и цифры, которые он скрывал, скрыты. Скан 46 182 файла репозитория и `node_modules`: разницы нет.
- 28 mutant-ов, все красные. Время растёт линейно, обычный текст и код без потери.
- Не запускались e2e, окно приложения, настоящие Claude Code и Codex, Windows, gate fast.

## Проверить себя

### 1. Почему закрывающий знак ищется после слова, а не с начала значения?
Ответ: кавычка или звёздочка может стоять в середине пароля. Поиск с начала обрезал бы его, и остаток был бы виден.
Строки: `src/shared/masking/pairs.ts:357-360`

### 2. Почему собственное число записи worfy остаётся числом, а число в списке проверяется?
Ответ: у одиночного числа записи нет имени, и проверка его пропускает: schema ждёт число. Пустое имя получают только числа внутри списка.
Строки: `src/main/agent/session/masking.ts:403-412`
