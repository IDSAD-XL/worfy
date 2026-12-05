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

Code: `src/shared/masking/detectors.ts:439-457` · key lines: 441, 444, 448, 449, 452

```ts
export function findValues(text: string, categories: ReadonlySet<MaskingCategory>, ownWords: readonly string[]): Found[] {
  const detectors: readonly Detector[] = [...DETECTORS, { type: 'WORD', find: (all) => findWords(all, ownWords) }]
  const candidates = detectors.flatMap((detector, rank) =>
    categories.has(VALUE_TYPES[detector.type]) ? detector.find(text).map((found) => ({ ...found, rank })) : [],
  )
  candidates.sort((a, b) => a.rank - b.rank || b.end - b.start - (a.end - a.start) || a.start - b.start)

  // One flag per character of the text: taken by a placeholder or a kept find. A list of spans would be compared with
  // every kept find, quadratic on a text of thousands of finds.
  const taken = new Uint8Array(text.length)
  for (const match of text.matchAll(PLACEHOLDER)) taken.fill(1, match.index, match.index + match[0].length)
  const found: Found[] = []
  for (const { start, end, type } of candidates) {
    if (taken.subarray(start, end).includes(1)) continue
    taken.fill(1, start, end)
    found.push({ start, end, type })
  }
  return found.sort((a, b) => a.start - b.start)
}
```

- Что делает: запускает только детекторы включённых категорий. Из пересекающихся находок оставляет ту, чей детектор
  раньше в списке, потом более длинную. Куски `‹TYPE_N›` заняты заранее, поэтому placeholder второй раз не
  маскируется, даже если его слово есть в своём списке. Занятость — один флаг на символ текста, а не список отрезков:
  проверка находки стоит её длину, а не число прежних находок.
- Почему здесь: правило «значение уже в виде placeholder-а не маскируется» — из spec («Движок Masking»); порядок
  приоритета — как в прототипе. Флаги на символ — замечание review, раунд 2 (время должно быть линейным).
- Без него: `GH_TOKEN=ghp_…` дал бы две находки на одно место, а повторная проверка в `Session.send` (Ticket 03)
  заменила бы placeholder новым. Со списком отрезков текст из 200 000 находок шёл 9,4 с — проверено мутантом.
