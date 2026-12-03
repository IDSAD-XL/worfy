# Code story — worfy-polish 206: Иконки Copy и Fork под сообщением, как в Claude Code

Kind: pr · Epic: worfy-polish · Ticket: 206 · PR: - · Language: ru

## 1. Что было не так

«Fork from here» была текстовой кнопкой поверх верхнего угла сообщения, а скопировать сообщение целиком было нельзя.

- Требование: [Что происходит](../issues/206-иконки-copy-и-fork-под-сообщением.md#что-происходит)

## 2. Иконки без функций на строку

Code: `src/renderer/session/Transcript.tsx:218-225` · key lines: 221

```tsx
function MessageActions({ item, lines, fork }: { item: TranscriptItem; lines: boolean; fork: boolean }) {
  return (
    <div className="w-tr__actions">
      {copyText(item, lines) !== '' ? COPY_ACTION : null}
      {fork ? FORK_ACTION : null}
    </div>
  )
}
```

- Что делает: рисует под сообщением блок с Copy (есть что копировать) и Fork (можно сделать fork). Обе кнопки — константы модуля без обработчиков; какая это иконка, говорит `data-message-action`.
- Почему здесь: Ticket называет `Transcript.tsx` и требует, чтобы на строку не было ни функции, ни state.
- Без него: иконок нет; блок без иконок остаётся, чтобы место под ними было всегда.
- Требование: [Что строить](../issues/206-иконки-copy-и-fork-под-сообщением.md#что-строить)
- Риски и пробелы test-ов: рисунок иконок test не проверяет, его смотрит владелец.

## 3. Один обработчик клика

Code: `src/renderer/session/Transcript.tsx:1186-1205` · key lines: 1187

```tsx
  const onAction = (event: ReactMouseEvent) => {
    const button = event.target instanceof Element ? event.target.closest('[data-message-action]') : null
    const at = index.get(button?.closest('[data-item]')?.getAttribute('data-item') ?? '')
    const item = at === undefined ? undefined : items[at]
    if (button === null || item === undefined) return
    if (button.getAttribute('data-message-action') === 'fork') {
      if ((item.kind === 'prompt' || item.kind === 'text') && item.recordUuid !== undefined) props.onFork?.(item.recordUuid)
      return
    }
    void globalThis.navigator?.clipboard
      ?.writeText(copyText(item, props.attachmentLines === true))
      .then(() => {
        if (announced.current === null) return
        endCopied()
        button.setAttribute('data-copied', '')
        announced.current.textContent = 'Copied'
        copied.current = { button, timer: setTimeout(endCopied, COPIED_MS) }
      })
      .catch((error: unknown) => console.error('[transcript] copy failed', error))
  }
```

- Что делает: по цели клика находит иконку и строку (`data-item`), по ключу — сообщение среди всех, и делает fork или копирует его текст. Отметка «скопировано» ставится атрибутом, «Copied» — текстом отдельной live region.
- Почему здесь: Ticket требует delegation на список; обработчик стоит на элементе log.
- Без него: нажатия ничего не делают.
- Требование: [Что строить](../issues/206-иконки-copy-и-fork-под-сообщением.md#что-строить)
- Риски и пробелы test-ов: отказ буфера виден только в console, галочки тогда нет; в настоящем окне не проверено.

## 4. Место и показ — только CSS

Code: `src/renderer/session/session.css:1356-1370` · key lines: 1359

```css
.w-tr__actions {
  display: flex;
  height: 20px;
  margin-bottom: calc(-1 * var(--space-2));
  margin-inline: -5px;
  opacity: 0;
  user-select: none;
}

.w-tr__item:hover .w-tr__actions,
.w-tr__item:focus-within .w-tr__actions {
  opacity: 1;
}

@media (hover: none) {
```

- Что делает: строка в 20 px есть всегда; 8 px из них — промежуток после сообщения. Под указателем и при фокусе меняется одна `opacity`.
- Почему здесь: Ticket называет `session.css` и требует показа через `:hover` и `:focus-within` без сдвига.
- Без него: иконки либо видны всегда, либо двигают текст при наведении.
- Требование: [Готово, когда](../issues/206-иконки-copy-и-fork-под-сообщением.md#готово-когда)
- Риски и пробелы test-ов: test читает правила CSS, а не меряет пиксели в браузере.

## 5. Что копируется

Code: `src/renderer/session/fold.ts:81-84` · key lines: 82

```ts
export function copyText(item: TranscriptItem, attachmentLines: boolean): string {
  if (item.kind === 'prompt') return attachmentLines && item.attachments.length === 0 ? typedText(item.text) : item.text
  return item.kind === 'text' ? item.text : ''
}
```

- Что делает: у ответа — его Markdown, у prompt — текст, как он показан. Строки worfy о вложениях убираются только там, где история хранит их в тексте (Codex, `attachmentLines`), и только у prompt-а без показанных вложений.
- Почему здесь: Ticket называет `fold.ts`; разбор строк — общий `typedText`.
- Без него: с prompt-ом из истории Codex копировались бы служебные строки.
- Требование: [Что строить](../issues/206-иконки-copy-и-fork-под-сообщением.md#что-строить)
- Риски и пробелы test-ов: у Claude Code слова человека копируются целиком — эти строки убраны раньше, при чтении файла. В событии истории Codex нет вложений, поэтому набранный человеком последний абзац того же вида там уйдёт (`shortcut:` в коде).

## 6. Что сознательно не меняли

Путь fork-а (`fork.ts`, main) и правила, где он есть, прежние. Чат Assistant-а, строки slash-команд и очередь сообщений иконок не
получили: Ticket говорит о prompt и text в чате Session.

## 7. Как проверено

- `node scripts/vitest-electron.mjs test/unit/transcript-actions.test.tsx` до правки — exit 1, 22 failed из 23; после — exit 0. Круг 1: 8 failed из 68 до правки, 69 passed после.
- 92 файла unit- и contract-test-ов модуля session (renderer) — exit 0, 2348 passed.
- `pnpm typecheck`, `pnpm lint` — exit 0; 20 мутантов первого круга и 25 мутантов круга 1 красные.

## Проверить себя

1. Почему галочка Copy ставится атрибутом, а не state React?
   - Ответ: state списка заставил бы React заново рисовать все строки, дважды на каждое копирование; атрибут меняет одну кнопку.
   - Строки: `src/renderer/session/Transcript.tsx:1200`
2. Почему при наведении текст не сдвигается?
   - Ответ: высота строки иконок задана всегда, а правило наведения меняет только opacity.
   - Строки: `src/renderer/session/session.css:1365`

## 8. Что нашёл review и что осталось

> VERIFIED
>
> PR #2574 (worfy-polish/206: Copy and Fork icons under a message in a reserved row), head 601e53342ee119128dc09bc59808c2535844c2a3. Two lenses, two rounds.
>
> Round 1 (b7ba07ad0) rejected by both lenses: Copy dropped the person's own last paragraph that begins with "Attached images: " (the service lines were cut a second time); the stylesheet tests let `visibility: hidden` / `pointer-events: none` on the row of icons and a broken icon-to-check swap through.
>
> Round 2 (601e53342):
> - correctness: VERIFIED. Claude Code copies the prompt as shown; lines are cut only for a history that keeps them in the text (Codex). The icon and the clipboard use one function. Fork conditions unchanged; the one onClick does not swallow other clicks; no layout change on hover or focus.
> - tests: VERIFIED. All six surviving mutants of round 1 are red now; eight new mutants of the new code are red.
>
> Low, not blocking: a Codex prompt without attachments whose own last paragraph has the exact form of a service line is copied without it (`shortcut:` in fold.ts); a repeated Copy within 1.5 s may not be announced again; `lines={false}` is fixed in the Product Session row (Claude Code only today).
>
> Not verified here: the real window (pixels, both themes, 50 ms) — the manual item, the owner's.
>
> Review depth: medium — the ticket
> Review tokens: 395k subagent tokens as reported (cumulative)
