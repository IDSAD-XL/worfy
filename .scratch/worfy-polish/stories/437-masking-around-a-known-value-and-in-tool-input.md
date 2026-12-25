# Code story — worfy-polish 437: Masking для Linked machine: пароль с известным словом внутри и секрет в аргументах tool-а

Kind: pr · Epic: worfy-polish · Ticket: 437 · PR: - · Language: ru

## 1. Что было не так

Linked machine видела остаток пароля рядом со словом, которое Session уже знала: `DB_PASSWORD=‹WORD_1›-2024-prod`. Пароль в
аргументах MCP tool-а уходил целиком: detector не знал, под каким ключом стоит строка. А сообщение модели уходило без own words,
когда их файл был повреждён, и по «Secrets», когда уровень в settings.json был незнаком.

- Требование: [Что происходит и что делаем](../issues/437-masking-around-a-known-value-and-in-tool-input.md#что-происходит-и-что-делаем)

## 2. Detectors читают исходный текст

Code: `src/main/agent/session/masking.ts:685-705` · key lines: 691, 694, 700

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
      hidden.push(...inPieces(this.found(masked), pieces))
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

## 3. Второй взгляд есть всегда

Code: `src/main/agent/session/masking.ts:610-620` · key lines: 615, 617

```ts
function inPieces(finds: readonly Hidden[], pieces: readonly Piece[]): Hidden[] {
  const moved: Hidden[] = []
  let next = 0
  let at = 0
  for (const piece of pieces) {
    const by = piece.start - at
    at += piece.text.length
    for (let find = finds[next]; find !== undefined && find.start < at; find = finds[++next]) moved.push({ ...find, start: find.start + by, end: find.end + by })
  }
  return moved
}
```

- Что делает: переносит находки второго поиска, по тексту с placeholder-ами на месте известных значений, на места исходного текста. Второй поиск идёт по каждому тексту, где есть известное значение.
- Почему здесь: объединять находки двух поисков можно только в одних координатах, а их держит нарезка `pieces`.
- Без него: `&` в `Smith & Co` заканчивает команду для detector-а, и пароль `mysqldump … -p<password>` ушёл бы открытым. Раньше второй поиск включала догадка по символам вокруг значения, и она такое пропускала.
- Требование: [Готово, когда](../issues/437-masking-around-a-known-value-and-in-tool-input.md#готово-когда)
- Риски и пробелы test-ов: текст с известным значением проверяется дважды. История 1,9 MB: без таких текстов 1,03 прежнего времени, со значением в каждой записи 1,73. Это в пределах решения Orchestrator-а от 2026-12-25 (до двух раз).

## 4. Строка объекта знает свой ключ

Code: `src/main/agent/session/masking.ts:399-408` · key lines: 400, 406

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

Code: `src/main/agent/session/masking.ts:371-378` · key lines: 372, 373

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

Code: `src/main/masking/store.ts:122-127` · key lines: 123, 125

```ts
function lostWords(file: string, damaged: string, setAside: string): Record<string, string> {
  const whole = parsed(damaged, z.object({ secrets: z.record(z.string(), z.unknown()) })) !== undefined
  const projects = readdirSync(dirname(dirname(file))).filter((name) => PROJECT_ID_HASH_SUFFIX.test(name))
  const lost = projects.map((id) => `${WORDS}${id}`).filter((key) => !whole || damaged.includes(JSON.stringify(key)))
  return Object.fromEntries(lost.map((key) => [key, JSON.stringify({ lost: setAside })]))
}
```

- Что делает: после того как повреждённый `masking/store.json` отложен, помечает список каждого Project-а потерянным. Если файл всё же целый JSON и записи лежат в `secrets`, помечает только тех, чей список в нём был.
- Почему здесь: ответ owner-а Q1 от 2026-12-25 распространён на own words; пометка на диске нужна, чтобы отказ пережил перезапуск.
- Без него: пустой список читался бы как «слов нет», и сообщения уходили бы с именами клиентов.
- Требование: [Added by the orchestrator](../issues/437-masking-around-a-known-value-and-in-tool-input.md#added-by-the-orchestrator-2026-12-25)
- Риски и пробелы test-ов: Project, у которого слов не было, тоже один раз попросит Save, если по файлу этого не видно.

## 7. На месте повреждённого файла всегда что-то лежит

Code: `src/main/link/secrets.ts:108-124` · key lines: 113, 115, 117

```ts
  private startAfter(damaged: string): Record<string, string> {
    const target = asideName(this.file)
    const secrets = this.afterSetAside(damaged, basename(target))
    if (Object.keys(secrets).length === 0) renameSync(this.file, target)
    else {
      copyFileSync(this.file, target, constants.COPYFILE_EXCL)
      try {
        this.write(secrets)
      } catch (error) {
        removeFile(target)
        throw error
      }
    }
    console.warn(`[${this.owner}] ${this.file} could not be read and was moved to ${basename(target)}; the ${this.owner} secrets start empty`)
    this.setAsideAs = basename(target)
    return secrets
  }
```

- Что делает: кладёт рядом копию повреждённого файла и одной заменой пишет поверх него пометки. Если записать нельзя, копию убирает, а файл остаётся на месте до следующего чтения.
- Почему здесь: файл откладывает этот класс, и только он знает, записались ли пометки.
- Без него: файл сначала переименовывали. Отказ системы на записи или остановка worfy в этот момент оставляли пустое место, и следующее чтение видело «слов нет».
- Требование: [Added by the orchestrator](../issues/437-masking-around-a-known-value-and-in-tool-input.md#added-by-the-orchestrator-2026-12-25)
- Риски и пробелы test-ов: остановка между копией и записью оставляет лишнюю копию. Секреты link идут прежним путём: им нечего помечать.

## 8. Когда текст всё же идёт

Code: `src/main/projects/settings.ts:220-234` · key lines: 222, 228, 231

```ts
export function projectMaskingSettings(projectDataDir: string, projectId: string, store: ProjectWordStore, harness: HarnessKind = currentHarness().kind, listed = true): ReadMaskingSettings {
  const { masking } = readProjectSettings(projectDataDir, harness)
  const lost = masking === undefined ? lostMasking(projectDataDir) : null
  if (lost !== null) throw new Error(`${lost}. ${saveAgain('Masking', listed)}`)
  const chosen = masking ?? DEFAULT_MASKING
  try {
    return { ...chosen, ownWords: store.words(projectId) }
  } catch (error) {
    if (error instanceof OwnWordsLost) return { ...chosen, ownWordsLost: `${error.reason}. ${saveAgain('Own words', listed)}` }
    // A file the system refuses for now is read again by the caller (readAgain).
    const refused = storeRefused(error)
    if (enabledCategories(chosen.level, chosen.categories).has('ownWords')) throw refused
    return { ...chosen, ownWordsLost: refused.message }
  }
}
```

- Что делает: потерянные слова отдаёт как `ownWordsLost`, и отказ получает только тот, кто их прячет. Отказ системы открыть файл бросает дальше, чтобы его повторил `readAgain` из ticket-а 427.
- Почему здесь: здесь собираются настройки Project-а; ticket 427 отказывает на этом же месте.
- Что ещё: Project, который ушёл из списка, получает другой совет (`listed`): нажать Save ему негде.
- Без него: Project с Masking Off не мог бы отправить ни одного сообщения из-за слов, которые он не прячет.
- Требование: [Added by the orchestrator](../issues/437-masking-around-a-known-value-and-in-tool-input.md#added-by-the-orchestrator-2026-12-25)
- Риски и пробелы test-ов: если файл не открывается, отказ получает каждый Project, кроме Off, и на Detect only тоже: там же лежат placeholder-ы (шаг 9).

## 9. Таблица лежит в том же файле

Code: `src/main/agent/session/masking.ts:1225-1231` · key lines: 1227, 1229

```ts
  private readTable(id: string | null, wait = true): PlaceholderTable {
    try {
      return readAgain(() => this.tableFor(id), { wait })
    } catch (error) {
      throw new MaskingUnreadable(storeRefused(error))
    }
  }
```

- Что делает: читает таблицу Session для текста, который идёт к агенту, с теми же повторами, что и настройки. Отказ системы становится отказом Masking с причиной и советом.
- Почему здесь: placeholder-ы и own words лежат в одном `masking/store.json`, поэтому файл нужен и там, где own words не прячутся.
- Без него: при выключенных Own words человек видел сырую ошибку файла без «Send as is», а отказ сообщению самого worfy не попадал в chat.
- Требование: [Added by the orchestrator](../issues/437-masking-around-a-known-value-and-in-tool-input.md#added-by-the-orchestrator-2026-12-25)
- Риски и пробелы test-ов: отказ при записи таблицы остаётся прежней ошибкой, без «Send as is».

## 10. Незнакомый уровень не стирается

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

## 11. «Send as is» на карточке вопроса

Code: `src/renderer/session/QuestionCard.tsx:398-402` · key lines: 398, 399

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

## 12. Что сознательно не меняли

- Прямой путь к модели: сообщения маскируются как раньше.
- С Masking Off прячутся только значения таблицы Session.
- `src/shared/masking/detectors.ts`: файл ticket-а 426.

## 13. Как проверено

- 106 test-файлов, которые обращаются к изменённым модулям: exit 0. Двенадцать изменённых test-файлов с `--repeats 9`: exit 0. `pnpm typecheck` и eslint изменённых файлов: exit 0.
- 57 mutant-ов, все красные, среди них снятый второй поиск и снятый отказ для Habit.
- Сравнение с прежним кодом на 180 000 случайных склеек: ни одной, где прежний код прятал больше.
- Не запускались e2e, окно приложения, настоящие Claude Code и Codex, Windows, gate fast: полный run делает CI.

## Проверить себя

### 1. Почему не хватает искать detector-ами только по исходному тексту?
Ответ: известное значение само может мешать detector-у: `&` в `Smith & Co` заканчивает команду, запятая ломает строку CSV. По каким символам это случится, заранее не угадать, поэтому второй поиск есть всегда.
Строки: `src/main/agent/session/masking.ts:610-620`

### 2. Почему потерянные слова записываются на диск, а не держатся в памяти?
Ответ: повреждённый файл уже отложен, и после перезапуска на его месте ничего нет. Без пометки следующий запуск прочитал бы «слов нет».
Строки: `src/main/masking/store.ts:122-127`

### 3. Project с Masking Off, файл own words повреждён. Уйдёт ли сообщение и почему?
Ответ: уйдёт. Настройки отдаются с `ownWordsLost`, а отказ получает только уровень, который прячет own words.
Строки: `src/main/projects/settings.ts:220-234`
