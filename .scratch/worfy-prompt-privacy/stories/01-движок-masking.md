# Code story — worfy-prompt-privacy 01: Движок Masking: категории, уровни, детекторы, placeholder-ы и планка Q4

Kind: pr · Epic: worfy-prompt-privacy · Ticket: 01 · PR: - · Language: ru

## 1. Что было не так

worfy отдавал агенту текст как есть: ключ или номер карты из вставленного лога уходил поставщику модели. Своя
redaction есть только у Terminal AI (`redactSecrets`). Этот Ticket — движок без DOM, который находит такие значения и
заменяет их placeholder-ами; подключают его Ticket-ы 03 и 06.

- Требование: [Что происходит](../issues/01-движок-masking.md#что-происходит)

## 2. Уровень — готовый набор категорий, категория включается поверх него

Code: `src/shared/masking/categories.ts:18-37` · key lines: 18, 21, 34, 35

```ts
const SECRETS: readonly MaskingCategory[] = ['secrets', 'finance', 'ownWords']
const SECRETS_CONTACTS: readonly MaskingCategory[] = [...SECRETS, 'contacts', 'network']

const LEVEL_CATEGORIES: Record<MaskingLevel, readonly MaskingCategory[]> = {
  off: [],
  secrets: SECRETS,
  secretsContacts: SECRETS_CONTACTS,
  allPersonal: [...SECRETS_CONTACTS, 'people'],
}

/** The categories a level turns on, with the overrides applied over it. */
export function enabledCategories(level: MaskingLevel, overrides: CategoryOverrides = {}): ReadonlySet<MaskingCategory> {
  const enabled = new Set(LEVEL_CATEGORIES[level])
  for (const category of CATEGORIES) {
    const override = overrides[category]
    if (override === true) enabled.add(category)
    if (override === false) enabled.delete(category)
  }
  return enabled
}
```

- Что делает: каждый уровень включает свой набор; `identifiers` нет ни в одном. Переопределение включает или
  выключает категорию поверх уровня.
- Почему здесь: наборы уровней и Identifiers, выключенные везде, — решение владельца Q4 и фрагмент прототипа в spec.
- Без него: git SHA и UUID в коде скрывались бы на уровне по умолчанию, и агент не нашёл бы коммит.
- Требование: [Что строить](../issues/01-движок-masking.md#что-строить)
- Риски и пробелы test-ов: test проверяет наборы всех четырёх уровней и SHA/UUID на каждом.

## 3. Пересечения находок и уже готовые placeholder-ы

Code: `src/shared/masking/detectors.ts:319-334` · key lines: 322, 324, 326, 329

```ts
export function findValues(text: string, categories: ReadonlySet<MaskingCategory>, ownWords: readonly string[]): Found[] {
  const detectors: readonly Detector[] = [...DETECTORS, { type: 'WORD', find: (all) => findWords(all, ownWords) }]
  const candidates = detectors.flatMap((detector, rank) =>
    categories.has(VALUE_TYPES[detector.type]) ? detector.find(text).map((found) => ({ ...found, rank })) : [],
  )
  candidates.sort((a, b) => a.rank - b.rank || b.end - b.start - (a.end - a.start) || a.start - b.start)

  const taken = [...text.matchAll(PLACEHOLDER)].map((match) => ({ start: match.index, end: match.index + match[0].length }))
  const found: Found[] = []
  for (const { start, end, type } of candidates) {
    if (taken.some((span) => start < span.end && span.start < end)) continue
    taken.push({ start, end })
    found.push({ start, end, type })
  }
  return found.sort((a, b) => a.start - b.start)
}
```

- Что делает: запускает только детекторы включённых категорий. Из пересекающихся находок оставляет ту, чей детектор
  раньше в списке, потом более длинную. Куски `‹TYPE_N›` заняты заранее, поэтому placeholder второй раз не
  маскируется, даже если его слово есть в своём списке.
- Почему здесь: правило «значение уже в виде placeholder-а не маскируется» — из spec («Движок Masking»); порядок
  приоритета — как в прототипе.
- Без него: `GH_TOKEN=ghp_…` дал бы две находки на одно место, а повторная проверка в `Session.send` (Ticket 03)
  заменила бы placeholder новым.
- Требование: [Что строить](../issues/01-движок-masking.md#что-строить)
- Риски и пробелы test-ов: порядок детекторов внутри одной категории test-ом напрямую не проверен — только через итог
  на fixture-ах.

## 4. Присваивание секрету — но не код

Code: `src/shared/masking/detectors.ts:174-196` · key lines: 186, 189, 190, 191

```ts
function findAssignments(text: string): Found[] {
  const found: Found[] = []
  const pattern = new RegExp(ASSIGNMENT.source, ASSIGNMENT.flags)
  for (let match = pattern.exec(text); match; match = pattern.exec(text)) {
    const indices = match.indices
    // The next search starts after the separator: a rejected value may itself be the name of the next assignment.
    pattern.lastIndex = indices?.[4]?.[1] ?? pattern.lastIndex
    const [, , name = '', before, separator, after, doubleQuoted, singleQuoted, bare] = match
    const group = doubleQuoted !== undefined ? 6 : singleQuoted !== undefined ? 7 : 8
    const span = indices?.[group]
    const value = doubleQuoted ?? singleQuoted ?? bare ?? ''
    // `NAME=value` as in an environment file or a shell line: upper case, no spaces around `=`.
    const environment = separator === '=' && before === '' && after === '' && name === name.toUpperCase()
    const type = secretType(name, environment)
    if (!type || !span || !plausibleSecret(value)) continue
    if (value.replace(/[_.-]/g, '').toLowerCase() === name.replace(/[_.-]/g, '').toLowerCase()) continue
    if (bare === undefined && /\s/.test(value)) continue // a label or a sentence, not a secret
    if (bare !== undefined && !environment && /^[A-Za-z_]+$/.test(value)) continue // a type or a variable of code
    if (/^pwd$/i.test(name) && /^(?:[/~.]|[A-Za-z]:\\)/.test(value)) continue // the working folder of a shell
    found.push({ start: span[0], end: span[1], type })
  }
  return found
}
```

- Что делает: значение после имени-секрета (`DB_PASSWORD="…"`, `password: …`, `aws_secret_access_key = …`) —
  находка. Строка окружения (`NAME=value`) верит имени; в коде отсеиваются тип (`password: string`), переменная
  (`token = await …`), подпись в кавычках с пробелами и значение, равное имени.
- Почему здесь: Ticket берёт у `redactSecrets` семейства детекторов, а планка Q4 требует ничего не скрывать в коде и
  diff. Где проходит граница между секретом и кодом, Ticket не записал — решено по ходу (раздел «Итог» Ticket-а).
- Без него: на `code.txt` скрылись бы `string` и `await`, и contract test «hides nothing in code.txt» краснеет —
  проверено мутантом.
- Требование: [Готово, когда](../issues/01-движок-masking.md#готово-когда)
- Риски и пробелы test-ов: пароль из одних букв в YAML (`password: hunter`) не скрывается; строка INI с пробелами
  вокруг `=` тоже, если значение — одни буквы.

## 5. Карта: сеть, Luhn

Code: `src/shared/masking/detectors.ts:97-101` · key lines: 100

```ts
/** A card number: 13 to 19 digits, the first of a card network (Visa, Mastercard, Amex, JCB, Discover, UnionPay, Mir), and a right Luhn sum. */
function isCard(value: string): boolean {
  const digits = value.replace(/\D/g, '')
  return digits.length >= 13 && digits.length <= 19 && /^(?:4|5[1-5]|2[2-7]|3[457]|6)/.test(digits) && !/^(\d)\1+$/.test(digits) && luhn(digits)
}
```

- Что делает: число — карта, только если начинается с цифр карточной сети и сходится сумма Luhn.
- Почему здесь: Luhn требует Ticket; первую цифру сети — решено по ходу: у каждого десятого длинного числа Luhn
  сходится случайно, а Finance включена уже на уровне Secrets.
- Без него: метка времени в миллисекундах в логе становилась бы `‹CARD_1›`.
- Требование: [Что строить](../issues/01-движок-masking.md#что-строить)
- Риски и пробелы test-ов: карты с другой первой цифрой (UATP на 1) не скрываются.

## 6. Один placeholder на значение в Session

Code: `src/shared/masking/placeholders.ts:35-46` · key lines: 37, 39, 40

```ts
  /** The placeholder of `value`: the one it already has in this Session, or the next number of its type. */
  placeholderFor(type: ValueType, value: string): string {
    const key = `${type}:${normalized(type, value)}`
    const known = this.byValue.get(key)
    if (known !== undefined) return known
    const number = (this.counts.get(type) ?? 0) + 1
    this.counts.set(type, number)
    const placeholder = `${OPEN}${type}_${number}${CLOSE}`
    this.byValue.set(key, placeholder)
    this.values.set(placeholder, value)
    return placeholder
  }
```

- Что делает: известное значение получает прежний placeholder, новое — следующий номер своего типа. Таблица — на
  объект `PlaceholderTable`, то есть на Session того, кто её создал.
- Почему здесь: решение владельца Q5 — один placeholder на значение в Session; таблица в памяти, на диск её кладёт
  Ticket 04.
- Без него: модель видела бы один ключ под разными именами и не могла бы о нём рассуждать.
- Требование: [Что строить](../issues/01-движок-masking.md#что-строить)
- Риски и пробелы test-ов: таблица растёт без предела, пока жива Session; сброс — забота Ticket-а 04.

## 7. Как проверено

- `node scripts/vitest-electron.mjs test/contract/masking-engine.test.ts test/unit/masking-engine.test.ts` до кода —
  exit 1 (модуля нет); после — exit 0, 27 test-ов. С `test/unit/terminal-ai-redact.test.ts` — 118 test-ов, exit 0.
- `pnpm typecheck` — exit 0; `pnpm lint` (с `check-personal`, `check-cyrillic`) — exit 0; `node scripts/check-personal.mjs`
  после `git add` новых файлов — 0 находок.
- Мутанты, все красные: без Luhn, без контрольной суммы IBAN, placeholder-ы не заняты заранее, без повторного
  placeholder-а, переменная кода считается секретом, Detect only маскирует, Identifiers на уровне Secrets, сломанный
  формат ключа Twilio.

## Проверить себя

1. Почему повторная проверка уже замаскированного текста ничего не меняет, даже если в своём списке слов стоит
   `PASSWORD_1`?
   - Ответ: куски `‹TYPE_N›` заранее лежат в `taken`, и любая находка, которая их задевает, отбрасывается.
   - Строки: `src/shared/masking/detectors.ts:326-329`
2. Почему `password: string` в TypeScript не скрывается, а `PASSWORD=hunter` в `.env` скрывается?
   - Ответ: голое значение из одних букв считается кодом, кроме строки окружения — верхний регистр, `=` без пробелов.
   - Строки: `src/shared/masking/detectors.ts:186-191`
3. Почему метка времени `1733040912342` не становится картой, хотя сумма Luhn у неё сходится?
   - Ответ: номер карты должен начинаться с цифр карточной сети, а с 1 не начинается ни одна.
   - Строки: `src/shared/masking/detectors.ts:100-100`
