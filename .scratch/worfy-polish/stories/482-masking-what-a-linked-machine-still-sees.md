# Code story — worfy-polish 482: Masking: что ещё видит Linked machine, и три частые записи пароля

Kind: pr · Epic: worfy-polish · Ticket: 482 · PR: - · Language: ru

## 1. Что было не так

Значение, найденное только при чтении истории для Linked machine, после `/clear` теряло свой placeholder. Номер карты,
записанный числом в поле инструмента, уходил открытым. Пароль в блоке YAML, после имени в Markdown и в YAML внутри
строки JSON тоже был виден.

- Требование: [Что происходит и что делаем](../issues/482-masking-what-a-linked-machine-still-sees.md#что-происходит-и-что-делаем)

## 2. Таблица переезжает с `/clear`

Code: `src/main/agent/session/masking.ts:1333-1337` · key lines: 1336

```ts
    if (table === null || empty(table)) {
      // A read for a Linked machine may fill the table under this id: after /clear it moves from here (worfy-polish ticket 482).
      this.pending = null
      this.savedAs = id
    } else this.saveOrHold(id, table)
```

- Что делает: запоминает id Session в store и тогда, когда своей таблицы ещё нет. При следующей смене id таблица читается из-под этого id и переносится.
- Почему здесь: ticket называет `moveTo` и случай с пустым `savedAs`.
- Без него: значение, которое положило в store чтение для Linked machine, остаётся под старым id, и `‹PASSWORD_1›` может встать за другое значение. Из-за этого же Subagent во время `/clear` уходил без части таблицы.
- Требование: [Что происходит и что делаем](../issues/482-masking-what-a-linked-machine-still-sees.md#что-происходит-и-что-делаем)
- Риски и пробелы test-ов: test-ы на обоих Vendor-ах и отдельный для Subagent-а. Новый id после смерти процесса — следующий шаг.

## 3. Новый id до первого хода

Code: `src/main/agent/session.ts:1634-1646` · key lines: 1639

```ts
  private newSessionId(): string {
    if (this.processes > 0) {
      const from = this.current
      this.current = randomUUID()
      // Before anyone hears of the new id: a read for a Linked machine would begin another table under it (worfy-polish ticket 482).
      this.masker?.rekey(this.current)
      this.onRenamed(from, this.current)
      // No Vendor session to resume: no conversation has begun.
      this.emit({ type: 'renamed', from, newConversation: false })
    }
    this.processes += 1
    return this.current
  }
```

- Что делает: когда процесс умер до первого хода, Session берёт новый id, и таблица сразу переезжает под него, до события `renamed`.
- Почему здесь: review показало: чтение для Linked machine между новым id и `init` заводит под ним вторую таблицу.
- Без него: `‹PASSWORD_1›` стоит за два значения, а второй пароль в следующих текстах виден.
- Требование: [Что происходит и что делаем](../issues/482-masking-what-a-linked-machine-still-sees.md#что-происходит-и-что-делаем)
- Риски и пробелы test-ов: test на обоих Vendor-ах читает в самом событии `renamed` и после `init`. Session без Node на Codex узнаёт первый id в `SessionMasker.started`, на это отдельный test.

## 4. Длинное целое число проверяется как текст

Code: `src/main/agent/session/masking.ts:403-408` · key lines: 405, 406, 407

```ts
export function maskedData(value: unknown, mask: MaskText, name?: string, keyed: KeyText = (key) => mask(key)): unknown {
  if (typeof value === 'string') return mask(value, name)
  if (typeof value === 'number' && name !== undefined && (isLongNumber(value) || (saysSecret(name) && !(WORD_PASS.test(name) && value < 100_000)))) {
    const masked = mask(String(value), name)
    return masked === String(value) ? value : masked
  }
```

- Что делает: целое число от семи цифр внутри объекта агента проходит те же detectors, что строка. Если ничего не скрыто, остаётся числом. `name` не задан у собственных полей записи worfy, их число не трогается.
- Почему здесь: ticket просит скрывать число, которое detectors узнали бы строкой, и не менять остальной JSON.
- Без него: `{ card: 4111111111111111 }` уходит на Linked machine открытым.
- Требование: [Что происходит и что делаем](../issues/482-masking-what-a-linked-machine-still-sees.md#что-происходит-и-что-делаем)
- Риски и пробелы test-ов: размер от 13 цифр, случайно похожий на карту, будет скрыт. Карта больше 2^53 округлена ещё в `JSON.parse` и не узнаётся.

## 5. Блок YAML: значение на следующей строке

Code: `src/shared/masking/pairs.ts:362-367` · key lines: 366

```ts
function valueOfBlock(text: string, name: string, start: number): Span | null {
  const end = readOn(text, start, VALUE_OF_LINE)
  const read = text.slice(start, end)
  const value = valueOfLine(read)
  return matchesAt(text, REST_IS_EMPTY, end) && !OTHER_SETTING.test(read) && isSecretWord(name, wordOf(read)) ? { start, end: start + value.length } : null
}
```

- Что делает: берёт значение, когда на строке под `password: |` стоит одно слово. Строка вида `NODE_ENV=production1` — другая настройка, её не трогает.
- Почему здесь: форму называет ticket; файл указан в его разделе «Где в коде».
- Без него: пароль под `password: |` и `password: >` виден.
- Требование: [Что происходит и что делаем](../issues/482-masking-what-a-linked-machine-still-sees.md#что-происходит-и-что-делаем)
- Риски и пробелы test-ов: следующие строки блока, пустая строка перед значением и значение с пробелом не читаются; это названо в `masking.md`.

## 6. Слово целиком, со своей скобкой

Code: `src/shared/masking/pairs.ts:342-353` · key lines: 344, 349, 350

```ts
function wordOf(read: string): string {
  if (!endsWithOneOf(read.slice(-1), CLOSES_TEXT)) return read
  const open = new Map([...CLOSERS].map((close, at) => [close, read.split(close).length - read.split('([{'[at] ?? '').length]))
  let end = read.length
  for (; end > 0; end--) {
    const last = read[end - 1] ?? ''
    const unopened = open.get(last) ?? 0
    if (unopened > 0) open.set(last, unopened - 1)
    else if (CLOSERS.includes(last) || !CLOSES_TEXT.includes(last)) break
  }
  return read.slice(0, end)
}
```

- Что делает: убирает с конца прочитанного то, что закрывает текст вокруг: знаки предложения, кавычку, скобку, открытую раньше. Своя скобка слова остаётся.
- Почему здесь: review показало: без неё проверки типа и вызова не срабатывают.
- Без него: `varchar(255)` и `list[Token2]` в описании параметра скрыты как пароль, а потом и в SQL следующих текстов.
- Требование: [Что происходит и что делаем](../issues/482-masking-what-a-linked-machine-still-sees.md#что-происходит-и-что-делаем)
- Риски и пробелы test-ов: знаки и форма ищутся в одном и том же слове, поэтому пароль с точкой или кавычкой после него скрыт; слово с непарной скобкой внутри (`q7W)bZ4s`) остаётся паролем; 24 вида типов и вызовов стоят в `VISIBLE_PAIRS`.

## 7. Имя в Markdown

Code: `src/shared/masking/pairs.ts:373-391` · key lines: 377, 386, 387, 389

```ts
function valueInMarkdown(text: string, at: number, nameEnd: number): Found | null {
  AFTER_MARKDOWN.lastIndex = nameEnd
  const after = AFTER_MARKDOWN.exec(text)
  const nameAt = after && nameStart(text, at, nameEnd)
  if (!after || nameAt === null || !text.endsWith(after[1] ?? '', nameAt)) return null
  const name = text.slice(nameAt, nameEnd)
  const type = secretType(name, false)
  // `**pass**: run2` is of a report.
  if (type === null || /^pass$/i.test(name)) return null
  const start = nameEnd + after[0].length
  const end = readOn(text, start, MARKDOWN_VALUE)
  const read = trimEnd(text.slice(start, end), '.')
  const value = trimEnd(valueOfLine(read), '."\'')
  if (!matchesAt(text, REST_IS_EMPTY, end) || !hasDigit(beside(value))) return null
  if (AMOUNT.test(value) || FILE_OR_VERSION_OR_TIME.test(value)) return null
  const word = wordOf(read)
  if (TYPE_IN_MARKDOWN.test(word) || !isSecretWord(name, word)) return null
  return { start, end: start + value.length, type }
}
```

- Что делает: после `**password**: ` или `` `password`: `` берёт одно слово с цифрой, которое кончает строку. Суммы, время, версии и файлы пропускают `AMOUNT` и `FILE_OR_VERSION_OR_TIME`, имена типов вроде `uint256` — закрытый список `TYPE_IN_MARKDOWN`.
- Почему здесь: форму называет ticket; он же требует, чтобы обычный текст остался виден. В Markdown так описывают и параметры (`` `max_token`: 4096 ``).
- Без него: пароль в списке Markdown виден, а без проверок были бы скрыты числа и описания параметров.
- Требование: [Что происходит и что делаем](../issues/482-masking-what-a-linked-machine-still-sees.md#что-происходит-и-что-делаем)
- Риски и пробелы test-ов: пароль без цифры, в кавычках или с текстом после него остаётся виден.

## 8. YAML в строке JSON

Code: `src/shared/masking/pairs.ts:158-161` · key lines: 160

```ts
function isSecretInString(pair: Pair, value: string, tagged: boolean): boolean {
  if (value.length < 4 || isHidden(value) || isNameOrFolder(pair.name, value) || isWordPass(pair.name, value, true, false, pair.before)) return false
  return (plausibleSecret(around(value), true) && !LETTERS_ONLY.test(value)) || (isSecretOf(pair, value, true, tagged) && !isPathOfCode(around(value)))
}
```

- Что делает: решает, секрет ли значение в кавычках с обратной косой чертой после имени без кавычек. Слово из одних букв и путь из слов кода остаются.
- Почему здесь: форму называет ticket. Правило про буквы появилось после скана `node_modules`: `token: \"extends\"` в source map — код.
- Без него: `"password: \"Summer2024\""` виден целиком.
- Требование: [Что происходит и что делаем](../issues/482-masking-what-a-linked-machine-still-sees.md#что-происходит-и-что-делаем)
- Риски и пробелы test-ов: пароль из одних букв в этой форме виден.

## 9. Что сознательно не меняли

- `layout.get`: имя чужой Session уже шло через Masking с ticket-а 424, это держит `test/contract/layout-linked-names.test.ts`.
- `src/main/agent/client-events.ts`: случай с Subagent-ом исправлен в `moveTo`.
- Находки main: `findAllValues` только добавляет, замороженная копия detectors не менялась.

## 10. Как проверено

- До исправления 24 красных test-а. С исправлением пять изменённых test-файлов с `--repeats 9`: exit 0.
- Test-ы Masking и того, что его вызывает, 51 файл: exit 0. `pnpm typecheck`, eslint, `check-feature-docs`, `check-personal`: exit 0.
- 43 mutant-а новых правил, все красные.
- Скан 45 492 файлов репозитория и `node_modules`: потерянных находок 0, новых три, все — примеры в ticket-ах и в этом файле.
- 1 MB обычного текста 82 и 81 ms, кода 78 и 78 ms (main и новый код); рост на 2 и 4 MB линейный.
- Не запускались e2e, окно приложения, настоящие Claude Code и Codex, Windows, gate fast.

## Проверить себя

### 1. Почему собственное поле worfy `durationMs` не может стать placeholder-ом, а число в `input` может?
Ответ: у числа прямо в записи worfy нет `name`, и проверка его пропускает: schema записи ждёт число. Внутри объекта агента имя есть, и форма там свободная.
Строки: `src/main/agent/session/masking.ts:403-408`

### 2. Почему `moveTo` запоминает id, под которым ничего не сохраняла?
Ответ: под этим id таблицу могло завести чтение истории для Linked machine. Если id забыть, при `/clear` переносить будет нечего.
Строки: `src/main/agent/session/masking.ts:1333-1337`

### 3. Почему в Markdown нужна цифра и конец строки, хотя в YAML хватает слова?
Ответ: в Markdown после имени чаще стоит описание параметра, чем значение. Цифра и конец строки отделяют пароль от текста; цена — пароль без цифры виден.
Строки: `src/shared/masking/pairs.ts:373-391`
