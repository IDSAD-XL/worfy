# Code story — worfy-polish 304: Fork from here копирует таблицу Masking

Kind: pr · Epic: worfy-polish · Ticket: 304 · PR: - · Language: ru

## 1. Что было не так

«Fork from here» копировал transcript, а таблица Masking оставалась у прежнего id. В копии `‹EMAIL_1›` из истории ничему не
соответствовал, первый новый адрес тоже получал `‹EMAIL_1›`, а в папке без Project-а копия шла без Masking.

- Требование: [Что происходит](../issues/304-fork-from-here-копирует-таблицу-masking.md#что-происходит)

## 2. Таблица читается до копирования, пишется под новый id

Code: `src/main/masking/store.ts:126-132` · key lines: 128, 130, 131

```ts
  copyTable(from: MaskedSession): (copyId: string) => void {
    const entry = this.secrets.get(tableKey(from))
    if (entry === undefined) return () => undefined
    const saved = parsed(entry, tableSchema)
    if (saved === undefined) throw new Error(`the Masking table of ${from.id} could not be read`)
    return (copyId) => this.write({ vendor: from.vendor, id: copyId }, PlaceholderTable.restore(saved), true)
  }
```

- Что делает: читает таблицу источника сразу и отдаёт функцию, которая сохранит её под id копии, с новым временем сохранения. Нет таблицы — нечего и сохранять. Запись есть, но не читается — ошибка без значений в тексте.
- Почему здесь: `src/main/masking/store.ts` назван в «Где в коде»; чтение до копирования — условие Orchestrator-а: тогда отказ не оставляет ни одного файла.
- Без него: placeholder-ы из истории копии ничему не соответствуют, а новое значение получает занятый номер.
- Требование: [Что делаем](../issues/304-fork-from-here-копирует-таблицу-masking.md#что-делаем)
- Риски и пробелы test-ов: таблица копируется целиком, вместе со значениями из более поздних сообщений; они остаются на этой машине, в том же файле. `true` в конце отмечает, что модель копии могла ещё не получить строку о placeholder-ах (шаг 5).

## 3. Таблица, потом Node; отказ убирает оба

Code: `src/main/agent/node-sessions.ts:528-544` · key lines: 529, 531, 533, 539

```ts
      const copied = await copy(sessionId, root, messageId, (copyId) => {
        saveTable(copyId)
        try {
          this.addNode(projectId, { origin: 'worfy', vendor, sessionId: copyId, ...sessionAccountFields(account) }, nodeId)
        } catch (refusal) {
          this.dropTable({ vendor, id: copyId })
          throw refusal
        }
      }).catch((refusal: unknown) => {
        // No Node comes of it: its picks go too.
        try {
          this.deps.settings.remove(projectId, nodeId)
        } catch (error) {
          console.warn(`worfy: the picks of a refused fork stay in session-settings.json (Node ${nodeId}):`, error)
        }
        throw refusal
      })
```

- Что делает: когда transcript копии готов, сохраняет таблицу и создаёт Node. Не вышел Node — убирает таблицу. При любом отказе убирает и сохранённые настройки.
- Почему здесь: `fork` назван в «Где в коде».
- Без него: Node появился бы раньше таблицы, и чат копии открылся бы с placeholder-ами; отказ оставлял бы лишнее.
- Требование: [Что делаем](../issues/304-fork-from-here-копирует-таблицу-masking.md#что-делаем)
- Риски и пробелы test-ов: таблица, которую не удалось убрать, остаётся без transcript-а: её через час и позже забирает обычная чистка. Сбой запуска процесса после создания Node оставляет Node закрытым, как и раньше.

## 4. Отказ после копирования не оставляет transcript

Code: `src/main/vendors/claude/history.ts:53-62` · key lines: 55, 58, 59, 60

```ts
    const copyId = await forkTranscript(path, id, messageUuid)
    try {
      keep(copyId)
    } catch (refusal) {
      // The very file this fork wrote, next to its source: fork-copy.ts makes it new and never takes one that was there.
      const file = forkFile(path, id, copyId)
      if (file !== null) await rm(file, { force: true }).catch((error: unknown) => console.warn(`worfy: the transcript of a refused fork stays (Session ${copyId}):`, error))
      throw refusal
    }
    return copyId
```

- Что делает: сообщает id готовой копии и, если вызвавший отказал, удаляет файл, который создал этот вызов, и отдаёт прежнюю причину.
- Почему здесь: файла нет в «Где в коде», правка согласована с Orchestrator-ом: id копии известен только после записи, а путь знает только driver.
- Без него: после ошибки таблицы в папке Claude остался бы transcript, которого никто не просил.
- Требование: [Что делаем](../issues/304-fork-from-here-копирует-таблицу-masking.md#что-делаем)
- Риски и пробелы test-ов: чужой файл удалить нельзя: `fork-copy.ts` создаёт файл только новым. Не удалилось — строка в log-е, а отказ со своей причиной.

## 5. Строка для модели в копии

Code: `src/main/agent/session/masking.ts:597-600` · key lines: 598, 600

```ts
    const hadTable = resume !== undefined && !empty(this.tableOf(resume))
    this.memory = newMaskingMemory(hadTable)
    // A resumed conversation whose table holds values has had masked messages, and so the line; a fork's may not have.
    this.lineGiven = hadTable && deps.store.lineDue?.({ vendor, id: resume }) !== true
```

- Что делает: разделяет два признака, которые раньше были одним: «в разговоре была таблица» (маскировать и без Project-а) и «модель уже получила строку о placeholder-ах».
- Почему здесь: `src/main/agent/session/masking.ts` назван в «Где в коде»; Ticket этот случай не называет, он следует из копирования таблицы целиком.
- Без него: копия, взятая до первого маскированного сообщения, получила бы непустую таблицу, и модель никогда не узнала бы, что такое `‹EMAIL_1›`.
- Требование: [Что делаем](../issues/304-fork-from-here-копирует-таблицу-masking.md#что-делаем)
- Риски и пробелы test-ов: копия, взятая после такого сообщения, получает строку второй раз, один раз на копию.

## 6. Что сознательно не меняли

- Codex: его driver не умеет fork, отказ прежний, таблица не создаётся.
- Номера в `src/shared/masking/`: engine не выдаёт номер, который видел в тексте, но истории копии он не видит.
- `fork-copy.ts` и `fork-worker.ts`: временный файл с переименованием тоже пришлось бы удалять.

## 7. Как проверено

- `node scripts/vitest-electron.mjs test/contract/session-fork-masking.test.ts` на прежнем коде — exit 1, 15 из 18 красные, среди них все три следствия; на новом — exit 0.
- Он же с `session-fork`, `session-fork-app`, `masking-store`, `node-sessions-account` и `--repeats 9` — exit 0.
- 18 mutant-ов — все красные. 90 файлов test-ов затронутых модулей — exit 0. `pnpm lint`, `pnpm typecheck` — exit 0. gate fast не запускался: полный run — CI.

## Проверить себя

### 1. Почему таблица копируется целиком, хотя копия кончается на раннем сообщении?
Ответ: так номера источника не выдаются заново, а лишние значения остаются на той же машине, в том же файле и к модели не попадают.
Строки: `src/main/masking/store.ts:126-132`

### 2. Диск отказал при записи таблицы копии. Что останется после отказа?
Ответ: ничего: driver удаляет свой transcript, настройки убираются, Node ещё не создан.
Строки: `src/main/vendors/claude/history.ts:53-62`

### 3. Зачем копии отдельный признак для строки о placeholder-ах?
Ответ: непустая таблица раньше значила, что модель строку уже получила; у копии таблица источника есть, а сообщения со строкой в истории может не быть.
Строки: `src/main/agent/session/masking.ts:597-600`
