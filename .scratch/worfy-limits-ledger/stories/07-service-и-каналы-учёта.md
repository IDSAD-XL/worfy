# Code story — worfy-limits-ledger 07: Service и каналы учёта

Kind: pr · Epic: worfy-limits-ledger · Ticket: 07 · PR: - · Language: ru

## 1. Что было не так

Модули Wave 2 считали по входу, но в приложении их никто не собирал: записи ответов readers и Codex, срезы, потери
cache и калибровка лежали отдельно, канала для renderer-а не было. Экраны Wave 4 (Run history, Work track, chip-ы)
не могли получить ни срезы, ни `k`.

- Требование: [Что происходит](../issues/07-service-и-каналы-учёта.md#что-происходит)

## 2. Ответы scope-а и факты, по которым они размещаются

Code: `src/main/usage/service.ts:198-219` · key lines: 202, 204, 208, 211, 216

```ts
    if (scope.kind === 'run') {
      const summary = summaries.find((item) => item.run === scope.run)
      run = summary === undefined ? null : await this.runOf(projectId, root, summary, summaries[0]?.run, now)
      if (run === null) throw new Error(`The Project has no Run ${scope.run}`)
      bounds = { start: run.start, end: run.end + 1 }
      const sessions = new Set(run.journal.waves.flatMap((wave) => (wave.session === undefined ? [] : [wave.session])))
      responses = [...run.usage, ...live.filter((record) => sessions.has(record.session) && record.ts >= bounds.start && record.ts < bounds.end)]
      runs = [run]
    } else {
      bounds = periodBounds(scope.period)
      const read = await this.projectTranscripts(root, scope.period, canvas, now, true)
      const inBounds = (record: UsageRecord): boolean => record.ts >= bounds.start && record.ts < bounds.end
      responses = [...read.usage, ...live.filter(inBounds)]
      if (scope.kind === 'session') responses = responses.filter((record) => record.session === scope.session)
      workTrack = read.facts
      runs = []
      for (const summary of summaries) {
        if (Date.parse(summary.startedAt) >= bounds.end) continue
        const each = await this.runOf(projectId, root, summary, summaries[0]?.run, now)
        if (each !== null && each.end >= bounds.start) runs.push(each)
      }
    }
```

- Что делает: для Run-а берёт ответы его транскриптов, период — от старта до остановки; для периода, Ticket-а и
  Session — ответы и факты Work track Project-а за период плюс живые ответы Codex и все Run-ы, которые период
  задевает. Session оставляет свои ответы.
- Почему здесь: Ticket называет `src/main/usage/service.ts` и требует срезы «для периода, Run-а, Ticket-а или
  Session»; порядок размещения (Run, потом Work track) задан в `src/shared/usage/ledger.ts`.
- Без него: канал не знал бы, какие ответы относятся к scope-у, и Run не получил бы своих фактов для ролей и
  раундов.
- Требование: [Что строить](../issues/07-service-и-каналы-учёта.md#что-строить)
- Риски и пробелы test-ов: факты Work track идут без Wave-родителей (`withWaveParents` закрыт внутри
  `WorkTrackService`); ответ Wave-а, который не разместил Run, уходит в «No Ticket». Test на такой ответ нет.

## 3. Калибровка: `W` всех ответов этой Machine

Code: `src/main/usage/service.ts:223-242` · key lines: 224, 226, 230, 231, 240

```ts
    let unreadable = 0
    const otherSince = scope.kind === 'period' ? Math.min(since ?? Infinity, bounds.start) : since
    const [windowRead, others] = await Promise.all([
      since === null ? Promise.resolve(null) : this.projectTranscripts(root, { kind: 'month', start: iso(since) }, canvas, now, false),
      otherSince === null
        ? Promise.resolve([])
        : readOtherProjectsUsage(
            { root, since: iso(otherSince), exclude: this.options.exclude ?? [] },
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
  и отдаёт их с вызовами Assistant-а в `estimateShare`. Для периода чужие папки читаются с более раннего из начала
  окна и начала периода — они же дают строку «Other Projects on this Machine».
- Почему здесь: spec, «Калибровка по текущему 7-дневному окну»: делитель `W` — все ответы этой Machine от начала окна
  до `receivedAt` и вызовы `usage.json`. Исключение папок Assistant-а и счёт нечитаемых — замечания (c) и (d) ревью
  Ticket-ов 02–06 из брифа.
- Без него: `k` считался бы только по этому Project-у и был бы завышен; транскрипт Session-а Assistant-а посчитался
  бы дважды (он уже в `usage.json`); пропущенные файлы молча занижали бы `W`.
- Требование: [Что строить](../issues/07-service-и-каналы-учёта.md#что-строить)
- Риски и пробелы test-ов: Session-ы Assistant-а идут с `persistSession: false`, так что исключение — страховка;
  test кладёт туда транскрипт сам. Нечитаемый файл в test-е — папка с именем `.jsonl`, а не файл без прав.

## 4. Вызов wake-а — во времени wake-а; срезы и потери Ticket-а

Code: `src/main/usage/service.ts:245-268` · key lines: 246, 255, 258, 259, 266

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
    const marks = (scope.kind === 'run' ? [run!] : runs).flatMap((each) => each.marks)
    let losses = lossesOf(responses, marks).filter((loss) => loss.record.ts >= bounds.start && loss.record.ts < bounds.end)
    if (scope.kind === 'ticket') {
      const place = ledgerPlacer(facts)
      losses = losses.filter((loss) => place(forLedger(loss.record)).ticket === scope.ticket)
    }
```

- Что делает: вызов Assistant-а по wake-у кладёт во время wake-а (`countedAt`), как экран Assistant-а; отказ Limits не
  идёт в срезы, но остаётся для потерь cache; Ticket получает фильтр `ticket`, его потери cache — по тому же
  размещению `ledgerPlacer`.
- Почему здесь: замечание (b) брифа — `budget.ts` считал вызов wake-а по времени wake-а, `ledger.ts` — по `call.at`.
  Почему отказ Limits не считается ответом, не записано; в этом PR — потому что это не вызов модели.
- Без него: вызов wake-а в 23:59 → 00:05 попадал бы в разные дни на двух экранах.
- Требование: [Готово, когда](../issues/07-service-и-каналы-учёта.md#готово-когда)
- Риски и пробелы test-ов: `W` берёт фактическое время вызова, а срезы — время wake-а; на границе окна разница —
  минуты.

## 5. Фильтр Ticket-а в срезах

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

## 6. Живые ответы Codex с папкой Session-а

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
  ответы Session-ов в корне Project-а или под ним.
- Почему здесь: замечание (a) брифа — `session.ts` не передавал `onUsage`. История Codex — суммы без времени, поэтому
  живые записи — единственный источник ответов Codex.
- Без него: Codex в учёте не появился бы вовсе.
- Требование: [Что строить](../issues/07-service-и-каналы-учёта.md#что-строить)
- Риски и пробелы test-ов: записи живут в памяти неделю и день; ход, прошедший при закрытом worfy, в срезы не
  попадает.

## 7. Что сознательно не меняли

- `src/preload/index.ts` и `src/main/ipc/index.ts`: handler-ы находятся сами (`import.meta.glob`), bridge preload
  общий.
- Binding-и Canvas приложение не передаёт; событие `mcp` (смена tools) service не читает.
- `limits.json` и `usage.json` читаются без `LimitsTracker` и `AssistantUsageLedger`: те откладывают файл, который не
  разбирается, а учёт ничего не пишет.

## 8. Как проверено

- `pnpm test test/contract/usage-service.test.ts` без `service.ts` — красный (import); с ним — 11 из 11, exit 0, и в
  часовых поясах UTC, UTC−8, UTC−12, UTC+14.
- Unit и contract test-ы затронутых модулей (29 файлов) — exit 0; `pnpm lint`, `pnpm typecheck` — exit 0.
- gate fast — exit 0, `[gate] green`.

## Проверить себя

1. Почему транскрипт в папке Session-а Assistant-а не должен попасть в `W`?
   - Ответ: те же вызовы уже есть в `usage.json` с их `costUsd`, и `W` посчитал бы их дважды.
   - Строки: `src/main/usage/service.ts:230`, `src/main/usage/service.ts:240`
2. Почему чужие папки для периода читаются не с начала окна?
   - Ответ: они дают и строку «Other Projects on this Machine» периода, а период может начаться раньше окна.
   - Строки: `src/main/usage/service.ts:224`, `src/main/usage/service.ts:258`
3. В какой день попадёт вызов wake-а, начатого в 23:59 и закончившегося в 00:05?
   - Ответ: в день wake-а: срезы берут время wake-а через `countedAt`.
   - Строки: `src/main/usage/service.ts:246`
