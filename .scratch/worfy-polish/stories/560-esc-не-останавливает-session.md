# Code story — worfy-polish 560: Esc больше не останавливает работу Session

Kind: pr · Epic: worfy-polish · Ticket: 560 · PR: - · Language: ru

## 1. Что было не так

Esc в поле ввода чата обрывал идущий turn вместе с его фоновыми агентами. Тем же Esc закрывают меню, список, карточку и
tooltip, поэтому одно лишнее нажатие стоило потерянной работы. Владелец решил, что цена ошибки слишком велика.

- Требование: [Что делаем](../issues/560-esc-не-останавливает-session.md#что-делаем)

## 2. У поля ввода больше нет своего действия на Esc

Code: `src/renderer/session/MessageInput.tsx:526-543` · key lines: 528

```tsx
  const onKeyDown = (event: KeyboardEvent<HTMLTextAreaElement>) => {
    if (event.nativeEvent.isComposing) return
    if (slash.keyDown(event)) return
    if (event.key === 'Enter' && !event.shiftKey && !event.altKey && !event.metaKey && !event.ctrlKey) {
      event.preventDefault()
      void send()
      return
    }
    if ((event.key === 'ArrowUp' || event.key === 'ArrowDown') && !event.shiftKey && !event.altKey && !event.metaKey && !event.ctrlKey) {
      // Only an empty field, or one that still shows a prompt from the history, steps through it.
      if (text !== '' && !browsing) return
      const next = stepHistory(history, browsing ? at : null, event.key === 'ArrowUp' ? 'older' : 'newer')
      if (next === null) return
      event.preventDefault()
      setText(next.text)
      setAt(next.index)
    }
  }
```

- Что делает: Esc в поле берёт только открытое меню `/` (`slash.keyDown`). Ветки, которая звала Interrupt, больше нет, и
  нажатие уходит дальше неотмеченным: открытый popup, карточку комментария или панель ADR закрывают их собственные
  обработчики, а когда закрывать нечего, не происходит ничего.
- Почему здесь: Ticket называет эту клавишу в `MessageInput.tsx`; поле одно для Orchestrator-а, Session и Product
  Session, поэтому правка одна.
- Без него: лишний Esc во время работы агента снова обрывал бы turn.
- Требование: [Что делаем, п. 1](../issues/560-esc-не-останавливает-session.md#что-делаем)
- Риски и пробелы test-ов: во время turn-а Esc теперь доходит до popover-а комментария к цитате; изменённый просит
  сохранить или отменить, как и без turn-а. В настоящем окне это не проверено.

## 3. Esc снаружи popup-а: одно нажатие — одно действие

Code: `src/renderer/theme/kit/Popover.tsx:176-186` · key lines: 180

```tsx
    // An Esc pressed outside the popup and its trigger reaches Base UI only in its listener on the
    // document, after every React handler. One press, one action: a field that took it (the message
    // field closing its slash menu) leaves the popover open; otherwise its place is asked.
    if (!next && details.reason === 'escape-key' && target instanceof Element && !popup.current?.contains(target) && !triggerElement.current?.contains(target)) {
      if (details.event.defaultPrevented || (onDismiss !== undefined && !onDismiss('escape-outside'))) {
        details.cancel()
        return
      }
    }
    onOpenChange(next)
  }
```

- Что делает: правило осталось прежним. Если нажатие уже взяло поле (закрыло меню `/`), popover стоит; иначе он
  закрывается или спрашивает своё место.
- Почему здесь: Ticket просит убрать код, который решал, чей это Esc, только ради Interrupt. Рядом с этим правилом стоял
  prop `passOutsideEscape`; он, `escapeBelongsToPopup` и две пометки удалены, потому что их спрашивало только поле ввода.
- Без него: один Esc закрывал бы и меню `/`, и popover за ним.
- Требование: [Что делаем, п. 4](../issues/560-esc-не-останавливает-session.md#что-делаем)
- Риски и пробелы test-ов: правило держит прежний test `an Esc outside that a field took already leaves it open` в
  `test/unit/kit-popover.test.tsx`.

## 4. Test: один Esc и десять подряд

Code: `test/unit/message-input-escape.test.tsx:42-55` · key lines: 51, 52

```tsx
  it.each([
    ['once', 1],
    ['ten times in a row', 10],
  ])('pressed %s while the agent is busy, it interrupts nothing; the text and the focus stay, and the press goes on', async (_case, times) => {
    const { interrupt, escape, field } = await mount(true)
    await act(async () => {
      field.focus()
      fireEvent.change(field, { target: { value: 'half a message' } })
    })
    for (let press = 0; press < times; press++) expect(await escape()).toBe(true)
    expect(interrupt).not.toHaveBeenCalled()
    expect(field.value).toBe('half a message')
    expect(document.activeElement).toBe(field)
  })
```

- Что делает: во время turn-а жмёт Esc в поле с набранным текстом и проверяет, что Interrupt не позван, текст и фокус на
  месте, а нажатие никто не отметил.
- Почему здесь: это первый пункт «Готово, когда»; до правки test красный.
- Без него: возврат клавиши никто бы не заметил.
- Требование: [Готово, когда](../issues/560-esc-не-останавливает-session.md#готово-когда)
- Риски и пробелы test-ов: с открытым popup-ом то же проверяют `kit-layer.test.tsx` и `composer-popovers.test.tsx`. Нажатие
  кнопки Interrupt клавишей Enter jsdom не воспроизводит: его проверяет e2e `layers-popover.spec.ts`, он ещё не запускался.

## 5. Что сознательно не меняли

Другой клавиши для Interrupt нет: так решено в Ticket-е. Terminal Node отдаёт Esc программе, как раньше. Правило «одно
нажатие — одно действие» из ADR-0106 в силе; что ушло и что осталось, записано в его Amendment 2026-12-28.

## 6. Как проверено

Новые test-ы до правки красные (exit 1), после — exit 0. Test-ы затронутых модулей и все test-ы, которые читают стили,
прошли; семь файлов под нагрузкой Mac упёрлись в 15 секунд и отдельно прошли с exit 0. `types.sh` и eslint по изменённым
файлам — exit 0, `check-feature-docs` — exit 0. Настоящее окно и e2e не запускались.

## Проверить себя

1. Почему при открытом списке «N queued» Esc в поле закрывает список, хотя поле о нём больше не спрашивает?
   - Ответ: поле нажатие не берёт и не отмечает, и оно доходит до слушателя Base UI на `document`, который закрывает popup.
   - Строки: `src/renderer/session/MessageInput.tsx:526-543`
2. Меню `/` и popover комментария открыты вместе. Что закроет первый Esc в поле?
   - Ответ: только меню `/`: поле отмечает это нажатие, и popover видит `defaultPrevented` и остаётся.
   - Строки: `src/renderer/theme/kit/Popover.tsx:176-186`
