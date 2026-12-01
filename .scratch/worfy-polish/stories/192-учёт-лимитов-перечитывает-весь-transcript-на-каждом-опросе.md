# Code story — worfy-polish 192: Учёт лимитов перечитывает весь transcript на каждом опросе и вешает главный процесс

Kind: pr · Epic: worfy-polish · Ticket: 192 · PR: - · Language: ru

## 1. Что было не так

Renderer раз в 120 с спрашивает `ledger.read` по каждому проекту. Каждое чтение шло через `TranscriptCache.get`,
который узнаёт файл по времени изменения и размеру: файл, который вырос, разбирался заново с байта 0. Живой transcript
Orchestrator-а на 142 MB и каждый растущий файл Subagent-а разбирались целиком на каждом опросе, а проход по другим
папкам разбирал те же файлы проекта ещё раз своим кэшем. Одновременные чтения работой не делились, а transcript-ы
идущего Run-а читались целиком всегда. Главный процесс стоял на 90% CPU, окно не отвечало.

- Требование: [Что происходит](../issues/192-учёт-лимитов-перечитывает-весь-transcript-на-каждом-опросе.md#что-происходит)

## 2. Чтение файла с места остановки

Code: `src/main/work-track/transcripts.ts:401-432` · key lines: 404, 408, 413, 417, 421, 425, 430

```ts
  private async growNow<S>(dir: string, name: string, mtimeMs: number, size: number, growing: Growing<S>, tail: Tail): Promise<S> {
    const file = join(dir, name)
    const known = this.filesOf(dir).get(name)
    if (known?.cursor !== undefined && known.mtimeMs === mtimeMs && known.size === size) return known.value as S
    // Read on only a file that grew and whose first bytes are those read before: the same size with another time, or
    // another start, is the file written anew in place, which the byte before the cursor need not tell (it may be a
    // line end again).
    const goesOn = known?.cursor !== undefined && known.head !== undefined && size > known.size && (await headOf(file, known.head.bytes)) === known.head.hash
    let cursor = goesOn ? known.cursor : undefined
    let state = goesOn ? (known.value as S) : growing.start()
    try {
      for (;;) {
        const chunk = await tail(join(dir, name), cursor, { maxBytes: TAIL_CHUNK_BYTES })
        // Gone since its stat: as a streamed read of it failed.
        if (chunk.cursor.fileId === null) throw Object.assign(new Error(`ENOENT: no such file, open '${join(dir, name)}'`), { code: 'ENOENT' })
        // Another file under the name, or this one cut shorter or rewritten: what was read of it no longer stands.
        if (chunk.reset) state = growing.start()
        growing.take(state, chunk.lines)
        cursor = chunk.cursor
        if (!chunk.more) break
        await nextTurn()
      }
    } catch (error) {
      // The kept parse may have taken some of the lines: it matches no cursor any more.
      this.filesOf(dir).delete(name)
      throw error
    }
    const bytes = Math.min(HEAD_BYTES, cursor?.offset ?? 0)
    const hash = await headOf(file, bytes)
    this.filesOf(dir).set(name, { mtimeMs, size, value: state, cursor, ...(hash === null ? {} : { head: { bytes, hash } }) })
    return state
  }
```

- Что делает: файл с прежним штампом отдаёт сохранённый разбор без чтения. Чтение продолжается с курсора, только если
  файл стал больше и hash его первых 4 KB прежний; иначе (тот же размер с новым временем, другое начало) разбор
  начинается с 0. `readNewLines` (`src/main/claude-home/tail.ts`) читает целые строки после курсора, кусками не больше
  256 KB, а сохранённый разбор берёт их. Заменённый (`dev:ino`), укороченный или переписанный файл приходит с `reset`
  — разбор тоже начинается заново. Между кусками — `setImmediate`. Чтение с ошибкой удаляет запись, и следующее начнёт
  с 0.
- Почему здесь: Ticket называет `TranscriptCache` в `src/main/work-track/transcripts.ts`. Чтение байтами до последнего
  `\n` уже было в `tail.ts`: им Flight Recorder читает живой Run, и половина многобайтового символа там не
  раскодируется.
- Без него: каждый опрос разбирает весь живой transcript и все растущие файлы Subagent-ов — то, что вешало окно.
- Требование: [Что сделать, п. 1, 2, 4](../issues/192-учёт-лимитов-перечитывает-весь-transcript-на-каждом-опросе.md#что-сделать)
- Риски и пробелы test-ов: последняя строка без `\n` ждёт своего `\n`; прежний разбор брал её, если она уже была целым
  JSON. Файл, переписанный на месте, ловится по размеру и по hash первых 4 KB (два test-а); переписанный так, что первые
  4 KB те же, а размер вырос, не отличить от дописанного.

## 3. Один разбор файла за раз

Code: `src/main/work-track/transcripts.ts:386-399` · key lines: 388, 391, 392, 393

```ts
  grow<S>(dir: string, name: string, stamp: Stamp, growing: Growing<S>, tail: Tail = readNewLines): Promise<S> {
    const file = join(dir, name)
    if (!stamp.isFile) return Promise.reject(Object.assign(new Error(`EISDIR: illegal operation on a directory, read '${file}'`), { code: 'EISDIR' }))
    const { mtimeMs, size } = stamp
    const now = (): Promise<S> => this.growNow(dir, name, mtimeMs, size, growing, tail)
    const before = this.busy.get(file)
    const read = before === undefined ? now() : before.then(now, now)
    this.busy.set(file, read)
    const done = (): void => {
      if (this.busy.get(file) === read) this.busy.delete(file)
    }
    read.then(done, done)
    return read
  }
```

- Что делает: папка с именем transcript-а отказывается по штампу (EISDIR) ещё до чтения: на Windows `readNewLines`
  открывает папку и читает её как пустой файл (размер 0), и проход по другим папкам не считал её нечитаемой (красный
  `usage-service.test.ts` на Windows). Второй разбор того же файла ждёт первый, а потом находит его результат по
  штампу или дочитывает только новое.
- Почему здесь: разбор мутирует сохранённое состояние. Два разбора с одного курсора добавили бы одни строки дважды.
- Без него: test «is read once by two reads at once» красный: файл разбирается дважды (проверено мутантом).
- Требование: [Что сделать, п. 3](../issues/192-учёт-лимитов-перечитывает-весь-transcript-на-каждом-опросе.md#что-сделать)
- Риски и пробелы test-ов: Work track и учёт лимитов делят `appTranscriptCache`. Замок общий, так что они ждут друг
  друга на одном файле. Под нагрузкой настоящего Work track это не замерено.

## 4. Разбор Session, который дополняется

Code: `src/main/work-track/transcripts.ts:478-501` · key lines: 482, 487, 496, 498

```ts
function sessionGrowing(session: string): Growing<SessionState> {
  return {
    start: () => {
      const responses = new ResponseList({ session, subagent: null })
      return { cwd: undefined, firstAt: undefined, lastAt: undefined, parse: new TranscriptParse(), usage: responses.records, names: new NamesOnly(), responses }
    },
    take: (state, lines) => {
      const kept: string[] = []
      for (const line of lines) {
        const record = state.names.record(line)
        if (record === null) continue
        state.cwd ??= str(record.cwd)
        const at = str(record.timestamp)
        if (at !== undefined && Number.isFinite(Date.parse(at))) {
          state.firstAt ??= at
          state.lastAt = at
        }
        kept.push(JSON.stringify(record))
        state.responses.take(record)
      }
      state.parse.append(kept)
    },
  }
}
```

- Что делает: всё, что раньше жило в локальных переменных `readSession` (`NamesOnly` с id вызовов Agent,
  `TranscriptParse`, `ResponseList`, первый `cwd`, первое и последнее время), теперь хранится в состоянии и переживает
  чтение. `agentGrowing` делает то же для файла Subagent-а, `responsesGrowing` в `src/main/usage/other-projects.ts` —
  для ответов других папок (слияние по id — тот же `mergeById`).
- Почему здесь: Ticket называет `readSession`, `readAgent` и `other-projects.ts`.
- Без него: если `NamesOnly` терять между чтениями, результат Agent-а, пришедший в следующем куске, не узнаётся.
  Мутант с этим даёт красный test равенства (`split at 173, 105292`).
- Требование: [Что сделать, п. 1, 2](../issues/192-учёт-лимитов-перечитывает-весь-transcript-на-каждом-опросе.md#что-сделать)
- Риски и пробелы test-ов: равенство проверено на синтетическом fixture (60 turn-ов, Agent-вызовы, сжатие, ответ в
  двух строках). Формы, которых в fixture нет, проверены только прежними test-ами читателей.

## 5. Один проход на (проект, scope)

Code: `src/main/usage/service.ts:254-275` · key lines: 256, 261, 266, 268

```ts
  /** The ledger of the Project for the scope, computed now; while the same one is being computed, its answer. */
  read(projectId: string, scope: LedgerScope): Promise<LedgerView> {
    return this.once(`read\0${projectId}\0${JSON.stringify(scope)}`, () => this.computeRead(projectId, scope))
  }

  /** What the lines before a cache loss of `session` read (computeCache); while the same is being computed, its answer. */
  cache(projectId: string, session: string): Promise<LedgerCacheView> {
    return this.once(`cache\0${projectId}\0${session}`, () => this.computeCache(projectId, session))
  }

  /** The answer of `compute`, shared by every call with the same key while it goes on. */
  private once<T>(key: string, compute: () => Promise<T>): Promise<T> {
    const going = this.pending.get(key)
    if (going !== undefined) return going as Promise<T>
    const answer = compute()
    this.pending.set(key, answer)
    const done = (): void => {
      if (this.pending.get(key) === answer) this.pending.delete(key)
    }
    answer.then(done, done)
    return answer
  }
```

- Что делает: `ledger.read` того же scope, пока идёт прежний, получает его ответ. Так же `ledger.cache` одной Session.
  Чтение после конца прежнего считает заново.
- Почему здесь: Ticket требует одно обещание на (проект, scope) в сервисе.
- Без него: несколько окон или chip-ов, спросивших разом, запускают по проходу каждый (test «two reads of one scope at
  once share one pass» красный на прежнем `service.ts`).
- Требование: [Что сделать, п. 3](../issues/192-учёт-лимитов-перечитывает-весь-transcript-на-каждом-опросе.md#что-сделать)
- Риски и пробелы test-ов: ключ — `JSON.stringify(scope)`. Один scope с другим порядком полей стал бы вторым проходом;
  scope приходит после разбора zod-схемой канала, порядок там один.

## 6. Живой Run читается хвостом

Code: `src/main/usage/service.ts:550-568` · key lines: 551, 552, 557, 561, 566

```ts
  private runTranscripts(file: string, tailed: boolean, run: TranscriptRun, options: TranscriptReadOptions): Promise<RunTranscripts> {
    if (!tailed) return readRunTranscripts(run, options)
    const kept = this.tails.get(file) ?? { lines: new TailLines(), busy: Promise.resolve() }
    this.tails.set(file, kept)
    const read = async (): Promise<RunTranscripts> => {
      kept.lines.begin()
      try {
        const transcripts = await readRunTranscripts(run, { ...options, readLines: kept.lines.read, parses: kept.lines.parses })
        kept.lines.settle()
        return transcripts
      } catch (error) {
        kept.lines.clear()
        throw error
      }
    }
    const answer = kept.busy.then(read, read)
    kept.busy = answer.catch(() => undefined)
    return answer
  }
```

- Что делает: у живого Claude Run-а, у всех Wave-ов которого есть Session, строки и разборы его transcript-ов хранятся
  между чтениями (`TailLines` из `src/main/flight-recorder/service.ts`), по одному чтению Run-а за раз. Законченный Run
  по-прежнему читается один раз и хранится в `runs`.
- Почему здесь: Ticket велит хвостовое чтение для `readRunTranscripts`, если путь учёта доходит до него. Условие
  `tailed` (`src/main/usage/service.ts:518`) — то же, что у Flight Recorder.
- Без него: пока идёт Autopilot, каждый опрос читает transcript Orchestrator-а Run-а целиком.
- Требование: [Что сделать, п. 1](../issues/192-учёт-лимитов-перечитывает-весь-transcript-на-каждом-опросе.md#что-сделать)
- Риски и пробелы test-ов: `TailLines` хранит сжатые строки файла в памяти, как и у Flight Recorder. Запись Run-а,
  который больше не читают, остаётся до следующего чтения этого Run-а.

## 7. Что сознательно не меняли

Интервал опроса renderer-а (`src/renderer/canvas/badges/limits-share.ts`) и все timeout-ы не менялись. `tail.ts` и
`TailLines` используются как есть. Опция `lines` читателей осталась: ею прежние test-ы считают открытые файлы, и такой
источник читает файл целиком при каждом изменении (`wholeFile`). Прежние test-ы не правились, в `usage-service.test.ts`
только добавлен новый `describe`.

## 8. Как проверено

`test/contract/transcript-grow.test.ts` до правки — 4 из 5 красные, после — exit 0. Новые test-ы
`usage-service.test.ts` красные на прежнем `service.ts`, после — exit 0. 27 файлов test-ов usage, work-track,
flight-recorder, ledger и chip-ов лимитов — exit 0 (496 passed). `pnpm typecheck`, `pnpm lint` — exit 0. Gate fast —
exit 0, `[gate] green (fast)`. Шесть мутантов (замок, курсор, сброс, `NamesOnly`, слияние по id, общий проход) —
каждый даёт красный test.

## Проверить себя

1. Почему разбор не начинается заново, когда файл вырос, а штамп (время, размер) сменился?
   - Ответ: штамп только говорит, что читать надо; с какого места — решает курсор, и `reset` от `readNewLines` бывает
     лишь у заменённого, укороченного или переписанного файла.
   - Строки: `src/main/work-track/transcripts.ts:401-432`
2. Что сломалось бы без замка на файл, если два чтения пришли одновременно?
   - Ответ: оба начали бы с одного курсора и добавили одни и те же строки в одно состояние — ответы и факты удвоились бы.
   - Строки: `src/main/work-track/transcripts.ts:386-399`
3. Почему чтение, упавшее на середине, удаляет запись файла, а не оставляет её?
   - Ответ: состояние уже взяло часть строк, а курсор остался старым; следующее чтение взяло бы их ещё раз.
   - Строки: `src/main/work-track/transcripts.ts:423-427`

## 9. Что нашёл review и что осталось

> VERIFIED (round 1, depth high; correctness reviewer VERIFIED at c7d91a35d; the owner ordered the merge of this urgent fix without waiting for the second lens — its findings, if any, go to the follow-up redesign ticket worfy-polish 193; delta to 603f8e186 checked by the orchestrator)
>
> - Incremental reads give the same result as a full re-parse for append, an append inside a line, a split inside a multi-byte character, rename/replace (new inode), truncate, and a file deleted between stat and read (full re-parse or the same ENOENT as before). Two readers wait on the per-file lock; `growNow` never calls back into `grow`; `busy`/`pending` entries are deleted on resolve and reject; a failed read drops the entry. Batched append/take/merge give the same order and values as before.
> - Cold read of a 150 MB fixture: 664 ms, max event-loop lag 56 ms with 300 Subagent files; a read after a 1-line append: 6 ms.
> - Fixed in 3e508cd19 (from this review): a file rewritten in place at the same size with a new mtime, or rewritten longer with a line break at the old cursor, kept the old parse — now a file is continued only if it grew and the sha of its first 4 KB is unchanged; one test each.
> - Fixed in 603f8e186 (Windows CI red, run 46615923560): a folder named `*.jsonl` among the other projects was read as an empty file on Windows (no EISDIR), so `unreadable` was 0; `statOf` now reports `isFile` and `grow` rejects a non-file with EISDIR; a stub reader reproduces it on every OS.
> - Existing tests: only additions, no expectation weakened.
>
> Low (to worfy-polish 193): every read still recomputes O(Subagent records + responses) in full (`src/main/work-track/transcripts.ts:535`, `src/main/usage/transcript-responses.ts:143`; 420 ms with a 250 ms synchronous stretch at 1500 Subagent files); `src/main/usage/service.ts:518` keeps a live Run's TailLines until that Run is read again.
>
> Ran: 56 test paths of usage, work-track, flight-recorder, tail, ledger and limits (temp HOME) exit 0; at 603f8e186 the 27 module test files exit 0 (499 passed); `pnpm typecheck` exit 0; `pnpm lint` exit 0; gate fast green; story-check exit 0; evidence-check --changed exit 0. Not verified: a real 142 MB session (fixtures only by rule); whether Claude Code always ends a transcript line with "\n" (a last line without one is counted once its "\n" arrives).

Code: `src/main/work-track/transcripts.ts:535-535` · key lines: 535

```ts
  const settings = await readMeta(join(home, 'settings.json'))
```

Code: `src/main/usage/transcript-responses.ts:143-143` · key lines: 143

```ts
  for (const list of lists) for (const record of list) copies.push({ ...record })
```

Code: `src/main/usage/service.ts:518-518` · key lines: 518

```ts
    const tailed = live && claude && journal.waves.every((wave) => wave.session !== undefined)
```
