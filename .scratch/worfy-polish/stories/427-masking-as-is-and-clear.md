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
function firstOnes(text: string, reveal: readonly string[] | undefined, table: PlaceholderTable): string {
  const open = opens(reveal, table)
  return text.replace(PLACEHOLDER, (placeholder) => (open(placeholder) ? placeholder : table.first(placeholder)))
}
```

- Что делает: в сообщении заменяет каждый закрытый placeholder первым placeholder-ом его значения, а открытые «Send as is» не трогает.
- Почему здесь: ticket оставляет правило «одно значение — один placeholder в любом регистре».
- Без него: модель видела бы одно имя клиента как два разных.
- Требование: [Что происходит и что делаем](../issues/427-masking-as-is-and-clear.md#что-происходит-и-что-делаем)
- Риски и пробелы test-ов: замена идёт и с выключенным Masking; если таблицу прочитать нельзя, placeholder остаётся как в поле, и об этом есть только строка в log-е.

## 4. Другая беседа снова получает строку

Code: `src/main/agent/session/masking.ts:771-776` · key lines: 774, 775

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

Code: `src/main/agent/session/masking.ts:945-958` · key lines: 950, 951

```ts
  private settingsNow(override?: MaskingOverride): MaskingSettings | null {
    let settings: MaskingSettings | null
    try {
      settings = this.deps.settings(this.cwd, this.memory)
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

## 6. Повреждённый файл не превращается в настройки по умолчанию

Code: `src/main/projects/settings.ts:171-176` · key lines: 173, 174

```ts
export function projectMaskingSettings(projectDataDir: string, projectId: string, store: ProjectWordStore, harness: HarnessKind = currentHarness().kind): MaskingSettings {
  const { masking } = readProjectSettings(projectDataDir, harness)
  const lost = masking === undefined ? setAsideOf(settingsPath(projectDataDir)) : null
  if (lost !== null) throw new Error(`settings.json was damaged and is kept as ${lost}. Check Masking in Project settings and press Save`)
  return { ...(masking ?? DEFAULT_MASKING), ownWords: store.words(projectId) }
}
```

- Что делает: если выбора Masking в файле нет, а рядом лежит отложенный повреждённый `settings.json`, считает выбор потерянным и называет файл.
- Почему здесь: ticket просит отличать повреждённый файл. Чтение JSON откладывает такой файл само и отвечает «ничего не сохранено», поэтому до `settingsNow` ошибка не доходила.
- Без него: Project с уровнем «All personal» после повреждения файла молча работал бы на «Secrets».
- Требование: [Что происходит и что делаем](../issues/427-masking-as-is-and-clear.md#что-происходит-и-что-делаем)
- Риски и пробелы test-ов: старый отложенный файл в Project-е без сохранённого выбора тоже остановит сообщения до первого Save в Project settings.

## 7. Очередь ждёт, а не теряет сообщение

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

## 8. Кнопка «Send as is» рядом с отказом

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

## 9. Что сознательно не меняли

- Поле `masking` с неизвестным уровнем или категорией читается как «Secrets», как и раньше: так записано в `docs/features/masking.md`.
- Повреждённый `masking/store.json` (own words и таблицы) по-прежнему откладывается, и список начинается пустым.
- Свои окна показывают историю как раньше; Linked machine читает «Not shown here…».

## 10. Как проверено

- 71 test-файл изменённых модулей: exit 0. Изменённые test-ы с `--repeats 9`: exit 0. `pnpm typecheck`, `pnpm lint`: exit 0.
- 17 mutant-ов, все красные.
- e2e, окно приложения, настоящие Claude Code и Codex и Windows не проверялись. gate fast не запускался: полный run делает CI.

## Проверить себя

### 1. Человек вставил `Zorblax` и `ZORBLAX` и отправил, ничего не открывая. Сколько placeholder-ов увидит модель и почему?
Ответ: один. В поле их два, но в сообщении каждый закрытый заменён первым placeholder-ом значения.
Строки: `src/main/agent/session/masking.ts:178-181`

### 2. Почему одной проверки ошибки чтения в `settingsNow` не хватало для повреждённого файла?
Ответ: чтение само откладывает такой файл и отвечает, что ничего не сохранено, — ошибки нет. Поэтому потерянный выбор виден только по отложенному файлу рядом.
Строки: `src/main/projects/settings.ts:171-176`

### 3. Первое сообщение после `/clear` само несёт placeholder и строку. Почему прежней беседе строка не засчитывается?
Ответ: она ушла в новую беседу. Если прежнюю продолжат, её модель строки не видела.
Строки: `src/main/agent/session/masking.ts:771-776`
