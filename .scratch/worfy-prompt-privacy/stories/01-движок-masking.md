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

Code: `src/shared/masking/detectors.ts:344-359` · key lines: 347, 349, 351, 354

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
  на fixture-ах и через тип находки в test-е каждого формата ключа.

## 4. Присваивание секрету — но не код

Code: `src/shared/masking/detectors.ts:182-211` · key lines: 188, 194, 198, 199, 202, 208

```ts
function findAssignments(text: string): Found[] {
  const found: Found[] = []
  const pattern = new RegExp(ASSIGNMENT.source, ASSIGNMENT.flags)
  for (let match = pattern.exec(text); match; match = pattern.exec(text)) {
    const indices = match.indices
    // A rejected match searches on after its separator: its value may itself be the name of the next assignment.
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
    if (bare === undefined && !environment && /\s/.test(value)) continue // a caption or a sentence of code, not a secret
    if (bare !== undefined && !environment && /^[A-Za-z_]+$/.test(value.replace(/!+$/, ''))) continue // a type or a variable of code
    if (/^pwd$/i.test(name) && /^(?:[/~.]|[A-Za-z]:\\)/.test(value)) continue // the working folder of a shell
    let end = span[1]
    if (bare !== undefined && bare.length === BARE_LIMIT) {
      BARE_REST.lastIndex = end
      end += BARE_REST.exec(text)?.[0].length ?? 0
    }
    found.push({ start: span[0], end, type })
    // A masked value is not read again for names: each character is read once.
    pattern.lastIndex = end
  }
  return found
}
```

- Что делает: значение после имени-секрета (`DB_PASSWORD="…"`, `password: …`, `aws_secret_access_key = …`) —
  находка. Строка окружения (`NAME=value`) верит имени, в том числе паролю в кавычках с пробелами. В коде
  отсеиваются тип (`password: string`), переменная (`token = await …`, `someVar!`), подпись в кавычках с пробелами и
  значение, равное имени. Голое значение длиннее 256 символов дочитывается до конца, чтобы не скрыть только начало.
- Почему здесь: Ticket берёт у `redactSecrets` семейства детекторов, а планка Q4 требует ничего не скрывать в коде и
  diff. Где проходит граница между секретом и кодом, Ticket не записал — решено по ходу (раздел «Итог» Ticket-а).
  Пароль окружения с пробелами и `!` TypeScript — замечания review, раунд 1.
- Без него: на `code.txt` скрылись бы `string`, `await` и `process.env.JWT_SECRET!`, и contract test «hides nothing in
  code.txt» краснеет — проверено мутантами.