- Требование: [Что строить](../issues/01-движок-masking.md#что-строить)
- Риски и пробелы test-ов: порядок детекторов внутри одной категории test-ом напрямую не проверен — только через итог
  на fixture-ах и через тип находки в test-е каждого формата ключа.

## 4. Присваивание секрету — но не код

Code: `src/shared/masking/detectors.ts:203-234` · key lines: 209, 215, 219, 220, 222, 231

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
    const end =
      bare !== undefined
        ? bare.length < BARE_LIMIT
          ? span[1]
          : readOn(text, span[1], BARE_REST)
        : quotedEnd(text, doubleQuoted !== undefined ? '"' : "'", span[0], span[1])
    if (end === null) continue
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
  значение, равное имени. Значение длиннее предела шаблона дочитывается до конца (шаг 5).
- Почему здесь: Ticket берёт у `redactSecrets` семейства детекторов, а планка Q4 требует ничего не скрывать в коде и
  diff. Где проходит граница между секретом и кодом, Ticket не записал — решено по ходу (раздел «Итог» Ticket-а).
  Пароль окружения с пробелами и `!` TypeScript — замечания review, раунд 1.
- Без него: на `code.txt` скрылись бы `string`, `await` и `process.env.JWT_SECRET!`, и contract test «hides nothing in
  code.txt» краснеет — проверено мутантами.
- Требование: [Готово, когда](../issues/01-движок-masking.md#готово-когда)
- Риски и пробелы test-ов: пароль из одних букв в YAML (`password: hunter`) не скрывается; строка INI с пробелами
  вокруг `=` тоже, если значение — одни буквы.

## 5. Длинное значение в кавычках — до закрывающей кавычки

Code: `src/shared/masking/detectors.ts:180-187` · key lines: 185, 186

```ts
/**
 * The end of a quoted value its pattern read from `start` to `end`, at most QUOTED_LIMIT characters: read on to
 * the closing quote when the bound cut the value; null when no closing quote ends it on its line.
 */
function quotedEnd(text: string, quote: '"' | "'", start: number, end: number): number | null {
  const last = end - start < QUOTED_LIMIT ? end : readOn(text, end, quote === '"' ? DOUBLE_QUOTED_REST : SINGLE_QUOTED_REST)
  return text[last] === quote ? last : null
}
```

- Что делает: шаблоны присваивания и опций (`--token "…"`, `--password '…'`) читают значение в кавычках не дальше
  512 символов. Если предел обрезал значение, оно дочитывается одним проходом до закрывающей кавычки; без кавычки на
  той же строке находки нет.
- Почему здесь: замечание review, раунд 2 — session token AWS в JSON длиной около 800 символов не скрывался вовсе:
  шаблон с пределом не находил закрывающую кавычку.
- Без него: длинный token в JSON, в строке окружения и после `--token` уходил модели целиком; пять test-ов «masks an
  800-character quoted token … whole» краснеют — проверено мутантами.
- Требование: [Готово, когда](../issues/01-движок-masking.md#готово-когда)
- Риски и пробелы test-ов: значение в кавычках, разорванное переводом строки, не находится.

## 6. Линейное время на длинной строке

Code: `src/shared/masking/detectors.ts:250-266` · key lines: 255, 257, 258, 263

```ts
function findUserPasswords(text: string): Found[] {
  const found: Found[] = []
  const command = new RegExp(USER_COMMAND.source, 'g')
  const argument = new RegExp(USER_ARGUMENT.source, 'dy')
  for (let match = command.exec(text); match; match = command.exec(text)) {
    let end = command.lastIndex
    argument.lastIndex = end
    for (let part = argument.exec(text); part; part = argument.exec(text)) {
      end = argument.lastIndex
      const span = part.indices?.[4]
      if (span && isLiteral(text.slice(span[0], span[1]))) found.push({ start: span[0], end: span[1], type: 'PASSWORD' })
    }
    // A `curl` among the arguments read is no command of its own.
    command.lastIndex = end
  }
  return found
}
```

- Что делает: команда curl, wget или httpie читается по аргументам один раз; `-u user:password` находится на каждой
  опции команды, а аргумент в кавычках (`-H "x -u a:b"`) — не опция. Следующий поиск команды начинается после её
  конца. Так же один раз читается команда mysql. Остальные шаблоны ограничены по длине или привязаны к началу слова:
  схема URL — до 32 символов, имя присваивания — до 128, значение в кавычках — до 512, голое — до 256, email — по
  пределам RFC 5321, метка хоста — до 63, placeholder — тип до 41 символа и номер до 9 цифр.
- Почему здесь: замечания review, раунды 1 и 2 (строка в 1 МБ шла бы минуты); вставка длинного лога в поле ввода —
  обычный путь (Ticket 06).
- Без него: строка из повторённого `curl ` на шести настройках шла 77 с, `mysql ` — 2,6 с; вставка однострочного base64 или
  минифицированного JS повесила бы renderer.
- Требование: [Что строить](../issues/01-движок-masking.md#что-строить)
- Риски и пробелы test-ов: test меряет время на 32 видах строк в 200 000 символов и на тексте из 200 000 находок, с
  щедрым пределом (`ms(500)` на вызов). Вид строки с квадратичным поведением, которого нет в списке, он не поймает.

## 7. Карта: сеть, Luhn

Code: `src/shared/masking/detectors.ts:99-103` · key lines: 102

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

## 8. Один placeholder на значение в Session

Code: `src/shared/masking/placeholders.ts:37-65` · key lines: 42, 43, 52, 53, 60

```ts
  /**
   * Remembers the placeholders of a text of this Session that are not this table's: no value of the Session gets
   * their number later, or one placeholder would mean two things to the model.
   */
  noteForeign(text: string): void {
    for (const [placeholder] of text.matchAll(PLACEHOLDER)) {
      if (!this.values.has(placeholder)) this.foreign.add(placeholder)
    }
  }

  /**
   * The placeholder of `value`: the one it already has in this Session — whichever detector found it first, so
   * `TOKEN=x` and `--token x` share it — or the next number of its type that no foreign placeholder took.
   */
  placeholderFor(type: ValueType, value: string): string {
    const key = `${VALUE_TYPES[type]}:${normalized(type, value)}`
    const known = this.byValue.get(key)
    if (known !== undefined) return known
    let number = this.counts.get(type) ?? 0
    let placeholder: string
    do {
      number += 1
      placeholder = `${OPEN}${type}_${number}${CLOSE}`
    } while (this.foreign.has(placeholder))
    this.counts.set(type, number)
    this.byValue.set(key, placeholder)
    this.values.set(placeholder, value)
    return placeholder
  }
```

- Что делает: известное значение получает прежний placeholder — ключ таблицы по категории и нормализованному
  значению, не по типу находки. Новое — следующий номер своего типа, кроме номеров чужих placeholder-ов: таблица
  запоминает каждый чужой placeholder, который стоял в любом сообщении этой Session, в Mask и в Detect only.
- Почему здесь: решение владельца Q5 — один placeholder на значение в Session; таблица в памяти, на диск её кладёт
  Ticket 04. Ключ по категории и пропуск номеров из текста — замечания review, раунд 1; память о чужих placeholder-ах
  прежних сообщений — раунд 2.
- Без него: `VERCEL_TOKEN=x` и `--token x` дали бы `‹TOKEN_1›` и `‹SECRET_1›`; а `‹API_KEY_2›` из прошлого сообщения
  совпал бы с новым ключом этого, и для модели один placeholder значил бы два значения.
- Требование: [Что строить](../issues/01-движок-masking.md#что-строить)
- Риски и пробелы test-ов: таблица растёт без предела, пока жива Session; сброс — забота Ticket-а 04.

## 9. Как проверено

- `node scripts/vitest-electron.mjs test/contract/masking-engine.test.ts test/unit/masking-engine.test.ts` до кода —
  exit 1 (модуля нет); после — exit 0. Раунд 1 review: новые test-ы до правок — exit 1, 12 красных (в том числе время
  на строке букв 8,8 с); после — exit 0. Раунд 2: новые test-ы до правок — exit 1, 10 красных (mysql после kubectl и
  sudo, чужой placeholder через два сообщения, пять token-ов в 800 символов, время на `curl `, `curl -u a `,
  `mysql `); после — exit 0. С `test/unit/terminal-ai-redact.test.ts` — 202 test-а, exit 0.
- `pnpm typecheck` — exit 0; `pnpm lint` (с `check-personal`, `check-cyrillic`, `evidence-check`) — exit 0.
- Мутанты, все красные. Первый раунд: без Luhn, без контрольной суммы IBAN, placeholder-ы не заняты заранее, без
  повторного placeholder-а, переменная кода считается секретом, Detect only маскирует, Identifiers на уровне Secrets,
  сломанный формат Twilio. Раунд 1 review: ключ таблицы по типу, номера из текста не пропускаются, подпись и в строке
  окружения, `--password` без кавычек, без `!`-снятия, без `BLOCK`, схема URL без границы, голое значение без предела,
  без дочитывания длинного значения, без `sk-`, сломанный PyPI, без нормализации карты и IBAN, любое `*_KEY` — секрет,
  без обрезки IBAN, `-p` после `-name mysql`, сломанный `xapp-`. Раунд 2 review: значение в кавычках не дочитывается
  (5 красных), значение опции не дочитывается (2), исключение mysql после любой опции (1), Detect only не запоминает
  чужие placeholder-ы (1), таблица помнит только текущее сообщение (1), поиск curl с каждого слова `curl` (2, 77 с),
  поиск mysql с каждого слова `mysql` (2), пересечения по списку отрезков (1, 9,4 с).

## Проверить себя

1. Почему повторная проверка уже замаскированного текста ничего не меняет, даже если в своём списке слов стоит
   `PASSWORD_1`?
   - Ответ: куски `‹TYPE_N›` заранее помечены в `taken`, и любая находка, которая задевает помеченный символ,
     отбрасывается.
   - Строки: `src/shared/masking/detectors.ts:448-452`
2. Почему token в 800 символов в JSON скрывается целиком, хотя шаблон читает в кавычках не больше 512?
   - Ответ: `quotedEnd` видит, что предел обрезал значение, и дочитывает его до закрывающей кавычки.
   - Строки: `src/shared/masking/detectors.ts:184-186`
3. Почему новый ключ получает `‹API_KEY_3›`, если в прошлом сообщении Session стоял чужой `‹API_KEY_2›`?
   - Ответ: таблица запомнила `‹API_KEY_2›` в `foreign` при прошлом сообщении, и цикл номера его пропускает.
   - Строки: `src/shared/masking/placeholders.ts:41-60`

## 10. Что нашёл review и что осталось

> VERIFIED
>
> Narrow round 3 of worfy-prompt-privacy 01 (the Masking engine), head 5356ba964, two lenses (correctness, tests), delta a007c7b11..5356ba964. Inputs below are made-up values.
>
> - All six round-2 highs closed: a 799-character quoted token is masked as JSON, an env assignment, `--token "…"` and `--password '…'`; the mysql password after options of another command (`kubectl exec … -- mysql -p…`, `sudo -E mysql … -p…`) is masked, `find . -name mysql` is untouched; a foreign placeholder of an earlier message keeps its number for the whole Session in Mask and Detect only; `curl ` and `mysql ` on a 200K line take 12 and 7 ms (round 2: 2900 and 2316 ms); 32 input shapes at 40K/80K/200K grow linearly (max 63 ms).
> - Tests: 7 of 8 mutants red (long quoted value, Detect only memory, mysql exception, quoted curl arguments, quadratic curl, quadratic overlap check, quadratic mysql).
> - Low (not blocking): detectors.ts:186/295 — a quoted value without a closing quote passes unmasked (`API_TOKEN="…`, `--password "…`); for `--password` that is a regression since round 2; keys of known formats are still masked inside it; no test pins the rule either way. detectors.ts:186 — an escaped quote in JSON ends the value early (since round 1). The quadratic-mysql mutant failed only 18 % over the 1500 ms limit: a faster machine or a timeout scale ≥4 could pass it; a longer mysql input or a 100K/200K ratio would hold.
> - Ran (reviewers): the three Masking test files + terminal-ai-redact: exit 0, 202 passed; pnpm typecheck exit 0; check-personal exit 0.
>
> Review depth: medium — ticket «Кто:» line
> Review tokens: 331306
