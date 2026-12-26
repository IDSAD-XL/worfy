# Code story — worfy-polish 475: Masking: пароль в YAML и JSON, таблица при сбое записи

Kind: pr · Epic: worfy-polish · Ticket: 475 · PR: - · Language: ru

## 1. Что было не так

`password: Tr0u.Kq9` и `"password": "Tr0u.Kq9"` уходили открытыми: значение с точкой принималось за код. Когда диск не
принимал таблицу новой Session, она терялась, и `‹PASSWORD_1›` мог получить другое значение. На Linked machine при таком
сбое история не приходила вовсе.

- Требование: [Что происходит и что делаем](../issues/475-masking-passwords-in-yaml-json-and-a-lost-table.md#что-происходит-и-что-делаем)

## 2. Что в паре «имя: значение» остаётся кодом

Code: `src/shared/masking/detectors.ts:208-214` · key lines: 209, 210, 213

```ts
function isCodeOfPair(name: string, value: string): boolean {
  if (CODE_WITH_DIGIT.test(value) || ABOUT_A_SECRET.test(name)) return true
  if (!DOTTED_IDENTIFIER.test(value) || hasBrokenWord(value)) return false
  const last = value.slice(value.lastIndexOf('.') + 1)
  const secret = /.*(password|passwd|pwd|pass|token|secret|key)/i.exec(name)?.[1] ?? ''
  return FILE_NAME.test(value) || (secret !== '' && !hasDigit(last) && last.toLowerCase().includes(secret.toLowerCase()))
}
```

- Что делает: для значения с цифрой решает, код это или пароль. Код — начало как у настроек, имя о секрете (`passwordLabel`), имя файла и путь, последнее слово которого снова называет секрет.
- Почему здесь: ticket просит правило 459 (значение с цифрой кодом не считается) для YAML и JSON и требует не скрывать `user.token`, `config.password`, `process.env.SECRET`.
- Без него: либо пароль с точкой открыт, либо скрыты `form2.password` и ключи i18n вроде `login.step2.password`.
- Требование: [Что происходит и что делаем](../issues/475-masking-passwords-in-yaml-json-and-a-lost-table.md#что-происходит-и-что-делаем)
- Риски и пробелы test-ов: `password: admin1.password` остаётся открытым, его вид тот же, что у переменной. Значение без цифры не меняется.

## 3. Строка YAML читается до конца

Code: `src/shared/masking/detectors.ts:604-619` · key lines: 609, 614

```ts
function findPairLines(text: string): Found[] {
  const found: Found[] = []
  const last: LastLine = { start: -1, indent: 0, inCode: false }
  for (const { 1: prefix = '', 2: quote = '', 3: name = '', 4: before = '', 5: read = '', index } of text.matchAll(PAIR_LINE)) {
    const type = secretType(name, false)
    if (!type || !hasDigit(read) || !HAS_MARK.test(read) || /[,;]$/.test(read) || HAS_OWN_END.test(read) || OTHER_VALUE.test(read)) continue
    const value = valueOfLine(read)
    // `user1.password||x`: what the value starts with says whether it is code.
    const head = trimEnd(/^[^,;&|)}]*/.exec(read)?.[0] ?? '', '!"\'`\u2026')
    if (value.length < 4 || !isLiteral(value) || isNameOrFolder(name, value) || isWordPass(name, value, false, false)) continue
    if (isCodeOfPair(name, head) || isCallWithNumbers(read) || standsInCode(text, index, prefix.length, last)) continue
    const start = index + prefix.length + quote.length * 2 + name.length + before.length
    found.push({ start, end: start + value.length, type })
  }
  return found
}
```

- Что делает: на отдельной строке `имя: значение` берёт значение без кавычек до пробела вместе со знаками внутри. Строку в блоке кода и вызов с целыми числами пропускает.
- Почему здесь: ticket просит в YAML то же правило, что 459 дал строкам `.env`. Он только добавляет находки к `findAssignments`.
- Без него: `password: q7W)bZ4s` и `password: ab(c1)x` в YAML видны целиком.
- Требование: [Что происходит и что делаем](../issues/475-masking-passwords-in-yaml-json-and-a-lost-table.md#что-происходит-и-что-делаем)
- Риски и пробелы test-ов: `password: make(x1)` вне блока кода скрыт. Блок ищется не дальше 40 строк вверх. Рядом с другим текстом (`{password: q7Wx)bZ4s}`) пароль по-прежнему кончается на первом знаке.

## 4. Таблица, которую диск не принял

Code: `src/main/agent/session/masking.ts:1331-1345` · key lines: 1335, 1340, 1342

```ts
  private saveOrHold(id: string, table: PlaceholderTable): boolean {
    const whole = PlaceholderTable.restore(table.snapshot())
    try {
      // While it waited, a read for a Linked machine may have added to the one in the store.
      whole.takeOver(this.tableOf(id).snapshot())
      this.save(id, whole)
      return true
    } catch (error) {
      console.warn('[masking] could not save the table of the Session; it stays in memory until its next use', error)
      this.pending = whole
      this.savedAs = null
      this.deps.store.holdTable?.({ vendor: this.vendor, id }, whole, this.line === 'given')
      return false
    }
  }
