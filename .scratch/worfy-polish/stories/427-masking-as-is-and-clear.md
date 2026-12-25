# Code story — worfy-polish 427: Masking: «as is» отдаёт модели то написание, что показано, а после /clear модель знает, что такое placeholder

Kind: pr · Epic: worfy-polish · Ticket: 427 · PR: - · Language: ru

## 1. Что было не так

«Insert as is» и «Send as is» показывали один текст, а модель получала другой: у `Zorblax`, `zorblax` и `ZORBLAX` один
placeholder, и открывался он первым написанием. После `/clear` новая беседа не получала строку о том, что такое placeholder. А когда
настройки Masking Project-а прочитать было нельзя, сообщение всё равно уходило.

- Требование: [Что происходит и что делаем](../issues/427-masking-as-is-and-clear.md#что-происходит-и-что-делаем)

## 2. У каждого написания в поле свой placeholder

Code: `src/shared/masking/placeholders.ts:99-107` · key lines: 100, 101, 104

```ts
  spelled(type: ValueType, value: string): string {
    const first = this.placeholderFor(type, value)
    if (this.values.get(first) === value) return first
    const known = this.bySpelling.get(spellingKey(type, value))
    if (known !== undefined) return known
    const placeholder = this.next(type)
    this.keep(type, placeholder, value)
    return placeholder
  }
```

- Что делает: даёт тому же написанию прежний placeholder, а другому написанию того же значения — новый, со своим значением в таблице.
- Почему здесь: ticket называет `placeholders.ts` и разрешает отдельный placeholder другому написанию, если открыть текст по местам не выходит. В поле лежат только placeholder-ы, мест исходного текста там уже нет.
- Без него: «as is» открывал бы все написания первым.
- Требование: [Что происходит и что делаем](../issues/427-masking-as-is-and-clear.md#что-происходит-и-что-делаем)
- Риски и пробелы test-ов: номера в поле растут быстрее: следующее слово получит `‹WORD_3›`, а не `‹WORD_2›`.

## 3. Модель по-прежнему знает значение по одному placeholder-у

Code: `src/main/agent/session/masking.ts:186-189` · key lines: 188

```ts
/** `text` with the first placeholder of its value in place of each one that `reveal` leaves closed: the model knows one value by one. */
function firstOnes(text: string, reveal: readonly string[] | undefined, table: PlaceholderTable): string {
  const open = opens(reveal, table)
  return text.replace(PLACEHOLDER, (placeholder) => (open(placeholder) ? placeholder : table.first(placeholder)))
```

- Что делает: в сообщении заменяет каждый закрытый placeholder первым placeholder-ом его значения, а открытые «Send as is» не трогает.
- Почему здесь: ticket оставляет правило «одно значение — один placeholder в любом регистре».
- Без него: модель видела бы одно имя клиента как два разных.
- Требование: [Что происходит и что делаем](../issues/427-masking-as-is-and-clear.md#что-происходит-и-что-делаем)
- Риски и пробелы test-ов: замена идёт и с выключенным Masking; если таблицу прочитать нельзя, placeholder остаётся как в поле, и об этом есть только строка в log-е.

## 4. Другая беседа снова получает строку

Code: `src/main/agent/session/masking.ts:992-997` · key lines: 995, 996

```ts
  turnBegan(id: string | null, another = false): void {
    if (this.line === 'sent') {
      this.line = 'given'
      if (id !== null && !another) this.noteLineGiven(id)
    } else if (another) this.line = 'due'
  }
```

- Что делает: с началом хода в другой беседе строка снова нужна. Если строка ушла как раз с этим ходом, она считается данной новой беседе, а прежней не засчитывается.
- Почему здесь: ticket просит дать строку, когда `init` называет другую беседу. Что id сменился, а не появился впервые, решает `session.ts` в месте вызова.
- Без него: модель после `/clear` видела бы `‹API_KEY_1›` без объяснения, и после перезапуска тоже.
- Требование: [Что происходит и что делаем](../issues/427-masking-as-is-and-clear.md#что-происходит-и-что-делаем)
- Риски и пробелы test-ов: `/clear` играет fake agent; у Codex id thread-а в живой Session не меняется, поэтому там проверена только первая смена id.

## 5. Настройки не читаются — текст не уходит

Code: `src/main/agent/session/masking.ts:1178-1196` · key lines: 1182, 1184

```ts
  private settingsNow(override?: MaskingOverride, { shown = false, pasted = false } = {}): ReadMaskingSettings | null {
    const read = (): ReadMaskingSettings | null => this.deps.settings(this.cwd, this.memory)
    let settings: ReadMaskingSettings | null
    try {
      settings = shown ? settingsToShow(this.cwd, read) : readAgain(read)
    } catch (error) {
      if (override === undefined || (override.mode !== 'detect' && enabledCategories(override.level, override.categories).has('ownWords'))) throw new MaskingUnreadable(error)
      settings = null
    }
    if (override !== undefined) {
      const { level, mode } = override
      const hidesNone = settings !== null && settings.ownWordsLost !== undefined && (settings.mode === 'detect' || wordsMissing(settings) === null)
      const categories = pasted && hidesNone ? { ...override.categories, ownWords: false } : override.categories
      settings = { level, mode, ...(categories === undefined ? {} : { categories }), ...(settings?.ownWords === undefined ? {} : { ownWords: settings.ownWords }), ...(settings?.ownWordsLost === undefined ? {} : { ownWordsLost: settings.ownWordsLost }) }
    }
    const missing = settings === null || settings.mode === 'detect' ? null : wordsMissing(settings)
    if (missing !== null) throw new MaskingUnreadable(missing)
    return settings === null || enabledCategories(settings.level, settings.categories).size === 0 ? null : settings
  }
```

- Что делает: бросает `MaskingUnreadable` вместо ответа «Masking выключен». Исключение — выбор человека, которому own words не нужны: Off, то есть «Send as is» всего сообщения, и Detect only.
- Почему здесь: решение owner-а в ticket-е; `settingsNow` назван там же.
- Без него: секреты уходили бы модели без единого слова человеку.
- Требование: [Что происходит и что делаем](../issues/427-masking-as-is-and-clear.md#что-происходит-и-что-делаем)
- Риски и пробелы test-ов: вставка в поле при этом остаётся исходным текстом: отказ приходит при отправке.

## 6. Файл занят на мгновение — ещё не отказ

Code: `src/main/storage/json-file.ts:76-86` · key lines: 81, 82

```ts
export function readAgain<T>(read: () => T, { wait = true }: { wait?: boolean } = {}): T {
  for (const pause of AGAIN_MS) {
    try {
      return read()
    } catch (error) {
      if (!refusedBySystem(error)) throw error
      if (wait) sleep(pause)
    }
  }
  return read()
}
```

- Что делает: читает файл до пяти раз с паузами 10, 20, 40 и 80 ms, если отказала система. Ошибку о содержимом файла не повторяет.
- Почему здесь: на Windows антивирус держит файл доли секунды; `src/main/settings/store.ts` по той же причине не считает такой файл испорченным и читает его снова при следующем вызове. Общий код чтения JSON лежит здесь.
- Без него: одно неудачное чтение останавливало бы Autopilot и держало бы очередь, хотя следующее прошло бы.
- Требование: [Что происходит и что делаем](../issues/427-masking-as-is-and-clear.md#что-происходит-и-что-делаем)
- Риски и пробелы test-ов: паузы синхронные, main в это время стоит, до 150 ms. Для событий Linked machine и preview в поле после неудачи пауз нет 5 секунд, счёт свой у каждой папки (`settingsToShow`).

## 7. Потерянный выбор не превращается в настройки по умолчанию

Code: `src/main/projects/settings.ts:188-203` · key lines: 190, 196, 198, 200

```ts
function lostChoice(projectDataDir: string): string | null {
  for (const name of setAsidesOf(settingsPath(projectDataDir))) {
    const damaged = `settings.json was damaged and is kept as ${name}`
    const text = readFileSync(join(projectDataDir, name), 'utf8')
    let saved: unknown
    try {
      saved = JSON.parse(text)
    } catch {
      return damaged
    }
    if (typeof saved !== 'object' || saved === null || Array.isArray(saved)) return damaged
    // Only its Masking could not be read: the copy writeSettings kept.
    if ('masking' in saved) return savedProjectSettingsSchema.safeParse(saved).success ? `settings.json held a level, a category or a mode worfy did not know and is kept as ${name}` : damaged
  }
  return null
}
```

- Что делает: вызывается, когда выбора Masking в файле нет. Если рядом лежит отложенный `settings.json`, где не JSON-объект или есть поле `masking`, считает выбор потерянным и называет файл.
- Почему здесь: ticket просит отличать повреждённый файл. Чтение JSON откладывает такой файл само и отвечает «ничего не сохранено», поэтому до `settingsNow` ошибка не доходила.
- Без него: Project с уровнем «All personal» после повреждения файла молча работал бы на «Secrets».
- Требование: [Что происходит и что делаем](../issues/427-masking-as-is-and-clear.md#что-происходит-и-что-делаем)
- Риски и пробелы test-ов: отложенный файл, где не JSON-объект, остановит сообщения и тогда, когда выбора в нём не было: сказать это по нему уже нельзя.

## 8. Очередь ждёт, а не теряет сообщение

Code: `src/main/agent/session.ts:1401-1408` · key lines: 1403, 1405, 1406

```ts
    // Masked when it was queued, but the settings it was masked by cannot be read now: the queue waits, and the chat says why.
    const first = this.queue.first
    const refusal = first === undefined ? null : (this.masker?.unreadable(first.masking?.override) ?? null)
    if (refusal !== null) {
      this.queue.pause()
      this.notice(`worfy: ${refusal}. The queue is held`)
      return
    }
```

- Что делает: перед следующим сообщением проверяет, читаются ли настройки; если нет, держит очередь и пишет в chat причину.
- Почему здесь: ticket: сообщение из очереди не уходит, а причина названа там, где другие отказы.
- Без него: сообщение ушло бы с масками, поставленными по настройкам, которых уже нет.
- Требование: [Что происходит и что делаем](../issues/427-masking-as-is-and-clear.md#что-происходит-и-что-делаем)
- Риски и пробелы test-ов: попробовать снова может только человек, кнопкой «Send queued».

## 9. Autopilot узнаёт свой ход по тексту, который ушёл

Code: `src/main/actions/launch.ts:651-655` · key lines: 652, 655

```ts
    let given = text
    const delivery = session.send(text, [], { own: autopilot, ...(run === undefined ? {} : { run }), onText: (masked) => (given = masked) })
    if (!autopilot) this.waves?.sent(projectId, epic, given, delivery)
    this.bindWhenKnown(projectId, session, { kind: 'epic', epic })
    return { sessionId: view.sessionId, text: given, delivery, tickets: state.tickets, skipped: state.skipped }
```

- Что делает: берёт замаскированный текст Wave из самого `send`.
- Почему здесь: по этому тексту run находит начало своего хода в событии `prompt`. Второе чтение настроек могло дать другой текст.
- Без него: run не нашёл бы своего хода и остался бы `running` навсегда.
- Требование: [Что происходит и что делаем](../issues/427-masking-as-is-and-clear.md#что-происходит-и-что-делаем)
- Риски и пробелы test-ов: строка journal-а о ходе gate queue пишется до отправки и по-прежнему маскируется отдельно.

## 10. События доходят до Linked machine и без настроек

Code: `src/main/agent/session/masking.ts:808-811` · key lines: 810

```ts
  masked<T>(value: T, shape: HistoryShape): T {
    const text: MaskText = (each, name) => this.text(each, name)
    return this.settings === 'unreadable' ? shaped(value, shape, text, (_key, at) => `Not shown ${at + 1}`) : shaped(value, shape, text)
  }
```

- Что делает: если настройки не читаются, заменяет свободные ключи объекта номерами: `Not shown 1`, `Not shown 2`. Ключи из schema события названы в shape-ах `client-events.ts` и остаются.
- Почему здесь: маскировка событий для Linked machine проходит здесь. Свободный ключ — путь или имя переменной человека, открывать его нельзя.
- Без него: событие с заменёнными ключами не прошло бы свою schema: Linked machine не увидела бы ни запроса разрешения, ни вопроса, ни результата.
- Требование: [Что происходит и что делаем](../issues/427-masking-as-is-and-clear.md#что-происходит-и-что-делаем)
- Риски и пробелы test-ов: новое поле события с вложенной записью надо добавить в shape; test со всеми типами событий это проверяет.

## 11. Worktree убирается после конца процесса

Code: `src/main/schedules/run.ts:1697-1704` · key lines: 1702

```ts
  try {
    started = start((sessionId, event) => {
      for (const listener of listeners) listener(sessionId, event)
    })
  } catch (error) {
    if (error instanceof ScheduledTurnRefused) await error.exited
    throw error
  }
```

- Что делает: ждёт конца процесса Session, отказавшей в сообщении, и только потом сообщает run-у об ошибке.
- Почему здесь: run после ошибки сразу убирает worktree; ждать в другом месте значило бы менять саму уборку.
- Без него: на Windows папка осталась бы: процесс держит её открытой.
- Требование: [Что происходит и что делаем](../issues/427-masking-as-is-and-clear.md#что-происходит-и-что-делаем)
- Риски и пробелы test-ов: ожидание ограничено 9,5 секундами; на Windows это не проверялось.

## 12. Кнопка «Send as is» рядом с отказом

Code: `src/renderer/session/MessageInput.tsx:733-737` · key lines: 733, 734

```tsx
        {unmasked === key && error !== null && isNotMasked(error) ? (
          <Button className="w-composer__as-is" data-testid="input-send-as-is" disabled={!canSend} title="Send the message without Masking: the model gets the text as it stands here" onClick={() => void send({ asIs: true })}>
            Send as is
          </Button>
        ) : null}
```

- Что делает: показывает кнопку только при этом отказе и только у того draft-а, куда вернулся текст. Клик отправляет сообщение с уровнем Off для него одного.
- Почему здесь: ticket просит ошибку с причиной и кнопку, текст остаётся в поле; brief просит не заводить новый диалог.
- Без него: человек не мог бы отправить сообщение, пока не починит настройки.
- Требование: [Что происходит и что делаем](../issues/427-masking-as-is-and-clear.md#что-происходит-и-что-делаем)
- Риски и пробелы test-ов: в окне приложения кнопку никто не нажимал, только в jsdom.

## 13. Что сознательно не меняли

- Поле `masking` с неизвестным уровнем или категорией читается как «Secrets», как и раньше: так записано в `docs/features/masking.md`.
- Повреждённый `masking/store.json` (own words и таблицы) по-прежнему откладывается, и список начинается пустым.
- Свои окна показывают историю как раньше; Linked machine читает «Not shown here…».

## 14. Как проверено

- 71 test-файл изменённых модулей: exit 0. Изменённые test-ы с `--repeats 9`: exit 0. `pnpm typecheck`, `pnpm lint`: exit 0.
- 40 mutant-ов, все красные.
- e2e, окно приложения, настоящие Claude Code и Codex и Windows не проверялись. gate fast не запускался: полный run делает CI.

## Проверить себя

### 1. Человек вставил `Zorblax` и `ZORBLAX` и отправил, ничего не открывая. Сколько placeholder-ов увидит модель и почему?
Ответ: один. В поле их два, но в сообщении каждый закрытый заменён первым placeholder-ом значения.
Строки: `src/main/agent/session/masking.ts:186-189`

### 2. Почему одной проверки ошибки чтения в `settingsNow` не хватало для повреждённого файла?
Ответ: чтение само откладывает такой файл и отвечает, что ничего не сохранено, — ошибки нет. Поэтому потерянный выбор виден только по отложенному файлу рядом.
Строки: `src/main/projects/settings.ts:188-203`

### 3. Первое сообщение после `/clear` само несёт placeholder и строку. Почему прежней беседе строка не засчитывается?
Ответ: она ушла в новую беседу. Если прежнюю продолжат, её модель строки не видела.
Строки: `src/main/agent/session/masking.ts:992-997`
