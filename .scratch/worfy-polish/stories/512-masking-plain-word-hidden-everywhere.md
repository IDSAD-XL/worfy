# Code story — worfy-polish 512: Masking: обычное слово, принятое за секрет, прячется во всей беседе

Kind: pr · Epic: worfy-polish · Ticket: 512 · PR: - · Language: ru

## 1. Что было не так

Агент прочитал строку `export type IntegrationSecretPart = 'access' | 'refresh' | 'client'`. В имени типа есть `Secret`, и Masking записал
слово `access` в таблицу Session как секрет. Значение типа SECRET искалось во всех следующих текстах, поэтому «Full access» стало
«Full ‹SECRET_16›». Таблица не отличала такую находку от слова, которое человек скрыл сам, и не искать её было нельзя.

- Требование: [Что происходит и что делаем](../issues/512-masking-plain-word-hidden-everywhere.md#что-происходит-и-что-делаем)

## 2. Слово, которым называют секрет, не значение

Code: `src/shared/masking/detectors.ts:172-176` · key lines: 175

```ts
export function plausibleSecret(value: string, quoted = false, cut = false): boolean {
  // `process.env.JWT_SECRET!`: the non-null assertion of TypeScript is no part of a value.
  const bare = value.replace(/!+$/, '')
  return value.length >= 4 && isLiteral(value) && !looksLikeCode(value, quoted) && !isWordOfCode(bare) && (cut || !isNameOfSecret(quoted ? value : withoutClosingMarks(value)))
}
```

- Что делает: значение из списка `isNameOfSecret` (`access`, `token`, `password`, `invalid`, русские слова) больше не секрет. Значение без кавычек судится без закрывающих знаков. `cut` говорит, что за словом может стоять остаток пароля.
- Почему здесь: ticket называет этот файл и требует один список для всех detector-ов. Через эту функцию идут присваивания, пары, объявления и JSON; URL, curl, mysql и колонки dump-а спрашивают тот же список сами.
- Без него: `GH_TOKEN=invalid` и `redis://:password@host` дают placeholder. Без `cut` открылось бы начало пароля `DB_PASSWORD=test,Kq9`.
- Требование: [Что происходит и что делаем](../issues/512-masking-plain-word-hidden-everywhere.md#что-происходит-и-что-делаем)
- Риски и пробелы test-ов: настоящий пароль `password` виден. Это цена, она названа на странице Masking.

## 3. Тип из строк

Code: `src/shared/masking/detectors.ts:208-215` · key lines: 209

```ts
function isInUnion(text: string, end: number, value: string): boolean {
  if (!/^[\p{L}\p{M}_-]+$/u.test(value) || !matchesAt(text, NEXT_OF_UNION, end)) return false
  // The row may be the line of the value or the next one, where the `|` stands.
  if (matchesAt(text, ROW_END, NEXT_OF_UNION.lastIndex)) return false
  // 500 characters are more than the pattern takes, so where they begin is no start of a line for it.
  const start = end - value.length
  return !ROW_BEFORE.test(text.slice(Math.max(0, start - 500), start))
}
```

- Что делает: узнаёт член типа. В значении только буквы, `_` и `-`, за ним `|` и ещё одна строка, в том числе на следующей строке файла. Строка таблицы Markdown, которая начинается или кончается на `|`, типом не считается; смотрится и строка со следующим членом.
- Почему здесь: ticket называет эту форму, пример из кода самого worfy.
- Без него: `type WebhookSecretKind = 'signing' | 'legacy'` прячет `signing`: этого слова в списке нет.
- Требование: [Что происходит и что делаем](../issues/512-masking-plain-word-hidden-everywhere.md#что-происходит-и-что-делаем)
- Риски и пробелы test-ов: пароль из одних букв, за которым стоит `| 'другая строка'`, виден. С цифрой или знаком (`'Tr0u.Kq9' | tee`) скрыт, на это есть test.

## 4. Что считается простым словом

Code: `src/shared/masking/words.ts:47-49` · key lines: 48

```ts
export function isPlainWord(value: string): boolean {
  return (value.length < MIN_LETTERS && LETTERS_ONLY.test(value) && !MIXED_CASE.test(value)) || isNameOfSecret(value) || isNameInCode(value)
}
```

- Что делает: одни буквы, меньше 16, без заглавной в середине. Сюда же входят слова из списка и имена в коде, целиком составленные из них (`client_secret`).
- Почему здесь: первую часть ticket задаёт дословно. Имена в коде добавлены при работе: скан репозитория нашёл `const secret = 'client_secret'`, и это имя пропадало бы так же, как `access`.
- Без него: слово из примера прячется во всей беседе.
- Требование: [Что происходит и что делаем](../issues/512-masking-plain-word-hidden-everywhere.md#что-происходит-и-что-делаем)
- Риски и пробелы test-ов: слово с дефисом (`red-kestrel`) ищется, как раньше: ticket оставляет всё остальное прежним.

## 5. Имя секрета в коде

Code: `src/shared/masking/words.ts:37-41` · key lines: 40

```ts
function isNameInCode(value: string): boolean {
  if (value.length > 64) return false
  const words = value.split(/[-_]|(?<=\p{Ll})(?=\p{Lu})/u)
  return words.length > 1 && words.every(isNameOfSecret)
}
```

- Что делает: `client_secret`, `accessToken` и `access-token` считает словом, а не паролем. Все части имени должны быть в списке.
- Почему здесь: review показало, что одной последней части мало: `my_staging_db_password` похож на имя и бывает паролем.
- Без него: `const secret = 'client_secret'` прячет имя поля во всей беседе.
- Требование: [Что происходит и что делаем](../issues/512-masking-plain-word-hidden-everywhere.md#что-происходит-и-что-делаем)
- Риски и пробелы test-ов: `GH_ENTERPRISE_TOKEN`, принятое за секрет, прячется везде, как раньше: отличить его от `HUNTER_KEY` нечем.

## 6. Где слово ищется

Code: `src/main/agent/session/masking.ts:517-528` · key lines: 520, 518

```ts
function reach(type: ValueType | undefined, spelling: string, byHand: boolean): 'nowhere' | 'whole word' | 'anywhere' {
  if (type !== undefined && !byHand && VALUE_TYPES[type] === 'secrets') {
    const bare = withoutClosingMarks(spelling)
    if (type === MANUAL_TYPE ? isPlainWord(bare) : isNameOfSecret(bare)) return 'nowhere'
    if (type !== MANUAL_TYPE) {
      const readsAsWord = bare.length < MIN_LETTERS && LETTERS.test(bare) && !MIXED_CASE.test(bare)
      if (bare.length < MIN_SECRET || readsAsWord) return 'nowhere'
      return bare.length < MIN_ANYWHERE ? 'whole word' : 'anywhere'
    }
  }
  return spelling.length < MIN_ANYWHERE ? 'whole word' : 'anywhere'
}
```

- Что делает: простое слово, найденное как SECRET, в поздних текстах не ищется, а скрытое рукой ищется всегда. Пароли, token-ы и ключи идут по прежним правилам, кроме слов из списка.
- Почему здесь: ticket называет этот файл как место, где известные значения ищутся в новом тексте.
- Без него: `API_KEY='meadow'` прячет слово `meadow` в каждом ответе.
- Требование: [Что происходит и что делаем](../issues/512-masking-plain-word-hidden-everywhere.md#что-происходит-и-что-делаем)
- Риски и пробелы test-ов: простой пароль, повторённый без имени рядом, на Linked machine виден. Цена названа в ticket-е.

## 7. Пароль из простого слова и остатка

Code: `src/main/agent/session/masking.ts:754-761` · key lines: 758

```ts
  private withHeads(followed: ReadonlySet<string>, rest: string, placeholder: string): KnownValue[] {
    return [...followed].flatMap((each) => {
      const value = this.table.valueOf(each)
      if (value === undefined || reachOf(this.table, each, value) !== 'nowhere') return []
      const spelling = value + rest
      return [{ spelling, placeholder, others: null, asItIs: true, whole: spelling.length < MIN_ANYWHERE, head: { length: value.length, placeholder: this.table.first(each) } }]
    })
  }
```

- Что делает: `DB_PASSWORD=sunshine;Kq9` лежит в таблице двумя значениями. Раз `sunshine` само больше не ищется, оба ищутся ещё и вместе.
- Почему здесь: причина записана в комментарии к функции; ticket этот случай не называет, но требует, чтобы пароль со знаком искался, как раньше.
- Без него: в следующем тексте `login with sunshine;Kq9` начало пароля открыто.
- Требование: [Что происходит и что делаем](../issues/512-masking-plain-word-hidden-everywhere.md#что-происходит-и-что-делаем)
- Риски и пробелы test-ов: каждый такой пароль ищется лишний раз; 300 штук в одной таблице замедляют историю на 26 %, 20 штук времени не меняют.

## 8. Таблица помнит, что скрыл человек

Code: `src/shared/masking/placeholders.ts:152-157` · key lines: 155, 156

```ts
  noteByHand(placeholder: string): void {
    const type = this.values.has(placeholder) ? parsePlaceholder(placeholder)?.type : undefined
    if (type === undefined || VALUE_TYPES[type] !== 'secrets') return
    this.byHand.add(placeholder)
    this.seek(placeholder)
  }
```

- Что делает: отмечает placeholder как скрытый рукой. Его зовут «Mask», «Always mask» и own word, который уже был секретом.
- Почему здесь: ticket требует, чтобы таблица помнила выбор человека.
- Без него: `sunshine`, скрытое через «Mask», появится в следующем же тексте.
- Требование: [Что происходит и что делаем](../issues/512-masking-plain-word-hidden-everywhere.md#что-происходит-и-что-делаем)
- Риски и пробелы test-ов: `seek` нужен прежнему worfy после отката: поле `byHand` он не знает, а `sought` знает.

## 9. Прежняя таблица

Code: `src/shared/masking/placeholders.ts:31-38` · key lines: 32, 36

```ts
function hiddenByHand({ values, sought = [], byHand }: PlaceholderTableSnapshot): readonly string[] {
  if (byHand !== undefined) return byHand
  return Object.entries(values).flatMap(([placeholder, value]) => {
    if (parsePlaceholder(placeholder)?.type !== 'SECRET' && !sought.includes(placeholder)) return []
    const word = withoutClosingMarks(value)
    return isPlainWord(word) && !isNameOfSecret(word) ? [placeholder] : []
  })
}
```

- Что делает: таблица без поля `byHand` записана прежним worfy. В ней каждое простое слово, которое искалось, считается скрытым рукой, кроме слов из списка.
- Почему здесь: ticket решает это прямо: `access` не ищется сразу после обновления, остальное узнать нельзя.
- Без него: либо `access` остаётся скрытым в уже начатых беседах, либо открывается всё, что человек скрыл сам.
- Требование: [Что происходит и что делаем](../issues/512-masking-plain-word-hidden-everywhere.md#что-происходит-и-что-делаем)
- Риски и пробелы test-ов: слово, которое нашёл detector (`meadow`), в прежней таблице прячется дальше. Test читает файл, записанный кодом до этого ticket-а.

## 10. Что сознательно не меняли

- Правила Terminal AI (`src/shared/terminal-ai/redact.ts`): они прячут только на месте и дальше не ищут.
- Вид placeholder-а и кнопки: ticket их исключает.

## 11. Как проверено

- С кодом до ticket-а красных test-ов 68, с исправлением все зелёные. Изменённые test-файлы с `--repeats 9`: exit 0.
- 47 test-файлов Masking, Jira и того, что его вызывает, `pnpm typecheck`, eslint, `check-feature-docs`, `check-personal`: exit 0.
- Скан `src`, `harness`, `docs`: находок из одних букв было 60, стало 12.
- 48 mutant-ов, все красные; для выживших сначала дописаны test-ы. Время на 1 MB не хуже больше чем на 7 %.
- Не запускались e2e, окно приложения, настоящие Claude Code и Codex, Windows, gate fast.

## Проверить себя

### 1. Почему нельзя было просто перестать искать все простые слова?
Ответ: среди них есть те, что скрыл сам человек, и они должны прятаться везде. Поэтому таблица сначала научилась их отличать.
Строки: `src/shared/masking/placeholders.ts:152-157`

### 2. Почему в прежней таблице `sunshine` прячется дальше, а `access` нет?
Ответ: прежняя таблица не говорит, кто скрыл слово, и открыть скрытое рукой хуже. Словом `access` называют сами секреты, поэтому оно почти наверняка ложная находка.
Строки: `src/shared/masking/placeholders.ts:31-38`

### 3. Почему `password: 'Tr0u.Kq9' | tee` остаётся скрытым, хотя за значением стоит `|`?
Ответ: за `|` нет другой строки, а в самом значении есть цифра и точка. Член типа состоит только из букв, `_` и `-`.
Строки: `src/shared/masking/detectors.ts:208-215`
