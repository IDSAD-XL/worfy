# Code story — worfy-prompt-privacy 06: Поле ввода: Masking при вставке, щит на кнопке Send, предпросмотр, «Send as is»

Kind: pr · Epic: worfy-prompt-privacy · Ticket: 06 · PR: - · Language: ru

## 1. Что было не так

`Session.send` (Ticket 03) маскировал весь текст для агента, но поле ввода отправляло текст как есть и ничего не
показывало: вставленный ключ лежал в поле и в черновике на диске, человек не видел, что будет скрыто, и не мог открыть
модели один кусок или скрыть свой.

- Требование: [Что происходит](../issues/06-masking-в-поле-ввода.md#что-происходит)

## 2. Вставка маскируется в таблицу Session сразу

Code: `src/main/agent/session/masking.ts:282-290` · key lines: 283, 287, 288

```ts
  paste(text: string, id: string | null, override?: MaskingOverride): string {
    const settings = this.settingsNow(override)
    if (settings === null) return text
    const table = this.tableFor(id)
    const before = JSON.stringify(table.snapshot())
    const masked = maskAround(text, this.keep, settings, table, false)
    if (JSON.stringify(table.snapshot()) !== before) this.save(id, table)
    return masked
  }
```

- Что делает: вставка проходит тот же `maskAround`, что и `Session.send`, в ту же таблицу Session (в памяти, пока у
  Session нет id у Vendor-а, иначе в хранилище). `override` — уровень, категории и режим щита вместо Project-а; сами
  настройки Project-а не читаются на запись и не пишутся.
- Почему здесь: spec, «Где маскируется»: «Поле ввода маскирует вставку сразу. Черновик хранит только placeholder-ы,
  таблица — в main»; `SessionMasker` Ticket-а 03 уже держит таблицу Session. Файла нет в «Где в коде».
- Без него: поле получало бы настоящее значение, и черновик писал бы его в localStorage.
- Требование: [Что строить](../issues/06-masking-в-поле-ввода.md#что-строить)
- Риски и пробелы test-ов: вставка асинхронна; Enter раньше ответа main отправит сообщение без вставки.

## 3. Поле кладёт только замаскированный текст и не теряет набранное

Code: `src/renderer/session/MessageInput.tsx:400-419` · key lines: 406, 410, 415

```tsx
    if (images.length === 0) {
      if (!masking.ready) return
      const pasted = event.clipboardData.getData('text/plain')
      if (pasted === '') return
      // The real text never reaches the field, nor so its draft: main masks it, and the masked text is put in. The
      // selection goes at once; what the person types meanwhile stays, after the paste.
      event.preventDefault()
      const { selectionStart: start, selectionEnd: end } = event.currentTarget
      if (start !== end) {
        placeCaret.current = start
        setText((current) => current.slice(0, start) + current.slice(end))
      }
      void masking.paste(pasted).then((masked) => {
        const caretNow = field.current?.selectionStart ?? start
        placeCaret.current = caretNow >= start ? caretNow + masked.length : caretNow
        setText((current) => insertAt(current, start, masked))
        setAt(null)
      })
      return
    }
```

- Что делает: обычную вставку браузера отменяет, выделение убирает сразу, отдаёт текст в main (`agent.maskPaste`) и
  вставляет ответ в текущий текст поля на место вставки: набранное за время ответа остаётся после неё. Без ответа main
  (окно Linked machine, Session без Masking) вставка идёт как раньше.
- Почему здесь: файл назван в «Где в коде» («поле ввода, вставка, кнопка Send»).
- Без него: настоящее значение попадает в поле, а через `useDraft` — в черновик на диске; а склейка по старым границам
  выделения теряла набранное (ревью раунда 1).
- Требование: [Готово, когда](../issues/06-masking-в-поле-ввода.md#готово-когда)
- Риски и пробелы test-ов: отмена вставки теряет шаг Undo браузера; test этого не проверяет. Курсор, переставленный
  до места вставки за время ответа, оставляет вставку на старом месте.

## 4. «Send as is» открывает значение только драйверу

Code: `src/main/agent/session.ts:1062-1080` · key lines: 1066, 1068, 1079

```ts
  private deliver(message: MaskedOutgoing): void {
    const { text, attachments } = message
    if (this.stateValue === 'error' || this.run === null) void this.begin()
    // The row shows the text as typed and the attachments by name (worfy-ui ticket 28); placeholders stay.
    this.emit({ type: 'prompt', text: text.trim() === '' ? '' : text, attachments: shownAttachments(attachments) })
    const run = this.run
    if (run?.handle) void run.handle.send(this.forDriver(message))
    else run?.waiting.push(message)
    this.setState('busy')
  }

  /**
   * A masked message as the driver gives it to the agent, and nothing else gets it: the values of Send as is opened,
   * and the line for the model about placeholders with the first masked message (worfy-prompt-privacy ticket 06).
   */
  private forDriver({ text, attachments, masking }: MaskedOutgoing): SessionMessage {
    if (this.masker === null) return { text, attachments }
    return { text: this.masker.forDriver(text, attachments, this.maskingId(), masking), attachments }
  }
```

- Что делает: событие `prompt`, очередь и сообщения, ждущие запуска процесса, держат замаскированный текст и выбор
  сообщения (`masking`); `SessionMasker.forDriver` открывает placeholder-ы списка `reveal` по таблице Session и
  добавляет строку для модели по уровню сообщения — только в том, что уходит в `handle.send`.
- Почему здесь: `deliver` — единственное место, где сообщение уходит драйверу, сразу или из очереди (`next`), и где
  рождается событие `prompt`. Что «Send as is» идёт списком placeholder-ов, а не значением, — выбор этого Ticket-а, в
  spec не записан.
- Без него: значение «Send as is» попадало в событие `prompt` и в снимок очереди, а их слышит Linked machine (ревью
  раунда 1).
- Требование: [Что строить](../issues/06-masking-в-поле-ввода.md#что-строить)
- Риски и пробелы test-ов: сообщение, переданное Session-у, которая заменила прежнюю (Autopilot), открывается по
  таблице новой Session; без значения там placeholder остаётся. Этот путь test не проверяет.

## 5. Linked machine не присылает выбор Masking

Code: `src/main/ipc/agent.ts:309-311` · key lines: 310

```ts
      // Send as is opens real values of the table, which stay on this Machine: a Linked machine's field has no shield.
      if (choice !== undefined && isRemoteCall(event)) throw new Error(MASKING_STAYS_HERE)
      const masking = choice ?? {}
```

- Что делает: `agent.send` — канал `project`, его зовёт и Linked machine; выбор Masking от неё отказан целиком.
  Остальные каналы поля — `local`, адаптер Link их не регистрирует.
- Почему здесь: spec, третий раунд решений владельца: настоящие значения не доходят до Linked machine ни в событиях, ни
  в ответах каналов `project`.
- Без него: Linked machine открыла бы модели значение таблицы, которого сама не видела.
- Требование: [Что строить](../issues/06-masking-в-поле-ввода.md#что-строить)
- Риски и пробелы test-ов: contract test проверяет отказ через адаптер Link; без окна обработчик отказывает тоже.

## 6. Предпросмотр на копии таблицы

Code: `src/main/agent/session/masking.ts:306-311` · key lines: 308, 310

```ts
  preview(text: string, id: string | null, choice: MessageMasking = {}): string {
    const settings = this.settingsNow(choice.override)
    const table = PlaceholderTable.restore(this.tableFor(id).snapshot())
    const masked = revealIn(settings === null ? text : maskAround(text, this.keep, settings, table, true), choice.reveal, table)
    return this.modelLineFor(masked, [], choice.override)
  }
```

- Что делает: тот же путь, что `message` и `forDriver`, но на копии таблицы: новые значения получают номера, которые
  получат при отправке, а в таблицу ничего не пишется. Строка для модели — по уровню щита, как при отправке.
- Почему здесь: «Preview for the model показывает текст ровно таким, каким его получит драйвер» — пункт 5 «Что
  строить».
- Без него: предпросмотр либо расходился бы с отправкой, либо записывал бы в таблицу значения, которых человек не
  отправил.
- Требование: [Что строить](../issues/06-masking-в-поле-ввода.md#что-строить)
- Риски и пробелы test-ов: вложения в предпросмотре не показаны: их копия делается при отправке.

## 7. Щит сидит на кнопке Send

Code: `src/renderer/session/MessageInput.tsx:464-473` · key lines: 465, 469

```tsx
  const withShield = (button: ReactNode) => (
    <span className="w-masking__on-send">
      {button}
      {sendItems.map(({ id, Component }) => (
        <span key={id} className="w-masking__badge" data-item={id}>
          <Component sessionId={sessionId} busy={busy} text={text} setText={edit} masking={masking} />
        </span>
      ))}
    </span>
  )
```

- Что делает: Send и щит в одной обёртке шириной с Send; щит — значок над правым нижним углом кнопки
  (`position: absolute` в `composer/masking.css`), места в группе Send не занимает. При 0 скрытых числа нет.
- Почему здесь: вариант C прототипа, «щит на кнопке Send»; e2e `session-controls.spec.ts` и соседние мерят ширину
  группы Send и строки с pickers.
- Без него: щит отдельной кнопкой расширял группу на ~37 px, и пять e2e на Windows падали (ревью раунда 1).
- Требование: [Что строить](../issues/06-masking-в-поле-ввода.md#что-строить)
- Риски и пробелы test-ов: положение значка проверено unit test-ом по разметке; как он выглядит, видно только в e2e
  и вручную.

## 8. «Mask» не режет placeholder

Code: `src/renderer/session/composer/masking-input.ts:71-87` · key lines: 73, 82

```ts
export function selectedPiece(text: string, start: number, end: number): string | null {
  const [from, to] = [Math.min(start, end), Math.max(start, end)]
  if (pieceAt(text, from) !== null || pieceAt(text, to) !== null) return null
  const value = text.slice(from, to).trim()
  return value === '' || value.includes('‹') || value.includes('›') ? null : value
}

/** `text` with `value` replaced by `placeholder` wherever it stands outside a placeholder: those stay whole. */
export function maskEverywhere(text: string, value: string, placeholder: string): string {
  let masked = ''
  let from = 0
  for (const piece of maskedPieces(text)) {
    masked += text.slice(from, piece.start).split(value).join(placeholder) + piece.placeholder
    from = piece.end
  }
  return masked + text.slice(from).split(value).join(placeholder)
}
```

- Что делает: выделение, которое начинается или кончается внутри placeholder-а, «Mask» не предлагает; найденный текст
  заменяется только вне placeholder-ов, в тексте поля на момент ответа main.
- Почему здесь: оба правила — у состояния поля, где уже живёт разбор placeholder-ов (`maskedPieces`, `pieceAt`).
- Без него: выделение `KEY_1` внутри `‹API_KEY_1›` или слово `API` рядом с ним разрезало бы placeholder (ревью раунда 1).
- Требование: [Что строить](../issues/06-masking-в-поле-ввода.md#что-строить)
- Риски и пробелы test-ов: нет.

## 9. Что сознательно не меняли

- Поле Session Node на Canvas осталось без щита: его нет в «Где в коде»; `Session.send` маскирует и его сообщения.
- Лист проверки длинной вставки — Ticket 07; подсказки о границах и включение «Secrets» по умолчанию — Ticket 09.

## 10. Как проверено

- Раунд 1: `node scripts/vitest-electron.mjs test/unit/masking-input.test.ts` до кода main — exit 1, все 10 test-ов
  красные; после — exit 0.
- Раунд 2: новые test-ы до правки — exit 1 (`test/contract/masking-send.test.ts`, 6 красных;
  `test/unit/masking-input-field.test.tsx`, 2 красных); после — exit 0.
- Test-ы модулей, которые правит PR (112 файлов unit и contract) — exit 0; `pnpm typecheck` — exit 0; `pnpm lint` —
  exit 0.
- Мутанты раунда 2, все красные: открытие значения снова в `message`; строка для модели без уровня щита; «Mask» без
  проверки краёв; замена и внутри placeholder-ов; склейка вставки по старым границам; `addOwnWord` ничего не пишет; щит
  снова кнопкой рядом с Send.
- `test/e2e/masking.spec.ts` локально не запускался: e2e — только в CI.

## Проверить себя

1. Почему черновик на диске не получает ключ даже на долю секунды после вставки?
   - Ответ: вставка браузера отменена (`preventDefault`), в поле ставится только ответ main — уже с placeholder-ом.
   - Строки: `src/renderer/session/MessageInput.tsx:406-415`
2. Почему событие `prompt` не несёт значение «Send as is»?
   - Ответ: оно рождается из замаскированного текста; значение открывает только `forDriver`, а его результат уходит
     лишь в `handle.send`.
   - Строки: `src/main/agent/session.ts:1066-1068`
3. Почему щит не меняет ширину группы Send?
   - Ответ: он лежит в обёртке Send абсолютно позиционированным значком, а обёртка шириной с саму кнопку.
   - Строки: `src/renderer/session/MessageInput.tsx:464-473`
