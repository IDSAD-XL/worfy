# Code story — worfy-polish 311: Masking: «Mask» и «Always mask» дают один placeholder; имя вложенного файла

Kind: pr · Epic: worfy-polish · Ticket: 311 · PR: - · Language: ru

## 1. Что было не так

Слово, скрытое через «Mask», получало `‹SECRET_1›`, а после «Always mask» дальше шло как `‹WORD_1›`: модель видела два имени
одного значения. И копия вложенного файла сохраняла его имя, так что слово из own words уходило модели в пути.

- Требование: [Что происходит](../issues/311-masking-одно-значение-один-placeholder-и-имя-вложения.md#что-происходит)

## 2. Own word берёт placeholder, который дал «Mask»

Code: `src/shared/masking/placeholders.ts:78-104` · key lines: 80, 94, 97, 101

```ts
  placeholderFor(type: ValueType, value: string): string {
    const key = `${VALUE_TYPES[type]}:${normalized(type, value)}`
    const known = this.byValue.get(key) ?? (type === 'WORD' ? this.secretAsWord.get(normalized(type, value)) : undefined)
    if (known !== undefined) return known
    let number = this.counts.get(type) ?? 0
    let placeholder: string
    do {
      number += 1
      placeholder = `${OPEN}${type}_${number}${CLOSE}`
    } while (this.foreign.has(placeholder))
    this.counts.set(type, number)
    this.byValue.set(key, placeholder)
    this.keep(type, placeholder, value)
    return placeholder
  }

  private keep(type: ValueType, placeholder: string, value: string): void {
    this.values.set(placeholder, value)
    const word = normalized('WORD', value)
    if (type === 'SECRET' && !this.secretAsWord.has(word)) this.secretAsWord.set(word, placeholder)
  }

  /** The placeholder exactly `value` already has, of whatever type; undefined when it has none. */
  placeholderOf(value: string): string | undefined {
    for (const [placeholder, known] of this.values) if (known === value) return placeholder
    return undefined
  }
```

- Что делает: если у own word нет своей записи, ищет его среди значений типа SECRET по форме own word: без учёта регистра и лишних пробелов. `keep` пополняет этот список и при новом значении, и при чтении таблицы с диска. `placeholderOf` отвечает, есть ли у этого значения placeholder любого типа: его спрашивает «Mask».
- Почему здесь: Ticket называет `placeholderFor`. Своя запись own word идёт первой: placeholder, который модель уже видела у слова, не меняется.
- Без него: после «Always mask» одно значение получало бы второй номер, а после перезапуска worfy связь терялась бы.
- Требование: [Что делаем](../issues/311-masking-одно-значение-один-placeholder-и-имя-вложения.md#что-делаем)
- Риски и пробелы test-ов: таблица не отличает SECRET от «Mask» и от детектора, поэтому такой секрет тоже делит placeholder с равным ему own word. Другие типы по-прежнему раздельны, как решила story worfy-prompt-privacy/01.

## 3. Имя копии маскируется, расширение остаётся

Code: `src/main/agent/session/masking.ts:234-241` · key lines: 236, 239

```ts
function maskedName(name: string, keep: ReadonlySet<string>, settings: MaskingSettings, table: PlaceholderTable): string {
  const extension = extname(name)
  const masked = maskAround(maskAround(basename(name, extension), keep, settings, table, false) + extension, keep, settings, table, false)
  const kept = extname(masked)
  let stem = masked.slice(0, masked.length - kept.length)
  while (stem !== '' && Buffer.byteLength(stem + kept) > MAX_NAME_BYTES) stem = cutMasked(stem, stem.length - 1)
  return stem + kept
}
```

- Что делает: сначала маскирует имя без расширения, потом всё имя целиком. Слишком длинное имя обрезает перед расширением.
- Почему здесь: Ticket просит то же правило, что для текста, и сохранить расширение. Два прохода нужны, потому что email захватывает `.txt` как часть домена.
- Без него: из `anna@example.com.txt` пропало бы расширение, а email в конце имени без расширения ушёл бы модели.
- Требование: [Что делаем](../issues/311-masking-одно-значение-один-placeholder-и-имя-вложения.md#что-делаем)
- Риски и пробелы test-ов: own word — целое слово, `_` считается его частью: `Zorblax_report.txt` не скрывается, как и в тексте.

## 4. Когда копия делается только ради имени

Code: `src/main/agent/session/masking.ts:923-931` · key lines: 927, 929, 930

```ts
    // null: the content goes as it is.
    let masked = text === null ? null : maskAround(text, this.keep, settings, table, false)
    if (masked === text) masked = null
    // A file of the Project goes by its own path then: the agent may edit it there.
    if (masked === null && !attachment.copied) return attachment
    const name = basename(attachment.path)
    const nameNow = maskedName(name, this.keep, settings, table)
    if (masked === null && nameNow === name) return attachment
    const copy = join(this.deps.copiesDir, randomUUID(), nameNow)
```

- Что делает: если в содержимом скрывать нечего, файл Project-а идёт своим путём. Файл, который worfy уже скопировал к себе, копируется ещё раз, когда значение есть в имени.
- Почему здесь: Ticket называет `maskedFile`. Файл Project-а агент может править на месте, поэтому его путь не подменяется.
- Без него: PDF с именем клиента, вложенный не из Project-а, уходил бы с этим именем в пути.
- Требование: [Готово, когда](../issues/311-masking-одно-значение-один-placeholder-и-имя-вложения.md#готово-когда)
- Риски и пробелы test-ов: имя файла Project-а с чистым содержимым и имя картинки модель видит. Это записано в `docs/features/masking.md`.

## 5. Человек видит настоящее имя и в истории

Code: `src/renderer/session/MessageAttachments.tsx:184-184` · key lines: 184

```tsx
  const attachments = sent.map((each) => ({ ...each, name: unmask(each.name, values) }))
```

- Что делает: подставляет настоящие значения в имена вложений теми же данными, что и в текст сообщения.
- Почему здесь: в истории агента лежит путь копии, и имя читается из него. Файла нет в «Где в коде», но без него пункт «Имя вложения в чате у человека — настоящее» после перезапуска не выполнен.
- Без него: после перезапуска worfy в чате стояло бы `‹WORD_1› report.txt`.
- Требование: [Готово, когда](../issues/311-masking-одно-значение-один-placeholder-и-имя-вложения.md#готово-когда)
- Риски и пробелы test-ов: подчёркивания, как у значений в тексте, у имени нет.

## 6. Что сознательно не меняли

- Формат таблицы на диске: нового поля, которое отличало бы «Mask» от детектора, нет.
- Имя картинки в строке `Attached images: …`.

## 7. Как проверено

- `node scripts/vitest-electron.mjs test/unit/masking-input.test.ts test/unit/masking-chat.test.tsx test/contract/masking-send.test.ts --repeats 9` — exit 0. На прежнем коде 9 новых test-ов красные.
- 57 файлов test-ов Masking, вложений, чата и Linked machine — exit 0.
- 16 mutant-ов — каждый exit 1.
- `pnpm lint` и `pnpm typecheck` — exit 0. gate fast не запускался: полный run — CI.

## Проверить себя

### 1. Пароль Zorblax77 стоит и в own words. Сколько у него placeholder-ов и почему?
Ответ: два, PASSWORD и WORD. Общий placeholder с own word есть только у типа SECRET, который даёт «Mask»; разные категории раздельны.
Строки: `src/shared/masking/placeholders.ts:78-104`

### 2. Почему имя маскируется в два прохода?
Ответ: первый проход без расширения сохраняет `.txt` после email, второй ловит значение, которое заканчивает имя.
Строки: `src/main/agent/session/masking.ts:234-241`

### 3. Файл Project-а назван именем клиента, в тексте ничего. Что получит агент?
Ответ: настоящий путь вместе с именем: копия делается только для файла, который worfy уже скопировал к себе.
Строки: `src/main/agent/session/masking.ts:923-931`
