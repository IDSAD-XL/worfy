# Code story — worfy-habits 04: Чат и история показывают сообщение без MODEL_LINE Masking-а

Kind: pr · Epic: worfy-habits · Ticket: 04 · PR: - · Language: ru

## 1. Что было не так

Masking дописывает `MODEL_LINE` в конец первого замаскированного сообщения Session-а, только для модели. Transcript
Claude и thread Codex хранят текст, который получила модель, — со строкой. Чат при повторном открытии читал его как
есть: владелец видел в своём сообщении чужую английскую фразу, а живое эхо Claude Code не совпадало с `prompt` и могло
показать сообщение дважды.

- Требование: [Что происходит](../issues/04-model-line-в-истории.md#что-происходит)

## 2. Одна функция выреза — в shared, только из конца и только у замаскированного сообщения

Code: `src/shared/masking/model-line.ts:23-30` · key lines: 24, 26, 27, 28, 29

```ts
export function withoutModelLine(text: string): string {
  const { typed, files } = attachmentLines(text)
  // attachmentLines takes whole paragraphs off the end, so `typed` is where `text` starts.
  const lines = text.slice(typed.length)
  const own = typed === MODEL_LINE ? '' : typed.endsWith(`${BEFORE_LINE}${MODEL_LINE}`) ? typed.slice(0, -(BEFORE_LINE.length + MODEL_LINE.length)) : null
  if (own === null || (own.match(PLACEHOLDER) === null && files.length === 0)) return text
  return own === '' ? lines.slice(BEFORE_LINE.length) : `${own}${lines}`
}
```

- Что делает: отделяет строки `Attached files: …` / `Attached images: …`, которые `messageText` пишет после текста
  (а значит после `MODEL_LINE`), и убирает `MODEL_LINE` с разделителем `\n\n` из конца набранного текста — только если
  в остальном есть placeholder или строка `Attached files`. Сообщение из одной строки (Masking пишет её без
  разделителя, когда текст пуст) становится пустым.
- Почему здесь: Ticket велит одну функцию «рядом с `MODEL_LINE` или в общем коде разбора». Вырезают и main (parse.ts,
  Codex history), и renderer (store.ts), а `src/shared` не может импортировать `src/main` (правило process-boundary в
  `eslint.config.js`). Поэтому `MODEL_LINE` переехал из `src/main/agent/session/masking.ts` сюда, masking.ts его
  реэкспортирует. Условие повторяет `SessionMasker.modelLineFor`: строка идёт только с placeholder-ом или файлом,
  замаскированным в копию.
- Без него: каждый читатель резал бы по-своему; вырез «откуда угодно» съел бы слова владельца, а вырез без условия — его
  собственный последний абзац с той же фразой.
- Требование: [Что делаем, п. 1 и 3](../issues/04-model-line-в-истории.md#что-делаем)
- Риски и пробелы test-ов: сообщение с placeholder-ом, которое владелец сам закончил абзацем ровно с текстом
  `MODEL_LINE`, в истории потеряет его — отличить нельзя, текст тот же. Строка `Attached files` без замаскированной копии
  тоже разрешает вырез: шире, чем условие Masking-а.

## 3. Slash command: аргументы — тоже часть сообщения

Code: `src/shared/masking/model-line.ts:36-41` · key lines: 37, 38, 39, 40

```ts
export function commandArgsWithoutModelLine(name: string, args: string): string {
  const head = `${name}${BEFORE_LINE}`
  const cut = withoutModelLine(`${head}${args}`)
  if (cut === name) return ''
  return cut.startsWith(head) ? cut.slice(head.length) : args
}
```

- Что делает: режет строку из `<command-args>`, считая имя команды частью сообщения: placeholder в имени
  (`/x:‹API_KEY_1›`) тоже разрешает вырез, а аргументы, которые были одной строкой, становятся пустыми.
- Почему здесь: рядом с `withoutModelLine`, чтобы разбор transcript-а и Flight Recorder резали одинаково.
- Без него: история показывала бы строку в аргументах команды, `joinPastAndLive` не узнал бы повтор живого prompt-а и
  показал бы сообщение дважды.
- Требование: [Что делаем, п. 1–2](../issues/04-model-line-в-истории.md#что-делаем)
- Риски и пробелы test-ов: not recorded.

## 4. Claude: там, где запись становится notice `user` или `command`

Code: `src/shared/transcript/parse.ts:176-183` · key lines: 178, 183

```ts
  const command = tag(trimmed, 'command-name')
  // A slash command's arguments are the rest of the message, the line Masking added for the model too (worfy-habits ticket 04).
  if (command !== undefined) return [{ type: 'command', name: command, args: commandArgsWithoutModelLine(command, tag(trimmed, 'command-args') ?? '') }]
  const local = LOCAL_COMMAND.exec(text)
  if (local) return [{ type: 'notice', kind: 'local_command', text: local[2] ?? '' }]
  // Text the harness injected (a skill's body, a reminder) is marked `isMeta`, as the SDK marks it synthetic. The user's
  // own message is shown without the line Masking added for the model (worfy-habits ticket 04).
  return [record.isMeta === true ? { type: 'notice', kind: 'synthetic', text } : { type: 'notice', kind: 'user', text: withoutModelLine(text) }]
```

- Что делает: `userString` — единственное место разбора transcript-а Claude, где запись пользователя становится notice
  `user` или `command` (строкой, text-блоком, `queued_command`). Вырез идёт до `withAttachments`, поэтому строки
  вложений после него разбираются как раньше.
- Почему здесь: Ticket называет `src/shared/transcript/parse.ts`; через этот разбор читают чат, поиск
  (`claude-home/search.ts`), название Session-а (`registry.ts` `firstPrompt`), turns и Fork from here — все получают
  текст без строки.
- Без него: история Claude и Session, созданная Fork from here, показывали бы фразу.
- Требование: [Что делаем, п. 1 и 4](../issues/04-model-line-в-истории.md#что-делаем)
- Риски и пробелы test-ов: synthetic (`isMeta`) не режется — Masking их не пишет.

## 5. Codex: текст сообщения и название thread-а

Code: `src/main/vendors/codex/history.ts:100-109` · key lines: 101, 108

```ts
function userText(item: Extract<ThreadItem, { type: 'userMessage' }>): string {
  const text = item.content
    .flatMap((input) => {
      if (input.type === 'text') return [input.text]
      if (input.type === 'skill' && !item.content.some((each) => each.type === 'text' && each.text.includes(`$${input.name}`))) return [`$${input.name}`]
      return []
    })
    .join('\n')
  return withoutModelLine(text)
}
```

- Что делает: notice `user` истории Codex — без строки; строки вложений в тексте остаются (их, как и раньше,
  отделяет renderer). Тот же вырез стоит на `thread.preview` в `titleOf`: Codex берёт название из первого сообщения.
- Почему здесь: Ticket называет `src/main/vendors/codex/history.ts`; название Session-а — п. 4 «Что делаем».
- Без него: история Codex и короткое название thread-а показывали бы фразу.
- Требование: [Что делаем, п. 1 и 4](../issues/04-model-line-в-истории.md#что-делаем)
- Риски и пробелы test-ов: `description` Subagent-а Codex (`subagents.ts`) берёт `preview` дочернего thread-а — его
  текст пишет родительский агент, не Masking; не режется.

## 6. Живое эхо: сравнение и с вырезанным, и с исходным текстом

Code: `src/renderer/session/store.ts:549-554` · key lines: 553, 554

```ts
      default: {
        // Claude Code's echo of the user's message holds what the model got: without the line Masking added for it,
        // it compares with the `prompt` and shows as the person wrote it (worfy-habits ticket 04). The uncut text
        // compares too: a message the person ended with the same sentence, the line given before, got none.
        const shown: AgentEvent = event.type === 'notice' && event.kind === 'user' ? { ...event, text: withoutModelLine(event.text) } : event
        if (event.type === 'notice' && shown.type === 'notice' && shown.kind === 'user' && log.echo !== null && (shown.text === log.echo || event.text === log.echo)) return { ...log, echo: null }
```

- Что делает: живой notice `user` (эхо SDK, `mapUser` в `src/shared/vendors/claude/events.ts`) режется; эхо
  отбрасывается, если с `prompt` совпал вырезанный текст или исходный, иначе показывается вырезанный.
- Почему здесь: Ticket называет `src/renderer/session/store.ts` и п. 2 «Сравнение эха — по тексту после выреза».
  Исходный текст сравнивается для сообщения с placeholder-ом, которое владелец сам закончил той же фразой, когда строка
  уже была дана раньше: Masking тогда ничего не добавил, а вырез снял бы его собственный абзац.
- Без него: эхо с `MODEL_LINE` не равно `prompt` без неё — сообщение дважды.
- Требование: [Что делаем, п. 2](../issues/04-model-line-в-истории.md#что-делаем)
- Риски и пробелы test-ов: not recorded.

## 7. Flight Recorder: prompt Wave-а с Masking-ом

Code: `src/shared/flight-recorder/from-transcript.ts:129-136` · key lines: 133, 135

```ts
function promptOf(record: Json): string | null {
  const text = record.type === 'queue-operation' && record.operation === 'enqueue' ? str(record.content) : userText(record)
  if (text === undefined || text === null) return null
  const name = /<command-name>([\s\S]*?)<\/command-name>/u.exec(text)?.[1]?.trim()
  if (name === undefined) return withoutModelLine(text.trim())
  const args = /<command-args>([\s\S]*?)<\/command-args>/u.exec(text)?.[1]?.trim() ?? ''
  return `${name} ${commandArgsWithoutModelLine(name, args)}`.trim()
}
```

- Что делает: Flight Recorder читает сырой текст transcript-а сам, не через `parse.ts`; `wavePromptTimes` сравнивает
  этот prompt с текстом, который отправил Wave, — теперь без строки.
- Почему здесь: `promptOf` — единственное место, где Flight Recorder берёт prompt для поиска Session-а Wave-а. Начало
  turn-а (`startTurn` из `userText`) ищет в тексте только Ticket-ы, а `MODEL_LINE` их не называет — не тронуто.
- Без него: Session Wave-а с замаскированным prompt-ом не находилась бы по тексту.
- Требование: [Что делаем, п. 4](../issues/04-model-line-в-истории.md#что-делаем)
- Риски и пробелы test-ов: not recorded.

## 8. Что сознательно не меняли

Код Habit-ов не тронут (бриф). `mapUser` в `src/shared/vendors/claude/events.ts` вне следа Ticket-а: живое эхо режет
store. Русский перевод `docs/features/ru/masking.md` не правился (ADR-0088): правлена английская страница. Test-ы store
лежат в `test/unit/masking-model-line-echo.test.tsx`: `tsconfig.test.node.json` не берёт `src/renderer`.

## 9. Как проверено

`node scripts/vitest-electron.mjs test/unit/masking-model-line-history.test.ts test/unit/masking-model-line-echo.test.tsx`
— до правок раунда 2 exit 1 (5 красных), после — exit 0, и с `--repeats 9` (store пустеет перед каждым test-ом) —
exit 0. 67 test-файлов модулей parse.ts, store.ts, codex/history.ts,
masking.ts и Flight Recorder — exit 0; `pnpm typecheck` — exit 0. Mutant-ы: вырез из любого места, вырез без отделения
строк вложений, вырез без условия placeholder-а, эхо только по вырезанному тексту, `promptOf` без выреза, аргументы
команды без выреза — каждый роняет test.

## Проверить себя

### 1. Почему вырез не может просто проверить `text.endsWith(MODEL_LINE)`?

Ответ: `messageText` пишет строки вложений после текста, в котором уже стоит `MODEL_LINE`, — у сообщения с файлом
строка не в конце всего текста, а в конце набранной части.

Строки: `src/shared/masking/model-line.ts:24-27`

### 2. Почему сообщение «что это значит?» с той же фразой последним абзацем остаётся целым?

Ответ: в нём нет placeholder-а и строки `Attached files`, а без них Masking строку не добавляет — значит, фраза написана
владельцем.

Строки: `src/shared/masking/model-line.ts:28`

### 3. Зачем store сравнивает эхо ещё и с невырезанным текстом?

Ответ: если строка уже была дана раньше, а владелец сам закончил сообщение с placeholder-ом той же фразой, его `prompt`
содержит фразу, и вырезанное эхо с ним не совпало бы.

Строки: `src/renderer/session/store.ts:553-554`
