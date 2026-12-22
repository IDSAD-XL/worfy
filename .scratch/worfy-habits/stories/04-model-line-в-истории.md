# Code story — worfy-habits 04: Чат и история показывают сообщение без MODEL_LINE Masking-а

Kind: pr · Epic: worfy-habits · Ticket: 04 · PR: - · Language: ru

## 1. Что было не так

Masking дописывает `MODEL_LINE` в конец первого замаскированного сообщения Session-а, только для модели. Transcript
Claude и thread Codex хранят текст, который получила модель, — со строкой. Чат при повторном открытии читал его как
есть: владелец видел в своём сообщении чужую английскую фразу, а живое эхо Claude Code не совпадало с `prompt` и могло
показать сообщение дважды.

- Требование: [Что происходит](../issues/04-model-line-в-истории.md#что-происходит)

## 2. Одна функция выреза — в shared, только из конца

Code: `src/shared/masking/model-line.ts:20-27` · key lines: 21, 23, 24, 25, 26

```ts
export function withoutModelLine(text: string): string {
  const { typed } = attachmentLines(text)
  // attachmentLines takes whole paragraphs off the end, so `typed` is where `text` starts.
  const lines = text.slice(typed.length)
  if (typed === MODEL_LINE) return lines.slice(BEFORE_LINE.length)
  if (!typed.endsWith(`${BEFORE_LINE}${MODEL_LINE}`)) return text
  return `${typed.slice(0, -(BEFORE_LINE.length + MODEL_LINE.length))}${lines}`
}
```

- Что делает: отделяет строки `Attached files: …` / `Attached images: …`, которые `messageText` пишет после текста
  (а значит после `MODEL_LINE`), и убирает `MODEL_LINE` с разделителем `\n\n` только из конца набранного текста.
  Сообщение из одной строки (Masking пишет её без разделителя, когда текст пуст) становится пустым. Та же фраза в
  середине — слова владельца, остаются.
- Почему здесь: Ticket велит одну функцию «рядом с `MODEL_LINE` или в общем коде разбора». Вырезают и main (parse.ts,
  Codex history), и renderer (store.ts), а `src/shared` не может импортировать `src/main` (правило process-boundary в
  `eslint.config.js`). Поэтому `MODEL_LINE` переехал из `src/main/agent/session/masking.ts` сюда, masking.ts его
  реэкспортирует.
- Без него: каждый читатель резал бы по-своему; вырез «откуда угодно» съел бы слова владельца.
- Требование: [Что делаем, п. 1 и 3](../issues/04-model-line-в-истории.md#что-делаем)
- Риски и пробелы test-ов: сообщение, которое владелец сам закончил абзацем ровно с текстом `MODEL_LINE`, тоже потеряет
  его — отличить нельзя, текст тот же.

## 3. Claude: там, где запись становится notice `user`

Code: `src/shared/transcript/parse.ts:180-182` · key lines: 182

```ts
  // Text the harness injected (a skill's body, a reminder) is marked `isMeta`, as the SDK marks it synthetic. The user's
  // own message is shown without the line Masking added for the model (worfy-habits ticket 04).
  return [record.isMeta === true ? { type: 'notice', kind: 'synthetic', text } : { type: 'notice', kind: 'user', text: withoutModelLine(text) }]
```

- Что делает: `userString` — единственное место разбора transcript-а Claude, где запись пользователя становится notice
  `user` (и строкой, и text-блоком, и `queued_command`). Вырез идёт до `withAttachments`, поэтому строки вложений
  после него разбираются как раньше.
- Почему здесь: Ticket называет `src/shared/transcript/parse.ts`; через этот разбор читают чат, поиск
  (`claude-home/search.ts`), название Session-а (`registry.ts` `firstPrompt`), turns, Flight Recorder и Fork from here —
  все получают текст без строки.
- Без него: история Claude и Session, созданная Fork from here, показывали бы фразу.
- Требование: [Что делаем, п. 1 и 4](../issues/04-model-line-в-истории.md#что-делаем)
- Риски и пробелы test-ов: synthetic (`isMeta`) не режется — Masking их не пишет.

## 4. Codex: текст сообщения и название thread-а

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
  отделяет renderer). Тот же вырез стоит на `thread.preview` в `titleOf` (строка 81): Codex берёт название из первого
  сообщения.
- Почему здесь: Ticket называет `src/main/vendors/codex/history.ts`; название Session-а — п. 4 «Что делаем».
- Без него: история Codex и короткое название thread-а показывали бы фразу.
- Требование: [Что делаем, п. 1 и 4](../issues/04-model-line-в-истории.md#что-делаем)
- Риски и пробелы test-ов: `description` Subagent-а Codex (`subagents.ts`) берёт `preview` дочернего thread-а — его
  текст пишет родительский агент, не Masking; не режется.

## 5. Живое эхо: сравнение после выреза

Code: `src/renderer/session/store.ts:549-555` · key lines: 552, 553, 554

```ts
      default: {
        // Claude Code's echo of the user's message holds what the model got: without the line Masking added for it,
        // it compares with the `prompt` and shows as the person wrote it (worfy-habits ticket 04).
        const shown: AgentEvent = event.type === 'notice' && event.kind === 'user' ? { ...event, text: withoutModelLine(event.text) } : event
        if (shown.type === 'notice' && shown.kind === 'user' && log.echo !== null && shown.text === log.echo) return { ...log, echo: null }
        const appended = append(log, shown, isHeld(sessionId))
        const steps = stepsAfter(sessionId, appended.steps ?? log.steps, shown)
```

- Что делает: живой notice `user` (эхо SDK, `mapUser` в `src/shared/vendors/claude/events.ts`) режется до сравнения
  с `echo`; совпал — отброшен, не совпал — показан без строки.
- Почему здесь: Ticket называет `src/renderer/session/store.ts` и п. 2 «Сравнение эха — по тексту после выреза».
- Без него: эхо с `MODEL_LINE` не равно `prompt` без неё — сообщение дважды.
- Требование: [Что делаем, п. 2](../issues/04-model-line-в-истории.md#что-делаем)
- Риски и пробелы test-ов: not recorded.

## 6. Что сознательно не меняли

Код Habit-ов не тронут (бриф). `mapUser` в `src/shared/vendors/claude/events.ts` вне следа Ticket-а: живое эхо режет
store. Русский перевод `docs/features/ru/masking.md` не правился (ADR-0088): правлена английская страница.

## 7. Как проверено

`node scripts/vitest-electron.mjs test/unit/masking-model-line-history.test.ts` — до правки exit 1 (7 из 9 красные),
после — exit 0. 67 test-файлов модулей parse.ts, store.ts, codex/history.ts, masking.ts — exit 0. Mutant «вырез из любого
места» и mutant «без отделения строк вложений» — каждый роняет test.

## Проверить себя

### 1. Почему вырез не может просто проверить `text.endsWith(MODEL_LINE)`?

Ответ: `messageText` пишет строки вложений после текста, в котором уже стоит `MODEL_LINE`, — у сообщения с файлом
строка не в конце всего текста, а в конце набранной части.

Строки: `src/shared/masking/model-line.ts:21-25`

### 2. Почему функция выреза лежит в `src/shared`, а не в `masking.ts` рядом с Masking-ом?

Ответ: её вызывает и renderer (store.ts), и общий разбор transcript-а, а им нельзя импортировать `src/main`.

Строки: `src/renderer/session/store.ts:552-553`
