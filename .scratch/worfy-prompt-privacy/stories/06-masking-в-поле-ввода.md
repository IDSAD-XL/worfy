# Code story — worfy-prompt-privacy 06: Поле ввода: Masking при вставке, щит на кнопке Send, предпросмотр, «Send as is»

Kind: pr · Epic: worfy-prompt-privacy · Ticket: 06 · PR: - · Language: ru

## 1. Что было не так

`Session.send` (Ticket 03) маскировал весь текст для агента, но поле ввода отправляло текст как есть и ничего не
показывало: вставленный ключ лежал в поле и в черновике на диске, человек не видел, что будет скрыто, и не мог открыть
модели один кусок или скрыть свой.

- Требование: [Что происходит](../issues/06-masking-в-поле-ввода.md#что-происходит)

## 2. Вставка маскируется в таблицу Session сразу

Code: `src/main/agent/session/masking.ts:271-279` · key lines: 272, 276, 277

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

## 3. Поле кладёт только замаскированный текст

Code: `src/renderer/session/MessageInput.tsx:400-413` · key lines: 405, 407, 409

```tsx
    if (images.length === 0) {
      if (!masking.ready) return
      const pasted = event.clipboardData.getData('text/plain')
      if (pasted === '') return
      // The real text never reaches the field, nor so its draft: main masks it, and the masked text is put in.
      event.preventDefault()
      const { selectionStart: start, selectionEnd: end } = event.currentTarget
      void masking.paste(pasted).then((masked) => {
        placeCaret.current = start + masked.length
        setText((current) => current.slice(0, start) + masked + current.slice(end))
        setAt(null)
      })
      return
    }
```

- Что делает: обычную вставку браузера отменяет, отдаёт текст в main (`agent.maskPaste`) и ставит в поле ответ.
  Без ответа main (окно Linked machine, Session без Masking) вставка идёт как раньше.
- Почему здесь: файл назван в «Где в коде» («поле ввода, вставка, кнопка Send»).
- Без него: настоящее значение попадает в поле, а через `useDraft` — в черновик на диске.
- Требование: [Готово, когда](../issues/06-masking-в-поле-ввода.md#готово-когда)
- Риски и пробелы test-ов: отмена вставки теряет шаг Undo браузера; test этого не проверяет.

## 4. «Send as is» открывает placeholder после маскирования

Code: `src/main/agent/session/masking.ts:239-252` · key lines: 240, 251

```ts
  message(text: string, attachments: readonly Attachment[], id: string | null, choice: MessageMasking = {}): MaskedMessage {
    const settings = this.settingsNow(choice.override)
    if (settings === null) return { text: this.revealed(text, choice.reveal, id), attachments: [...attachments], notices: [] }
    const table = this.tableFor(id)
    const before = JSON.stringify(table.snapshot())
    const masked: MaskedMessage = { text: maskAround(text, this.keep, settings, table, true), attachments: [], notices: [] }
    for (const each of attachments) {
      const file = this.maskedFile(each, settings, table)
      if (typeof file === 'string') masked.notices.push(file)
      else masked.attachments.push(file)
    }
    if (JSON.stringify(table.snapshot()) !== before) this.save(id, table)
    masked.text = revealIn(masked.text, choice.reveal, table)
    return masked
```

- Что делает: сообщение маскируется целиком по выбору щита или настройкам Project-а, потом placeholder-ы из списка
  `reveal` заменяются значениями из таблицы Session; чужой placeholder (нет значения) остаётся.
- Почему здесь: `Session.send` — единственная точка проверки текста для агента (spec, «Где маскируется»); черновик при
  этом хранит placeholder, а не значение. Что «Send as is» идёт списком placeholder-ов, а не значением, — выбор этого
  Ticket-а, в spec не записан.
- Без него: открыть один кусок можно было бы только вписав значение в поле, а `Session.send` скрыл бы его снова.
- Требование: [Что строить](../issues/06-masking-в-поле-ввода.md#что-строить)
- Риски и пробелы test-ов: событие `prompt` несёт открытое значение — то, что получила модель.

## 5. Linked machine не открывает значения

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
- Без него: Linked machine отправила бы `reveal` с чужим placeholder-ом и увидела бы значение в событии `prompt`.
- Требование: [Что строить](../issues/06-masking-в-поле-ввода.md#что-строить)
- Риски и пробелы test-ов: contract test проверяет отказ через адаптер Link; без окна обработчик отказывает тоже.

## 6. Предпросмотр на копии таблицы

Code: `src/main/agent/session/masking.ts:295-300` · key lines: 297, 299

```ts
  preview(text: string, id: string | null, choice: MessageMasking = {}): string {
    const settings = this.settingsNow(choice.override)
    const table = PlaceholderTable.restore(this.tableFor(id).snapshot())
    const masked = revealIn(settings === null ? text : maskAround(text, this.keep, settings, table, true), choice.reveal, table)
    return this.modelLineFor(masked, [])
  }
```

- Что делает: тот же путь, что `message` и `withModelLine`, но на копии таблицы: новые значения получают номера, которые
  получат при отправке, а в таблицу ничего не пишется.
- Почему здесь: «Preview for the model показывает текст ровно таким, каким его получит драйвер» — пункт 5 «Что
  строить».
- Без него: предпросмотр либо расходился бы с отправкой, либо записывал бы в таблицу значения, которых человек не
  отправил.
- Требование: [Что строить](../issues/06-masking-в-поле-ввода.md#что-строить)
- Риски и пробелы test-ов: вложения в предпросмотре не показаны: их копия делается при отправке.

## 7. Что сознательно не меняли

- Поле Session Node на Canvas осталось без щита: его нет в «Где в коде»; `Session.send` маскирует и его сообщения.
- Лист проверки длинной вставки — Ticket 07; подсказки о границах и включение «Secrets» по умолчанию — Ticket 09.

## 8. Как проверено

- `node scripts/vitest-electron.mjs test/unit/masking-input.test.ts` до кода main — exit 1, все 10 test-ов красные;
  после — exit 0.
- `node scripts/vitest-electron.mjs test/unit/masking-input.test.ts test/unit/masking-input-field.test.tsx test/contract/masking-link.test.ts` — exit 0.
- Test-ы модулей, которые правит PR (64 файла unit и contract) — exit 0; `pnpm typecheck` — exit 0; `pnpm lint` — exit 0.
- Мутанты, все красные: `revealIn` не открывает; выбор щита не берётся при настройках Project-а; предпросмотр пишет в
  таблицу; `agent.send` принимает выбор от Linked machine; вставка кладёт настоящий текст; выбор щита не сбрасывается
  после отправки (сначала выжил, test усилен).
- `test/e2e/masking.spec.ts` локально не запускался: e2e — только в CI.

## Проверить себя

1. Почему черновик на диске не получает ключ даже на долю секунды после вставки?
   - Ответ: вставка браузера отменена (`preventDefault`), в поле ставится только ответ main — уже с placeholder-ом.
   - Строки: `src/renderer/session/MessageInput.tsx:405-409`
2. Почему предпросмотр не пишет в таблицу Session, а номера placeholder-ов совпадают с отправкой?
   - Ответ: он маскирует на копии таблицы, сделанной из её снимка: копия выдаёт те же следующие номера, что выдаст
     таблица.
   - Строки: `src/main/agent/session/masking.ts:297-299`
3. Почему Linked machine не может прислать `reveal`?
   - Ответ: открытое значение ушло бы в событие `prompt`, которое она слышит; выбор Masking от неё отказан.
   - Строки: `src/main/ipc/agent.ts:310`
