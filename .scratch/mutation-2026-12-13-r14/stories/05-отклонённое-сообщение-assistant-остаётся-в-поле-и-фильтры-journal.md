# Code story — mutation-2026-12-13-r14 05: Сообщение, которое Assistant не принял, остаётся в поле; Shift+Enter — новая строка; фильтры Journal

Kind: pr · Epic: mutation-2026-12-13-r14 · Ticket: 05 · PR: - · Language: ru

## 1. Что было не так

У панели Assistant не было test-ов на поле сообщения (Composer) и на фильтры вкладки Journal. Mutation testing нашёл
три выживших mutant-а: S25-M5 убирает `if (!taken) return`, и сообщение, которое main отклонил, стирается из поля, а
панель уходит в Chat; S25-M6 убирает `!event.shiftKey &&`, и Shift+Enter отправляет недописанное сообщение; S25-M4
заменяет `row.by !== 'you'` на `true`, и «Done on its own» показывает и действия самого человека. Все test-ы при этом
оставались зелёными.

- Требование: [Что происходит](../issues/05-отклонённое-сообщение-assistant-остаётся-в-поле-и-фильтры-journal.md#что-происходит)

## 2. Отправка из поля, которую охраняют test-ы

Code: `src/renderer/assistant/AssistantPanel.tsx:452-467` · key lines: 458, 464

```tsx
function Composer({ on }: { on: boolean }): ReactElement {
  const [draft, setDraft] = useState('')
  const send = () => {
    const text = draft.trim()
    if (text === '' || !on) return
    void sendMessage(text).then((taken) => {
      if (!taken) return
      setDraft('')
      useAssistant.setState({ tab: 'chat' })
    })
  }
  const onKeyDown = (event: KeyboardEvent<HTMLTextAreaElement>) => {
    if (event.key === 'Enter' && !event.shiftKey && !event.nativeEvent.isComposing) {
      event.preventDefault()
      send()
    }
```

- Что делает: `send` отправляет текст через `sendMessage` (канал `assistant.send`) и только при ответе `ok` стирает
  поле и выбирает вкладку Chat (строка 458); Enter без Shift отправляет, Shift+Enter оставлен полю как новая строка
  (строка 464). Код не менялся: новые test-ы на нём зелёные.
- Почему здесь: Ticket называет эти строки местами выживших mutant-ов S25-M5 и S25-M6; почему отказ main не стирает
  поле, Ticket объясняет тем, что иначе человек теряет написанный текст.
- Без него: отказ main (например, Assistant занят) стирает текст человека; Shift+Enter отправляет недописанное.
- Требование: [Что происходит](../issues/05-отклонённое-сообщение-assistant-остаётся-в-поле-и-фильтры-journal.md#что-происходит)
- Риски и пробелы test-ов: условие `!event.nativeEvent.isComposing` (ввод через IME) своего test-а не имеет; Ticket его
  не просит.

## 3. Три новых test-а

Code: `test/unit/assistant-panel.test.tsx:528-558` · key lines: 529, 535, 536, 542, 544, 551, 553, 554, 556, 557

```tsx
  it('a message main did not take stays in the box, and the panel stays on its tab', async () => {
    ipc.invoke.mockImplementation(async (channel: string) => (channel === 'assistant.send' ? { ok: false, error: 'busy' } : { ok: true, value: {} }))
    render(<AssistantPanel view={view()} />)
    fireEvent.change(box(), { target: { value: 'hello' } })
    fireEvent.keyDown(box(), { key: 'Enter' })
    await waitFor(() => expect(sends()).toEqual([['assistant.send', { text: 'hello' }]]))
    await act(async () => undefined)
    expect(box().value).toBe('hello')
    expect(screen.getByRole('tab', { name: 'Chat' }).getAttribute('aria-selected')).toBe('false')
  })

  it('Shift+Enter starts a new line and sends nothing; Enter sends the message once', async () => {
    render(<AssistantPanel view={view()} />)
    fireEvent.change(box(), { target: { value: 'a' } })
    fireEvent.keyDown(box(), { key: 'Enter', shiftKey: true })
    await act(async () => undefined)
    expect(sends()).toEqual([])
    fireEvent.keyDown(box(), { key: 'Enter' })
    await waitFor(() => expect(sends()).toEqual([['assistant.send', { text: 'a' }]]))
  })

  it('«Done on its own» shows only what the Assistant did, «Your actions» only what the user did', () => {
    render(<AssistantPanel view={view({ journal: [row('j1', 'assistant', 'Muted CI'), row('j2', 'you', 'Dismissed X')] })} />)
    fireEvent.click(screen.getByRole('tab', { name: 'Journal' }))
    fireEvent.click(screen.getByRole('button', { name: 'Done on its own' }))
    expect(screen.queryByText('Muted CI')).not.toBeNull()
    expect(screen.queryByText('Dismissed X')).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: 'Your actions' }))
    expect(screen.queryByText('Dismissed X')).not.toBeNull()
    expect(screen.queryByText('Muted CI')).toBeNull()
  })
```

- Что делает: первый test отвечает на `assistant.send` отказом и после ответа требует «hello» в поле и невыбранную
  вкладку Chat; второй требует, чтобы после Shift+Enter вызова `assistant.send` не было, а после Enter был ровно один с
  `{ text: 'a' }`; третий открывает Journal с записью Assistant и записью человека и проверяет, что каждый фильтр
  показывает только свою. Test-ы находят поле, вкладки и кнопки по роли и имени, как их видит человек.
- Почему здесь: Ticket просит новый `describe` в этом файле рядом с блоком вкладки Chat; main подменён через уже
  существующий `ipc.invoke` файла.
- Без него: любой из трёх mutant-ов проходит незамеченным.
- Требование: [Готово, когда](../issues/05-отклонённое-сообщение-assistant-остаётся-в-поле-и-фильтры-journal.md#готово-когда)
- Риски и пробелы test-ов: `await act(async () => undefined)` даёт обещанию `sendMessage` разрешиться; если отправку
  когда-нибудь отложат дольше одного микрошага, первые два test-а могут стать зелёными слишком рано. Фильтр «All» и
  записи `by: 'worfy'` в «Done on its own» отдельно не проверены.

## 4. Как проверено

- Без mutant-а: `node scripts/vitest-electron.mjs test/unit/assistant-panel.test.tsx` — exit 0, 39 passed.
- Mutant S25-M5 (`if (!taken) return` удалено): та же команда — exit 1, красный только первый test.
- Mutant S25-M6 (`!event.shiftKey &&` удалено): та же команда — exit 1, красный только второй test.
- Mutant S25-M4 (`row.by !== 'you'` → `true`): та же команда — exit 1, красный только третий test.
- `node scripts/vitest-electron.mjs test/unit/assistant-offer.test.tsx test/unit/assistant-panel.test.tsx
  test/unit/assistant-speech-card.test.tsx test/unit/error-boundary.test.tsx` — exit 0; `pnpm typecheck` — exit 0;
  `pnpm lint` — exit 0.

## Проверить себя

1. Зачем первый test, кроме текста в поле, проверяет, что вкладка Chat не выбрана?
   Ответ: удалённая проверка `taken` делает две вещи сразу — стирает поле и переключает вкладку; test держит обе.
   Строки: `src/renderer/assistant/AssistantPanel.tsx:458-460`, `test/unit/assistant-panel.test.tsx:536`
2. Почему во втором test-е после Shift+Enter стоит `await act(...)` до проверки «вызова не было»?
   Ответ: отправка асинхронная; без ожидания проверка пустого списка вызовов могла бы пройти и с mutant-ом, до того как
   вызов случился бы. Сам вызов `invoke` синхронен внутри `sendMessage`, ожидание лишь страхует.
   Строки: `test/unit/assistant-panel.test.tsx:542-544`
