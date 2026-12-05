# Code story — worfy-prompt-privacy 03: `Session.send`: Masking всего текста для агента, события только с placeholder-ами

Kind: pr · Epic: worfy-prompt-privacy · Ticket: 03 · PR: - · Language: ru

## 1. Что было не так

Движок Masking (Ticket 01), хранилище таблиц (Ticket 04) и настройки Project-а (Ticket 05) уже были, но текст к
агенту шёл мимо них: поле ввода, Card, Autopilot и вложения доходили до драйверов Claude Code и Codex как есть, и
событие `prompt` несло настоящие значения на Linked machine.

- Требование: [Что строить](../issues/03-masking-в-session-send.md#что-строить)

## 2. Одна точка: `send` маскирует до очереди, события и драйвера

Code: `src/main/agent/session.ts:497-516` · key lines: 502, 504, 505, 513

```ts
  send(given: string, attached: readonly Attachment[] = []): 'sent' | 'queued' {
    this.assertOpen()
    if (given.trim() === '' && attached.length === 0) throw new Error('The message is empty')
    // The one point of Masking (worfy-prompt-privacy ticket 03): the queue, the `prompt` event and the driver all
    // get the masked message.
    const { text, attachments, notices } = this.masked(given, attached)
    // An attached file Masking could not cover is left out, and the person is told; nothing left: no message.
    if (text.trim() === '' && attachments.length === 0) throw new Error(notices.join('\n'))
    for (const notice of notices) this.notice(notice)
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
    this.deliver(text, attachments)
```

- Что делает: сообщение маскируется первым шагом `send`; дальше очередь, событие `prompt` и драйвер получают только
  замаскированный текст и вложения. Вложение, которое Masking не покрыл (шаг 8), выпадает из сообщения с notice; если
  не осталось ничего, `send` отказывает с текстом notice.
- Почему здесь: `src/main/agent/session.ts` — `send` назван в «Где в коде» как точка Masking; одна точка для всех
  входов — решение spec («Где маскируется»).
- Без него: Card, Autopilot и поле ввода отдают ключ модели, событие `queue` и `prompt` несут его на Linked machine.
- Требование: [Что строить](../issues/03-masking-в-session-send.md#что-строить)
- Риски и пробелы test-ов: очередь, переданная новой Session Orchestrator-а (`adoptQueue`), несёт placeholder-ы
  старой таблицы; новая таблица их значений не знает. Test-а на это нет; ревью отнесло это к показу в Ticket-е 08.
  Сообщение, отправленное во время хода, проверено на обоих драйверах: очередь, событие `queue` и текст драйвера.

## 3. Строка для модели — только агенту

Code: `src/main/agent/session.ts:1051-1059` · key lines: 1052, 1055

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

Code: `src/main/agent/session/masking.ts:220-230` · key lines: 225, 228

```ts
  /**
   * `text` with MODEL_LINE at its end when it is the first masked message of the Session; as it is otherwise, and
   * with Masking off: a text that only looks masked gets no line.
   */
  withModelLine(text: string, attachments: readonly Attachment[]): string {
    if (this.lineGiven || this.settingsNow() === null) return text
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
- Без него: модель может «починить» placeholder или принять его за ошибку; без флага строка шла бы в каждом сообщении;
  без проверки настроек строку получал бы текст вида `‹…›` и при выключенном Masking (это нашёл новый test).
- Требование: [Что строить, пункт 5](../issues/03-masking-в-session-send.md#что-строить)
- Риски и пробелы test-ов: возобновлённая Session с непустой таблицей считается получившей строку; test-а на
  возобновление нет.

## 5. Идентификаторы worfy остаются как есть

Code: `src/main/agent/session/masking.ts:79-117` · key lines: 83, 96, 108, 112

```ts
/**
 * The name of the slash command a message starts with: `/worfy:epic-wave` of `/worfy:epic-wave tickets 03 of epic x`.
 * A name only, ended by a space or the end: a path such as `/var/log/app.log:3:token=…` is no command.
 */
const SLASH_COMMAND = /^\s*\/[A-Za-z][\w:-]*(?=\s|$)/u

/** The spans of `text` the identifiers in `keep` take. */
function keptSpans(text: string, keep: ReadonlySet<string>): [number, number][] {
  const spans: [number, number][] = []
  for (const word of keep) {
    if (word === '') continue
    for (let at = text.indexOf(word); at !== -1; at = text.indexOf(word, at + word.length)) spans.push([at, at + word.length])
  }
  return spans
}

/** Categories a slash command's name never keeps: a key or a card number glued to a `/` is no command. */
const NEVER_A_COMMAND: ReadonlySet<string> = new Set(['secrets', 'finance'])

/**
 * Masks `text` as a whole, into the table, and leaves as it is only a value found entirely inside a kept span: a
 * kept name inside a longer value (an Epic `api` inside a key) keeps nothing of it. `command`: the text is a message,
 * whose leading slash command's name is kept, but never a secret or a finance value in it (`/x:<key>`).
 */
function maskAround(text: string, keep: ReadonlySet<string>, settings: MaskingSettings, table: PlaceholderTable, command: boolean): string {
  const { found } = maskText(text, { ...settings, mode: 'detect' }, table)
  if (settings.mode === 'detect' || found.length === 0) return text
  const spans = keptSpans(text, keep)
  const slash = command ? SLASH_COMMAND.exec(text) : null
  const inCommand = (value: { end: number; category: string }): boolean => slash !== null && value.end <= slash[0].length && !NEVER_A_COMMAND.has(value.category)
  let masked = ''
  let from = 0
  for (const value of found) {
    if (inCommand(value) || spans.some(([start, end]) => start <= value.start && value.end <= end)) continue
    masked += text.slice(from, value.start) + table.placeholderFor(value.type, value.value)
    from = value.end
  }
  return masked + text.slice(from)
}
```

- Что делает: движок ищет значения во всём тексте сразу; значение остаётся как есть, только если оно целиком внутри
  имени slash command в начале сообщения или внутри сохраняемого имени. Имя команды не сохраняет значения категорий
  secrets и finance: `/x:<ключ>` и `/<токен>` маскируются (ревью раунда 2). Остальные значения заменяются
  placeholder-ами той же таблицы.
- Почему здесь: правило — решение советника 3; движок Ticket-а 01 не менялся, поэтому отбор находок — в модуле
  Session. Поиск по всему тексту, а не по кускам между именами, и имя команды без пути — по ревью раунда 1: при
  разрезании ключ с `api` внутри (Epic `api`) распадался на куски, которых детектор не узнаёт, а путь в начале
  сообщения (`/var/log/app.log:3:token=…`) сохранялся целиком вместе со значением.
- Без него: слово своего списка в имени Epic-а или в пути Project-а заменилось бы placeholder-ом, и агент не нашёл бы
  Epic или файл.
- Требование: [Что строить, пункт 4](../issues/03-masking-в-session-send.md#что-строить)
- Риски и пробелы test-ов: имя ищется простым вхождением, поэтому слово своего списка, равное сохраняемому имени,
  остаётся как есть и в тексте человека этой Session; ключ при этом маскируется целиком (test «a kept name inside a
  key»).

## 6. «Run wave» называет имена и отдаёт замаскированный текст

Code: `src/main/actions/launch.ts:590-598` · key lines: 593, 597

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
- Риски и пробелы test-ов: список действует и для сообщений человека в той же Session. Так же имена называют
  «Record owner check» (Epic и Ticket), действия над PR (репозиторий и имена Epic-а Ticket-а) и продолжение Wave после
  Update (`continuity.ts`, Epic) — у каждого свой test со словом своего списка в имени. «Ship ticket» test-а не имеет.
  Строка журнала gate queue проверена test-ом Autopilot только на Claude Code: сценарий fake app-server-а для Wave
  знает один ход, а строка пишется до драйвера.

## 7. Таблица под id Session у Vendor-а

Code: `src/main/agent/session/masking.ts:232-242` · key lines: 235, 241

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

Code: `src/main/agent/session/masking.ts:275-301` · key lines: 280, 282, 289, 297

```ts
  /** The attachment as the agent gets it, or the notice of a text file left out (leftOut). */
  private maskedFile(attachment: Attachment, settings: MaskingSettings, table: PlaceholderTable): Attachment | string {
    if (attachment.kind !== 'file' || this.copies.has(attachment.path)) return attachment
    let text: string | null
    try {
      if (statSync(attachment.path).size > MASKED_FILE_LIMIT_BYTES) {
        // Whether it is text at all: its start tells, as the whole would.
        return startIsText(attachment.path) ? leftOut(attachment.name, `a text file over ${MASKED_FILE_LIMIT_BYTES / 2 ** 20} MB is not masked, and its values could reach the agent`) : attachment
      }
      text = textOf(readFileSync(attachment.path))
    } catch {
      return attachment
    }
    if (text === null) return attachment
    const masked = maskAround(text, this.keep, settings, table, false)
    if (masked === text) return attachment
    const copy = join(this.deps.copiesDir, randomUUID(), basename(attachment.path))
    try {
      mkdirSync(dirname(copy), { recursive: true })
      writeFileSync(copy, masked)
    } catch (error) {
      console.warn('[masking] could not write the masked copy of an attached file; it is left out', error)
      return leftOut(attachment.name, 'its masked copy could not be written to worfy’s data folder')
    }
    this.copies.add(copy)
    return { ...attachment, path: copy, size: Buffer.byteLength(masked), copied: true }
  }
```

- Что делает: текстовый файл (UTF-16 с BOM; или без байта NUL — UTF-8, иначе Latin-1) до 4 МБ читается, маскируется и пишется копией в
  папку данных worfy; агент получает путь копии. Текстовый файл больше 4 МБ и файл, чью копию не удалось записать,
  выпадают из сообщения с notice. Файл без находок, двоичный или нечитаемый идёт своим путём; оригинал не пишется
  никогда.
- Почему здесь: `src/main/agent/attachments.ts` назван в «Где в коде», но маскирование нужно в `send`, где известны
  настройки и таблица; копия в папке данных — решение советника 1. Предел 4 МБ держит синхронное маскирование в main
  в бюджете worfy-perf (не больше 200 мс): замер файла чуть меньше 4 МБ — 127–160 мс; замер и отказ вместо worker-а
  записаны в «Итог».
- Без него: агент читал бы вложенный файл с настоящими значениями; при папке данных, куда нельзя писать, `send`
  бросал бы ошибку и сообщение терялось бы.
- Требование: [Что строить, пункт 6](../issues/03-masking-в-session-send.md#что-строить)
- Риски и пробелы test-ов: файл больше 4 МБ считается двоичным по байту NUL в первых 64 КБ и тогда идёт своим путём;
  test-а на двоичный файл нет. Файл в иной однобайтной кодировке (cp1251) читается как Latin-1: ключи и номера
  находятся, а слово своего списка кириллицей — нет.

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
- Риски и пробелы test-ов: `test/contract/app-registry-masking.test.ts` проверяет, что реестр приложения получил
  `appSessionMasking` (хранилище — `appMaskingStore()`, папка копий в папке данных); маскирование Session-ом
  приложения целиком и `pruneMaskingTables` test не вызывает.

## 10. Как проверено

- `node scripts/vitest-electron.mjs test/contract/masking-send.test.ts` без `Session.send` с Masking (файл
  `session.ts` из `main`) — exit 1, 8 из 10 test-ов красные; два test-а «Masking выключен» зелёные и тогда, как и
  должно быть. После — exit 0, 12 test-ов (Claude Code и Codex).
- Test-ы затронутых модулей — 115 файлов unit и contract, exit 0. `pnpm typecheck` — exit 0, `pnpm lint` — exit 0.
- Мутанты, все красные: без `keepUnmasked` в «Run wave»; строка в каждом сообщении; вложение без маскирования;
  `rekey` ничего не переносит (сначала выжил, test усилен); «Run wave» отдаёт незамаскированный текст; cwd не
  сохраняется (сначала выжил, добавлен test); slash command не сохраняется.
- Ревью раунда 1. Новые test-ы красные на прежнем коде: ключ с сохраняемым `api` внутри, путь в начале сообщения и
  вложения, файл больше 2 МБ, папка копий, куда нельзя писать; там же нашлась строка для модели при выключенном
  Masking. Красные на мутантах: очередь с незамаскированным текстом (`this.queue.add(given, attached)`), строка
  журнала gate queue с `text` вместо `masked`, `appSessionMasking()` → `null`, без `keepUnmasked` в продолжении Wave,
  в «Record owner check» и в действиях над PR. После исправления — `masking-send.test.ts` exit 0, 22 test-а; test-ы
  затронутых модулей — 136 файлов, exit 0; `pnpm typecheck` и `pnpm lint` — exit 0.
- Ревью раунда 2. Новые test-ы красные на прежнем коде, зелёные после: ключ, приклеенный к имени команды
  (`/x:<ключ>`, `/<токен>`; `/worfy:epic-wave …` остаётся как есть), файл Latin-1, предел 4 МБ (файл чуть меньше
  маскируется, чуть больше выпадает с notice). `masking-send.test.ts` — exit 0, 26 test-ов.

## Проверить себя

1. Почему значения первого сообщения Session на Codex попадают в таблицу под id thread-а, хотя при маскировании
   Session его ещё не знала?
   - Ответ: первое сообщение маскируется в таблицу под временным id Session, а `init` вызывает `rekey`, который
     сохраняет эту таблицу под id, названным Codex.
   - Строки: `src/main/agent/session/masking.ts:232-242`
2. Почему окно Session не показывает строку о placeholder-ах, хотя агент её получил?
   - Ответ: событие `prompt` уходит с текстом до `withModelLine`; строку получает только сообщение драйверу.
   - Строки: `src/main/agent/session.ts:1051-1059`
3. Что сломалось бы в Autopilot, если «Run wave» отдавал бы текст до Masking?
   - Ответ: run сравнивает свой текст с событием `prompt`, которое несёт замаскированный текст: ход Wave не нашёлся
     бы, и в журнал попал бы настоящий ключ.
   - Строки: `src/main/actions/launch.ts:590-598`

## 11. Что нашёл review и что осталось

> VERIFIED
>
> Narrow round 4 of worfy-prompt-privacy 03 (Session.send masks all text for the agent; events carry only placeholders), head 9a0cdc695, one reviewer (correctness with privacy), delta 400ddb6dd..9a0cdc695.
>
> - The round-3 high is fixed: a UTF-16 file with a BOM (`FF FE` or `FE FF`) is decoded and masked into a UTF-8 copy (src/main/agent/session/masking.ts:132); probes with a made-up value give `token=‹API_KEY_1›` for both byte orders; an odd byte count and a key cut mid-way are still masked; a BOM-only file holds nothing to leak; a UTF-16 file over 4 MB is left out with the notice (name and reason only, masking.ts:147); just under 4 MB masks in 36 ms (budget 200 ms). The mutant removing the UTF-16 branch turns 2 tests red.
> - Rounds 1–3 fixes hold on the same probe inputs: a key around a kept `api` → `‹API_KEY_1›`; a leading path masked; a key glued to a command name masked; `/worfy:epic-wave tickets 03 of epic x` kept; a Latin-1 file masked.
>
> Noted (low, not blocking): a UTF-16 file without a BOM still counts as binary and goes by its path (Windows PowerShell 5 `>` always writes a BOM); a cp1251 copy is garbled; /btw, Ship ticket keepUnmasked, rekey in init and the Project → projectMaskingSettings path lack a direct test.
>
> Commands: reviewer (head 9a0cdc695) — probe test exit 1 (prints the values), masking-send.test.ts exit 0 (28/28), pnpm typecheck exit 0, UTF-16 mutant exit 1. Implementer — masking-send and 6 touched test files exit 0 (228 tests), pnpm typecheck 0, pnpm lint 0, story-check 0; round 3: 136 module test files exit 0 (3058 passed).
>
> Review depth: medium — ticket «Кто:» line
> Review tokens: 149660

Code: `src/main/agent/session/masking.ts:132-132` · key lines: 132

```ts
  if (utf16 !== null) return new TextDecoder(utf16).decode(bytes)
```
