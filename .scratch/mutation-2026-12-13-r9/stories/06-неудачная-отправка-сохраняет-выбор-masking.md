# Code story — mutation-2026-12-13-r9 06: неудачная отправка сообщения сохраняет выбор Masking для повтора

Kind: pr · Epic: mutation-2026-12-13-r9 · Ticket: 06 · PR: - · Language: ru

## 1. Что было не так

Поле сообщения Session отправляет сообщение вместе с выбором Masking для него: уровень shield или placeholder-ы,
отмеченные «Send as is». После удачной отправки выбор сбрасывается, после неудачной остаётся с текстом, который
возвращается в поле. Mutation testing нашёл выживший mutant: безусловный `masking.reset()`. Test-ы оставались
зелёными, потому что `onSend` в test-ах всегда отвечал `null` и никто не отправлял дважды.

- Требование: [Что происходит](../issues/06-неудачная-отправка-сохраняет-выбор-masking.md#что-происходит)

## 2. Правило, которое охраняет новый test

Code: `src/renderer/session/MessageInput.tsx:452-457` · key lines: 452, 457

```tsx
    const choice = masking.choice()
    const failure = await onSend({ text: message, attachments: attached.map((chip) => chip.attachment), ...(choice === undefined ? {} : { masking: choice }) })
    sendingCount.current = 0
    setSending(false)
    // Sent: the next message goes by the Project's Masking again, nothing in it as is. Not sent: the choices stay with the text.
    if (failure === null) masking.reset()
```

- Что делает: строка 452 берёт выбор Masking этого сообщения и отправляет его с текстом; строка 457 сбрасывает выбор
  только когда отправка удалась. Код не менялся: новый test на нём зелёный.
- Почему здесь: Ticket называет строку 457 местом выжившего mutant-а M4.
- Без него: повтор после неудачной отправки уходит по Masking Project-а, и placeholder, отмеченный «Send as is», агент
  получает закрытым.
- Требование: [Что происходит](../issues/06-неудачная-отправка-сохраняет-выбор-masking.md#что-происходит)
- Риски и пробелы test-ов: повтор с уровнем shield (`override`) после неудачной отправки своего test-а не имеет; Ticket
  просит только «Send as is».

## 3. `mount` умеет неудачную отправку

Code: `test/unit/masking-input-field.test.tsx:102-115` · key lines: 102, 114

```tsx
async function mount(failures: (string | null)[] = []) {
  const { MessageInput } = await import('../../src/renderer/session/MessageInput')
  const { flushDrafts } = await import('../../src/renderer/session/drafts')
  render(
    <MessageInput
      sessionId="s"
      draft={DRAFT_KEY}
      busy={false}
      history={[]}
      recipient="Session"
      onSend={(message) => {
        sent.push(message)
        return Promise.resolve(failures.shift() ?? null)
      }}
```

- Что делает: необязательный список ответов `onSend` по очереди; строка — отправка не удалась, когда список кончился,
  каждая отправка проходит.
- Почему здесь: Ticket предлагает свою опцию `mount` с прежним поведением по умолчанию. Без аргумента список пуст, и
  прежние test-ы получают `null`, как раньше.
- Без него: test не может изобразить неудачную отправку.
- Требование: [Что делаем](../issues/06-неудачная-отправка-сохраняет-выбор-masking.md#что-делаем)
- Риски и пробелы test-ов: not recorded.

## 4. Повтор несёт тот же выбор

Code: `test/unit/masking-input-field.test.tsx:228-237` · key lines: 229, 231, 237

```tsx
    expect(sent).toHaveLength(1)
    expect(sent[0]?.masking).toEqual({ reveal: ['‹API_KEY_1›'] })
    // Not sent: the text is back in the field.
    await vi.waitFor(() => expect(field.value).toContain('‹API_KEY_1›'))
    await act(async () => {
      fireEvent.keyDown(field, { key: 'Enter' })
    })
    expect(sent).toHaveLength(2)
    expect(sent[1]?.text).toBe(sent[0]?.text)
    expect(sent[1]?.masking).toEqual({ reveal: ['‹API_KEY_1›'] })
```

- Что делает: перед этим test делает paste ключа, клик по placeholder-у и «Send as is», как test «Send as is»; первая
  отправка не удаётся, текст возвращается в поле, второй Enter уходит с тем же текстом и тем же `reveal`.
- Почему здесь: Ticket просит test в блоке «a masked piece and a selection», действия — через то, что видит человек.
- Без него: mutant M4 проходит незамеченным.
- Требование: [Готово, когда, п. 1](../issues/06-неудачная-отправка-сохраняет-выбор-masking.md#готово-когда)
- Риски и пробелы test-ов: сообщение об ошибке под полем test не проверяет.

## 5. Как проверено

- Без mutant-а: `node scripts/vitest-electron.mjs test/unit/masking-input-field.test.tsx` — exit 0, 13 passed.
- Mutant M4 (`if (failure === null) masking.reset()` → `masking.reset()`): та же команда — exit 1, красный только новый
  test, у второй отправки `masking` — `undefined`.
- Mutant `failure === null` → `failure !== null`: exit 1, красные новый test и test уровня shield.
- `pnpm typecheck` — exit 0; `pnpm lint` — exit 0.

## Проверить себя

1. Почему прежние test-ы не ловили безусловный `masking.reset()`?
   Ответ: `onSend` в `mount` всегда отвечал `null`, то есть каждая отправка удавалась, а сброс после удачной отправки и
   есть правильное поведение.
   Строки: `src/renderer/session/MessageInput.tsx:457`, `test/unit/masking-input-field.test.tsx:114`
2. Что получит агент при повторе, если выбор сбросить после неудачной отправки?
   Ответ: сообщение пойдёт по Masking Project-а без списка `reveal`, и placeholder, отмеченный «Send as is», останется
   закрытым.
   Строки: `src/renderer/session/MessageInput.tsx:452-457`, `test/unit/masking-input-field.test.tsx:237`
