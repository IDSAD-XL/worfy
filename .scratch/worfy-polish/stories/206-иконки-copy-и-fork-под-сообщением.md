# Code story — worfy-polish 206: Иконки Copy и Fork под сообщением, как в Claude Code

Kind: pr · Epic: worfy-polish · Ticket: 206 · PR: - · Language: ru

## 1. Что было не так

«Fork from here» была текстовой кнопкой поверх верхнего угла сообщения, а скопировать сообщение целиком было нельзя.

- Требование: [Что происходит](../issues/206-иконки-copy-и-fork-под-сообщением.md#что-происходит)

## 2. Иконки без функций на строку

Code: `src/renderer/session/Transcript.tsx:213-220` · key lines: 216

```tsx
function MessageActions({ item, fork }: { item: TranscriptItem; fork: boolean }) {
  return (
    <div className="w-tr__actions">
      {copyText(item) !== '' ? COPY_ACTION : null}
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

Code: `src/renderer/session/Transcript.tsx:1181-1200` · key lines: 1182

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
      ?.writeText(copyText(item))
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

Code: `src/renderer/session/fold.ts:75-78` · key lines: 76

```ts
export function copyText(item: TranscriptItem): string {
  if (item.kind === 'prompt') return typedText(item.text)
  return item.kind === 'text' ? item.text : ''
}
```

- Что делает: у ответа — его Markdown, у prompt — текст без строк `Attached files:` и `Attached images:` в конце.
- Почему здесь: Ticket называет `fold.ts`; разбор строк — общий `typedText`.
- Без него: с prompt-ом Codex или старой Session копировались бы служебные строки.
- Требование: [Что строить](../issues/206-иконки-copy-и-fork-под-сообщением.md#что-строить)
- Риски и пробелы test-ов: строку того же вида, набранную человеком в конце prompt-а, отличить нельзя; она тоже уйдёт.

## 6. Что сознательно не меняли

Путь fork-а (`fork.ts`, main) и правила, где он есть, прежние. Чат Assistant-а, строки slash-команд и очередь сообщений иконок не
получили: Ticket говорит о prompt и text в чате Session.

## 7. Как проверено

- `node scripts/vitest-electron.mjs test/unit/transcript-actions.test.tsx` до правки — exit 1, 22 failed из 23; после — exit 0.
- 92 файла unit- и contract-test-ов модуля session (renderer) — exit 0, 2330 passed.
- `pnpm typecheck`, `pnpm lint` — exit 0; 20 мутантов красные.

## Проверить себя

1. Почему галочка Copy ставится атрибутом, а не state React?
   - Ответ: state списка заставил бы React заново рисовать все строки, дважды на каждое копирование; атрибут меняет одну кнопку.
   - Строки: `src/renderer/session/Transcript.tsx:1195`
2. Почему при наведении текст не сдвигается?
   - Ответ: высота строки иконок задана всегда, а правило наведения меняет только opacity.
   - Строки: `src/renderer/session/session.css:1365`
