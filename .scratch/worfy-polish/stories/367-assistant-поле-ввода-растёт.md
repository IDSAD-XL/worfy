# Code story — worfy-polish 367: Assistant: поле ввода растёт вместе с текстом, как в Session

Kind: pr · Epic: worfy-polish · Ticket: 367 · PR: - · Language: ru

## 1. Что было не так

Поле «Ask Assistant…» всегда было одной высоты: вторая строка уже обрезалась. Набранный текст пропадал вместе с полем.

- Требование: [Что происходит](../issues/367-assistant-поле-ввода-растёт.md#что-происходит)

## 2. Один приём высоты на два поля

Code: `src/renderer/session/growing-field.ts:19-34` · key lines: 21, 27, 28, 33

```ts
export function useGrowingField(field: RefObject<HTMLTextAreaElement | null>, text: string): void {
  useLayoutEffect(() => {
    if (field.current !== null) fit(field.current)
  }, [field, text])
  useLayoutEffect(() => {
    const element = field.current
    if (element === null || typeof ResizeObserver === 'undefined') return
    let width = element.clientWidth
    const observer = new ResizeObserver(() => {
      if (element.clientWidth === width) return
      width = element.clientWidth
      fit(element)
    })
    observer.observe(element)
    return () => observer.disconnect()
  }, [field])
```

- Что делает: ставит полю высоту его текста, но не больше `FIELD_MAX_HEIGHT` (200 px), и меряет ещё раз, когда у поля меняется ширина.
- Почему здесь: приём был внутри `MessageInput.tsx`; теперь он в своём файле, и поле Session берёт его же.
- Без него: нужен второй такой же код в Assistant-е, а черновик, прочитанный скрытой секцией sidebar-а, остался бы высотой в ноль.
- Требование: [Что делаем](../issues/367-assistant-поле-ввода-растёт.md#что-делаем)
- Риски и пробелы test-ов: jsdom не считает высоту: test-ы подставляют `scrollHeight`, настоящая высота видна на снимках.

## 3. Черновик поля Assistant-а

Code: `src/renderer/assistant/AssistantPanel.tsx:461-470` · key lines: 461, 463, 467, 470

```tsx
  const [draft, setDraft] = useDraft(ASSISTANT_DRAFT)
  const field = useRef<HTMLTextAreaElement>(null)
  useGrowingField(field, draft)
  const send = () => {
    const text = draft.trim()
    if (text === '' || !on) return
    clearDraft(ASSISTANT_DRAFT)
    void sendMessage(text).then((taken) => {
      if (taken) useAssistant.setState({ tab: 'chat' })
      else keepDraft(ASSISTANT_DRAFT, withReturned(draft, readDraft(ASSISTANT_DRAFT)))
```

- Что делает: держит текст в `drafts.ts` под ключом `assistant`; Send очищает поле сразу, а отказ main возвращает текст перед тем, что набрали с тех пор, через пустую строку.
- Почему здесь: `AssistantPanel.tsx` назван в «Где в коде»; ключ без Node: Assistant один на Machine.
- Без него: текст пропадал бы с закрытием панели и с restart-ом.
- Требование: [Что делаем](../issues/367-assistant-поле-ввода-растёт.md#что-делаем)
- Риски и пробелы test-ов: раньше поле пустело после ответа main, теперь сразу; сбой окна между отправкой и отказом теряет этот текст, как и в поле Session.

## 4. Одна строка вровень с Send

Code: `src/renderer/assistant/assistant.css:919-925` · key lines: 922, 924, 925

```css
.w-asst-composer textarea {
  flex: 1;
  min-width: 0;
  box-sizing: border-box;
  /* One line is as tall as Send; it grows with its text to the limit of a Session's field (session/growing-field.ts). */
  min-height: 26px;
  max-height: 200px;
```

- Что делает: одна строка высотой 26 px, как кнопка Send; дальше растёт поле, а Send остаётся у нижнего края.
- Почему здесь: размеры поля лежат в `assistant.css`; почему раньше высота была постоянной, не записано.
- Без него: текст одной строки стоял бы выше кнопки, а padding прибавлялся бы к высоте.
- Требование: [Что делаем](../issues/367-assistant-поле-ввода-растёт.md#что-делаем)
- Риски и пробелы test-ов: предел 200 px записан и в CSS, и в `growing-field.ts`: менять надо оба.

## 5. Что сознательно не меняли

- Шрифт, цвет и рамка поля Assistant-а свои: панель узкая. Общие — рост, предел и место Send.

## 6. Как проверено

- Test-ы: `assistant-panel.test.tsx`, `growing-field.test.tsx` с `--repeats 9` — exit 0. 10 mutant-ов красные.
- Снимки в Chromium, тёмная и светлая тема: 1, 4 и 30 строк. Высота Assistant-а 26, 80 и 200 px, Session 44, 96 и 200 px. gate fast не запускался: полный run — CI.

## Проверить себя

### 1. Почему поле меряется ещё раз при смене ширины?
Ответ: текст переносится иначе, а у скрытой секции ширины нет, и черновик получил бы высоту ноль.
Строки: `src/renderer/session/growing-field.ts:19-34`

### 2. main не взял сообщение, а человек уже пишет следующее. Что в поле?
Ответ: оба текста. Прежний стоит первым, пустая строка, потом новый.
Строки: `src/renderer/assistant/AssistantPanel.tsx:461-470`
