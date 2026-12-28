# Code story — worfy-polish 530: Клавиатура и screen reader: ответ Assistant слышен, фокус не теряется, Escape не уходит в скрытый экран

Kind: pr · Epic: worfy-polish · Ticket: 530 · PR: - · Language: ru

## 1. Что было не так

Кнопка, которая исчезает от своего нажатия (Dismiss, Pass, Remove), уносила с собой фокус клавиатуры: Chromium отдаёт его
странице, и screen reader там молчит. Ответ в чате Assistant-а screen reader не читал вовсе. Escape на одном экране
закрывал панель, оставшуюся открытой на другом, скрытом.

- Требование: [Что делаем](../issues/530-keyboard-keeps-focus-and-assistant-is-heard.md#что-делаем)

## 2. Один помощник решает, куда идёт фокус

Code: `src/renderer/theme/kept-focus.ts:77-87` · key lines: 80, 86

```ts
  useLayoutEffect(() => {
    const was = held.current
    if (was === null) return
    if (canHold(was.control)) {
      was.row = rowOf(was.control, rows)
      return
    }
    // Still held, so nothing else has taken the focus since: `onFocusIn` would have heard of it.
    held.current = null
    if (!byMouse.current) (inNextRow(was, rows) ?? or(was.control))?.focus()
  })
```

- Что делает: после каждого render-а смотрит, на месте ли кнопка, у которой был фокус. Если она исчезла или стала
  `disabled`, фокус идёт на такую же кнопку строки, вставшей на её место, а без строк — на запасную цель места.
- Почему здесь: Ticket просит один помощник на все места и не забирать фокус, если человек уже ушёл дальше. Почему мышь
  считается отдельно, записано в «Итоге»: после щелчка клавиши Canvas должны работать дальше.
- Без него: после каждого Dismiss или Pass пришлось бы идти к списку заново.
- Требование: [Что делаем, п. 3](../issues/530-keyboard-keeps-focus-and-assistant-is-heard.md#что-делаем)
- Риски и пробелы test-ов: помощник видит потерю только при render-е компонента, который его зовёт. Что фокус уходит на
  страницу, проверено в headless Chromium; jsdom оставляет его на неактивной кнопке.

## 3. Чат Assistant-а: слышен и не соглашается за человека

Code: `src/renderer/assistant/AssistantPanel.tsx:467-472` · key lines: 469, 472

```tsx
  // Accept and Dismiss of a card and the answer to a question take their buttons away. Not to the next one of the same
  // name: a second Enter would accept or allow what the person has not read.
  useKeptFocus({ in: '.w-asst-changes, .w-asst-changes__ready, .w-asst-question', or: () => document.querySelector<HTMLElement>('.w-asst-composer textarea') })
  return (
    // A log, as the chat of a Session: a screen reader reads each answer once, whole, and not what was there at opening.
    <div role="log" aria-label="Chat with Assistant" data-testid="assistant-chat">
```

- Что делает: чат становится live region вида `log`, а фокус после ответа на карточку или вопрос идёт в поле сообщения.
- Почему здесь: Ticket называет этот файл и образец, чат Session. Карточки и вопросы пришли с tickets 556 и 557.
- Без него: ответ не был бы прочитан, а второй Enter мог бы разрешить следующую команду, которую человек не видел.
- Требование: [Что делаем, п. 1 и 3](../issues/530-keyboard-keeps-focus-and-assistant-is-heard.md#что-делаем)
- Риски и пробелы test-ов: test проверяет роль и то, что ответ встаёт в уже стоящую область. Настоящий VoiceOver не
  запускался.

## 4. Панель в скрытом виде не берёт Escape

Code: `src/renderer/work-track/SpanPanel.tsx:208-218` · key lines: 211

```tsx
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== 'Escape' || event.defaultPrevented) return
      // The views of the shell stay mounted and hidden: a panel left open in a hidden one takes no key of the one shown.
      if (panel.current === null || !isShown(panel.current)) return
      const target = event.target instanceof Element ? event.target : null
      if (target?.closest('input, textarea, [contenteditable="true"], [contenteditable=""]')) return
      const others = openLayers().filter((popup) => !popup.matches('[data-testid="work-track-panel"]'))
      if (others.length > 0) return
      event.preventDefault()
      onClose()
    }
```

- Что делает: панель, стоящая внутри скрытого вида, пропускает нажатие. То же условие стоит в `LimitsPanel.tsx` и в
  обработчике активного Node в `Canvas.tsx`.
- Почему здесь: Ticket называет обе панели и просит проверить остальные общие обработчики; Canvas нашёлся при проверке.
- Без него: Escape на Canvas закрывал бы панель в Runs и считался потраченным.
- Требование: [Что делаем, п. 2](../issues/530-keyboard-keeps-focus-and-assistant-is-heard.md#что-делаем)
- Риски и пробелы test-ов: `isShown` узнаёт скрытый вид по `hidden` и `data-unshown`; вид, скрытый только стилем, он сочтёт
  видимым.

## 5. Acceptance: фокус на строку, а не на следующий Pass

Code: `src/renderer/acceptance/AcceptanceView.tsx:408-412` · key lines: 411

```tsx
  // A decision takes its buttons away, and its line in the Ticket the row: the selected row has the focus next, so ↑, ↓ and Tab go on from it.
  useKeptFocus({
    in: '.w-acc',
    or: () => ['.w-acc-row[data-selected="true"]', '.w-acc-group__title button', '.w-acc__heading'].map((each) => frame.current?.querySelector<HTMLElement>(each)).find((each) => each != null),
  })
```

- Что делает: после Pass или Fail фокус встаёт на выбранную строку, без строк — на заголовок группы или вида.
- Почему здесь: Ticket называет решение в Acceptance среди мест, где фокус теряется.
- Без него: фокус уходил бы на страницу, и ↓ не продолжал бы список.
- Требование: [Что делаем, п. 3](../issues/530-keyboard-keeps-focus-and-assistant-is-heard.md#что-делаем)
- Риски и пробелы test-ов: до следующего Pass нужен ещё Tab; это цена за то, что второй Enter ничего не решает.

## 6. Verdict из kit

Code: `src/renderer/pr-review/FinishReviewDialog.tsx:286-296` · key lines: 286, 291

```tsx
        <RadioGroup className="w-segmented" aria-label="Verdict" value={event} onValueChange={choose}>
          {EVENTS.map((each) => {
            const own = mine && each !== 'COMMENT'
            const off = !canChoose(each)
            return (
              <Radio key={each} value={each} className="w-segmented__item" aria-disabled={off} title={own ? OWN_PULL : undefined} data-testid={`pr-review-event-${each}`}>
                {EVENT_WORDS[each]}
              </Radio>
            )
          })}
        </RadioGroup>
```

- Что делает: три кнопки становятся группой из kit: одна остановка Tab, стрелки выбирают. `choose` не берёт неактивный
  вариант, даже когда стрелка на него пришла.
- Почему здесь: Ticket называет Verdict и просит `RadioGroup` из `theme/kit`; вкладки Assistant-а так же стали `Tabs`.
- Без него: роль `radio` обещала бы стрелки, которых нет.
- Требование: [Что делаем, п. 4](../issues/530-keyboard-keeps-focus-and-assistant-is-heard.md#что-делаем)
- Риски и пробелы test-ов: вид сверен снимками до и после в обеих темах. Выбранный Verdict не выделен цветом, как и до
  правки; это записано в «Итоге».

## 7. Что сознательно не меняли

Около 50 других кнопок становятся `disabled` на время запроса и тоже теряют фокус: им нужен свой ticket. `✕` панели Span
некуда вернуть фокус, пока полосы Work track недоступны с клавиатуры. Escape в поле сообщения Session изменил ticket 560.

## 8. Как проверено

Новые и изменённые test-ы без правки красные (28 test-ов, exit 1), с правкой — exit 0. Каждое новое правило по одному
сломано нарочно, и его test упал. `types.sh` и eslint по изменённым файлам — exit 0. Настоящее окно, VoiceOver и e2e не
запускались.

## Проверить себя

1. Почему после Dismiss в Waits фокус идёт на следующий Dismiss, а после Accept в чате — в поле сообщения?
   - Ответ: повторный Accept выполнил бы изменение, которое человек не прочёл, поэтому место не называет строк и сразу даёт
     поле.
   - Строки: `src/renderer/assistant/AssistantPanel.tsx:467-469`
2. Человек щёлкнул Dismiss мышью. Куда встанет фокус?
   - Ответ: никуда, как раньше: последним было нажатие мыши, и клавиши Canvas продолжают работать.
   - Строки: `src/renderer/theme/kept-focus.ts:84-86`
