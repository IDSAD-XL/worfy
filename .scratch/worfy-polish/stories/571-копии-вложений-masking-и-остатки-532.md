# Code story — worfy-polish 571: Замаскированные копии вложений удаляются, и остатки 532

Kind: pr · Epic: worfy-polish · Ticket: 571 · PR: - · Language: ru

## 1. Что было не так

Masking кладёт копию вложенного файла в `attachments/masked/<id>/`, и ни одна копия оттуда не уходила. Кроме того, пароли `sshpass -p` и `redis-cli -a`
оставались видны, своё слово в записи `%40` или `\u041a` не находилось, а Terminal AI скрывал имя файла `pass=test2.spec.ts` и падал на очень длинном имени.

- Требование: [Что делаем](../issues/571-копии-вложений-masking-и-остатки-532.md#что-делаем)

## 2. Копия принадлежит Session, агент которой её получил

Code: `src/main/agent/session/masking.ts:1189-1202` · key lines: 1190, 1196

```ts
  private noteCopies(attachments: readonly Attachment[], id: string | null): void {
    const copies = attachments.flatMap((each) => (each.kind === 'file' && this.isMaskedCopy(each.path) ? [basename(dirname(each.path))] : []))
    if (copies.length === 0) return
    try {
      readAgain(() => {
        const table = this.tableFor(id)
        if (copies.every((each) => table.copies.has(each))) return
        for (const each of copies) table.copies.add(each)
        this.save(id, table)
      })
    } catch (error) {
      console.warn('[masking] could not note the masked copies of attached files in the table of the Session', error)
    }
  }
```

- Что делает: перед отправкой сообщения записывает id копии в таблицу Masking этой Session.
- Почему здесь: ticket говорит «вместе с Session, которой принадлежат». Очередь может перейти к следующей Session на Node, поэтому копию отмечает та Session, что получила сообщение. Fork и смена id переносят отметку вместе с таблицей.
- Без него: копия из переданной очереди ушла бы вместе с прежней Session, пока новая ещё может прочитать файл.
- Требование: [Что делаем](../issues/571-копии-вложений-masking-и-остатки-532.md#что-делаем)
- Риски и пробелы test-ов: если таблицу не удалось записать, сообщение всё равно уходит, а копия живёт месяц как неотмеченная. Отдельного test-а на этот отказ нет.

## 3. Какая копия уходит на старте

Code: `src/main/masking/copies.ts:70-88` · key lines: 74, 81, 83

```ts
export async function dropMaskedCopies(root: string, { before, now, waiting }: { before: ReadonlySet<string>; now: ReadonlySet<string>; waiting: string }): Promise<void> {
  const dir = maskedCopiesDir(root)
  let names: string[]
  try {
    if ((await realpath(dir)) !== maskedCopiesDir(await realpath(root))) return
    names = await readdir(dir)
  } catch (error) {
    if (codeOf(error) === 'ENOENT') return
    throw error
  }
  for (const name of names) {
    if (!COPY.test(name) || now.has(name) || waiting.includes(name)) continue
    try {
      await dropCopy(join(dir, name), before.has(name) ? Infinity : Date.now() - UNNOTED_MS)
    } catch (error) {
      console.warn('[masking] could not delete the masked copy of an attached file; the next start tries again', error)
    }
  }
}
```

- Что делает: пропускает копии, которые отмечены в таблицах или названы в ждущем сообщении. Копия, чья таблица только что ушла, удаляется сразу, неотмеченная — через 30 дней.
- Почему здесь: это вызывается сразу после чистки таблиц, которая уже решает, жива ли история Session. У копий от прежних версий владельца узнать нельзя, поэтому для них взят срок, который Claude Code по умолчанию хранит transcript.
- Без него: папка растёт без конца. Без проверки настоящего пути папка-ссылка на месте `masked` увела бы удаление в чужое место.
- Требование: [Что делаем](../issues/571-копии-вложений-masking-и-остатки-532.md#что-делаем)
- Риски и пробелы test-ов: старые копии исчезнут не при первом старте, а когда им исполнится месяц. На Windows test-ы здесь не запускались.

## 4. Удаляется только то, что сделал worfy

Code: `src/main/masking/copies.ts:47-63` · key lines: 49, 58, 60

```ts
async function dropCopy(folder: string, olderThan: number): Promise<void> {
  const { mtimeMs, isDirectory } = await lstat(folder).then((info) => ({ mtimeMs: info.mtimeMs, isDirectory: info.isDirectory() }))
  if (!isDirectory || mtimeMs > olderThan) return
  try {
    // First, so that a junction by the GUID of a volume, which lstat takes for a folder, is never listed (src/main/storage/remove.ts).
    await rmdir(folder)
    return
  } catch (error) {
    if (!['ENOTEMPTY', 'EEXIST'].includes(codeOf(error))) throw error
  }
  const names = await readdir(folder)
  if (names.filter((name) => name !== OF_FINDER).length > 1) return
  const files = names.map((name) => join(folder, name))
  for (const file of files) if (!(await lstat(file)).isFile()) return
  for (const file of files) await unlink(file)
  await rmdir(folder)
}
```

- Что делает: удаляет папку, только если в ней один обычный файл (и, может быть, `.DS_Store`).
- Почему здесь: файлы человека удалять нельзя ни при каких условиях. Второй файл, вложенная папка или ссылка значат, что здесь был кто-то ещё, и папка остаётся целиком.
- Без него: рекурсивное удаление забрало бы и файл, который человек положил рядом.
- Требование: [Что делаем](../issues/571-копии-вложений-masking-и-остатки-532.md#что-делаем)
- Риски и пробелы test-ов: копия, которую человек изменил на месте, выглядит как обычная и уйдёт. Junction по GUID тома проверен только чтением.

## 5. Своё слово в записи URL и JSON

Code: `src/shared/masking/detectors.ts:1269-1273` · key lines: 1270, 1271

```ts
function findWords(text: string, words: readonly string[]): Found[] {
  const plain = words.length > 0 ? decoded(text) : null
  const encoded = plain === null ? [] : wordsIn(plain.text, words).map((found) => ({ ...found, start: plain.at(found.start), end: plain.at(found.end) }))
  return [...wordsIn(text, words), ...encoded]
}
```

- Что делает: ищет свои слова ещё раз в тексте с прочитанными `%40` и `\u041a` и переводит найденные места обратно в исходный текст.
- Почему здесь: ticket называет `detectors.ts`. То же чтение получила история для Linked machine (`HistoryMasker.text`), там ищутся значения таблицы.
- Без него: клиент из списка слов виден модели, стоит ему попасть в адрес или в JSON.
- Требование: [Что делаем](../issues/571-копии-вложений-masking-и-остатки-532.md#что-делаем)
- Риски и пробелы test-ов: слово в такой записи получает свой placeholder, чтобы чат показывал каждый текст как он был написан; модель не знает, что это то же слово. Детекторы читают текст как он записан, поэтому новый email с `%40` остаётся видимым.

## 6. Пароли sshpass и redis-cli

Code: `src/shared/masking/command-forms.ts:53-60` · key lines: 53, 55, 58

```ts
const SSHPASS_OPTIONS = String.raw`(?:[^\S\n]{1,8}(?:-[vV]|-P[^\S\n]{0,8}(?:"[^"\n]{0,64}"|'[^'\n]{0,64}'|[^\s'"]{1,64}))){0,4}`
/** What follows an option in prose, not in quotes: marks alone (`-p, -f`), or after a space one of these words (`-p is insecure`). Any other word may be a password. */
const PROSE = String.raw`(?:[!#-&(-/:-@[\]^_{-~\u2013\u2014\u2026]{1,512}(?![^\s'"])|(?<=\s)(?:is|to|and|or|with|for)(?=[,.;:!?)]{0,8}(?:[\s'"]|$)))`
/** `sshpass -p password ssh …`, `sshpass -ppassword`, `redis-cli -a password`, `redis-cli --pass password`, quoted too; not `sshpass -p` in backticks or in prose. */
export const TOOL_PASSWORD = new RegExp(
  String.raw`${COMMAND_START}(?:[A-Za-z0-9_.~/-]{0,128}\/)?(?:sshpass${SSHPASS_OPTIONS}[^\S\n]{1,8}-v?p[^\S\n]{0,8}|redis-cli(?=\s)${ARGUMENTS}(?:-a|--pass)[^\S\n]{1,8})(?!${'`'}|${PROSE})(?:${OPEN})?(?<value>${PASSWORD})`,
  'dg',
)
```

- Что делает: находит значение после `sshpass -p`, `redis-cli -a` и `--pass`. Опция `-p` у sshpass считается паролем только до начала его команды. Одни знаки и шесть слов обычной фразы (`PROSE`) паролем не считаются.
- Почему здесь: ticket называет этот файл, его шаблоны общие для Masking и Terminal AI.
- Без него: пароль уходит модели. А без границы порт в `sshpass -e ssh -p 2222` скрывался бы как пароль.
- Требование: [Что делаем](../issues/571-копии-вложений-masking-и-остатки-532.md#что-делаем)
- Риски и пробелы test-ов: пароль, который без кавычек равен одному из шести слов, останется видимым. Длинные враждебные строки есть в test-е линейного времени.

## 7. Что после `pass=` видно, а что скрыто

Code: `src/shared/terminal-ai/redact.ts:69-75` · key lines: 73, 74

```ts
function isKeyLikeCode(value: string, brackets: boolean, brace: boolean): boolean {
  const bare = trimEnd(value, SEPARATORS)
  if (bare.length < 4 || !/\d/.test(bare) || /\s/.test(bare) || !isLiteral(bare) || CODE_WITH_DIGIT.test(value)) return false
  // One `{` at its start: `{{x1}}` and `{PW1}` are references, and `{passed:12` is an object.
  if (brace && /^\{(?!\{|\w+:)/.test(value)) return isLiteral(value)
  return DOTTED_IDENTIFIER.test(bare) || (brackets && /^[^$<{`].*[()[\]]/.test(value))
}
```

- Что делает: значение без кавычек с одной `{` в начале считается секретом, а `{{secrets.x1}}`, `{PW1}` и `{passed:12}` — нет. Имена файлов и выражения из кода отсеивает `mayBeSecret`.
- Почему здесь: ticket называет эти строки `redact.ts`.
- Без него: `DB_PASS={…` уходит в Terminal AI как есть.
- Требование: [Что делаем](../issues/571-копии-вложений-masking-и-остатки-532.md#что-делаем)
- Риски и пробелы test-ов: имена файлов и выражения видны только после самого `pass`, поэтому `pass=Kq9x7Wz2.sh` остаётся видимым, а `db_pass=config2.value` скрывается. После строчного `pass=` значение с `{` остаётся видимым: так пишут выражения.

## 8. Имя сравнивается как строка

Code: `src/shared/terminal-ai/redact.ts:78-81` · key lines: 80

```ts
function isSumOfName(name: string, value: string): boolean {
  const sum = value.startsWith('$') ? value.slice(1) : value
  return sum.startsWith(name) && /^[+*/-]\d{1,5}$/.test(sum.slice(name.length))
}
```

- Что делает: проверяет, что значение — это само имя и прибавка к нему (`pass=pass+1`).
- Почему здесь: ticket называет эту функцию.
- Без него: RegExp из имени в 100 000 символов бросает ошибку.
- Требование: [Что делаем](../issues/571-копии-вложений-masking-и-остатки-532.md#что-делаем)
- Риски и пробелы test-ов: не записаны.

## 9. Что сознательно не меняли

- Правило, когда уходит таблица Session: копия лишь следует за ней.
- Детекторы не ищут новые email и ключи внутри закодированного текста.

## 10. Как проверено

- Test-ы затронутых модулей и все test-ы, которые называют изменённые файлы, types, eslint: exit 0.
- Новые test-ы по десять повторов.
- 18 mutant-ов в первом проходе и шесть после review: все красные.
- Время на 4 MB `git log -p`: Masking 398 и 407 ms, redaction 415 и 368 ms (до и после).
- Не запускались e2e, gate fast и Windows.

## Проверить себя

### 1. Почему копию отмечает Session, которая получила сообщение, а не та, в которой файл вложили?
Ответ: очередь может перейти к другой Session. Файл нужен агенту, который получил путь, и ровно столько, сколько живёт его разговор.
Строки: `src/main/agent/session/masking.ts:1189-1202`

### 2. Почему копия, которую не отмечает ни одна таблица, не удаляется сразу?
Ответ: прежние версии отметок не делали, а повреждённый файл таблиц их теряет. Владелец может быть жив, поэтому копия ждёт 30 дней.
Строки: `src/main/masking/copies.ts:70-88`

### 3. Что будет с папкой копии, если человек положил туда свой файл?
Ответ: она останется целиком, вместе с копией: файлов в ней больше одного.
Строки: `src/main/masking/copies.ts:47-63`
