# Code story — worfy-perf 09: Учёт лимитов: не больше одного чтения в 20 s от изменений costUsd, хвосты живого Run-а считаются в worker

Kind: pr · Epic: worfy-perf · Ticket: 09 · PR: - · Language: ru

## 1. Что было не так

Renderer читал учёт лимитов после каждого turn-а, и вызов во время чтения начинал следующее сразу за ним. На каждом
чтении main process разбирал transcript-ы живого Run-а, дважды слал его записи в worker и открывал transcript каждой
Session ради сигналов Binding-ов. На heavy-user fixture с тремя Run-ами недели старый сервис с тем же worker-ом даёт p99 105,6 ms и
блок 277,6 ms при пределе 50 и 200 ms; с одним живым Run-ом — 25,2 и 189,4 ms, то есть в пределе.

- Требование: [Что происходит](../issues/09-учёт-лимитов-предел-чтений-и-хвосты-run-а-в-worker.md#что-происходит)

## 2. Изменение costUsd читает учёт не чаще раза в 20 s

Code: `src/renderer/canvas/badges/limits-share.ts:251-257` · key lines: 254, 255, 256

```ts
export async function refreshLimits(projectId: string): Promise<void> {
  const poller = pollers.get(projectId)
  if (poller === undefined) return
  if (poller.inFlight) poller.wanted = true
  else if (poller.endedAt !== null && performance.now() - poller.endedAt < LIMITS_CHANGE_MS) setLater(projectId, poller)
  else await readSnapshot(projectId)
}
```

- Что делает: вызов во время чтения запоминается (`wanted`), вызов раньше 20 s после конца прошлого чтения ставит один таймер
  (`setLater`), остальные читают сразу. Первый подписчик и таймер 120 s зовут `readSnapshot` мимо этой функции.
- Почему здесь: Ticket: «Предел — внутри `refreshLimits`; вызывающие места не меняются». Почему 20 s — ответ владельца Q1 в spec.
- Без него: конец чтения сразу начинал бы следующее: при нескольких отвечающих Session учёт считался бы почти без перерыва.
- Требование: [Что строить, пункт 1](../issues/09-учёт-лимитов-предел-чтений-и-хвосты-run-а-в-worker.md#что-строить)
- Риски и пробелы test-ов: время берётся из `performance.now()`; test-ы идут на test-часах. Учёт после turn-а виден до 20 s позже.

## 3. Transcript живого Run-а открывается, только когда изменился stamp

Code: `src/main/usage/run-reads.ts:103-118` · key lines: 109, 112, 114, 115

```ts
  private tailOf(): typeof readNewLines {
    const { fs, tail = readNewLines } = this.options
    if (fs === undefined) return tail
    const ends = new Map<string, { cursor: TailCursor; stamp: Stamp }>()
    return async (file, cursor, options) => {
      // The stamp before the read: what is appended during it is another stamp, and read by the next one.
      const stamp = await fs.stat(file)
      const end = ends.get(file)
      // The very cursor that read gave: a tail that starts over has none, and reads.
      if (end !== undefined && end.cursor === cursor && sameStamp(end.stamp, stamp)) return { lines: [], offsets: [], cursor, reset: false, more: false, bytesRead: 0 }
      const chunk = await tail(file, cursor, options)
      if (chunk.more || stamp === null) ends.delete(file)
      else ends.set(file, { cursor: chunk.cursor, stamp })
      return chunk
    }
  }
```

- Что делает: берёт stamp у индекса до чтения; если stamp тот же и курсор — тот самый, что дало прошлое чтение до конца файла,
  отвечает пустым куском и файл не открывает. Иначе читает от курсора.
- Почему здесь: Ticket: worker держит курсоры файлов Run-а и дочитывает новые строки по событию файла. Файл `run-reads.ts` новый, он
  добавлен в «Где в коде» этим PR.
- Без него: каждое чтение открывало бы все transcript-ы живого Run-а, хотя ни один не менялся.
- Требование: [Что строить, пункт 2](../issues/09-учёт-лимитов-предел-чтений-и-хвосты-run-а-в-worker.md#что-строить)
- Риски и пробелы test-ов: `.meta.json` Subagent-ов читаются при каждом чтении, мимо этой функции. Потерянное событие ловит только sweep индекса (до 15 минут). Файл, переписанный на месте с теми же size и mtime, не
  перечитывается. Настоящий recursive watch в этих test-ах не участвует: он подменён или выключен.

## 4. Курсоры, строки и разбор живут и уходят вместе

Code: `src/main/usage/run-reads.ts:74-100` · key lines: 77, 81, 92, 97

```ts
  private compute(source: RunSource, platform: NodeJS.Platform): Promise<RunTranscripts> {
    const options = { env: this.options.env, platform }
    const { file, live, run } = source
    if (!live || run.waves.some((wave) => wave.session === undefined)) {
      this.tails.delete(file)
      return readRunTranscripts(run, options)
    }
    const tail = this.tails.get(file) ?? { lines: new TailLines(this.tailOf()), busy: Promise.resolve() }
    this.tails.set(file, tail)
    const read = async (): Promise<RunTranscripts> => {
      this.options.fs?.begin?.()
      tail.lines.begin()
      try {
        const transcripts = await readRunTranscripts(run, { ...options, readLines: tail.lines.read, parses: tail.lines.parses })
        tail.lines.settle()
        return transcripts
      } catch (error) {
        // What the tail kept no longer matches a cursor: let go, the next read starts over.
        tail.lines.clear()
        if (this.tails.get(file) === tail) this.tails.delete(file)
        throw error
      }
    }
    const answer = tail.busy.then(read, read)
    tail.busy = answer.catch(() => undefined)
    return answer
  }
```

- Что делает: живой Run, у которого каждая Wave называет Session, читается через `TailLines`; остальные — целиком. Два чтения
  одного хвоста идут по очереди. Упавшее чтение выбрасывает хвост.
- Почему здесь: Ticket просит перенести `TailLines` из main в worker; правило «Wave без Session читается целиком» — прежнее.
- Без него: после упавшего чтения курсор мог бы уйти дальше строк, которые никто не взял: строки терялись бы.
- Требование: [Что строить, пункт 2](../issues/09-учёт-лимитов-предел-чтений-и-хвосты-run-а-в-worker.md#что-строить)
- Риски и пробелы test-ов: смерть worker-а проверена между чтениями и посреди чтения: следующее чтение считает каждую строку один раз.

## 5. Вопрос называет Run, записи через поток не идут

Code: `src/main/usage/ledger-view.ts:180-191` · key lines: 183, 187, 188

```ts
async function runsOf(question: Pick<LedgerQuestion, 'runs'>, transcripts: LedgerTranscripts): Promise<LedgerRun[]> {
  const runs: LedgerRun[] = []
  for (const each of question.runs) {
    if (each.source === null) {
      runs.push(each)
      continue
    }
    const { work, turns, lost, usage } = await transcripts.run(each.source)
    runs.push({ ...each, facts: { ...each.facts, work, turns, lost }, usage })
  }
  return runs
}
```

- Что делает: worker сам берёт записи Run-а по `source` (Journal, версия, Wave-ы) и считает учёт. Run на Codex приходит готовым:
  `source` у него `null`.
- Почему здесь: Ticket, пункт 3 — одна копия записей на чтение; после #2482 их было две. Отступление записано в «Итог»: копий ноль.
- Без него: записи всех Run-ов копировались бы в worker дважды за чтение (`ledgerSessions` и `ledgerView`).
- Требование: [Что строить, пункт 3](../issues/09-учёт-лимитов-предел-чтений-и-хвосты-run-а-в-worker.md#что-строить)
- Риски и пробелы test-ов: ответ держится по версии — растущему числу; у живого Run-а она новая на каждое чтение учёта, и более поздний ответ
  служит более раннему вопросу. Идущий проход с более поздним чтением не делится. Ответы закончившихся Run-ов лежат в
  worker-е, пока он жив.

## 6. Transcript-ы для сигналов Binding-ов называет worker

Code: `src/main/usage/ledger-view.ts:244-254` · key lines: 245, 249, 253

```ts
export async function ledgerSessions(question: LedgerQuestion, transcripts: LedgerTranscripts): Promise<LedgerSession[]> {
  const runs = question.scope.kind === 'run' ? await runsOf(question, transcripts) : []
  const { responses, run } = await responsesOf({ ...question, runs }, transcripts)
  const sessions = [...new Set(responses.map((record) => record.session))]
  if (run === null) {
    const files = await transcripts.sessionFiles(question.root, sessions)
    return sessions.map((session) => ({ session, transcript: files[session] ?? null }))
  }
  const ofRun = new Set(run.usage.map((record) => record.session))
  return sessions.map((session) => ({ session, transcript: ofRun.has(session) ? transcripts.runFile(question.root, session) : null }))
}
```

- Что делает: вместе с id Session-ов отдаёт пути их transcript-ов. Main передаёт путь worker-у Ticket-а 04 и файла не открывает.
- Почему здесь: Ticket, пункт 4. Сигналы уже шли из worker-а, но путь искал `registry.transcriptPath`, который открывал файлы в main;
  он описан в «Итог».
- Без него: main открывал бы начало transcript-а каждой Session scope-а на каждое чтение учёта.
- Требование: [Что строить, пункт 4](../issues/09-учёт-лимитов-предел-чтений-и-хвосты-run-а-в-worker.md#что-строить)
- Риски и пробелы test-ов: Session, чей `cwd` неизвестен или вне корня Project-а, получает `null` и остаётся без сигналов.

## 7. Budget test меряет путь приложения

Code: `test/contract/main-thread-budget.test.ts:264-274` · key lines: 265, 267, 271

```ts
async function limits(earlier = 2): Promise<void> {
  const { run } = await liveRun()
  const over = await Promise.all(Array.from({ length: earlier }, (_, n) => writeRun(HEAVY_NOW - 2 * 86_400_000 - (n + 1) * 60_000, `e0e0e${n}`, HEAVY_NOW - 1000)))
  const index = new WorkerIndex(() => new Worker(indexWorker, { workerData: { home: user.claudeHome, folder: join(user.dataDir, 'usage-index') } satisfies IndexStart, name: 'worfy transcript index' }))
  try {
    await limitsThrough(index.port, run)
  } finally {
    await index.close()
    for (const { file } of over) await rm(file, { force: true })
  }
}
```

- Что делает: сценарий пишет живой Run и два законченных и читает учёт через настоящий worker индекса, собранный в test-е.
- Почему здесь: бриф Orchestrator-а: сценарий мерил путь без индекса, в main thread. Ticket, пункт 6 требует живой Run.
- Без него: test мерил бы путь, по которому приложение не ходит (229 ms), а с одним живым Run-ом старый код был бы зелёным.
- Требование: [Что строить, пункт 6](../issues/09-учёт-лимитов-предел-чтений-и-хвосты-run-а-в-worker.md#что-строить)
- Риски и пробелы test-ов: законченные Run-ы перекрывают живой по времени — на настоящем Canvas это были бы другие Session. Меряется main thread; CPU worker-а измерен отдельно, числа в «Итог», test-ом они не держатся.

## 8. Что сознательно не меняли

`once()` в main остался. Journal живого Run-а main читает целиком, как раньше. Весь учёт по-прежнему считается заново на
каждое чтение: CPU worker-а измерен и записан в «Итог», исправлений нет. `budget.ts`, `heavy-user.ts`, `vitest.config.ts` и
`test/perf/known/05-all-at-once.ts` не трогали.

## 9. Как проверено

`test/contract/ledger-live-run.test.ts` сравнивает новый путь с копией старого, пока Run растёт, файл обрезан и заменён,
Run кончился, worker умер. 26 мутантов двух раундов красные; два сначала выжили, для них добавлены test-ы. Старый сервис в сценарии limits красный. `pnpm test:perf` exit 0:
limits 1,6 / 2,6 ms. `pnpm lint`, `pnpm typecheck`, unit и contract test-ы модулей, gate fast —
exit 0. Приложение и e2e локально не запускались.

## Проверить себя

1. Worker умер посреди чтения живого Run-а. Почему следующее чтение не теряет и не удваивает строк?
   - Ответ: курсоры, строки и разбор лежат вместе в worker-е и умирают вместе; новый worker читает файлы с начала.
   - Строки: `src/main/usage/run-reads.ts:74-100`
2. Turn кончился через 5 s после конца чтения, потом ещё два turn-а. Сколько чтений и когда?
   - Ответ: одно, через 20 s после конца прошлого: первый вызов ставит таймер, остальные видят, что он уже стоит.
   - Строки: `src/renderer/canvas/badges/limits-share.ts:251-257`
3. Почему записи живого Run-а не проходят через main ни разу?
   - Ответ: вопрос несёт только `source`, а `runsOf` берёт записи там, где считается учёт, — в worker-е.
   - Строки: `src/main/usage/ledger-view.ts:180-191`

## 10. Что нашёл review и что осталось

> VERIFIED
>
> Round 2 (narrow) of review depth high, PR head 949fd6829, delta from e4337001f. Round 1 had three reviewers: correctness VERIFIED (2 low); tests VERIFIED with seven med test gaps; module boundaries REJECTED on two med.
>
> Module boundaries, round 2 — VERIFIED:
> - A stopped Run is read once, not on every ledger read: five ledger reads in a row after the stop made 1,0,0,0,0 whole passes; heavy fixture, first read after the stop: `readRun` 631 ms, `ledgerView` 306 ms (was 1044).
> - The two sentences of docs/features/limits-ledger.md are true now. ADR-0116 only gained lines; they match the code.
> - Races made by hand (a drop between reads, two reads that both see the stop, a stale live read held past it): at most one extra read, the numbers equal a fresh service.
> - A question takes a live answer of the same or a higher version: never older than needed.
>
> Tests, round 2 — VERIFIED:
> - 13 mutants of round 1 made again one at a time, each red in a named test. Scenario `limits` is red on the old service (best of three 101.7/222.7 ms, exit 1) and 2/10 ms on the new code.
> - No assertion lost. Nine named files exit 0; `pnpm test:perf` exit 0; typecheck, story-check and evidence-check exit 0.
>
> Accepted deviation from items 2 and 4: main gets the finished view from the worker.
>
> Low, not blocking:
> - run-reads.ts:52: an ended question accepts a live answer of a higher version; no service path makes it last.
> - Surviving mutants: service.ts:321 (`project === projectId`), service.ts:436 (`++named` of an ended Run), run-reads.ts:65 (`over` keeps live answers).
>
> Not checked by the reviewers: the numbers of `limits` on the CI runners (CI decides), e2e, the full suite. One reviewer started in another ticket's worktree by mistake and ran an install there; no file of it changed.
>
> Review depth: high — the ticket's line
> Review tokens: 466127 for round 2 as the agents reported; round 1 not measured
