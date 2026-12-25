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

Code: `src/main/agent/session/masking.ts:178-181` · key lines: 180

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

Code: `src/main/agent/session/masking.ts:802-807` · key lines: 805, 806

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

Code: `src/main/agent/session/masking.ts:977-991` · key lines: 981, 983

```ts
  private settingsNow(override?: MaskingOverride, shown = false): MaskingSettings | null {
    const read = (): MaskingSettings | null => this.deps.settings(this.cwd, this.memory)
    let settings: MaskingSettings | null
    try {
      settings = shown ? settingsToShow(this.cwd, read) : readAgain(read)
    } catch (error) {
      if (override === undefined || (override.mode !== 'detect' && enabledCategories(override.level, override.categories).has('ownWords'))) throw new MaskingUnreadable(error)
      settings = null
    }
    if (override !== undefined) {
      const { level, categories, mode } = override
      settings = { level, mode, ...(categories === undefined ? {} : { categories }), ...(settings?.ownWords === undefined ? {} : { ownWords: settings.ownWords }) }
    }
    return settings === null || enabledCategories(settings.level, settings.categories).size === 0 ? null : settings
  }
```

- Что делает: бросает `MaskingUnreadable` вместо ответа «Masking выключен». Исключение — выбор человека, которому own words не нужны: Off, то есть «Send as is» всего сообщения, и Detect only.
- Почему здесь: решение owner-а в ticket-е; `settingsNow` назван там же.
- Без него: секреты уходили бы модели без единого слова человеку.
- Требование: [Что происходит и что делаем](../issues/427-masking-as-is-and-clear.md#что-происходит-и-что-делаем)
- Риски и пробелы test-ов: вставка в поле при этом остаётся исходным текстом: отказ приходит при отправке.

## 6. Файл занят на мгновение — ещё не отказ

Code: `src/main/storage/json-file.ts:71-81` · key lines: 76, 77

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

Code: `src/main/projects/settings.ts:170-195` · key lines: 175, 177, 180, 192, 193

```ts
function lostChoice(projectDataDir: string): string | null {
  const holdsChoice = (name: string): boolean => {
    const text = readFileSync(join(projectDataDir, name), 'utf8')
    try {
      const saved: unknown = JSON.parse(text)
      return typeof saved !== 'object' || saved === null || Array.isArray(saved) || 'masking' in saved
    } catch {
      return true
    }
  }
  return setAsidesOf(settingsPath(projectDataDir)).find(holdsChoice) ?? null
}

/**
 * The settings the Masking engine takes for this Project (src/shared/masking/engine.ts): level, categories and mode
 * from settings.json, the own words from `store`. What Session.send reads before it masks a message (ticket 03). Throws
 * when they cannot be read, a damaged settings.json included, also once it was set aside: DEFAULT_MASKING is for a
 * Project with no choice saved, not for one whose choice is lost (lostChoice). So until Masking is saved again
 * (worfy-polish ticket 427).
 */
export function projectMaskingSettings(projectDataDir: string, projectId: string, store: ProjectWordStore, harness: HarnessKind = currentHarness().kind): MaskingSettings {
  const { masking } = readProjectSettings(projectDataDir, harness)
  const lost = masking === undefined ? lostChoice(projectDataDir) : null
  if (lost !== null) throw new Error(`settings.json was damaged and is kept as ${lost}. Check Masking in Project settings and press Save`)
  return { ...(masking ?? DEFAULT_MASKING), ownWords: store.words(projectId) }
}
```

- Что делает: если выбора Masking в файле нет, а рядом лежит отложенный `settings.json`, где не JSON-объект или есть поле `masking`, считает выбор потерянным и называет файл.
- Почему здесь: ticket просит отличать повреждённый файл. Чтение JSON откладывает такой файл само и отвечает «ничего не сохранено», поэтому до `settingsNow` ошибка не доходила.
- Без него: Project с уровнем «All personal» после повреждения файла молча работал бы на «Secrets».
- Требование: [Что происходит и что делаем](../issues/427-masking-as-is-and-clear.md#что-происходит-и-что-делаем)
- Риски и пробелы test-ов: отложенный файл, где не JSON-объект, остановит сообщения и тогда, когда выбора в нём не было: сказать это по нему уже нельзя.

## 8. Очередь ждёт, а не теряет сообщение

Code: `src/main/agent/session.ts:1340-1347` · key lines: 1342, 1344, 1345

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

Code: `src/main/actions/launch.ts:598-601` · key lines: 599, 601

```ts
    let given = text
    const delivery = session.send(text, [], { own: autopilot, ...(run === undefined ? {} : { run }), onText: (masked) => (given = masked) })
    this.bindWhenKnown(projectId, session, { kind: 'epic', epic })
    return { sessionId: view.sessionId, text: given, delivery, tickets: state.tickets, skipped: state.skipped }
```

- Что делает: берёт замаскированный текст Wave из самого `send`.
- Почему здесь: по этому тексту run находит начало своего хода в событии `prompt`. Второе чтение настроек могло дать другой текст.
- Без него: run не нашёл бы своего хода и остался бы `running` навсегда.
- Требование: [Что происходит и что делаем](../issues/427-masking-as-is-and-clear.md#что-происходит-и-что-делаем)
- Риски и пробелы test-ов: строка journal-а о ходе gate queue пишется до отправки и по-прежнему маскируется отдельно.

## 10. События доходят до Linked machine и без настроек

Code: `src/main/agent/session/masking.ts:642-645` · key lines: 644

```ts
  masked<T>(value: T, shape: HistoryShape): T {
    const text = (each: string): string => this.text(each)
    return this.settings === 'unreadable' ? shaped(value, shape, text, (_key, at) => `Not shown ${at + 1}`) : shaped(value, shape, text)
  }
```

- Что делает: если настройки не читаются, заменяет свободные ключи объекта номерами: `Not shown 1`, `Not shown 2`. Ключи из schema события названы в shape-ах `client-events.ts` и остаются.
- Почему здесь: маскировка событий для Linked machine проходит здесь. Свободный ключ — путь или имя переменной человека, открывать его нельзя.
- Без него: событие с заменёнными ключами не прошло бы свою schema: Linked machine не увидела бы ни запроса разрешения, ни вопроса, ни результата.
- Требование: [Что происходит и что делаем](../issues/427-masking-as-is-and-clear.md#что-происходит-и-что-делаем)
- Риски и пробелы test-ов: новое поле события с вложенной записью надо добавить в shape; test со всеми типами событий это проверяет.

## 11. Worktree убирается после конца процесса

Code: `src/main/schedules/run.ts:1606-1613` · key lines: 1611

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

Code: `src/renderer/session/MessageInput.tsx:725-729` · key lines: 725, 726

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
Строки: `src/main/agent/session/masking.ts:178-181`

### 2. Почему одной проверки ошибки чтения в `settingsNow` не хватало для повреждённого файла?
Ответ: чтение само откладывает такой файл и отвечает, что ничего не сохранено, — ошибки нет. Поэтому потерянный выбор виден только по отложенному файлу рядом.
Строки: `src/main/projects/settings.ts:170-195`

### 3. Первое сообщение после `/clear` само несёт placeholder и строку. Почему прежней беседе строка не засчитывается?
Ответ: она ушла в новую беседу. Если прежнюю продолжат, её модель строки не видела.
Строки: `src/main/agent/session/masking.ts:802-807`
