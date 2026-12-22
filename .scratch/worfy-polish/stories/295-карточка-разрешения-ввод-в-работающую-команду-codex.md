# Code story — worfy-polish 295: Карточка разрешения: ввод в работающую команду Codex назван своими словами

Kind: pr · Epic: worfy-polish · Ticket: 295 · PR: - · Language: ru

## 1. Что было не так

Codex просит разрешение на новую команду и на ввод в уже работающую, а карточка в обоих случаях писала «Codex wants to run
a command». О запросе сети без команды карточка и Ask называли host, а status block и уведомление — нет.

- Требование: [Что происходит](../issues/295-карточка-разрешения-ввод-в-работающую-команду-codex.md#что-происходит)

## 2. Признак ввода в запросе

Code: `src/main/vendors/codex/approvals.ts:95-97` · key lines: 97

```ts
      toolName: 'commandExecution',
      input: { command, cwd, ...(stdin ? { stdin } : {}), ...(network ? { network: { host: network.host, protocol: network.protocol } } : {}) },
      title: stdin ? 'Codex wants to send input to a running command' : 'Codex wants to run a command',
```

- Что делает: кладёт в `input` признак `stdin: true` и ставит свой заголовок.
- Почему здесь: ticket называет этот файл; раньше `kind` в `input` не попадал. Признак — boolean, потому что тексты `input` для Linked machine меняет Masking.
- Без него: ни одно место показа не отличит ввод от запуска.
- Требование: [Готово, когда](../issues/295-карточка-разрешения-ввод-в-работающую-команду-codex.md#готово-когда)
- Риски и пробелы test-ов: новый вид запроса Codex, кроме `command` и `writeStdin`, получит прежний заголовок. Что именно Codex кладёт в `command` такого запроса, на настоящем Codex не проверено.

## 3. Одни слова на все места

Code: `src/shared/agent/codex-request.ts:38-45` · key lines: 41, 43

```ts
/** The words of a request that is not to run its command; null for any other, which its reader names by its tool and command. */
export function codexRequestWords(toolName: string, input: unknown): CodexRequestWords | null {
  const command = fieldsOf(input)['command']
  if (isStdin(toolName, input)) return { name: STDIN_WORDS, words: (mask) => (typeof command === 'string' ? `${STDIN_WORDS}: ${visibleLines(mask(command))}` : STDIN_WORDS) }
  const network = networkOf(toolName, input)
  if (typeof command === 'string' || network === null) return null
  return { name: 'Network access', words: (mask) => networkWords(network, mask) }
}
```

- Что делает: даёт слова запроса, который просит не запуск своей команды: ввод или сеть без команды. Для остальных — `null`.
- Почему здесь: ticket просит один смысл на карточке, в Ask-е, в уведомлении и в status block-е; их код лежит в main, shared и renderer, поэтому модуль в `src/shared`.
- Без него: каждое место называло бы запрос по-своему, как и было.
- Требование: [Готово, когда](../issues/295-карточка-разрешения-ввод-в-работающую-команду-codex.md#готово-когда)
- Риски и пробелы test-ов: сеть с командой названа командой; host и протокол тогда только на карточке. Об этом говорит test уведомления.

## 4. Уведомление

Code: `src/main/notify.ts:408-413` · key lines: 411, 412

```ts
        const said = codexRequestWords(toolName, input)
        tell(
          parked === undefined
            ? (mask) => `Needs permission: ${said === null ? `${mask(toolName)} ${inputLine(toolName, input, mask)}` : said.words(mask)}`
            : (mask) => `Parked: ${said === null ? mask(toolName) : said.name} in ${this.titleOf(sessionId)}`,
        )
```

- Что делает: называет запрос этими словами; отложенный Auto-approval запрос — только именем, без ввода и host-а.
- Почему здесь: ticket называет этот файл. Отложенный запрос и раньше не показывал команду: уведомление видно на экране блокировки.
- Без него: в уведомлении стоял бы JSON с `"stdin":true`.
- Требование: [Готово, когда](../issues/295-карточка-разрешения-ввод-в-работающую-команду-codex.md#готово-когда)
- Риски и пробелы test-ов: показ уведомления системой не проверялся.

## 5. Что сознательно не меняли

- Заголовок запроса сети без команды: на карточке без причины от Codex он прежний, строка о сети стоит под ним.
- Скрытые символы в обычной команде: Ask показывает её как есть. Ticket говорит о host-е.

## 6. Как проверено

- `node scripts/vitest-electron.mjs` с `codex-items`, `permission-card`, `linked-texts`, `app-orchestrators` и `--repeats 9`: exit 0.
- Восемь mutant-ов (признак, слова, порядок Masking и `\uXXXX`, status block, отложенный запрос) — все красные.

## Проверить себя

### 1. Почему признак ввода — boolean, а не текст `writeStdin`?
Ответ: тексты `input` для Linked machine проходят Masking, и слово из списка Project-а стало бы именем. Boolean доходит как есть.
Строки: `src/main/vendors/codex/approvals.ts:95-97`

### 2. Почему отложенный запрос назван без host-а и ввода?
Ответ: такое уведомление не цитирует запрос, как не цитировало команду: у слов есть отдельное поле `name` без текстов агента.
Строки: `src/main/notify.ts:408-413`
