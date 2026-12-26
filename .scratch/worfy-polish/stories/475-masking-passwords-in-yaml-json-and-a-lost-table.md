# Code story — worfy-polish 475: Masking: пароль в YAML и JSON, таблица при сбое записи

Kind: pr · Epic: worfy-polish · Ticket: 475 · PR: - · Language: ru

## 1. Что было не так

`password: Tr0u.Kq9` и `"password": "Tr0u.Kq9"` уходили открытыми: значение с точкой принималось за код. Когда диск не
принимал таблицу новой Session, она терялась, и `‹PASSWORD_1›` мог получить другое значение. На Linked machine при таком
сбое история не приходила вовсе.

- Требование: [Что происходит и что делаем](../issues/475-masking-passwords-in-yaml-json-and-a-lost-table.md#что-происходит-и-что-делаем)

## 2. Что в паре «имя: значение» остаётся кодом

Code: `src/shared/masking/detectors.ts:214-220` · key lines: 215, 216, 219

```ts
function isCodeOfPair(name: string, value: string): boolean {
  if (CODE_WITH_DIGIT.test(value) || ABOUT_A_SECRET.test(name)) return true
  if (!DOTTED_IDENTIFIER.test(value) || hasBrokenWord(value)) return false
  const last = value.slice(value.lastIndexOf('.') + 1)
  const secret = /.*(password|passwd|pwd|pass|token|secret|key)/i.exec(name)?.[1] ?? ''
  return FILE_NAME.test(value) || PATH_OF_CODE.test(value) || (secret !== '' && !hasDigit(last) && last.toLowerCase().includes(secret.toLowerCase()))
}
```

- Что делает: для значения с цифрой решает, код это или пароль. Код — начало как у настроек, имя о секрете (`passwordLabel`), имя файла, ключ i18n с обычным концом (`auth.step2.title`) и путь, последнее слово которого снова называет секрет.
- Почему здесь: ticket просит правило 459 (значение с цифрой кодом не считается) для YAML и JSON и требует не скрывать `user.token`, `config.password`, `process.env.SECRET`.
- Без него: либо пароль с точкой открыт, либо скрыты `form2.password` и ключи i18n вроде `login.step2.password`.
- Требование: [Что происходит и что делаем](../issues/475-masking-passwords-in-yaml-json-and-a-lost-table.md#что-происходит-и-что-делаем)
- Риски и пробелы test-ов: `password: admin1.password` остаётся открытым, его вид тот же, что у переменной. Значение без цифры не меняется.

## 3. Строка YAML читается до конца

Code: `src/shared/masking/detectors.ts:642-662` · key lines: 648, 651, 657

```ts
function findPairLines(text: string): Found[] {
  const found: Found[] = []
  const last: LastLine = { start: -1, indent: 0, inCode: false }
  for (const match of text.matchAll(PAIR_LINE)) {
    const [line, number = '', indent = '', quote = '', name = '', before = '', read = ''] = match
    const type = secretType(name, false)
    const own = readAround(read, '')
    if (!type || own.length < 4 || !hasDigit(own) || !HAS_MARK.test(own) || /[,;]$/.test(read) || HAS_OWN_END.test(read) || OTHER_VALUE.test(read)) continue
    const value = valueOfLine(read)
    const around = readAround(read, 'word')
    // `user1.password||x`: what the value starts with says whether it is code.
    const head = trimEnd(/^[^,;&|)}]*/.exec(around)?.[0] ?? '', '!"\'`\u2026')
    if (!isLiteral(value) || isNameOrFolder(name, value) || isWordPass(name, value, false, false)) continue
    const isCode = isCodeOfPair(name, head) && !plausibleSecret(head, false)
    if (isCode || isCallWithNumbers(around) || TYPE_OR_NUMBER.test(around)) continue
    if (standsInCode(text, match.index, match.index + line.length, indent.length, last)) continue
    const start = match.index + number.length + indent.length + quote.length * 2 + name.length + before.length
    found.push({ start, end: start + value.length, type })
  }
  return found
}
```

- Что делает: на отдельной строке `имя: значение` берёт значение без кавычек до пробела вместе со знаками внутри. Строку в блоке кода, тип (`u8[32]`) и вызов с целыми числами пропускает. Цифры и знаки метки не считаются: на их месте для проверки стоит пустая строка или слово.
- Почему здесь: ticket просит в YAML то же правило, что 459 дал строкам `.env`. Он только добавляет находки к `findAssignments`.
- Без него: `password: q7W)bZ4s` и `password: ab(c1)x` в YAML видны целиком. Без `readAround` `secret: ‹WORD_1›.settings` скрывал `.settings` из-за цифры в самой метке.
- Требование: [Что происходит и что делаем](../issues/475-masking-passwords-in-yaml-json-and-a-lost-table.md#что-происходит-и-что-делаем)
- Риски и пробелы test-ов: `password: make(x1)` вне блока кода скрыт. Блок ищется не дальше 200 строк вверх. Рядом с другим текстом (`{password: q7Wx)bZ4s}`) пароль по-прежнему кончается на первом знаке.

## 4. Таблица, которую диск не принял

Code: `src/main/agent/session/masking.ts:1332-1346` · key lines: 1336, 1341, 1343

```ts
  private saveOrHold(id: string, table: PlaceholderTable): boolean {
    const whole = PlaceholderTable.restore(table.snapshot())
    try {
      // While it waited, a read for a Linked machine may have added to the one in the store.
      whole.takeOver(this.tableOf(id).snapshot())
      this.save(id, whole)
      return true
    } catch (error) {
      console.warn('[masking] could not save the table of the Session; it stays in memory for now', error)
      const held = this.deps.store.holdTable?.({ vendor: this.vendor, id }, whole, this.line === 'given') === true
      this.pending = held ? null : whole
      this.savedAs = held ? id : null
      return held
    }
  }
