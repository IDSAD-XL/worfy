# Code story — worfy-limits-ledger 07: Service и каналы учёта

Kind: pr · Epic: worfy-limits-ledger · Ticket: 07 · PR: - · Language: ru

## 1. Что было не так

Модули Wave 2 считали по входу, но в приложении их никто не собирал: записи ответов readers и Codex, срезы, потери
cache и калибровка лежали отдельно, канала для renderer-а не было. Экраны Wave 4 (Run history, Work track, chip-ы)
не могли получить ни срезы, ни `k`.

- Требование: [Что происходит](../issues/07-service-и-каналы-учёта.md#что-происходит)

## 2. Ответы scope-а и факты, по которым они размещаются

Code: `src/main/usage/service.ts:265-294` · key lines: 267, 282, 291, 294

```ts
    if (scope.kind === 'run') {
      const summary = summaries.find((item) => item.run === scope.run)
      const kept = summary === undefined ? null : await this.journalOf(projectId, summary, summaries[0]?.run, now)
      if (kept === null) throw new Error(`The Project has no Run ${scope.run}`)
      run = await this.runOf(root, kept, now)
      bounds = { start: run.start, end: run.end + 1 }
      // The live responses of the Run's Sessions; the ledger and the cache losses keep those within the Run's time.
      const { sessions } = run
      responses = [...run.usage, ...live.filter((record) => sessions.has(record.session))]
      runs = [run]
    } else {
      bounds = periodBounds(scope.period)
      runs = []
      for (const summary of summaries) {
        if (Date.parse(summary.startedAt) >= bounds.end) continue
        // A Run is dropped by its Journal's dates before its transcripts are read.
        const kept = await this.journalOf(projectId, summary, summaries[0]?.run, now)
        if (kept !== null && kept.journal.start < bounds.end && kept.journal.end >= bounds.start) runs.push(await this.runOf(root, kept, now))
      }
      const read = await this.projectTranscripts(root, scope.period, canvas, now, true)
      const inBounds = (record: UsageRecord): boolean => record.ts >= bounds.start && record.ts < bounds.end
      responses = [...read.usage, ...live.filter(inBounds)]
      if (scope.kind === 'session') responses = responses.filter((record) => record.session === scope.session)
      // The turns and Subagents of a Run's Wave Session get that Wave as their parent, as Work track shows them; the
      // Wave names its Ticket when it was sent with one.
      const facts: WorkFact[] = [...read.facts, ...runs.flatMap((each) => each.track.facts)]
      workTrack = withWaveParents(facts, runs.flatMap((each) => each.track.waves), iso(now))
    }
    const sessions = [...new Set(responses.map((record) => record.session))]
    const bindings = (await this.options.bindings?.({ id: projectId, root }, sessions)) ?? []
```

- Что делает: для Run-а берёт ответы его транскриптов, период — от старта до остановки; для периода, Ticket-а и
  Session — ответы и факты Work track Project-а плюс живые ответы Codex и Run-ы, которые период задевает. Run вне
  периода отбрасывается по датам журнала до чтения транскриптов. Факты Work track получают Wave-ы Run-ов родителями
  (`journalRunFacts` и `withWaveParents` из `src/main/work-track/service.ts`), а Session-ы ответов — Binding-и Canvas.
- Почему здесь: Ticket называет `src/main/usage/service.ts` и требует срезы «для периода, Run-а, Ticket-а или
  Session»; порядок размещения (Run, Work track, Binding) задан в `src/shared/usage/ledger.ts`. Ревью раунда 1:
  без Binding-ов и Wave-фактов ответ вне Run-а никогда не попадал на Ticket, а период читал транскрипты всех старых
  Run-ов.
- Без него: `/ship-ticket` или Wave, запущенные руками, давали бы Ticket-у 0 ответов; каждый период читал бы
  транскрипты всех Run-ов, начатых до его конца.
- Требование: [Что строить](../issues/07-service-и-каналы-учёта.md#что-строить)
- Риски и пробелы test-ов: Wave как родитель виден только там, где Run не разместил ответ сам: test берёт Subagent,
  начатый в Wave-е и ответивший после остановки Run-а. Без родителей или без фактов Run-а этот test красный.

## 3. Binding-и Canvas

Code: `src/main/usage/service.ts:111-128` · key lines: 115, 119, 121, 124

```ts
export function canvasBindings(sources: BindingSources): NonNullable<LedgerServiceOptions['bindings']> {
  return async (project, sessions) => {
    const signals = new Map<string, SessionBindingSignals>()
    for (const session of sessions) {
      const found = await sources.signals(project.root, session)
      if (found !== null) signals.set(session, { found: true, ...found })
    }
    const manual = sources.stored(project.id)
    const resolved = resolveAgentBindings({ sessionIds: sessions, signals, manual, workflow: await sources.workflow(project.root) })
    return sessions.flatMap((session) => {
      const agents = new Set<string | null>([null, ...(signals.get(session)?.subagents ?? []).map((agent) => agent.agentId)])
      for (const binding of manual) if (binding.sessionId === session && binding.agentId) agents.add(binding.agentId)
      return [...agents].flatMap((subagent): SessionBinding[] => {
        const binding = resolved.get(agentKey(session, subagent))
        return binding === undefined ? [] : [{ session, subagent, target: binding.target }]
      })
    })
  }
```

- Что делает: для каждой Session ответов и её Subagent-ов находит Binding так же, как Canvas: ручной, launch, иначе
  сигналы транскрипта (`/ship-ticket`, claim, ветка, worktree, путь Ticket-а в задаче Subagent-а).
  `resolveAgentBindings` перенесён из `src/renderer/binding/store.ts` в `src/shared/binding/agents.ts`, store
  реэкспортирует его. Канал (`src/main/ipc/ledger.ts`) даёт источники приложения: `bindingStore`, сигналы через
  `ClaudeHomeRegistry.transcriptPath` и `BindingSignalReader.session` (у Codex — из его thread), модель workflow
  через `workflowHub.model`.
- Почему здесь: замечание (1) ревью — канал не передавал Binding-и; spec, «Срезы»: ответ вне Run-а идёт на Ticket
  своего Binding-а.
- Без него: Session, привязанная к Ticket-у на Canvas, и Subagent-ы ручной Wave-ы шли бы в «No Ticket», а раунды
  вне Run-а всегда были бы «Not by round».
- Требование: [Готово, когда](../issues/07-service-и-каналы-учёта.md#готово-когда)
- Риски и пробелы test-ов: test-ы service-а читают сигналы из папки Project-а напрямую, а не через
  `ClaudeHomeRegistry`; сборка источников в `sharedLedger` test-ом не покрыта (нужен Electron).

## 4. Калибровка: `W` всех ответов этой Machine

Code: `src/main/usage/service.ts:299-317` · key lines: 301, 305, 315

```ts
    let unreadable = 0
    const [windowRead, others] = await Promise.all([
      since === null ? Promise.resolve(null) : this.projectTranscripts(root, { kind: 'month', start: iso(since) }, canvas, now, false),
      since === null
        ? Promise.resolve([])
        : readOtherProjectsUsage(
            { root, since: iso(since), exclude: this.options.exclude ?? [] },
            { env: this.env, platform, cache: this.options.otherCache ?? otherProjectsCache(root), onUnreadable: () => void unreadable++ },
          ),
    ])
    const calls = assistant?.calls ?? []
    const estimate = estimateShare({
      utilization: week?.utilization ?? null,
      resetsAt: week?.resetsAt ?? null,
      receivedAt: week?.receivedAt ?? null,
      windowMinutes,
      records: [...(windowRead?.usage ?? []), ...others],
      calls,
    })
```

- Что делает: читает ответы Project-а с начала окна и чужие папки (без папок Assistant-а, считая нечитаемые файлы)
  и отдаёт их с вызовами Assistant-а в `estimateShare`. Чужие папки читаются один раз, с начала окна; они же дают
  строку «Other Projects on this Machine» периода.
- Почему здесь: spec, «Калибровка по текущему 7-дневному окну»: делитель `W` — все ответы этой Machine от начала окна
  до `receivedAt` и вызовы `usage.json`; spec, «Чтение транскриптов дорого»: проход по чужим папкам — с начала окна.
  Исключение папок Assistant-а и счёт нечитаемых — замечания (c) и (d) ревью Ticket-ов 02–06 из брифа.
- Без него: `k` считался бы только по этому Project-у и был бы завышен; транскрипт Session-а Assistant-а посчитался
  бы дважды (он уже в `usage.json`); пропущенные файлы молча занижали бы `W`.
- Требование: [Что строить](../issues/07-service-и-каналы-учёта.md#что-строить)
- Риски и пробелы test-ов: строка «Other Projects on this Machine» периода, начатого раньше окна, не видит ответов
  чужих папок до начала окна. Session-ы Assistant-а идут с `persistSession: false`, так что исключение — страховка.

## 5. Вызов wake-а — во времени wake-а; потери cache по журналу своего Run-а

Code: `src/main/usage/service.ts:320-345` · key lines: 321, 326, 340, 344

```ts
    const wakeTimes = new Map((assistant?.wakes ?? []).map((wake) => [wake.id, wake.at]))
    const assistantCalls: AssistantCall[] = scope.kind === 'period' ? calls.map((call) => ({ at: countedAt(call, wakeTimes), model: call.model, usage: call.usage, costUsd: call.costUsd })) : []
    const facts = {
      runs: runs.map((each) => each.facts),
      workTrack,
      orchestrators: canvas.filter((session) => session.orchestrator).map((session) => session.id),
      bindings,
    }
    const ledger = buildLedger({
      period: bounds,
      responses: responses.filter((record) => !record.limitsRefused).map(forLedger),
      ...facts,
      assistant: assistantCalls,
      otherProjects: scope.kind === 'period' ? others : [],
      ...(scope.kind === 'ticket' ? { ticket: scope.ticket } : {}),
    })

    // The cache losses of the scope's conversations; a Ticket keeps those of its responses.
    // A conversation waits for the Limits only in a Run: its Session took one of the Run's Waves (cacheLosses reads
    // the Journal of the Run it ran in). In the Run's own scope every response is the Run's.
    const marksFor = (session: string): JournalMark[] => (run !== null ? run.marks : runs.filter((each) => each.sessions.has(session)).flatMap((each) => each.marks))
    let losses = lossesOf(responses, marksFor).filter((loss) => loss.record.ts >= bounds.start && loss.record.ts < bounds.end)
    if (scope.kind === 'ticket') {
      const place = ledgerPlacer(facts)
      losses = losses.filter((loss) => place(forLedger(loss.record)).ticket === scope.ticket)
    }
```

- Что делает: вызов Assistant-а по wake-у кладёт во время wake-а (`countedAt`), как экран Assistant-а; отказ Limits
  не идёт в срезы, но остаётся для потерь cache. Беседа получает строки `limits-hit` и `resumed` только тех Run-ов,
  чьи Wave-ы шли в её Session; беседа вне Run-ов — никаких. Потери Ticket-а — по тому же размещению `ledgerPlacer`.
- Почему здесь: `cacheLosses` берёт журнал Run-а, в котором шла беседа (`src/shared/usage/cache-loss.ts:33`);
  замечание (2) ревью. Время wake-а — замечание (b) брифа.
- Без него: ручная Session, простоявшая дольше cache во время ожидания Limits любого Run-а, шла бы причиной
  «ожидание Limits» вместо «простой».
- Требование: [Готово, когда](../issues/07-service-и-каналы-учёта.md#готово-когда)
- Риски и пробелы test-ов: `W` берёт фактическое время вызова, а срезы — время wake-а; на границе окна разница —
  минуты.

## 6. Оценка Run-а и «Not counted»

Code: `src/main/usage/service.ts:347-363` · key lines: 352, 353, 363

```ts
    const share = shareOf(estimate, ledger.total.weight)
    const actual = run?.journal.actual ?? null
    // The estimate is of the Run's Claude responses on this Machine: a Run of another Vendor has none to weigh. «Not
    // counted» compares it with an `actual` that counted all the Run's Waves; a Run in progress has no `actual` yet.
    const claudeRun = run !== null && (run.journal.vendor ?? UNNAMED_VENDOR) === UNNAMED_VENDOR
    const runEstimate = claudeRun ? share : null
    const whole = actual !== null && actual.counted >= actual.waves
    return {
      projectId,
      scope,
      now: iso(now),
      period: bounds,
      ledger,
      cacheLosses: lossSummary(losses),
      calibration: calibrationOf(estimate, unreadable),
      share,
      run: run === null ? null : { actual, estimate: runEstimate, notCounted: whole && runEstimate !== null ? actual.share - runEstimate.share : null },
```

- Что делает: Run Claude всегда получает оценку `k × вес`, пока оценка есть; «Not counted» = `actual` минус оценка —
  только когда `actual` есть и посчитал все Wave-ы. У Run-а Codex оба поля — null, `actual` остаётся.
- Почему здесь: замечание (3) ревью раунда 1: у Codex веса нет, и «Not counted» был бы всей долей Run-а; при
  `counted < waves` часть Run-а сравнивалась бы с целым. Ревью раунда 2: оценка нужна и Run-у в работе, без
  `run-stopped` (`src/shared/ipc/ledger.ts:106`).
- Без него: Run Codex показывал бы «Not counted» = вся его доля, частичный Run — ложный разрыв, а Run в работе —
  не имел бы оценки.
- Требование: [Готово, когда](../issues/07-service-и-каналы-учёта.md#готово-когда)
- Риски и пробелы test-ов: not recorded.

## 7. Фильтр Ticket-а в срезах

Code: `src/shared/usage/ledger.ts:443-447` · key lines: 446

```ts
  for (const response of input.responses) {
    if (!inPeriod(response.ts)) continue
    const place = placeOfResponse(response)
    if (ticketOnly !== undefined && place.ticket !== ticketOnly) continue
    const epic = place.epic === null ? NO_EPIC : plain(place.epic)
```

- Что делает: в срезах Ticket-а остаются только ответы, размещённые на нём; вызовы Assistant-а и чужие папки
  пропускаются (строки 463 и 472 того же файла).
- Почему здесь: правило размещения живёт в `src/shared/usage/ledger.ts`; бриф называет этот файл (замечание (b)).
- Без него: Ticket-у достались бы чужие ответы периода.
- Требование: [Что строить](../issues/07-service-и-каналы-учёта.md#что-строить)
- Риски и пробелы test-ов: not recorded.

## 8. Живые ответы Codex с папкой Session-а

Code: `src/main/vendors/codex/session.ts:1046-1053` · key lines: 1046, 1052

```ts
  const [{ app }, { appLimits }, { appLiveUsage }] = await Promise.all([import('electron'), import('../../agent/limits'), import('../../usage/live')])
  return {
    runtime: { packaged: app.isPackaged, resourcesPath: process.resourcesPath, platform: process.platform, arch: process.arch },
    appPath: app.getAppPath(),
    clientVersion: app.getVersion(),
    limits: (windows) => appLimits().setWindows(CODEX_VENDOR, windows),
    usage: (record, cwd) => appLiveUsage.note(record, cwd),
    mcp: appCodexMcp,
```

- Что делает: каждый ответ Session-а Codex уходит в `appLiveUsage` вместе с папкой, где Session начата; service берёт
  ответы Session-ов в корне Project-а или под ним и сливает записи с одним id (`mergeById`).
- Почему здесь: замечание (a) брифа — `session.ts` не передавал `onUsage`. История Codex — суммы без времени, поэтому
  живые записи — единственный источник ответов Codex.
- Без него: Codex в учёте не появился бы вовсе.
- Требование: [Что строить](../issues/07-service-и-каналы-учёта.md#что-строить)
- Риски и пробелы test-ов: записи живут в памяти 8 дней; ход, прошедший при закрытом worfy, в срезы не попадает.

## 9. Что сознательно не меняли

- `src/preload/index.ts` и `src/main/ipc/index.ts`: handler-ы находятся сами (`import.meta.glob`), bridge preload
  общий.
- Событие `mcp` (смена tools) service не читает.
- `limits.json` и `usage.json` читаются без `LimitsTracker` и `AssistantUsageLedger`: те откладывают файл, который не
  разбирается, а учёт ничего не пишет.

## 10. Как проверено

- `pnpm test test/contract/usage-service.test.ts` без `service.ts` — красный (import); с ним — 25 из 25, exit 0, и в
  часовых поясах UTC, UTC−8, UTC−12, UTC+14. 8 test-ов раунда 2 красные на service раунда 1; 2 test-а раунда 3
  (Run без `run-stopped`, частичный Run) красные на service раунда 2. Мутанты «без Wave-родителей», «без фактов
  Run-а», «без Subagent-ов с ручным Binding-ом» и «хранение 7 дней» убиты.
- Unit и contract test-ы затронутых модулей (39 файлов) — exit 0; `pnpm lint`, `pnpm typecheck` — exit 0.
- gate fast — exit 0, `[gate] green`.

## Проверить себя

1. Почему транскрипт в папке Session-а Assistant-а не должен попасть в `W`?
   - Ответ: те же вызовы уже есть в `usage.json` с их `costUsd`, и `W` посчитал бы их дважды.
   - Строки: `src/main/usage/service.ts:305`, `src/main/usage/service.ts:315`
2. Почему ручная Session во время ожидания Limits Run-а получает причину «простой», а не «ожидание Limits»?
   - Ответ: строки журнала идут только беседам Session-ов, в которые шли Wave-ы этого Run-а.
   - Строки: `src/main/usage/service.ts:340`
3. Почему у Run-а Codex нет «Not counted»?
   - Ответ: у ответов Codex нет веса, оценка была бы 0, и «Not counted» стал бы всей долей Run-а.
   - Строки: `src/main/usage/service.ts:352`, `src/main/usage/service.ts:363`

## 11. Что нашёл review и что осталось

> VERIFIED
> Consider: none.
> Noted: resolving Bindings reads every transcript of the period's Sessions in full (`src/main/usage/service.ts:118`), roughly doubling the first open of a month (low, from round 2); `listRuns` re-parses every Journal on each read (outside the diff).
> Dismissed: none.
> Checked: the round-2 med is fixed — `service.ts:351-363`: a Claude Run has its estimate with or without `run-stopped` (`test/contract/usage-service.test.ts:547`) and with `counted < waves` (`:559`); the estimate is null only for a non-Claude Run; «Not counted» only with `actual`, `counted >= waves` and an estimate; `src/shared/ipc/ledger.ts:106-112` agrees. Nine mutants (no Wave parents, no Run facts, no hand-bound Subagents, 7- and 9-day keep, estimate for Codex, estimate requiring actual, `whole` ignoring counted, «Not counted» without `whole`) all fail the contract test. 25 tests exit 0, typecheck, eslint and evidence-check exit 0.
> Review depth: medium — narrow round 3
> Review tokens: 55517

Code: `src/main/usage/service.ts:118-118` · key lines: 118

```ts
    const manual = sources.stored(project.id)
```

Code: `test/contract/usage-service.test.ts:547-547` · key lines: 547

```ts
  it('is there for a Claude Run with no run-stopped line, with no «Not counted»', async () => {
```

Code: `src/shared/ipc/ledger.ts:106-112` · key lines: 106

```ts
  /** The ledger's estimate of the Run's share: `k` times the weight of its responses; null without an estimate. */
  estimate: ledgerShareSchema,
  /**
   * «Not counted»: `actual` less the estimate — work outside this Machine's transcripts. Negative when the estimate
   * is higher. Null without either.
   */
  notCounted: z.number().nullable(),
```
