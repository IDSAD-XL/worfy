# Code story — worfy-polish 437: Masking для Linked machine: пароль с известным словом внутри и секрет в аргументах tool-а

Kind: pr · Epic: worfy-polish · Ticket: 437 · PR: - · Language: ru

## 1. Что было не так

Linked machine видела остаток пароля рядом со словом, которое Session уже знала: `DB_PASSWORD=‹WORD_1›-2024-prod`. Пароль в
аргументах MCP tool-а уходил целиком: detector не знал, под каким ключом стоит строка. А сообщение модели уходило без own words,
когда их файл был повреждён, и по «Secrets», когда уровень в settings.json был незнаком.

- Требование: [Что происходит и что делаем](../issues/437-masking-around-a-known-value-and-in-tool-input.md#что-происходит-и-что-делаем)

## 2. Detectors читают исходный текст

Code: `src/main/agent/session/masking.ts:701-721` · key lines: 707, 710, 716

```ts
  text(text: string, name?: string): string {
    if (this.settings === 'unreadable') return text.trim() === '' ? text : NOT_SHOWN
    const pieces = this.knownIn(text)
    const known = pieces.some(({ is }) => is === 'value')
    const masked = known ? pieces.map((piece) => piece.text).join('') : text
    if (this.settings === null) return masked
    const hidden: Hidden[] = this.found(text)
    if (name !== undefined) hidden.push(...this.foundUnder(name, text))
    if (known) {
      if (hidesFinds(text, pieces)) hidden.push(...inPieces(this.found(masked), pieces))
      if (hidden.length === 0) return masked
      for (const { is, start, end, text: placeholder } of pieces) if (is === 'value') hidden.push({ start, end, placeholder })
    }
    let out = ''
    let from = 0
    for (const { start, end, placeholder } of this.joined(text, hidden)) {
      out += text.slice(from, start) + placeholder
      from = end
    }
    return out + text.slice(from)
  }
```

- Что делает: режет текст по известным значениям, ищет detectors по исходному тексту, объединяет всё, что пересекается, и прячет объединение целиком.
- Почему здесь: ticket называет это место и порядок замен в нём причиной. Через `text()` идут история, живые события и прочие тексты.
- Без него: известное слово заменялось первым, и detector уже не узнавал пароль вокруг placeholder-а.
- Требование: [Что происходит и что делаем](../issues/437-masking-around-a-known-value-and-in-tool-input.md#что-происходит-и-что-делаем)
- Риски и пробелы test-ов: остаток пароля вокруг placeholder-а, который написал сам агент, остаётся: исходного текста там нет.

## 3. Второй взгляд, когда известное значение мешало

Code: `src/main/agent/session/masking.ts:618-625` · key lines: 622

```ts
function hidesFinds(text: string, pieces: readonly Piece[]): boolean {
  return pieces.some(({ is, start, end }) => {
    if (is !== 'value') return false
    const [before, value, after] = [text.slice(Math.max(0, start - 2), start), text.slice(start, end), text.slice(end, end + 2)]
    if (GLUED_AFTER.test(after) || GLUED_BEFORE.test(before) || STRUCTURE.test(value)) return true
    return (/\d$/.test(value) && /^ [\d+(]/.test(after)) || (/^[\d+(]/.test(value) && /\d $/.test(before))
  })
}
```

- Что делает: решает, нужен ли ещё один поиск по тексту, где известные значения уже заменены: ключ приклеен к слову, числа стоят в одном ряду, запятая или кавычка ломает строку таблицы.
- Почему здесь: ticket требует не потерять того, что пряталось раньше, и не замедлить длинную историю больше чем на 10 %.
- Без него: `nightjar` вплотную перед ключом GitHub открыл бы ключ, который прежний код прятал.
- Требование: [Готово, когда](../issues/437-masking-around-a-known-value-and-in-tool-input.md#готово-когда)
- Риски и пробелы test-ов: сравнение с прежним кодом на 180 000 случайных склеек показало 0,04 % случаев, где прежний код прятал больше; это неестественные склейки вроде таблицы и ключа PEM на одной строке. Скорость: от 0,97 до 1,04 прежней.

## 4. Строка объекта знает свой ключ

Code: `src/main/agent/session/masking.ts:397-406` · key lines: 398, 404

```ts
export function maskedData(value: unknown, mask: MaskText, name?: string, keyed: KeyText = (key) => mask(key)): unknown {
  if (typeof value === 'string') return mask(value, name)
  if (typeof value === 'number' && name !== undefined && saysSecret(name)) {
    const masked = mask(String(value), name)
    return masked === String(value) ? value : masked
  }
  if (Array.isArray(value)) return value.map((item) => maskedData(item, mask, name, keyed))
  if (typeof value === 'object' && value !== null) return Object.fromEntries(Object.entries(value).map(([key, item], at) => [keyed(key, at), maskedData(item, mask, key, keyed)]))
  return value
}
```

- Что делает: обходит данные агента и отдаёт каждой строке ключ, под которым она стоит; массив передаёт ключ дальше, число прячется только под именем секрета.
- Почему здесь: ticket просит одно правило без копии в `notify.ts`; этим обходом пользуются и записи истории, и уведомление.
- Без него: `{"password": "…"}` в аргументах tool-а уходил открытым.
- Требование: [Что происходит и что делаем](../issues/437-masking-around-a-known-value-and-in-tool-input.md#что-происходит-и-что-делаем)
- Риски и пробелы test-ов: имя и значение в разных полях, список аргументов и объект под именем секрета не покрыты; так написано в `docs/features/masking.md`.

## 5. Какое имя говорит о секрете, решает detector

Code: `src/main/agent/session/masking.ts:369-376` · key lines: 370, 371

```ts
function typeUnder(name: string, value: string): ValueType | null {
  const plain = value.replace(/[\s"'`\\]/g, '_')
  for (const before of [`"${name}": "`, ...(name === name.toUpperCase() ? [`${name}="`] : []), `${name}: "`]) {
    const found = findValues(`${before}${plain}"`, SECRETS, []).find(({ start }) => start >= before.length)
    if (found !== undefined) return found.type
  }
  return null
}
```

- Что делает: подставляет значение в `"имя": "значение"`, `ИМЯ="значение"` и `имя: "значение"` и спрашивает обычный detector.
- Почему здесь: `detectors.ts` в работе у ticket-а 426, поэтому список имён не копируется, а берётся через `findValues`.
- Без него: понадобился бы второй список имён, который разойдётся с первым.
- Требование: [Что происходит и что делаем](../issues/437-masking-around-a-known-value-and-in-tool-input.md#что-происходит-и-что-делаем)
- Риски и пробелы test-ов: имя, которого detector не знает (`pass`, `DB_PASS`), не прячет и здесь.

## 6. Потерянные own words

Code: `src/main/masking/store.ts:121-131` · key lines: 128, 129

```ts
function lostWords(file: string, damaged: string, setAside: string): Record<string, string> {
  let whole = true
  try {
    JSON.parse(damaged)
  } catch {
    whole = false
  }
  const projects = readdirSync(dirname(dirname(file))).filter((name) => PROJECT_ID_HASH_SUFFIX.test(name))
  const lost = projects.map((id) => `${WORDS}${id}`).filter((key) => !whole || damaged.includes(JSON.stringify(key)))
  return Object.fromEntries(lost.map((key) => [key, JSON.stringify({ lost: setAside })]))
}
```

- Что делает: после того как повреждённый `masking/store.json` отложен, помечает список каждого Project-а потерянным. Если файл всё же целый JSON, помечает только тех, чей список в нём был.
- Почему здесь: ответ owner-а Q1 от 2026-12-25 распространён на own words; пометка на диске нужна, чтобы отказ пережил перезапуск.
- Без него: пустой список читался бы как «слов нет», и сообщения уходили бы с именами клиентов.
- Требование: [Added by the orchestrator](../issues/437-masking-around-a-known-value-and-in-tool-input.md#added-by-the-orchestrator-2026-12-25)
- Риски и пробелы test-ов: Project, у которого слов не было, тоже один раз попросит Save, если файл не JSON.

## 7. Когда текст всё же идёт

Code: `src/main/projects/settings.ts:216-228` · key lines: 218, 225, 226

```ts
export function projectMaskingSettings(projectDataDir: string, projectId: string, store: ProjectWordStore, harness: HarnessKind = currentHarness().kind): ReadMaskingSettings {
  const { masking } = readProjectSettings(projectDataDir, harness)
  const lost = masking === undefined ? lostMasking(projectDataDir) : null
  if (lost !== null) throw new Error(`${lost}. Check Masking in Project settings and press Save`)
  const chosen = masking ?? DEFAULT_MASKING
  try {
    return { ...chosen, ownWords: store.words(projectId) }
  } catch (error) {
    // A file the system refuses for now is read again by the caller (readAgain).
    if (!(error instanceof OwnWordsLost) && enabledCategories(chosen.level, chosen.categories).has('ownWords')) throw error
    return { ...chosen, ownWordsLost: error instanceof Error ? error.message : String(error) }
  }
}
```

- Что делает: потерянные слова отдаёт как `ownWordsLost`, и отказ получает только тот, кто их прячет. Отказ системы открыть файл бросает дальше, чтобы его повторил `readAgain` из ticket-а 427.
- Почему здесь: здесь собираются настройки Project-а; ticket 427 отказывает на этом же месте.
- Без него: Project с Masking Off не мог бы отправить ни одного сообщения из-за слов, которые он не прячет.
- Требование: [Added by the orchestrator](../issues/437-masking-around-a-known-value-and-in-tool-input.md#added-by-the-orchestrator-2026-12-25)
- Риски и пробелы test-ов: если файл не открывается постоянно, Project на Detect only с включёнными Own words тоже получает отказ.

## 8. Незнакомый уровень не стирается

Code: `src/main/projects/settings.ts:61-64` · key lines: 62

```ts
function writeSettings(projectDataDir: string, settings: ProjectSettings): void {
  if (settings.masking === undefined && unknownMasking(projectDataDir)) copyAside(settingsPath(projectDataDir))
  writeJsonFile(settingsPath(projectDataDir), projectSettingsSchema, settings)
}
```

- Что делает: перед записью settings.json без `masking` сохраняет копию файла, если в нём стоит выбор, который эта сборка не знает.
- Почему здесь: все записи settings.json из этого файла идут через эту функцию; review 427 просит считать такой уровень непрочитанными настройками.
- Без него: любая запись самого worfy, например дата напоминания, стирала бы выбор, и Project молча переходил бы на «Secrets».
- Требование: [Готово, когда](../issues/437-masking-around-a-known-value-and-in-tool-input.md#готово-когда)
- Риски и пробелы test-ов: копия лежит в папке данных, пока её не удалит человек.

## 9. «Send as is» на карточке вопроса

Code: `src/renderer/session/QuestionCard.tsx:384-388` · key lines: 384, 385

```tsx
              {isNotMasked(problem) && windowMachine() === null ? (
                <Button className="w-composer__as-is" data-testid="question-send-as-is" disabled={!complete || sending} title="Send the answer without Masking: the model gets the text as it stands here" onClick={() => void send(sent(picks), { asIs: true })}>
                  Send as is
                </Button>
              ) : null}
```

- Что делает: рядом с этим отказом показывает кнопку, которая отправляет тот же ответ без Masking.
- Почему здесь: добавлено к ticket-у; main отказывает Linked machine в таком ответе, поэтому в её окне кнопки нет.
- Без него: ответить в «Other» было нельзя, пока человек не сохранит настройки.
- Требование: [Added by the orchestrator](../issues/437-masking-around-a-known-value-and-in-tool-input.md#added-by-the-orchestrator-2026-12-25)
- Риски и пробелы test-ов: кнопка проверена в jsdom, не в окне приложения.

## 10. Что сознательно не меняли

- Прямой путь к модели: сообщения маскируются как раньше.
- С Masking Off прячутся только значения таблицы Session.
- `src/shared/masking/detectors.ts`: файл ticket-а 426.

## 11. Как проверено

- 117 test-файлов изменённых модулей: exit 0. Десять изменённых test-файлов с `--repeats 9`: exit 0. `pnpm typecheck` и eslint изменённых файлов: exit 0.
- 26 mutant-ов, все красные, среди них снятый отказ для Habit.
- Не запускались e2e, окно приложения, настоящие Claude Code и Codex, Windows, gate fast: полный run делает CI.

## Проверить себя

### 1. Почему не хватает искать detector-ами только по исходному тексту?
Ответ: известное значение может само мешать detector-у: ключ приклеен к слову, и его начало уже не похоже на начало ключа. Без второго поиска такой ключ открылся бы.
Строки: `src/main/agent/session/masking.ts:618-625`

### 2. Почему потерянные слова записываются на диск, а не держатся в памяти?
Ответ: повреждённый файл уже отложен, и после перезапуска на его месте ничего нет. Без пометки следующий запуск прочитал бы «слов нет».
Строки: `src/main/masking/store.ts:121-131`

### 3. Project с Masking Off, файл own words повреждён. Уйдёт ли сообщение и почему?
Ответ: уйдёт. Настройки отдаются с `ownWordsLost`, а отказ получает только уровень, который прячет own words.
Строки: `src/main/projects/settings.ts:216-228`