```

- Что делает: пишет таблицу под id Session, а при сбое отдаёт её в store, который запишет её позже. В `pending` она остаётся, только когда файл нельзя и прочитать.
- Почему здесь: ticket называет `rekey` и требует снимать `pending` только после удачной записи.
- Без него: таблица пропадала, метка получала другое значение, а сбой в `init` обрывал Session.
- Требование: [Что происходит и что делаем](../issues/475-masking-passwords-in-yaml-json-and-a-lost-table.md#что-происходит-и-что-делаем)
- Риски и пробелы test-ов: если диск не принимает запись и при выходе, таблица теряется.

## 5. Ту же таблицу видят все читатели

Code: `src/main/masking/store.ts:193-203` · key lines: 196, 200

```ts
  holdTable(session: MaskedSession, table: PlaceholderTable, lineGiven = false): boolean {
    let lineDue: boolean
    try {
      lineDue = !lineGiven && this.isLineOpen(session)
    } catch {
      return false
    }
    this.held.set(tableKey(session), this.entryOf(this.withHeld(session, table), lineDue))
    this.refusedAt = performance.now()
    return true
  }
```

- Что делает: держит в памяти запись, которую не принял файл; чтение таблицы берёт её раньше сохранённой. С уже удержанной объединяет. Пока файл нельзя прочитать, не держит ничего, чтобы не заслонить то, что в нём есть.
- Почему здесь: ticket требует, чтобы таблица осталась в памяти. История для Linked machine читает её через store, а не через Session.
- Без него: Linked machine дала бы меткам свои номера, и они разошлись бы с таблицей Session.
- Требование: [Что происходит и что делаем](../issues/475-masking-passwords-in-yaml-json-and-a-lost-table.md#что-происходит-и-что-делаем)
- Риски и пробелы test-ов: проверены fork, удаление таблицы, очистка по истории и строка для модели.

## 6. Удержанное пишется при первом удачном случае

Code: `src/main/masking/store.ts:218-230` · key lines: 220, 222, 226

```ts
  saveHeld(pause = 0): boolean {
    if (this.held.size === 0) return true
    if (performance.now() - this.refusedAt < pause) return false
    try {
      this.secrets.update(Object.fromEntries(this.held))
      this.held.clear()
      return true
    } catch (error) {
      this.refusedAt = performance.now()
      console.warn('[masking] the tables kept in memory could not be saved yet', error)
      return false
    }
  }
```

- Что делает: пишет все удержанные таблицы одним обращением к файлу. Его зовут после любой удачной записи store, при чтении удержанной таблицы (не чаще раза в 5 секунд) и при выходе из worfy.
- Почему здесь: review нашло, что таблица закрытой Session и таблица истории не писались никогда, даже когда диск снова работал.
- Без него: после перезапуска метка из истории получала другое значение.
- Требование: [Что происходит и что делаем](../issues/475-masking-passwords-in-yaml-json-and-a-lost-table.md#что-происходит-и-что-делаем)
- Риски и пробелы test-ов: Session, закрытая до того, как диск ожил, не отмечена на своём Node: следующая Session этого Node её таблицу не возьмёт.

## 7. Тег YAML — не значение, пароль с `!!` — значение

Code: `src/shared/masking/detectors.ts:333-335` · key lines: 334, 335

```ts
const YAML_TAGS =
  String.raw`(?:(?<=:[ \t]{1,64})(?:(?:&[\w.-]{1,64}|!!(?:str|int|float|bool|null|binary|timestamp))[ \t]{1,8}` +
  String.raw`(?!["']?[A-Za-z_][\w.-]{0,127}["']?[ \t]{0,8}(?::|=(?![=\s]|$)))){1,2})?`