```

- Что делает: пишет таблицу под id Session, а при сбое оставляет её в `pending` и в store. Следующее обращение пробует снова и берёт то, что за это время добавило чтение с Linked machine.
- Почему здесь: ticket называет `rekey` и требует снимать `pending` только после удачной записи.
- Без него: таблица пропадала, метка получала другое значение, а сбой в `init` обрывал Session.
- Требование: [Что происходит и что делаем](../issues/475-masking-passwords-in-yaml-json-and-a-lost-table.md#что-происходит-и-что-делаем)
- Риски и пробелы test-ов: до следующей записи таблица только в памяти, перезапуск worfy её теряет.

## 5. Ту же таблицу видят все читатели

Code: `src/main/masking/store.ts:183-191` · key lines: 186, 190

```ts
  holdTable(session: MaskedSession, table: PlaceholderTable, lineGiven = false): void {
    let lineDue: boolean
    try {
      lineDue = !lineGiven && this.isLineOpen(session)
    } catch {
      return
    }
    this.held.set(tableKey(session), this.entryOf(table, lineDue))
  }
```

- Что делает: держит в памяти запись, которую не принял файл; чтение таблицы берёт её раньше сохранённой. Пока файл нельзя прочитать, не держит ничего, чтобы не заслонить то, что в нём есть.
- Почему здесь: ticket требует, чтобы таблица осталась в памяти. История для Linked machine читает её через store, а не через Session.
- Без него: Linked machine дала бы меткам свои номера, и они разошлись бы с таблицей Session.
- Требование: [Что происходит и что делаем](../issues/475-masking-passwords-in-yaml-json-and-a-lost-table.md#что-происходит-и-что-делаем)
- Риски и пробелы test-ов: обычная запись файла снимает удержанную таблицу; проверены fork, удаление таблицы и строка для модели.

## 6. История на Linked machine приходит и при сбое записи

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

## 7. Что сознательно не меняли

- Вид меток, `password=Tr0u.Kq9` в нижнем регистре и значения без цифры: так решил 459.
- `password: |` со значением на следующей строке, списки `[…]`, `--password Tr0u.Kq9`: ticket их не называет.
- Сообщение с новым значением при сбое записи по-прежнему не уходит.

## 8. Как проверено

- Четыре test-файла против кода main: exit 1, 76 красных test-ов. С исправлением пять изменённых файлов с `--repeats 9`: exit 0.
- 97 test-файлов, которые обращаются к Masking, истории и её документации: exit 0. `pnpm typecheck` и eslint изменённых файлов: exit 0.
- Таблица `test/masking-pairs.ts`: 32 скрываемых формы и 38 нескрываемых, через engine и через driver-ы Claude Code и Codex.
- 48 mutant-ов, 47 красных. Оставшийся убирает только память о прошлой строке и меняет скорость, не результат.
- Скорость на 1 MB с 300 паролями в таблице: 505 и 507 ms у строк `.env`, 478 и 487 ms у YAML (main и новый код).
- Не запускались e2e, окно приложения, настоящие Claude Code и Codex, Windows, gate fast: полный run делает CI.

## Проверить себя

### 1. Почему `token: user1.state` в объекте TypeScript виден, а отдельной строкой скрыт?
Ответ: пароль и путь кода выглядят одинаково, решает место. Если блок открыт скобкой или class-ом, это код. В YAML такого признака нет, и открытый секрет хуже скрытой строки.
Строки: `src/shared/masking/detectors.ts:604-619`

### 2. Зачем при удаче и сбое таблица сначала объединяется с той, что в store?
Ответ: пока запись не проходила, чтение с Linked machine могло дать метки новым значениям. Без объединения следующая запись стёрла бы их, и метка из истории досталась бы другому значению.
Строки: `src/main/agent/session/masking.ts:1331-1345`

### 3. Почему `holdTable` ничего не держит, когда файл нельзя прочитать?
Ответ: удержанная запись идёт раньше сохранённой. Не зная, что в файле, она заслонила бы его таблицу, а следующая запись стёрла бы её.
Строки: `src/main/masking/store.ts:183-191`
