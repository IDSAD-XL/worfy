# Code story — worfy-ticket-path 03: Reader жизни Ticket-а: источники Flight Recorder и история `Status:`, кэш в памяти, опрос Ticket-ов в работе раз в 5 минут, бюджет вызовов

Kind: pr · Epic: worfy-ticket-path · Ticket: 03 · PR: - · Language: ru

## 1. Что было не так

Модель пути (Ticket 01) строит путь из событий Ticket-а, но события одного Ticket-а вне run-а никто не читал: Flight
Recorder читает GitHub, marks file и reflog только для Ticket-ов своего run-а, а историю строки `Status:` читает Work
track — по всем Ticket-ам сразу и без отметок, push-ей и PR. Квота GitHub общая на всю работу worfy, поэтому чтение
нужно ограничить: Ticket-ы в работе — раз в 5 минут, остальные — по запросу. Путь нужен окну этой машины и Linked
machine одинаково.

- Требование: [Что происходит](../issues/03-reader-жизни-ticket-а.md#что-происходит)

## 2. История `Status:` там, где лежат Ticket-ы

Code: `src/main/flight-recorder/ticket-path-reader.ts:333-352` · key lines: 335, 336, 340, 342, 348, 349

```ts
  private async statusEvents(root: string, ref: TicketRef, ticket: string, problems: string[]): Promise<StageEventFact[]> {
    const events: StageEventFact[] = []
    const ticketsRoot = this.options.ticketsRoot === undefined ? join(root, '.scratch') : await this.options.ticketsRoot(root)
    const where = await this.git(ticketsRoot, ['rev-parse', '--show-toplevel', '--show-prefix'])
    if (where.code === 0) {
      const [top = '', prefix = ''] = where.stdout.split('\n').map((line) => line.replace(/\r$/u, ''))
      // Its own file only, `NN-<slug>.md` or `NN.md`.
      const files = [`${prefix}${ref.epic}/issues/${pad(ref.num)}-*.md`, `${prefix}${ref.epic}/issues/${pad(ref.num)}.md`]
      try {
        for (const change of await readTicketStatusChanges({ repo: top, since: HISTORY_SINCE, prefix, pathspec: files, lines: this.lines })) {
          if (change.epic === ref.epic && Number(change.ticket) === ref.num) events.push({ ticket, at: change.at, source: 'git', event: 'status', state: change.to })
        }
      } catch (error) {
        problems.push(`the history of its Status line was not read: ${messageOf(error)}`)
      }
    } else problems.push(NO_HISTORY)
    const current = modelStatus(ticket, ref, events.at(-1))
    if (current !== null) events.push(current)
    return events
  }
```

- Что делает: находит корень Ticket-ов Project-а (в Silent mode — Workflow folder вне репозитория кода, иначе
  `.scratch` или `tickets.root`), спрашивает git, в каком репозитории он лежит и с каким префиксом, и читает 2
  `git log` только файла этого Ticket-а. Если корень не в git-репозитории, в `problems` идёт `NO_HISTORY`, а событием
  становится текущая строка `Status:` workflow model. Ту же строку reader добавляет, когда git её ещё не знает (claim
  не закоммичен).
- Почему здесь: review round 1 нашёл, что в Silent mode reader читал историю в репозитории кода, где файла Ticket-а нет,
  и путь был пустым без объяснения.
- Без него: путь Ticket-а Silent mode-а и Project-а с `tickets.root` не видел бы ни одного `Status:`.
- Требование: [Что строить, пункт 1](../issues/03-reader-жизни-ticket-а.md#что-строить)
- Риски и пробелы test-ов: два test-а идут на настоящем git во временных папках — Workflow folder как свой репозиторий
  и файл Ticket-а вне любого репозитория. Строка `Status:` только с датой ставится на начало дня — время в пути тогда
  приблизительное.

## 3. GitHub по ветке: 2 вызова `gh` на Ticket

Code: `src/main/flight-recorder/github.ts:123-131` · key lines: 124, 126, 129

```ts
      for (const branch of branches) {
        const own = prsOf(await gh(['pr', 'list', '--state', 'all', '--head', branch, '--limit', String(PRS_PER_BRANCH), '--json', PR_FIELDS]))
        if (own.length === 0) continue
        const ciRuns = runsOf(await gh(['run', 'list', '--branch', branch, '--limit', String(RUNS_PER_BRANCH), '--json', RUN_FIELDS]))
        for (const pr of own) {
          const merge = pr.mergeCommit?.oid
          const mergeRuns = this.options.mergeRuns !== false && typeof merge === 'string' && SHA.test(merge) ? runsOf(await gh(['run', 'list', '--commit', merge, '--limit', String(RUNS_PER_COMMIT), '--json', RUN_FIELDS])) : []
          prs.push({ ...pr, ciRuns, mergeRuns })
        }
```

- Что делает: reader создаёт `GithubReader` с `mergeRuns: false`, и запуски merge commit-а не читаются. Ticket стоит
  `pr list` и `run list --branch` — 2 вызова при любом числе PR-ов ветки. Flight Recorder по-прежнему читает и их
  (по умолчанию `true`).
- Почему здесь: review round 1 показал, что Ticket, открытый заново после Done, с двумя merged PR стоил 4 вызова, и
  бюджет «2 на Ticket» не держался. Запуски merge commit-а в `from-github.ts` дают только факты работы CI на шкале и
  не меняют Stage, поэтому пути они не нужны.
- Без него: Epic с Ticket-ами, открытыми заново, выходил бы за 30 вызовов за опрос.
- Требование: [Что строить, пункт 3](../issues/03-reader-жизни-ticket-а.md#что-строить)
- Риски и пробелы test-ов: GitHub отвечают stand-in-ы; настоящий `gh` здесь не запускается. Test с двумя merged PR на
  одной ветке считает вызовы.

## 4. История `Status:` одного файла через git main-а

Code: `src/main/work-track/ticket-status.ts:289-297` · key lines: 290, 291, 292

```ts
function runGit(options: ReadTicketStatusOptions, args: string[], onLine: (line: string) => void, anyExit = false): Promise<number> {
  const { lines } = options
  if (lines !== undefined) {
    return lines(options.repo, args, onLine).then(({ code, stderr }) => {
      if (code === null) throw new Error('git could not start')
      if (anyExit || code === 0) return code
      throw new Error(`git ${args.includes('log') ? 'log' : args[0]} exited with ${code}: ${stderr.trim()}`)
    })
  }
```

- Что делает: если вызывающий дал свой запуск git (`lines`), reader Work track-а идёт через него, с теми же правилами
  кода выхода. Вместе с `pathspec` и `prefix` это даёт историю одного файла в любом репозитории через `GitRunner`
  reader-а, а его в test-ах и в бюджете main thread заменяет stand-in.
- Почему здесь: `ticket-status.ts` назван в «Где в коде» как источник истории `Status:`; stand-in git вместо настоящего
  — так устроен бюджет main thread («git, ps, epic-status and gh are stand-ins wherever a service takes one»,
  заголовок `main-thread-budget.test.ts`).
- Без него: reader запускал бы git сам, его нельзя было бы подменить, и проверить число `git log` на Ticket было бы
  нечем.
- Требование: [Готово, когда](../issues/03-reader-жизни-ticket-а.md#готово-когда)
- Риски и пробелы test-ов: без новых параметров Work track читает как раньше — это держат прежние test-ы
  `test/contract/work-track-ticket-status.test.ts`. Строки с `\r` от git на Windows reader обрезает сам; это проверяет
  отдельный test.

## 5. «Читается», а не пустой путь

Code: `src/main/flight-recorder/ticket-path-reader.ts:162-169` · key lines: 164, 165, 166, 167

```ts
  get(projectId: string, ref: TicketRef): TicketPathState {
    const entry = this.entries.get(this.key(projectId, ref))
    if (entry?.state?.state === 'read') return entry.state
    if (entry?.running) return READING
    if (entry?.state && !this.stale(entry.state)) return entry.state
    void this.read(projectId, ref)
    return READING
  }
```

- Что делает: отдаёт прочитанный путь из памяти; если его ещё нет — запускает чтение и отдаёт `{ state: 'reading' }`.
  Пока Ticket в работе пересчитывается, отдаётся прежний путь, а не «читается».
- Почему здесь: пункт 4 «Что строить» требует состояние «читается» вместо пустого пути; кэш в памяти — пункт 2.
- Без него: popover закрытого Ticket-а показал бы пустой путь, а каждый запрос шёл бы в `gh`.
- Требование: [Что строить, пункты 2 и 4](../issues/03-reader-жизни-ticket-а.md#что-строить)
- Риски и пробелы test-ов: память не ограничена — путь маленький, а держится он, пока worfy открыт, как решил
  владелец; на 1 349 Ticket-ах это не мерилось. Повтор после `failed` через 5 минут test-ом не покрыт.

## 6. Опрос Ticket-ов в работе и один бюджет `gh` на все Project-ы

Code: `src/main/flight-recorder/ticket-path-reader.ts:220-239` · key lines: 222, 223, 226, 227, 238

```ts
  private async tick(): Promise<void> {
    // The timer and the clock are not one clock: a step may come a moment before the interval is over, and waits for it.
    const early = this.intervalAt === null ? 0 : this.intervalAt + POLL_INTERVAL_MS - this.now()
    if (this.intervalAt !== null && early > 0 && early <= TIMER_EARLY_MS) {
      const due = this.intervalAt + POLL_INTERVAL_MS
      await sleep(early)
      this.begin(due)
    } else this.budget()
    return this.poll([...this.watches.keys()])
  }

  /**
   * Begins a new interval of 30 gh calls once POLL_INTERVAL_MS have passed since the last began — never sooner, whether
   * the timer starts again or another Project is watched. Intervals begin 5 minutes apart at least, so the polls spend
   * at most 30 in an interval and 360 in the hour from any interval's start.
   */
  private budget(): void {
    const now = this.now()
    if (this.intervalAt === null || now - this.intervalAt >= POLL_INTERVAL_MS) this.begin(now)
  }
```

- Что делает: бюджет опроса — 30 вызовов `gh` на интервал, один на все открытые Project-ы. Reader помнит, когда начался
  интервал (`intervalAt`), и начинает новый только через 5 минут после него: на шаге таймера или при `watch`, который
  запускает опрос. Шаг таймера, пришедший чуть раньше срока (до 1 с), ждёт конца интервала. Опрос собирает Ticket-ы
  `work` и `blocked` всех Project-ов, сортирует их по времени прошлого чтения и читает по одному, снимая 2 с остатка,
  пока он не кончится. Ticket, вышедший из работы, забывается — если его чтение ещё идёт, то когда оно кончится.
- Почему здесь: решение владельца 2026-12-04, вопрос 1 спецификации: «до 30 вызовов `gh` за пересчёт, около 360 в
  час». Review round 1 нашёл, что бюджет был на опрос одного Project-а, а квота GitHub одна на аккаунт. Review round 2
  нашёл, что перезапуск таймера давал новые 30: закрыть один Project и через минуту открыть другой — 48 вызовов за 5
  минут.
- Без него: окно, переключающее два Project-а раз в минуту, тратило бы около 480 вызовов в час вместо 360.
- Требование: [Что строить, пункт 3](../issues/03-reader-жизни-ticket-а.md#что-строить)
- Риски и пробелы test-ов: чтения по запросу (popover) в бюджет опроса не входят. Граница 360 — на 60 минут от начала
  интервала; в произвольных 60 минутах может оказаться хвост ещё одного интервала (до 390). Таймер в test-ах подменён;
  настоящий `setInterval` не проверялся.

## 7. Канал `ticketPath` для окна и Linked machine

Code: `src/main/ipc/ticket-path.ts:48-60` · key lines: 51, 53, 55, 58

```ts
    defineHandler(ticketPathOpen, async ({ projectId }, { event }) => {
      const client = clientOf(event)
      if (client === undefined) throw new Error('ticketPath.open: the call came from no client')
      if (!holders.hold(client)) throw new Error('ticketPath.open: the client is gone')
      const reader = await service()
      await listen(reader)
      // The client may be gone while the reader was made.
      if (client.isDestroyed()) throw new Error('ticketPath.open: the client is gone')
      const held = opened.get(client.id) ?? { client, projects: new Map<string, () => void>() }
      opened.set(client.id, held)
      if (!held.projects.has(projectId)) held.projects.set(projectId, reader.watch(projectId))
      return { watching: true }
    }),
```

- Что делает: `ticketPath.open` ставит `watch` Project-а один раз на клиента; `ticketPath.changed` несёт каждый
  прочитанный путь клиентам, открывшим его Project; `ticketPath.get` отдаёт путь Ticket-а по Epic-у и номеру. Клиент
  держится через `ClientHolders`: закрыт он или выключен доступ Linked machine — его `watch` снимаются. Все каналы —
  `project` и `read`, так что Linked machine вызывает их так же, как окно этой машины. Reader один на приложение
  (`sharedTicketPathReader`).
- Почему здесь: решение Orchestrator-а в review round 1 — подключить reader в этом PR, по образцу канала Flight
  Recorder-а в `src/main/ipc/runs.ts`. Preload не меняется: каналы находятся сами (ADR-0006).
- Без него: пункт 7 «Что строить» (Linked machine получает путь так же) не был бы выполнен, а опрос никто бы не
  запускал.
- Требование: [Что строить, пункт 7](../issues/03-reader-жизни-ticket-а.md#что-строить)
- Риски и пробелы test-ов: contract test идёт через `createLinkIpc` и `registerIpc` со stand-in reader-ом; настоящее
  окно Electron не запускалось. Renderer каналы пока не вызывает — это Ticket-ы 04 и 05.

## 8. Что сознательно не меняли

- `all-at-once` бюджета main thread не тронут: сценарий `ticket-path` идёт отдельно, пока не смержен PR #2625.
- Preload не менялся: каналы находятся по `src/shared/ipc/*` сами.
- Flight Recorder читает запуски merge commit-а как раньше: `mergeRuns` по умолчанию `true`.

## 9. Как проверено

- До кода review round 1: test-ы reader-а, канала и `link-access` — exit 1 (11 упали, модуля канала нет).
- После: `node scripts/vitest-electron.mjs` на 24 файлах unit и contract test-ов модулей `src/main/flight-recorder`,
  `src/main/work-track`, `src/main/ipc` (канал, runs, ipc, link) — exit 0, 404 прошли, 16 пропущены.
- `WORFY_PERF_BUDGET=full node scripts/vitest-electron.mjs test/contract/main-thread-budget.test.ts -t "ticket-path|wrote nothing"` —
  exit 0: p99 5.8 ms, самый длинный блок 13.5 ms (после review round 2).
- `pnpm typecheck`, `pnpm lint` — exit 0.
- Мутанты review round 1: 9 из 9 красные — `mergeRuns` не проверяется, бюджет сбрасывается на каждый Project, `tick` не
  даёт новый бюджет, строка `Status:` workflow model не добавляется, `prefix` не передаётся, Ticket забывается до конца
  чтения, ушедший клиент не снимает `watch`, `changed` идёт всем клиентам, второй `open` ставит второй `watch`.
- Review round 2: новые test-ы бюджета до исправления — exit 1 (48 вызовов за 5 минут вместо 30; 480 за час вместо 360).
  После — exit 0 у test-ов reader-а, канала, `link-access`, GitHub и сервиса Flight Recorder-а, Work track-а и модели
  пути (7 файлов, 122 прошли). Мутанты 4 из 4 красные: новый бюджет при каждом старте таймера, интервал в 1 минуту,
  ранний шаг таймера не ждёт, каждый шаг таймера даёт новый бюджет.

## Проверить себя

1. Откуда reader берёт историю `Status:` в Silent mode, если Workflow folder не git-репозиторий?
   - Ответ: ниоткуда: `git rev-parse` в этой папке не проходит, в `problems` идёт `NO_HISTORY`, а событием становится
     текущая строка `Status:` workflow model.
   - Строки: `src/main/flight-recorder/ticket-path-reader.ts:336-349`
2. Почему закрыть Project с 12 Ticket-ами в работе и через минуту открыть другой стоит не больше 30 вызовов `gh` за
   эти 5 минут?
   - Ответ: остаток `left` один на reader, а новые 30 появляются только через 5 минут после начала прошлого интервала
     (`intervalAt`), не при старте таймера и не при `watch`; второй Project берёт то, что осталось.
   - Строки: `src/main/flight-recorder/ticket-path-reader.ts:222-238`
3. Почему Ticket с двумя merged PR стоит 2 вызова `gh`, а не 4?
   - Ответ: reader создаёт `GithubReader` с `mergeRuns: false`, и запуски merge commit-ов не читаются.
   - Строки: `src/main/flight-recorder/github.ts:129`

## 10. Что нашёл review и что осталось

> VERIFIED
>
> Narrow re-check of worfy-ticket-path 03 (the reader of a Ticket's life) after land 651 went red on Windows only: test/contract/ticket-path-reader.test.ts:196 expected '/projects/alpha' and got '\projects\alpha'. The cause is the test's fake git: it printed `dirname(cwd)` with the platform separator for `rev-parse --show-toplevel`, while real git prints forward slashes on every system. The fix is one test line (the fake now prints forward slashes); no product code changed. Delta 3aa36952b..27bca49ba, one file, 2 lines, under the size that needs a reviewer agent.
>
> - Ran: node scripts/vitest-electron.mjs test/contract/ticket-path-reader.test.ts — exit 0, 24 passed (macOS). Windows is checked by the CI windows job of this land.
> - Round 3 VERIFIED (2627-r3.md) stands for the rest of the branch.
>
> Review depth: medium — ticket «Кто:» line
> Review tokens: not measured

Code: `test/contract/ticket-path-reader.test.ts:196-196` · key lines: 196

```ts
    for (const call of w.git.filter((item) => item.args.includes('log'))) {
```
