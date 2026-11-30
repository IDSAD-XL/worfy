# Code story — worfy-limits-ledger 05: Readers Claude: числа ответов без текста

Kind: pr · Epic: worfy-limits-ledger · Ticket: 05 · PR: - · Language: ru

## 1. Что было не так

Readers Work track и Flight Recorder оставляли от ответа модели только `role` и `content`: `message.id`,
`message.model` и `message.usage` отбрасывались. Учёту Limits нечего было считать, отказ Limits (`<synthetic>`) не
отличался от другого ответа, а транскрипты других Project-ов этой Machine worfy не читал вовсе.

- Требование: [Что происходит](../issues/05-readers-claude-числа-ответов.md#что-происходит)

## 2. Одна запись на ответ, отметки ставит reader

Code: `src/main/usage/transcript-responses.ts:94-111` · key lines: 95, 101, 103, 106

```ts
  take(record: Json): void {
    if (record.isCompactSummary === true) {
      this.summary = true
      return
    }
    const message = record.message
    if (record.type !== 'assistant' || !isJson(message)) return
    const response = record.limitsRefused === true || isLimitsRefusal(record) ? this.refusal(record, message) : responseOf({ type: 'assistant', timestamp: record.timestamp, message: responseFields(message) }, { ...this.who })
    if (response === null) return
    if (this.summary && !response.limitsRefused) [response.compacted, this.summary] = [true, false]
    const seen = response.id === null ? undefined : this.byId.get(response.id)
    if (seen !== undefined) {
      mergeById([seen, response])
      return
    }
    this.records.push(response)
    if (response.id !== null) this.byId.set(response.id, response)
  }
```

- Что делает: строка `isCompactSummary` взводит флаг, и первый следующий настоящий ответ получает `compacted` (отказ
  между ними флаг не снимает: потери cache отказы пропускают); отказ Limits
  становится записью без token-ов с `limitsRefused`; любой другой ответ идёт через `responseOf` Ticket-а 01, но только
  с `id`, `model` и числами `usage` (`responseFields`), так что текст в запись не попадает, даже если строка пришла
  целой. Копии одного `id` в файле сливает `mergeById`.
- Почему здесь: Ticket велит переиспользовать правило ответа Ticket-а 01 и ставить отметки в reader-е; review Ticket-а
  01 отметил, что `responseOf` возвращает `null` для `<synthetic>`, поэтому запись отказа строит reader. Отдельный файл
  рядом с `other-projects.ts` — потому что одно и то же нужно трём проходам; в «Где в коде» он не назван.
- Без него: каждый reader разбирал бы `usage` по-своему, а отказ Limits терялся бы вместе с `<synthetic>`.
- Требование: [Что строить](../issues/05-readers-claude-числа-ответов.md#что-строить)
- Риски и пробелы test-ов: ответ без `usage` записи не даёт (идёт в «Not counted»); сколько таких ответов, reader не
  считает. Отказ узнаётся по тексту (`isLimitsMessage`); ошибку API (`API Error:` или «not your usage limit») исключает
  `isLimitsRefusal`, другой текст ошибки с «rate limit» шаблон всё ещё примет за отказ.

## 3. Work track: текст отказа уходит, отметка остаётся

Code: `src/main/work-track/transcripts.ts:209-212` · key lines: 209, 212

```ts
      kept.message = { role: message.role, content, ...responseFields(message) }
    }
    // A refusal of the Limits leaves its mark, not its text, as a verifier's report leaves its verdict.
    if (isLimitsRefusal(record)) kept.limitsRefused = true
```

- Что делает: `NamesOnly` кладёт в урезанную строку числа ответа, а отказу — отметку; текст по-прежнему пустеет, и
  `ResponseList` узнаёт отказ уже по отметке.
- Почему здесь: Ticket называет `NamesOnly.record` и пример `verdictOf`; правило «Только названия» — решение владельца
  в spec Work track.
- Без него: после `NamesOnly` текста отказа нет, и `limitsRefused` нельзя было бы поставить.
- Требование: [Что строить](../issues/05-readers-claude-числа-ответов.md#что-строить)
- Риски и пробелы test-ов: test ищет `SECRET` и в выходе, и в `TranscriptCache` (через `inspect`), так что текст,
  сохранённый где-то в разборе, test поймал бы.

## 4. Flight Recorder: ответы внутри Wave-ов, по новым строкам

Code: `src/main/flight-recorder/transcripts.ts:494-501` · key lines: 500, 501

```ts
  const usage: UsageRecord[] = []
  for (const [session, window] of windows) {
    const file = join(dir, `${session}.jsonl`)
    const parse = parses.orchestrator(file, read.get(session)!)
    const inside = (at: Iso) => ms(at) >= window.start && ms(at) <= window.end
    const { files: subagents, usage: ofSubagents } = await subagentFiles(dir, session, parse.agentIdsIn(inside), readLines, parses)
    const responses = oneList([parses.responsesOf(file, read.get(session)!, { session, subagent: null }), ...ofSubagents])
    usage.push(...responses.filter((record) => record.ts >= window.start && record.ts <= window.end))
```

- Что делает: список ответов файла берётся у `TranscriptParses.responsesOf`, который на живом Run-е, как и разбор,
  берёт только строки, пришедшие с прошлого чтения; ответы Orchestrator-а и его Subagent-ов сливаются по `id` и
  обрезаются окном Wave-ов.
- Почему здесь: Ticket называет `KEPT_FIELDS` и фильтр `message` этого reader-а; spec велит отдавать список рядом с
  фактами. Почему ответы обрезаются окном Wave-ов, а не временем Run-а целиком, — not recorded: так же reader обрезает
  факты (`inside`).
- Без него: живой Run разбирал бы весь файл на каждом шаге ради счётчиков.
- Требование: [Что строить](../issues/05-readers-claude-числа-ответов.md#что-строить)
- Риски и пробелы test-ов: test проверяет, что сжатые строки (`TailLines`) дают тот же список, что сырые, и что
  дописанная строка разбирается одна. Run на Codex отдаёт пустой список — его usage делает Ticket 06.

## 5. Чужие папки: только числа, старые файлы не открываются

Code: `src/main/usage/other-projects.ts:107-134` · key lines: 110, 115, 119, 123, 132, 134

```ts
  const read = async (dir: string, name: string, who: Responder, wantCwd: boolean): Promise<FileResponses | null> => {
    const file = join(dir, name)
    try {
      const stamp = await statOf(file)
      if (stamp === null || stamp.mtimeMs < since) return null
      return await cache.get(dir, name, stamp.mtimeMs, stamp.size, () => readResponses(lines(file), who, wantCwd))
    } catch {
      // Its message names the folder: the file is passed over, the error goes nowhere.
      return null
    }
  }
  /** The names in a folder; none for a folder that cannot be read, its error dropped as a file's is. */
  const namesIn = (dir: string): Promise<string[]> => listDir(dir).catch(() => [])

  const found: (readonly UsageRecord[])[] = []
  for (const folder of await namesIn(projects)) {
    const mayBeOwn = folder === own || folder.startsWith(`${own}-`)
    const dir = join(projects, folder)
    const names = await namesIn(dir)
    cache.prune(dir, new Set(names))
    const sessions = names.flatMap((name) => {
      const id = SESSION_FILE.exec(name)?.[1]
      return id === undefined ? [] : [{ id, name }]
    })
    const each = await inParallel(sessions, READ_AT_ONCE, async ({ id, name }): Promise<(readonly UsageRecord[])[]> => {
      const main = await read(dir, name, { session: id, subagent: null }, mayBeOwn)
      if (main === null) return []
      if (mayBeOwn && main.cwd !== undefined && isInsidePath(main.cwd.normalize('NFC'), root, platform)) return []
```

- Что делает: идёт по всем папкам `<claudeHome>/projects`; Session этого Project-а (папка с именем корня или
  начинающаяся так, и первый `cwd` внутри корня) пропускает — её считают readers; `cwd` читается и хранится только для
  таких папок. Файл, записанный до `since`, не открывается (`read` смотрит время изменения), и наружу идут только
  записи `responseOf`. Файл или папку, которые прочитать нельзя, проход пропускает, а ошибку, в которой стоит путь чужой
  папки, никуда не передаёт.
- Почему здесь: путь к папке — `claudeHome`, как велит «Где в коде»; имя файла — предложение Ticket-а. Решение
  читать чужие папки — Q7 (а) владельца 2026-11-28.
- Без него: делитель калибровки видел бы только этот Project и завышал бы долю окна на token.
- Требование: [Что строить](../issues/05-readers-claude-числа-ответов.md#что-строить)
- Риски и пробелы test-ов: Session, чей собственный файл записан до `since`, пропускается вместе с Subagent-ами, даже
  если файл Subagent-а новее (так же поступает reader Work track). Пропущенный недоступный файл молча занижает
  делитель: проход не сообщает, сколько файлов пропустил. Test недоступных файла и папки на Windows пропущен — chmod
  там права на чтение не снимает.

## 6. Как проверено

- До правки readers три файла test-ов — 8 test-ов упали, третий файл не загрузился, exit 1; после — 46 test-ов, exit 0.
- Раунд 2: новые test-ы до правки — 4 упали, exit 1; после — 50 test-ов, exit 0; семь mutant-ов правок раунда убиты.
- Все unit и contract test-ы затронутых модулей (14 файлов: `flight-recorder-*`, `work-track-*`, `runs-ipc`,
  `usage-*`) — exit 0.
- `pnpm lint`, `pnpm typecheck` — exit 0; gate fast — exit 0, `[gate] green`.

## Проверить себя

1. Почему у reader-а Work track отказ Limits узнаётся по отметке `limitsRefused`, а не по тексту?
   - Ответ: `NamesOnly` уже вычистил текст; отметку он ставит до того, как текст уходит, и `ResponseList` читает её.
   - Строки: `src/main/work-track/transcripts.ts:212`, `src/main/usage/transcript-responses.ts:101`
2. Чем плох ответ без `usage`, записанный нулём, и что с ним делает reader?
   - Ответ: ноль выглядел бы как посчитанный ответ; `responseOf` возвращает `null`, записи нет, и ответ остаётся в «Not
     counted».
   - Строки: `src/main/usage/transcript-responses.ts:101`, `src/main/usage/transcript-responses.ts:102`
3. Когда проход по чужим папкам вообще читает `cwd`, и что будет с файлом, который нельзя прочитать?
   - Ответ: `cwd` нужен только в папках с именем, как у корня Project-а (`mayBeOwn`); недоступный файл даёт `null`, и
     его ошибка с путём дальше не идёт.
   - Строки: `src/main/usage/other-projects.ts:115`, `src/main/usage/other-projects.ts:132`

## 7. Что нашёл review и что осталось

> VERIFIED
> Consider: none.
> Noted: three test gaps (low): the default per-root cache of the other-folders reader (`src/main/usage/other-projects.ts:58`) — every test passes its own cache, so a mutant with one shared cache survives; each half of `API_ERROR` (`src/main/usage/transcript-responses.ts:59`) alone covers the one tested text, so dropping either half survives; the copy in `oneList` (`:143`) is still untested (from round 1).
> Dismissed: none.
> Checked: the three meds of round 1 are fixed — (a) an unreadable file or folder of another Project is skipped and its error with the path never leaves the module (`other-projects.ts:109-116`, `:119`; a `chmod 000` test, skipped on win32), other folders still count, no other throw/log/reject path carries a path; (b) `compacted` survives a `<synthetic>` Limits refusal (`transcript-responses.ts:103`): summary → refusal → a real response with a cache write is classed `compaction` by `src/shared/usage/cache-loss.ts` on origin/main; (c) the 429 "not your usage limit · Rate limited" and `API Error: 429 {…rate_limit_error…}` give no `limitsRefused`, the real refusal texts ("You've hit your limit · resets 5pm", weekly limit, "Claude AI usage limit reached|…", "5-hour limit reached ∙ resets 3am") still do (`:59`, `:69`). The lows of round 1 are done (cwd kept only for may-be-own folders, merge across Session and Subagent files, per-record period filters, one cache per Project root). 98 tests in 7 files exit 0, lint and typecheck exit 0; 11 of 14 mutants killed.
> Review depth: medium — narrow round 2
> Review tokens: 79960

Code: `src/main/usage/other-projects.ts:58-58` · key lines: 58

```ts
export function otherProjectsCache(root: string): TranscriptCache {
```

Code: `src/main/usage/transcript-responses.ts:59-59` · key lines: 59

```ts
const API_ERROR = /^\s*API Error:|not your usage limit/iu
```
