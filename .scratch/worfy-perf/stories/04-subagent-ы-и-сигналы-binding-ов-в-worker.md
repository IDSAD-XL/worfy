# Code story — worfy-perf 04: Subagent-ы и сигналы Binding-ов в worker индекса transcript-ов

Kind: pr · Epic: worfy-perf · Ticket: 04 · PR: - · Language: ru

## 1. Что было не так

`claudeHome.subagents` и `bindings.signals` читали файлы в main process на каждом вызове: для каждого из ~1700 агентов
heavy-user fixture — stat, meta, open, stat и байт перед курсором, а первый вызов читал transcript 142 MB. Budget test
Ticket-а 01 показал в CI p99 135,6–168,9 ms у сценария Subagent-ов и до 76,6 ms у сигналов Binding-ов при пределе 50 ms.

- Требование: [Что происходит](../issues/04-subagent-ы-и-сигналы-binding-ов-в-worker.md#что-происходит)

## 2. Файл читается дальше, только когда изменился его stamp

Code: `src/main/usage/transcript-index/agents.ts:401-425` · key lines: 403, 404, 413, 417, 419, 422

```ts
  private lines<R extends LinesRecord>(path: string, record: R, slice: () => Promise<void>, parse: { reset(record: R): void; take(record: R, lines: string[]): void }): Promise<R> {
    return this.locked(record, async () => {
      const stamp = await this.fs.stat(path)
      if (sameStamp(record.stamp, stamp)) return record
      record.stamp = stamp
      record.gen = ++this.gen
      if (stamp === null || !stamp.isFile) {
        if (record.cursor !== undefined) parse.reset(record)
        record.cursor = undefined
        return record
      }
      for (;;) {
        const chunk = await this.tail(path, record.cursor, { maxBytes: TAIL_CHUNK_BYTES })
        this.read += chunk.bytesRead
        if (chunk.reset) parse.reset(record)
        record.cursor = chunk.cursor
        if (chunk.lines.length > 0) parse.take(record, chunk.lines)
        if (!chunk.more) break
        await slice()
      }
      // What was read changed the answers made of it after the gen above was taken: they are made again.
      record.gen = ++this.gen
      return record
    })
  }
```

- Что делает: у каждой записи файла есть курсор и последний stamp (size, mtime). Тот же stamp — файл не открывается.
  Иначе файл читается от курсора кусками по 256 KB, и строки каждого куска идут в оба разбора записи (`take`): дерево
  Subagent-ов и сигналы Binding-ов. Между кусками event loop отдаётся (`slice`).
- Почему здесь: Ticket требует, чтобы worker держал курсор каждого файла агента и читал только новые байты, а сигналы
  Binding-ов считал из тех же курсоров; `agents.ts` — новый файл рядом с worker-ом PR #2482, папка которого в «Где в
  коде». Почему куски по 256 KB — это `TAIL_CHUNK_BYTES` индекса PR #2482, другой причины не записано.
- Без него: каждый вызов снова открывал бы все ~1700 файлов, а второй разбор (Binding-ов) читал бы те же байты ещё раз.
- Требование: [Что строить, пункты 1–2](../issues/04-subagent-ы-и-сигналы-binding-ов-в-worker.md#что-строить)
- Риски и пробелы test-ов: файл, переписанный на месте с тем же size и mtime, не перечитывается до следующей записи в
  него. `locked` ставит вопросы к одной записи в очередь: долгий первый read держит второй вопрос к тому же файлу.

## 3. Stamp-ы и имена папок — из индекса, по событиям файловой системы

Code: `src/main/usage/transcript-index/protocol.ts:57-69` · key lines: 61, 63, 65, 66, 67

```ts
/**
 * The names and stamps of the files of Subagents as `index` keeps them by the events of the file system, for a path
 * under its `projects/`; anything else listed and stated at every question, as no event tells of it.
 */
export function indexedAgentFs(index: TranscriptIndex): AgentFs {
  const projects = join(index.home, 'projects')
  const inside = (path: string): boolean => isInsidePath(path, projects)
  return {
    begin: () => index.begin(),
    list: (dir) => (inside(dir) ? index.files.list(dir) : listDir(dir)),
    stat: (file) => (inside(file) ? index.files.stat(file) : statOf(file)),
  }
}
```

- Что делает: в worker-е `AgentFiles` берёт имена папок и stamp-ы у `TranscriptIndex`: тот держит их, пока его recursive
  watch не пометит путь изменённым, и раз в 15 минут делает sweep. `begin()` запускает watch и sweep перед вопросом.
  Путь вне `<home>/projects` смотрится каждый раз: о нём событий нет.
- Почему здесь: Ticket — «читает только новые байты по событию файла», а `TranscriptIndex` PR #2482 уже держит единственный
  watch этой папки. `begin()` для этого стал public (`index.ts`, вне «Где в коде»).
- Без него: worker делал бы stat каждого файла агента на каждом вопросе — не в main, но тысячи операций каждые 2 s.
- Требование: [Что строить, пункт 1](../issues/04-subagent-ы-и-сигналы-binding-ов-в-worker.md#что-строить)
- Риски и пробелы test-ов: потерянное событие ловит только sweep, то есть изменение может быть видно до 15 минут позже —
  та же цена, что у Limits ledger. Test-ы ведут watch сами (fake watch); настоящий watch проверен только тем, что test
  worker-а проходит.

## 4. Ответ с версией: без изменений — ничего не копируется

Code: `src/main/usage/transcript-index/agents.ts:238-249` · key lines: 240, 242, 244, 245, 248

```ts
  private versioned<T>(key: string, used: readonly Kept[], known: string | null, make: () => T): Versioned<T> {
    let newest = 0
    for (const record of used) newest = Math.max(newest, record.gen)
    // The records are listed in the order of the folders' names: their number and the newest of them change with any change.
    const fingerprint = `${used.length}:${newest}`
    let kept = this.answers.get(key)
    if (kept === undefined || kept.fingerprint !== fingerprint) {
      kept = { fingerprint, version: `${this.epoch}.${++this.versions}`, answer: make() }
      this.answers.set(key, kept)
    }
    return { version: kept.version, answer: kept.version === known ? null : (kept.answer as T) }
  }
```

- Что делает: ответ собирается заново, только если изменилось число записей ответа или самая новая из них (`gen` —
  общий счётчик всех записей, листинги папок — тоже записи). Вопрос с текущей версией получает `answer: null`.
  `epoch` отличает версии worker-а, запущенного заново.
- Почему здесь: Ticket, пункт 3 — «вызов с той же версией ничего не копирует»; push в renderer — Ticket 05.
- Без него: worker собирал бы и клонировал через поток весь ответ (1700 файлов) на каждом вызове.
- Требование: [Что строить, пункт 3](../issues/04-subagent-ы-и-сигналы-binding-ов-в-worker.md#что-строить)
- Риски и пробелы test-ов: правило «число и самая новая» держится на том, что запись меняет `gen` при каждом изменении
  stamp-а; запись, удалённая из папки и вернувшаяся неизменной вместе с удалением другой, меняет листинг — его `gen`
  тоже растёт.

## 5. Main только спрашивает и отдаёт то, что уже есть

Code: `src/main/usage/transcript-index/agents.ts:466-477` · key lines: 470, 471, 472, 473

```ts
export class KnownAnswers<T> {
  private readonly known = new Map<string, { version: string; answer: T }>()

  async get(key: string, ask: (known: string | null) => Promise<Versioned<T>>): Promise<T> {
    const known = this.known.get(key)
    let reply = await ask(known?.version ?? null)
    if (reply.answer === null && reply.version !== known?.version) reply = await ask(null)
    if (reply.answer === null) return known!.answer
    this.known.set(key, { version: reply.version, answer: reply.answer })
    return reply.answer
  }
}
```

- Что делает: `SubagentReader` и `BindingSignalReader` в main держат последний ответ на каждую Session и спрашивают с его
  версией; без изменений отдают тот же объект. Main сам читает только `sessions/<pid>.json`, чтобы добавить
  `session-closed` или `processStartedAt`.
- Почему здесь: Ticket — «Main не делает stat и чтения на каждый вызов», «`BindingSignalReader` main берёт готовое».
- Без него: каждый ответ без изменений был бы новым объектом, и renderer получал бы копию.
- Требование: [Что строить, пункты 2–3](../issues/04-subagent-ы-и-сигналы-binding-ов-в-worker.md#что-строить)
- Риски и пробелы test-ов: ветка второго вопроса (`ask(null)`) — защита на случай ответа без данных с чужой версией;
  `AgentFiles` такого не отдаёт, test-а на неё нет.

## 6. Чтение в своём потоке не держит main thread

Code: `src/main/usage/transcript-index/agents.ts:151-159` · key lines: 155, 156

```ts
/** A function that gives the event loop back once SLICE_MS went by since it last did. */
function slicer(): () => Promise<void> {
  let since = performance.now()
  return async () => {
    if (performance.now() - since < SLICE_MS) return
    await new Promise<void>((resolve) => setImmediate(resolve))
    since = performance.now()
  }
}
```

- Что делает: после 8 ms работы вопрос отдаёт event loop через `setImmediate`; вызывается между кусками файла и между
  файлами агентов (их одновременно не больше 8).
- Почему здесь: budget test создаёт reader-ы сам, без worker-а приложения, а его файлы в этой Wave не правятся; в
  приложении тот же код идёт в main, если worker не стартовал (`withFallback`). Порог 8 ms выбран здесь, замера под него
  не записано.
- Без него: первый вызов на heavy-user fixture держал бы поток кусками до сотен ms, как старый код.
- Требование: [Что строить, пункт 5](../issues/04-subagent-ы-и-сигналы-binding-ов-в-worker.md#что-строить)
- Риски и пробелы test-ов: budget test меряет путь в своём потоке, не путь через worker; путь через worker в main не делает ничего, кроме
  `sessions/` и clone ответа.

## 7. Приложение спрашивает worker

Code: `src/main/index.ts:400-401` · key lines: 401

```ts
  // The signals are read in the worker thread of the transcript index, as bindings.signals reads them (worfy-perf ticket 04).
  const reader = new BindingSignalReader({ index: appAgentIndex })
```

- Что делает: auto-archive берёт сигналы Binding-ов тем же путём, что `bindings.signals`; так же подключены
  `claudeHome.subagents` (`src/main/ipc/claude-home.ts`) и Limits ledger (`src/main/ipc/ledger.ts`). `appAgentIndex`
  загружает `app-index.ts` при первом вопросе, чтобы test, который грузит модуль, не запускал поток.
- Почему здесь: Ticket — «Auto-archive читает сигналы Binding-ов тем же путём и решает так же»; `src/main/index.ts` вне
  «Где в коде», но reader auto-archive создаётся только там.
- Без него: auto-archive и Limits ledger читали бы файлы в main своими reader-ами.
- Требование: [Готово, когда](../issues/04-subagent-ы-и-сигналы-binding-ов-в-worker.md#готово-когда)
- Риски и пробелы test-ов: проводка приложения (`appAgentIndex` → `appTranscriptIndex`) проверяется только `pnpm build`
  и e2e в CI, локально приложение не запускалось.

## 8. Что сознательно не меняли

Записи `AgentFiles` не сохраняются на диск и не выбрасываются, пока worker жив, — как у старых reader-ов в main. Push
в renderer не делали — это Ticket 05. Файлы budget test-а и heavy-user fixture не трогали (бриф Wave 2).

## 9. Как проверено

Старые reader-ы скопированы как были в `test/contract/agents-before-04.ts`; через настоящий worker новый путь даёт тот
же ответ на копии synthetic Claude home и на heavy-user fixture масштаба 0,02. Contract test-ы: второй вызов без
изменений — ноль list, stat и read; дописанная строка видна, прочитано только её байты и байт перед курсором; transcript
~3 MB читается кусками по 256 KB. Mutant-ы (без проверки stamp-а; новая версия на каждый вопрос; обратный порядок
агентов) — красные. `pnpm test:perf` на Mac: subagents 2,2/2,5 ms, binding-signals 2,4/2,6 ms (было 44,7/137,1 и
6,1/68,6). `pnpm typecheck`, `pnpm lint` — exit 0; test-ы тронутых модулей — exit 0.

## Проверить себя

1. Renderer спрашивает `claudeHome.subagents` второй раз, ни один файл Session-а не менялся. Что делает worker и что
   получает main?
   - Ответ: worker не делает ни list, ни stat, ни read — имена и stamp-ы держит индекс до события; отпечаток ответа тот
     же, версия та же, и main получает `answer: null` и отдаёт объект, который у него уже есть.
   - Строки: `src/main/usage/transcript-index/agents.ts:238-249`
2. Почему сигналы Binding-ов не читают файл агента второй раз, если дерево Subagent-ов его уже прочитало?
   - Ответ: обе стороны берут одну запись файла; `take` записи кладёт строки в оба разбора, и stamp у записи один.
   - Строки: `src/main/usage/transcript-index/agents.ts:401-425`
3. Transcript Session-а лежит вне `<home>/projects`. Будет ли изменение в нём видно без события?
   - Ответ: да: для такого пути `indexedAgentFs` делает stat и list при каждом вопросе, без кэша индекса.
   - Строки: `src/main/usage/transcript-index/protocol.ts:57-69`

## 10. Что нашёл review и что осталось

> VERIFIED
>
> Review depth: medium. Lens: correctness + tests, at dcf7af5a1.
>
> Holds:
> - Staleness cannot mislead auto-archive: it asks for one Session's own transcript (`bindingFile`) and archives a done ticket's Session only after 60 minutes of registry idle time, so a transcript changed in the last 15 minutes is never a candidate. A lost file event shows a stale Subagent tree or Binding chip until the next sweep, at most 15 minutes (confirmed: old answer at 14 min, right one after 16). "Session closed" is still read fresh from `sessions/<pid>.json`.
> - New and old readers (faithful copy in `test/contract/agents-before-04.ts`) give equal answers, through events and without, for: truncated and regrown agent files, rename-replace, a partial then completed last line, CRLF, delete and re-create, an emptied and restored Session transcript, a removed and restored Session folder. A listed-but-gone file is now absent; the old readers showed an empty Subagent for one poll.
> - Worker failure: a crash fails only that question (the archive keeps the Session for that run); the next question starts a new worker with a new answer version, so nothing stale is reused; a worker that never answers falls back to the same code in main with its own watch.
> - Windows path handling (`isInsidePath`, `indexKey`, `lastPathSegment`) handles `\` and ignores case.
> - Mutants red: stamp check removed (4 tests), cached answer always returned (5), `indexedAgentFs` never starting the watch or sweep (2).
>
> Low (non-blocking): the 8 ms slicer of the in-thread path (`agents.ts:152-158`) has no test — a no-yield mutant stayed green; the worker's per-file records, kept answers and index stamps (`agents.ts:165-170`, `index.ts:78-80`, `agents.ts:467`) are never dropped on Project close — unbounded as before, only larger.
>
> Ran (exit codes): 9 module test files 0 (258 passed); pnpm typecheck 0; pnpm lint 0; pnpm test:perf -t "subagents|binding-signals|auto-archive" 0 (2.5/2.8, 2.6/2.6, 2.5/2.8 ms); story-check 0; evidence-check --changed 0.