```

- Что делает: пропускает перед значением якорь и типы самого YAML. Если дальше стоит следующее имя, а не значение, ничего не пропускает.
- Почему здесь: первая версия принимала за тег любое слово с `!!`, и `password: !!Summer2024 # staging` стал открытым, хотя на main был скрыт.
- Без него: либо открыт такой пароль, либо вместо пароля скрыт тег.
- Требование: [Что происходит и что делаем](../issues/475-masking-passwords-in-yaml-json-and-a-lost-table.md#что-происходит-и-что-делаем)
- Риски и пробелы test-ов: свои теги (`!vault`, `!!mytype`) читаются как значение, как на main.

## 8. История на Linked machine приходит и при сбое записи

Code: `src/main/agent/session/masking.ts:946-954` · key lines: 949, 952

```ts
  save(): void {
    if (!this.grew()) return
    try {
      this.store.saveTable(this.session, this.table)
    } catch (error) {
      console.warn('[masking] the values found in a text for a Linked machine were not saved', error)
      this.store.holdTable?.(this.session, this.table)
    }
  }
```

- Что делает: сбой записи идёт в log, а уже замаскированный ответ уходит. Найденное держится в памяти для следующего ответа.
- Почему здесь: ticket просит то же для соседних вызовов `save()`. Все они идут через этот метод, поэтому `claude-home.ts` не менялся, а такой же `catch` в `client-events.ts` стал не нужен.
- Без него: ошибка записи шла вместо истории, списка Session, поиска и Subagent-ов.
- Требование: [Что происходит и что делаем](../issues/475-masking-passwords-in-yaml-json-and-a-lost-table.md#что-происходит-и-что-делаем)
- Риски и пробелы test-ов: текст маскируется до вызова `save()`, поэтому сбой не может отдать его открытым. Если таблицу нельзя и прочитать, вместо текста стоит «Not shown here…»; это держит отдельный test.

## 9. Что сознательно не меняли

- Вид меток, `password=Tr0u.Kq9` в нижнем регистре и значения без цифры: так решил 459.
- `password: |` со значением на следующей строке, списки `[…]`, `--password Tr0u.Kq9`: ticket их не называет.
- Строка `NAME=value` с меткой: остаток рядом с меткой скрывается, как на main.
- Сообщение с новым значением при сбое записи по-прежнему не уходит.

## 10. Как проверено

- Пять test-файлов против кода main: exit 1, 99 красных test-ов; против первой версии этого PR-а 70 красных. С исправлением четыре изменённых файла с `--repeats 9`: exit 0.
- 126 test-файлов, которые обращаются к Masking, истории, registry и документации: exit 0. `pnpm typecheck` и eslint изменённых файлов: exit 0.
- Таблица `test/masking-pairs.ts`: 40 скрываемых форм и 50 нескрываемых, через engine и через driver-ы Claude Code и Codex.
- 83 mutant-а, 81 красный. Один оставшийся убирает память о прошлой строке и меняет скорость, не результат. Второй убирает проверку `pending` в `noteNode`: она нужна, только если файл стал читаться между двумя соседними вызовами.
- Скорость на 1 MB с 300 паролями в таблице: 549 и 555 ms у строк `.env`, 537 и 550 ms у YAML (main и новый код).
- Не запускались e2e, окно приложения, настоящие Claude Code и Codex, Windows, gate fast: полный run делает CI.

## Проверить себя

### 1. Почему `token: user1.state` в объекте TypeScript виден, а отдельной строкой скрыт?
Ответ: пароль и путь кода выглядят одинаково, решает место. Если блок открыт скобкой или class-ом, это код. В YAML такого признака нет, и открытый секрет хуже скрытой строки.
Строки: `src/shared/masking/detectors.ts:642-662`

### 2. Зачем при удаче и сбое таблица сначала объединяется с той, что в store?
Ответ: пока запись не проходила, чтение с Linked machine могло дать метки новым значениям. Без объединения следующая запись стёрла бы их, и метка из истории досталась бы другому значению.
Строки: `src/main/agent/session/masking.ts:1332-1346`

### 3. Почему `holdTable` ничего не держит, когда файл нельзя прочитать?
Ответ: удержанная запись идёт раньше сохранённой. Не зная, что в файле, она заслонила бы его таблицу, а следующая запись стёрла бы её.
Строки: `src/main/masking/store.ts:193-203`
