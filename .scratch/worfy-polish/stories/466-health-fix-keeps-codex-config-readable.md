# Code story — worfy-polish 466: Health check: Fix не портит config.toml Codex, и строки говорят причину один раз

Kind: pr · Epic: worfy-polish · Ticket: 466 · PR: - · Language: ru

## 1. Что было не так

Концом верхнего уровня `config.toml` считалась первая строка, которая начинается с `[`, даже внутри строки в несколько строк или массива. Ключ ниже такой строки не был виден: Health check просил ненужный Fix, а Fix ставил ключ второй раз, и Codex с таким файлом не запускается. Ещё два дефекта: «Couldn't check: Couldn't check: …» и окно First run, которое открывалось по устаревшему ответу проверки.

- Требование: [Что происходит и что делаем](../issues/466-health-fix-keeps-codex-config-readable.md#что-происходит-и-что-делаем)

## 2. Где кончается значение

Code: `src/main/vendors/account-folders.ts:76-94` · key lines: 84, 86, 88, 90

```ts
    const key = next(KEY)
    if (key === null) throw byHand(text, from, 'cannot be read')
    const valueAt = at
    /** The brackets that close the arrays and inline tables open here. */
    const open: string[] = []
    while (at < text.length) {
      const pieceAt = at
      const piece = next(VALUE)?.[0]
      if (piece === '\n' && open.length === 0) break
      if (piece === '[' || piece === '{') open.push(piece === '[' ? ']' : '}')
      else if (piece === undefined || ((piece === ']' || piece === '}') && open.pop() !== piece)) throw byHand(text, pieceAt, 'cannot be read')
    }
    if (open.length > 0) throw byHand(text, from, 'cannot be read')
    if (key[1]?.replace(/^["']|["']$/gu, '') !== MCP_STORE_KEY) continue
    if (setting !== null) throw byHand(text, from, `sets ${MCP_STORE_KEY} once more`)
    const value = text.slice(valueAt, at).trim()
    setting = { from, to: at - (/\r?\n$/u.exec(text.slice(from, at))?.[0].length ?? 0), value }
  }
}
```

- Что делает: читает верхний уровень ключ за ключом. Конец строки заканчивает значение, только когда закрыты все скобки; строки и комментарии `VALUE` берёт целиком, поэтому `[` в них ничего не значит. Незакрытое значение и второй такой же ключ — отказ с номером строки.
- Почему здесь: файл назван в ticket-е. Разбор границ написан здесь, потому что TOML-парсера среди зависимостей нет.
- Без него: ключ после `[Style] short answers` не найден, и Fix добавляет второй.
- Требование: [Что происходит и что делаем](../issues/466-health-fix-keeps-codex-config-readable.md#что-происходит-и-что-делаем)
- Риски и пробелы test-ов: это не полный парсер, часть других ошибок TOML он пропускает. Сверка с `tomllib` на случайных файлах сделана вручную, в CI её нет.

## 3. Запись или отказ

Code: `src/main/vendors/account-folders.ts:119-125` · key lines: 121, 123

```ts
export function withCodexMcpFileStore(text: string): string {
  if (text.startsWith(BOM)) return `${BOM}${withCodexMcpFileStore(text.slice(BOM.length))}`
  const setting = mcpStoreSetting(text)
  if (isFileStore(setting?.value)) return text
  if (setting !== null) return `${text.slice(0, setting.from)}${CODEX_MCP_OAUTH_FILE_STORE}${text.slice(setting.to)}`
  return `${CODEX_MCP_OAUTH_FILE_STORE}${/\r?\n/u.exec(text)?.[0] ?? '\n'}${text}`
}
```

- Что делает: заменяет значение на месте, от ключа до конца его последней строки, или ставит строку первой. Ошибка чтения выходит отсюда до записи файла.
- Почему здесь: через эту функцию идёт запись `useCodexMcpFileStore`, названная в ticket-е.
- Без него: файл с двумя ключами получал бы ещё одну правку и оставался нечитаемым.
- Требование: [Что происходит и что делаем](../issues/466-health-fix-keeps-codex-config-readable.md#что-происходит-и-что-делаем)
- Риски и пробелы test-ов: проверяется прежний текст, а не новый. Fix добавляет ключ, только когда его нет, поэтому второго он не создаёт. Комментарий на строке самого ключа при замене уходит, как и раньше.

## 4. «Couldn't check» один раз

Code: `src/shared/ipc/first-run.ts:211-214` · key lines: 212

```ts
export function uncheckedText({ detail }: Pick<Check, 'detail'>): string {
  const reason = detail.replace(/^Couldn't check:/u, '').trim()
  return `Couldn't check: ${reason === '' ? 'no answer' : reason}`
}
```

- Что делает: убирает эти слова из начала причины и говорит их сам; пустая причина — «no answer».
- Почему здесь: ticket просит одно правило на `FirstRunChecks.tsx` и `Sidebar.tsx`; оба уже берут типы из этого файла.
- Без него: слова стоят дважды, потому что main тоже начинает с них свои причины.
- Требование: [Что происходит и что делаем](../issues/466-health-fix-keeps-codex-config-readable.md#что-происходит-и-что-делаем)
- Риски и пробелы test-ов: тексты в main не менялись, их печатает и скрипт проверок. Окно Electron не запускалось.

## 5. Старт решает по тому, что покажет

Code: `src/main/ipc/first-run.ts:416-419` · key lines: 416, 417

```ts
    const report = remember(await localReport())
    const fresh = report.checks.some((check) => opensAtStart(check) && !mark.failing.includes(check.id))
    void health.checkNetwork()
    return { show: fresh, firstTime: false, report }
```

- Что делает: берёт отчёт после `setChecks`, где новый ответ о строке уже заменил старый, и по нему решает, открыть ли окно.
- Почему здесь: место названо в ticket-е.
- Без него: Harness, установленный во время первой проверки, всё равно открывает окно, и оно показывает, что всё в порядке.
- Требование: [Что происходит и что делаем](../issues/466-health-fix-keeps-codex-config-readable.md#что-происходит-и-что-делаем)
- Риски и пробелы test-ов: строки Project-а, сети и сообщений в этом отчёте есть, но окно не открывают: у них `opensFirstRun: false`. Сеть старт не ждёт, `checkNetwork` идёт без `await`.

## 6. Как проверено

- 16 test-ов красные без исправления, по каждому пункту есть свои.
- `node scripts/vitest-electron.mjs --repeats 9` на четырёх изменённых файлах test-ов: exit 0.
- `node scripts/vitest-electron.mjs` на 55 файлах затронутых модулей: exit 0.
- `pnpm typecheck`: exit 0; `eslint` на изменённых файлах: exit 0. 13 mutant-ов красные.
- Вручную: 60 000 случайных файлов против Python `tomllib`. Все 47 648 верных остались верными, изменился только ключ.

- Требование: [Готово, когда](../issues/466-health-fix-keeps-codex-config-readable.md#готово-когда)

## Проверить себя

### 1. Почему строка `[Style] short answers` больше не считается началом таблицы?
Ответ: таблица ищется только там, где может начаться новый ключ, а строка в несколько строк читается одним куском до закрывающих кавычек.
Строки: `src/main/vendors/account-folders.ts:76-87`

### 2. Что увидит человек, если ключ в файле уже стоит дважды?
Ответ: Fix ничего не запишет и назовёт номер второй строки; содержимого файла в тексте нет.
Строки: `src/main/vendors/account-folders.ts:55-56`, `src/main/vendors/account-folders.ts:90`

### 3. Почему старт не ждёт сеть, хотя решает по общему отчёту?
Ответ: сетевые строки добавляет `checkNetwork`, и он запускается после решения, без ожидания.
Строки: `src/main/ipc/first-run.ts:416-419`