- Требование: [Готово, когда](../issues/01-движок-masking.md#готово-когда)
- Риски и пробелы test-ов: пароль из одних букв в YAML (`password: hunter`) не скрывается; строка INI с пробелами
  вокруг `=` тоже, если значение — одни буквы. Значение в кавычках длиннее 512 символов этим детектором не находится.

## 5. Линейное время на длинной строке

Code: `src/shared/masking/detectors.ts:270-271` · key lines: 271

```ts
  // `scheme://user:password@`. The scheme starts a word and is short, so the search is linear on a long line of letters.
  byPattern('PASSWORD', /(?<![A-Za-z0-9+.-])[A-Za-z][A-Za-z0-9+.-]{0,31}:\/\/[^\s/:@'"]{1,256}:([^\s/@'"]{1,256})@/dg, 1, isLiteral),
```

- Что делает: схема URL начинается только на границе слова и длится не больше 32 символов. Прежний шаблон пробовал
  каждую позицию строки и бежал до её конца: 200 000 букв — секунды. Так же ограничены присваивание (имя 128,
  значение в кавычках 512, голое 256), email (пределы RFC 5321) и метки хоста (63).
- Почему здесь: замечание review, раунд 1 (строка в 1 МБ шла бы минуты); вставка длинного лога в поле ввода —
  обычный путь (Ticket 06).
- Без него: вставка однострочного base64 или минифицированного JS повесила бы renderer.
- Требование: [Что строить](../issues/01-движок-masking.md#что-строить)
- Риски и пробелы test-ов: test меряет время на пяти видах строк в 200 000 символов с щедрым пределом
  (`ms(500)` на вызов); другой вид строки с квадратичным поведением он не поймает.

## 6. Карта: сеть, Luhn

Code: `src/shared/masking/detectors.ts:100-104` · key lines: 103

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

## 7. Один placeholder на значение в Session

Code: `src/shared/masking/placeholders.ts:35-54` · key lines: 41, 43, 49

```ts
  /**
   * The placeholder of `value`: the one it already has in this Session — whichever detector found it first, so
   * `TOKEN=x` and `--token x` share it — or the next number of its type. A number whose placeholder stands in
   * `inUse` (the text being masked) is skipped: that text is not a value of this table.
   */
  placeholderFor(type: ValueType, value: string, inUse: ReadonlySet<string> = new Set()): string {
    const key = `${VALUE_TYPES[type]}:${normalized(type, value)}`
    const known = this.byValue.get(key)
    if (known !== undefined) return known
    let number = this.counts.get(type) ?? 0
    let placeholder: string
    do {
      number += 1
      placeholder = `${OPEN}${type}_${number}${CLOSE}`
    } while (inUse.has(placeholder))
    this.counts.set(type, number)
    this.byValue.set(key, placeholder)
    this.values.set(placeholder, value)
    return placeholder
  }
```

- Что делает: известное значение получает прежний placeholder — ключ таблицы по категории и нормализованному
  значению, не по типу находки. Новое — следующий номер своего типа, кроме номеров, которые уже стоят в тексте.
- Почему здесь: решение владельца Q5 — один placeholder на значение в Session; таблица в памяти, на диск её кладёт
  Ticket 04. Ключ по категории и пропуск номеров из текста — замечания review, раунд 1.
- Без него: `VERCEL_TOKEN=x` и `--token x` дали бы `‹TOKEN_1›` и `‹SECRET_1›`; а `‹API_KEY_1›`, вставленный из старой
  Session, совпал бы с новым ключом, и `valueOf` вернул бы чужое значение.
- Требование: [Что строить](../issues/01-движок-masking.md#что-строить)
- Риски и пробелы test-ов: таблица растёт без предела, пока жива Session; сброс — забота Ticket-а 04. Номер,
  пропущенный ради текста одного сообщения, в следующем сообщении не возвращается.

## 8. Как проверено

- `node scripts/vitest-electron.mjs test/contract/masking-engine.test.ts test/unit/masking-engine.test.ts` до кода —
  exit 1 (модуля нет); после — exit 0. Раунд 1 review: новые test-ы до правок — exit 1, 12 красных (в том числе время
  на строке букв 8,8 с); после — exit 0. С `test/unit/terminal-ai-redact.test.ts` — 166 test-ов, exit 0.
- `pnpm typecheck` — exit 0; `pnpm lint` (с `check-personal`, `check-cyrillic`) — exit 0.
- Мутанты, все красные. Первый раунд: без Luhn, без контрольной суммы IBAN, placeholder-ы не заняты заранее, без
  повторного placeholder-а, переменная кода считается секретом, Detect only маскирует, Identifiers на уровне Secrets,
  сломанный формат Twilio. Раунд 1 review: ключ таблицы по типу, номера из текста не пропускаются, подпись и в строке
  окружения, `--password` без кавычек, без `!`-снятия, без `BLOCK`, схема URL без границы, голое значение без предела,
  без дочитывания длинного значения, без `sk-`, сломанный PyPI, без нормализации карты и IBAN, любое `*_KEY` — секрет,
  без обрезки IBAN, `-p` после `-name mysql`, сломанный `xapp-`.

## Проверить себя

1. Почему повторная проверка уже замаскированного текста ничего не меняет, даже если в своём списке слов стоит
   `PASSWORD_1`?
   - Ответ: куски `‹TYPE_N›` заранее лежат в `taken`, и любая находка, которая их задевает, отбрасывается.
   - Строки: `src/shared/masking/detectors.ts:351-354`
2. Почему `DB_PASSWORD="correct horse battery staple"` скрывается целиком, а `passwordHint: 'At least 12 characters'` —
   нет?
   - Ответ: значение в кавычках с пробелами считается подписью только вне строки окружения; строка окружения — верхний
     регистр и `=` без пробелов.
   - Строки: `src/shared/masking/detectors.ts:194-198`
3. Почему новый ключ в тексте, где уже стоит чужой `‹API_KEY_1›`, получает `‹API_KEY_2›`, а не `‹API_KEY_1›`?
   - Ответ: номер, чей placeholder есть во входном тексте (`inUse`), пропускается.
   - Строки: `src/shared/masking/placeholders.ts:46-49`
