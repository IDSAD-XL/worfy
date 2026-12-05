# Code story — worfy-prompt-privacy 03: `Session.send`: Masking всего текста для агента, события только с placeholder-ами

Kind: pr · Epic: worfy-prompt-privacy · Ticket: 03 · PR: - · Language: ru

## 1. Что было не так

Движок Masking (Ticket 01), хранилище таблиц (Ticket 04) и настройки Project-а (Ticket 05) уже были, но текст к
агенту шёл мимо них: поле ввода, Card, Autopilot и вложения доходили до драйверов Claude Code и Codex как есть, и
событие `prompt` несло настоящие значения на Linked machine.

- Требование: [Что строить](../issues/03-masking-в-session-send.md#что-строить)

## 2. Одна точка: `send` маскирует до очереди, события и драйвера

Code: `src/main/agent/session.ts:497-512` · key lines: 502, 505, 510

```ts
  send(given: string, attached: readonly Attachment[] = []): 'sent' | 'queued' {
    this.assertOpen()
    if (given.trim() === '' && attached.length === 0) throw new Error('The message is empty')
    // The one point of Masking (worfy-prompt-privacy ticket 03): the queue, the `prompt` event and the driver all
    // get the masked message.
    const { text, attachments } = this.masked(given, attached)
    if (this.halted) {
      // The process is about to be closed: the message waits, held, for the Session after it.
      this.queue.add(text, attachments)
      this.queue.pause()
      return 'queued'
    }
    if (this.stateValue === 'busy' || this.stateValue === 'needs_permission' || this.heldBack || this.holding) {
      this.queue.add(text, attachments)
      return 'queued'
    }
```

- Что делает: сообщение маскируется первым шагом `send`; дальше очередь, событие `prompt` и драйвер получают только
  замаскированный текст и вложения.
- Почему здесь: `src/main/agent/session.ts` — `send` назван в «Где в коде» как точка Masking; одна точка для всех
  входов — решение spec («Где маскируется»).
- Без него: Card, Autopilot и поле ввода отдают ключ модели, событие `queue` и `prompt` несут его на Linked machine.
- Требование: [Что строить](../issues/03-masking-в-session-send.md#что-строить)
- Риски и пробелы test-ов: очередь, переданная новой Session Orchestrator-а (`adoptQueue`), несёт placeholder-ы
  старой таблицы; новая таблица их значений не знает. Test-а на это нет.

## 3. Строка для модели — только агенту

Code: `src/main/agent/session.ts:1048-1056` · key lines: 1049, 1052

```ts
    // The row shows the text as typed and the attachments by name (worfy-ui ticket 28).
    this.emit({ type: 'prompt', text: text.trim() === '' ? '' : text, attachments: shownAttachments(attachments) })
    const run = this.run
    // The line for the model about placeholders goes to the agent only, with the first masked message.
    const message = { text: this.masker?.withModelLine(text, attachments) ?? text, attachments }
    if (run?.handle) void run.handle.send(message)
    else run?.waiting.push(message)
    this.setState('busy')
  }
```

- Что делает: событие `prompt` уходит с замаскированным текстом без строки для модели; драйвер получает сообщение,
  к которому `withModelLine` (шаг 4) мог добавить строку.
- Почему здесь: `deliver` — место, где сообщение уходит драйверу, в том числе из очереди; почему строка не в
  событии — решение советника 4 называет её строкой «для модели», остальное not recorded.
- Без него: строка была бы видна в чате и на Linked machine либо не дошла бы до модели.
- Требование: [Что строить, пункт 5](../issues/03-masking-в-session-send.md#что-строить)
- Риски и пробелы test-ов: сообщения, ждавшие в `run.waiting` и переданные новой Session, уже несут строку, если она
  была добавлена; test-а на это нет.

## 4. Строка для модели — один раз за Session

Code: `src/main/agent/session/masking.ts:172-179` · key lines: 174, 177

```ts
  /** `text` with MODEL_LINE at its end when it is the first masked message of the Session; as it is otherwise. */
  withModelLine(text: string, attachments: readonly Attachment[]): string {
    if (this.lineGiven) return text
    const masked = hasPlaceholder(text) || attachments.some((each) => each.kind === 'file' && this.copies.has(each.path))
    if (!masked) return text
    this.lineGiven = true
    return text.trim() === '' ? MODEL_LINE : `${text}\n\n${MODEL_LINE}`
  }
```

- Что делает: первое сообщение с placeholder-ом (или с замаскированной копией вложения) получает в конце строку
  `MODEL_LINE`; событие `prompt` уходит до этого и строки не несёт.
- Почему здесь: строка в первом замаскированном сообщении — решение советника 4; конец сообщения, а не начало,
  выбран, чтобы slash command оставался первым — это в «Итог» Ticket-а.
- Без него: модель может «починить» placeholder или принять его за ошибку; без флага строка шла бы в каждом сообщении.
- Требование: [Что строить, пункт 5](../issues/03-masking-в-session-send.md#что-строить)
- Риски и пробелы test-ов: возобновлённая Session с непустой таблицей считается получившей строку; test-а на
  возобновление нет.

## 5. Идентификаторы worfy остаются как есть

Code: `src/main/agent/session/masking.ts:71-98` · key lines: 74, 77, 94

```ts
function keptSpans(text: string, keep: ReadonlySet<string>): [number, number][] {
  const spans: [number, number][] = []
  const command = SLASH_COMMAND.exec(text)
  if (command !== null) spans.push([0, command[0].length])
  for (const word of keep) {
    if (word === '') continue
    for (let at = text.indexOf(word); at !== -1; at = text.indexOf(word, at + word.length)) spans.push([at, at + word.length])
  }
  spans.sort((a, b) => a[0] - b[0])
  const merged: [number, number][] = []
  for (const span of spans) {
    const last = merged.at(-1)
    if (last !== undefined && span[0] <= last[1]) last[1] = Math.max(last[1], span[1])
    else merged.push([...span])
  }
  return merged
}

/** Masks `text` around the kept spans: each piece between them on its own, into one table. */
function maskAround(text: string, keep: ReadonlySet<string>, settings: MaskingSettings, table: PlaceholderTable): string {
  let masked = ''
  let from = 0
  for (const [start, end] of keptSpans(text, keep)) {
    masked += maskText(text.slice(from, start), settings, table).text + text.slice(start, end)
    from = end
  }
  return masked + maskText(text.slice(from), settings, table).text
}
```

- Что делает: slash command в начале сообщения и каждое вхождение сохраняемого имени — неприкосновенные куски;
  остальной текст маскируется по кускам в одну таблицу.
- Почему здесь: правило — решение советника 3; движок Ticket-а 01 не менялся, поэтому разбиение — в модуле Session.
- Без него: слово своего списка в имени Epic-а или в пути Project-а заменилось бы placeholder-ом, и агент не нашёл бы
  Epic или файл.
- Требование: [Что строить, пункт 4](../issues/03-masking-в-session-send.md#что-строить)
- Риски и пробелы test-ов: находка, которая пересекает сохраняемое имя, не маскируется; контекстный детектор
  (`TOKEN=x`), у которого имя стоит между ключом и значением, значение не увидит.

## 6. «Run wave» называет имена и отдаёт замаскированный текст

Code: `src/main/actions/launch.ts:583-591` · key lines: 586, 590

```ts
    const wave = continuation === undefined ? state.text : waveWithContinuation(state.text, continuation)
    const text = brief ? waveBriefText(epic, wave) : wave
    // The Epic, Ticket and branch names and the Project's path go to the agent unmasked (worfy-prompt-privacy 03).
    session.keepUnmasked?.(workflowIdentifiers(epic, root, model.tickets))
    const delivery = session.send(text)
    this.bindWhenKnown(projectId, session, { kind: 'epic', epic })
    // The text as the agent got it, masked: what Autopilot journals and finds in the `prompt` event.
    return { sessionId: view.sessionId, text: session.agentText?.(text) ?? text, delivery, tickets: state.tickets, skipped: state.skipped }
  }
```

- Что делает: «Run wave» называет Session имена Epic-а через `keepUnmasked` (Epic, файл Ticket-а, ветки, корень
  Project-а) и отдаёт Autopilot текст, каким его получил агент. «Ship ticket» называет те же имена.
- Почему здесь: `launch.ts` в «Где в коде» не назван, но текст «Run wave» и «Ship ticket» пишет он (сказано в
  «Итог»).
- Без него: Epic `demo` при слове `demo` в своём списке ушёл бы агенту placeholder-ом; Autopilot журналировал бы
  настоящий ключ и не узнал бы свой `prompt` — мутант «незамаскированный текст» висел до таймаута.
- Требование: [Что строить, пункт 4](../issues/03-masking-в-session-send.md#что-строить)
- Риски и пробелы test-ов: список действует и для сообщений человека в той же Session. Другие тексты с именем Epic-а
  (Owner check, продолжение после рестарта) имён не называют. Сообщение gate queue журналируется замаскированным, но
  test-а на этот путь нет.

## 7. Таблица под id Session у Vendor-а

Code: `src/main/agent/session/masking.ts:181-191` · key lines: 184, 190

```ts
  /** The Session learned its Vendor id (`init`): the table goes under it. */
  rekey(id: string): void {
    if (this.savedAs === id) return
    const table = this.savedAs === null ? this.pending : this.tableOf(this.savedAs)
    this.pending = null
    if (table === null || empty(table)) {
      if (this.savedAs !== null) this.savedAs = id
      return
    }
    this.save(id, table)
  }
```

- Что делает: когда Session узнаёт свой id у Vendor-а (`init`), таблица сохраняется под ним. Codex называет thread
  только в `init`, поэтому первое сообщение маскируется в таблицу под временным id Session.
- Почему здесь: хранилище Ticket-а 04 держит таблицу по ключу `table:<vendor>:<id>` с id Vendor-а; почему перенос, а
  не ожидание `init` до маскирования — `send` синхронный, так решено в этом Ticket-е.
- Без него: значения первого сообщения Codex остались бы под временным ключом, и чат Ticket-а 08 их не показал бы.
- Требование: [Что строить, пункт 1](../issues/03-masking-в-session-send.md#что-строить)
- Риски и пробелы test-ов: старый ключ остаётся и удаляется `pruneWithoutHistory` при следующем старте.

## 8. Замаскированная копия вложения

Code: `src/main/agent/session/masking.ts:224-242` · key lines: 228, 234, 238

```ts
  private maskedFile(attachment: Attachment, settings: MaskingSettings, table: PlaceholderTable): Attachment {
    if (attachment.kind !== 'file' || this.copies.has(attachment.path)) return attachment
    let text: string | null
    try {
      if (statSync(attachment.path).size > MASKED_FILE_LIMIT_BYTES) return attachment
      text = textOf(readFileSync(attachment.path))
    } catch {
      return attachment
    }
    if (text === null) return attachment
    const masked = maskAround(text, this.keep, settings, table)
    if (masked === text) return attachment
    const dir = join(this.deps.copiesDir, randomUUID())
    mkdirSync(dir, { recursive: true })
    const copy = join(dir, basename(attachment.path))
    writeFileSync(copy, masked)
    this.copies.add(copy)
    return { ...attachment, path: copy, size: Buffer.byteLength(masked), copied: true }
  }
```

- Что делает: текстовый файл до 2 МБ читается, маскируется и пишется копией в папку данных worfy; агент получает путь
  копии. Файл без находок, двоичный, больший или нечитаемый идёт своим путём; оригинал не пишется никогда.
- Почему здесь: `src/main/agent/attachments.ts` назван в «Где в коде», но маскирование нужно в `send`, где известны
  настройки и таблица; копия в папке данных — решение советника 1. Предел 2 МБ выбран в этом Ticket-е (`send`
  читает синхронно в main).
- Без него: агент читал бы вложенный файл с настоящими значениями.
- Требование: [Что строить, пункт 6](../issues/03-masking-в-session-send.md#что-строить)
- Риски и пробелы test-ов: файл больше 2 МБ и двоичный файл test не проверяет.

## 9. Подключение в приложении и удаление таблиц

Code: `src/main/agent/app-registry.ts:74-96` · key lines: 79, 82, 92

```ts
export function appSessionMasking(): SessionMasking {
  const store = appMaskingStore()
  return {
    settings: (cwd) => {
      const projects = projectStore()
      const project = projectForCwd(projects.list(), cwd)
      return project === undefined ? null : projectMaskingSettings(projects.dataDir(project.id), project.id, store)
    },
    store,
    copiesDir: join(dataRoot(), 'attachments', 'masked'),
  }
}

/**
 * Drops the Masking tables of Sessions whose history is gone (worfy-prompt-privacy ticket 04, advisor's decision 2):
 * once, as the registry is made. Never throws: a prune that fails keeps every table till the next start.
 */
export function pruneMaskingTables(store: Pick<MaskingStore, 'pruneWithoutHistory'>, homes: HistoryHomes = { claudeHome: claudeHome(), codexHome: codexHomeOf() }): Promise<void> {
  return store.pruneWithoutHistory((session) => sessionHistoryLeft(session, homes)).then(
    () => undefined,
    (error: unknown) => console.warn('[masking] could not prune the tables of Sessions without history', error),
  )
}
```

- Что делает: Session приложения читает настройки своего Project-а по cwd и пишет таблицы в единственный
  `appMaskingStore()`; таблицы Session-ов без истории удаляются один раз, когда создаётся реестр.
- Почему здесь: один экземпляр хранилища — решение Ticket-а 05; вызов удаления при старте вместе с подключением в
  `Session.send` — запись в «Итог» Ticket-а 04. Почему в `app-registry.ts`, а не в `index.ts`, — not recorded.
- Без него: Session приложения не маскировала бы ничего; таблицы Session-ов без истории копились бы.
- Требование: [Что строить, пункт 1](../issues/03-masking-в-session-send.md#что-строить)
- Риски и пробелы test-ов: `appSessionMasking` и `pruneMaskingTables` test не вызывает: contract test подключает
  свою обвязку с хранилищем test-а.

## 10. Как проверено

- `node scripts/vitest-electron.mjs test/contract/masking-send.test.ts` без `Session.send` с Masking (файл
  `session.ts` из `main`) — exit 1, 8 из 10 test-ов красные; два test-а «Masking выключен» зелёные и тогда, как и
  должно быть. После — exit 0, 12 test-ов (Claude Code и Codex).
- Test-ы затронутых модулей — 115 файлов unit и contract, exit 0. `pnpm typecheck` — exit 0, `pnpm lint` — exit 0.
- Мутанты, все красные: без `keepUnmasked` в «Run wave»; строка в каждом сообщении; вложение без маскирования;
  `rekey` ничего не переносит (сначала выжил, test усилен); «Run wave» отдаёт незамаскированный текст; cwd не
  сохраняется (сначала выжил, добавлен test); slash command не сохраняется.

## Проверить себя

1. Почему значения первого сообщения Session на Codex попадают в таблицу под id thread-а, хотя при маскировании
   Session его ещё не знала?
   - Ответ: первое сообщение маскируется в таблицу под временным id Session, а `init` вызывает `rekey`, который
     сохраняет эту таблицу под id, названным Codex.
   - Строки: `src/main/agent/session/masking.ts:181-191`
2. Почему окно Session не показывает строку о placeholder-ах, хотя агент её получил?
   - Ответ: событие `prompt` уходит с текстом до `withModelLine`; строку получает только сообщение драйверу.
   - Строки: `src/main/agent/session.ts:1048-1056`
3. Что сломалось бы в Autopilot, если «Run wave» отдавал бы текст до Masking?
   - Ответ: run сравнивает свой текст с событием `prompt`, которое несёт замаскированный текст: ход Wave не нашёлся
     бы, и в журнал попал бы настоящий ключ.
   - Строки: `src/main/actions/launch.ts:583-591`
