# Code story — worfy-polish 284: Карточка разрешения Codex называет host и показывает пути без скрытых символов

Kind: pr · Epic: worfy-polish · Ticket: 284 · PR: - · Language: ru

## 1. Что было не так

Карточка запроса сети Codex не называла host и протокол. Имена файлов выводились как есть: перевод строки в имени рисовал
лишний «файл», символ U+202E переставлял буквы. Результат переноса в transcript называл только старый путь, а перенос файла
в папку Card не считался записью в неё.

- Требование: [Что происходит](../issues/284-codex-разрешение-на-session-по-команде-папке-и-виду.md#что-происходит)

## 2. Одна функция, которая показывает скрытое

Code: `src/shared/visible.ts:4-15` · key lines: 5, 7

```ts
/** Control, format (bidi among them) and line-separator characters. */
const HIDDEN = /[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/gu
/** The same but a tab and a line break (`\n`, `\r\n`), which a text of several lines shows as what they are. */
const HIDDEN_IN_LINES = /(?![\t\n]|\r\n)[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/gu

const spelled = (character: string): string => `\\u${(character.codePointAt(0) ?? 0).toString(16).toUpperCase().padStart(4, '0')}`

/** `text` on one line, with every hidden character spelled out: a name, a path, a host. */
export const visible = (text: string): string => text.replace(HIDDEN, spelled)

/** `text` of several lines (a command, indented JSON), with every hidden character but its tabs and line breaks spelled out. */
export const visibleLines = (text: string): string => text.replace(HIDDEN_IN_LINES, spelled)
```

- Что делает: заменяет управляющие символы, символы формата (среди них символы направления) и разделители строк на
  `\uXXXX`. `visibleLines` оставляет табуляцию и перевод строки, `\r\n` в том числе.
- Почему здесь: такая функция уже была внутри карточки, для предложений Profile-а; теперь она нужна и main process-у
  (результат правки), поэтому переехала в `src/shared`. Команду в одну строку превращать нельзя, отсюда вторая форма.
- Без него: в карточке и в transcript было бы две копии одного правила.
- Требование: [Готово, когда](../issues/284-codex-разрешение-на-session-по-команде-папке-и-виду.md#готово-когда)
- Риски и пробелы test-ов: набор символов прежний; невидимые символы вне этих категорий Unicode (например, U+3164) он не
  раскрывает. Файл, в имени которого буквально написано `\u202E`, выглядит так же, как файл с этим символом. Соединитель
  внутри составного emoji в команде виден как `\u200D`.

## 3. Имя файла — всегда одна строка

Code: `src/renderer/session/PermissionCard.tsx:206-217` · key lines: 207, 214

```ts
function filesOf(toolName: string, input: unknown): string[] | null {
  if (toolName !== 'fileChange') return null
  const changes = fields(input)?.changes
  if (!Array.isArray(changes) || changes.length === 0) return null
  const files = changes.map((change) => {
    const path = fields(change)?.path
    const movePath = fields(fields(change)?.kind)?.move_path
    if (typeof path !== 'string') return null
    return typeof movePath === 'string' ? `${visible(path)} → ${visible(movePath)}` : visible(path)
  })
  return files.every((file) => file !== null) ? files : null
}
```

- Что делает: строка на изменение, при переносе — оба пути через стрелку, скрытые символы раскрыты в обоих. Только для
  `fileChange`: инструмент MCP-сервера с полем `changes` показан целиком как JSON.
- Почему здесь: ticket называет `filesOf` в `src/renderer/session/PermissionCard.tsx`.
- Без него: имя с переводом строки показывает файл, которого в запросе нет.
- Требование: [Готово, когда](../issues/284-codex-разрешение-на-session-по-команде-папке-и-виду.md#готово-когда)
- Риски и пробелы test-ов: имя, в котором есть ` → `, карточка отдельно не помечает — так было и раньше.

## 4. Запрос сети доходит до карточки

Code: `src/main/vendors/codex/approvals.ts:90-96` · key lines: 94

```ts
      subject: command ?? `a command (item ${request.params.itemId})`,
      ...(command === null ? {} : { remember: rememberKey(kind ?? 'command', command, cwd, environmentId, network?.host, network?.protocol) }),
      options: options(command !== null),
      toolName: 'commandExecution',
      input: { command, cwd, ...(network ? { network: { host: network.host, protocol: network.protocol } } : {}) },
      title: 'Codex wants to run a command',
      blockedPath: null,
```

- Что делает: кладёт в `input` поле `network` с host-ом и протоколом, когда Codex их прислал. Карточка пишет их строкой
  `Network access to …` под вводом, с командой и без неё.
- Почему здесь: ticket называет `approvalAsk` в `src/main/vendors/codex/approvals.ts`.
- Без него: у запроса без команды host виден только внутри идентификатора запроса.
- Требование: [Готово, когда](../issues/284-codex-разрешение-на-session-по-команде-папке-и-виду.md#готово-когда)
- Риски и пробелы test-ов: карточка проверена на том же `input`, что отдаёт `approvalAsk`, но двумя отдельными test-ами. Без
  команды ввод остаётся JSON-ом, и host стоит в нём ещё раз. Описание запроса, оставленного владельцу, host больше не
  повторяет (`parkedCard`).

## 5. Результат переноса называет оба пути

Code: `src/main/vendors/codex/items.ts:185-188` · key lines: 186

```ts
function changeLine({ path, kind }: FileUpdateChange): string {
  const movePath = kind.type === 'update' ? kind.move_path : null
  return `${kind.type} ${visible(path)}${typeof movePath === 'string' ? ` → ${visible(movePath)}` : ''}`
}
```

- Что делает: строка результата правки — вид изменения и путь, у переноса `откуда → куда`.
- Почему здесь: ticket называет `src/main/vendors/codex/items.ts`.
- Без него: из transcript не узнать, куда ушёл файл.
- Требование: [Готово, когда](../issues/284-codex-разрешение-на-session-по-команде-папке-и-виду.md#готово-когда)
- Риски и пробелы test-ов: форма `move_path` взята из типов протокола; живой записи переноса в проекте нет.

## 6. Перенос в папку Card — запись в неё

Code: `src/main/vendors/codex/mcp.ts:403-411` · key lines: 409

```ts
function writtenPaths(event: Extract<AgentEvent, { type: 'tool_use' }>): string[] {
  if (event.name !== 'fileChange') return []
  const changes = (event.input as { changes?: unknown } | null)?.changes
  if (!Array.isArray(changes)) return []
  return changes.flatMap((change: unknown) => {
    const { path, kind } = (change ?? {}) as { path?: unknown; kind?: { move_path?: unknown } | null }
    return [path, kind?.move_path].filter((each) => typeof each === 'string')
  })
}
```

- Что делает: отдаёт путь изменения и путь, куда файл переносят. По ним worfy записывает Session последним редактором Card.
- Почему здесь: ticket называет `writtenPaths` в `src/main/vendors/codex/mcp.ts`.
- Без него: сообщение из Card уходит не той Session, которая положила туда файл.
- Требование: [Готово, когда](../issues/284-codex-разрешение-на-session-по-команде-папке-и-виду.md#готово-когда)
- Риски и пробелы test-ов: как и запись, перенос считается, когда правка началась: отклонённый перенос тоже попадёт в счёт.

## 7. Что сознательно не меняли

- Уведомление о переносе (`src/main/notify.ts`): эти строки правит PR #3263, пункт ticket-а остаётся открытым.
- Ключ «Accept for this Session» и `subject` запроса: `subject` хранится как есть, скрытое раскрывает карточка.
- Описание вызова, которое пишет сам агент: оно показано как написано.

## 8. Как проверено

- `node scripts/vitest-electron.mjs test/unit/permission-card.test.tsx test/unit/codex-items.test.ts test/contract/codex-session-mcp.test.ts --repeats 9` —
  exit 0; до правки новые test-ы были красными.
- Mutants: сеть только с командой (в карточке и в `approvalAsk`), новый путь без `visible`, `\r\n` как скрытый символ,
  старый путь без `visible`, обратное условие `move_path`,
  обратное условие удаления, host снова в описании, `writtenPaths` без нового и без старого пути — каждый даёт красный test.
- `pnpm lint`, `pnpm typecheck` — exit 0. gate fast не запускался: полный набор гоняет CI.

## Проверить себя

1. Почему у команды и у имени файла разные функции?
   - Строки: `src/shared/visible.ts:4-15`
   - Ответ: перевод строки в команде — часть её вида и остаётся; в имени файла он нарисовал бы лишний «файл» и раскрывается.
2. Что попадает в `input` запроса сети без команды?
   - Строки: `src/main/vendors/codex/approvals.ts:90-96`
   - Ответ: `command` и `cwd` равны `null`, а `network` несёт host и протокол; по нему карточка пишет строку о сети.
3. Почему перенос файла из папки Card тоже делает Session её последним редактором?
   - Строки: `src/main/vendors/codex/mcp.ts:403-411`
   - Ответ: функция отдаёт оба пути, старый и новый; старый лежит в папке Card.
