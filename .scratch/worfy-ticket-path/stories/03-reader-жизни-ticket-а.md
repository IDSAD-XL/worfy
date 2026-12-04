# Code story — worfy-ticket-path 03: Reader жизни Ticket-а: источники Flight Recorder и история `Status:`, кэш в памяти, опрос Ticket-ов в работе раз в 5 минут, бюджет вызовов

Kind: pr · Epic: worfy-ticket-path · Ticket: 03 · PR: - · Language: ru

## 1. Что было не так

Модель пути (Ticket 01) строит путь из событий Ticket-а, но события одного Ticket-а вне run-а никто не читал: Flight
Recorder читает GitHub, marks file и reflog только для Ticket-ов своего run-а, а историю строки `Status:` читает Work
track — по всем Ticket-ам сразу и без отметок, push-ей и PR. Квота GitHub общая на всю работу worfy, поэтому чтение
нужно ограничить: Ticket-ы в работе — раз в 5 минут, остальные — по запросу.

- Требование: [Что происходит](../issues/03-reader-жизни-ticket-а.md#что-происходит)

## 2. Источники одного Ticket-а: история `Status:` и GitHub по ветке

Code: `src/main/flight-recorder/ticket-path-reader.ts:248-271` · key lines: 250, 251, 262, 267, 268

```ts
      // The history of the Ticket file's Status line: its own file only, `NN-<slug>.md` or `NN.md`.
      try {
        const files = [`.scratch/${ref.epic}/issues/${pad(ref.num)}-*.md`, `.scratch/${ref.epic}/issues/${pad(ref.num)}.md`]
        for (const change of await readTicketStatusChanges({ repo: root, since: HISTORY_SINCE, pathspec: files, lines: this.lines })) {
          if (change.epic === ref.epic && Number(change.ticket) === ref.num) events.push({ ticket, at: change.at, source: 'git', event: 'status', state: change.to })
        }
      } catch (error) {
        problems.push(`the history of its Status line was not read: ${messageOf(error)}`)
      }

      // GitHub, for a Project whose Tickets end with a PR; null — gh did not answer, so no Ticket is known to have no PR.
      const branch = branchOfTicket(ref)
      let withPr: boolean | null = false
      if (profile.mode !== 'silent' && profile.finish !== 'local-green') {
        const read = await this.github.read(root, [branch])
        if (read.answer === null) {
          problems.push(`GitHub did not answer: ${read.error}`)
          withPr = null
        } else {
          const facts = githubFacts(read.answer, { tickets: [{ ticket, branch }], window: { start: HISTORY_SINCE, end: null }, account: profile.account, crossMachineGate: profile.crossMachineGate })
          events.push(...facts.ticketEvents)
          withPr = read.answer.prs.some((pr) => pr.headRefName === branch)
        }
      }
```

- Что делает: читает историю `Status:` только файла этого Ticket-а (2 `git log` в `readTicketStatusChanges`) и GitHub
  по его ветке через `GithubReader` Flight Recorder-а (PR-ы, запуски ветки, запуски merge commit-а — до 3 вызовов
  `gh`). Окно GitHub открыто с `HISTORY_SINCE` до «сейчас», поэтому в путь входит вся жизнь Ticket-а. Не ответил
  источник — путь строится из остальных, причина идёт в `problems`.
- Почему здесь: Ticket называет источники и файлы `github.ts`, `ticket-status.ts`, `local-verdicts.ts`, `marks.ts` в
  «Где в коде»; правило «GitHub только у Project-а, чьи Ticket-ы кончаются PR-ом» повторяет сервис Flight Recorder-а
  (`service.ts`).
- Без него: путь видел бы только движение вперёд из Work track, без отметок, push-ей и возвратов.
- Требование: [Что строить, пункт 1](../issues/03-reader-жизни-ticket-а.md#что-строить)
- Риски и пробелы test-ов: GitHub отвечают stand-in-ы; настоящий `gh` здесь не запускается. Ticket без PR тратит
  больше локальных вызовов git (reflog), чем «2 `git log`», — это записано в «Итог».

## 3. История `Status:` одного файла через git main-а

Code: `src/main/work-track/ticket-status.ts:282-290` · key lines: 283, 285, 286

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
  кода выхода. Вместе с `pathspec` это даёт историю одного файла через `GitRunner` reader-а, а его в test-ах и в
  бюджете main thread заменяет stand-in.
- Почему здесь: `ticket-status.ts` назван в «Где в коде» как источник истории `Status:`; почему stand-in git, а не
  настоящий, — так устроен бюджет main thread («git, ps, epic-status and gh are stand-ins wherever a service takes
  one», заголовок `main-thread-budget.test.ts`).
- Без него: reader запускал бы git сам, его нельзя было бы подменить, и проверить число `git log` на Ticket было бы
  нечем.
- Требование: [Готово, когда](../issues/03-reader-жизни-ticket-а.md#готово-когда)
- Риски и пробелы test-ов: без `lines` и `pathspec` Work track читает как раньше — это держат прежние test-ы
  `test/contract/work-track-ticket-status.test.ts`. Строки с `\r` от git на Windows reader обрезает сам; это проверяет
  отдельный test.

## 4. «Читается», а не пустой путь

Code: `src/main/flight-recorder/ticket-path-reader.ts:127-134` · key lines: 129, 130, 132, 133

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
  владелец; на 1 349 Ticket-ах это не мерилось.

## 5. Опрос Ticket-ов в работе и бюджет `gh`

Code: `src/main/flight-recorder/ticket-path-reader.ts:183-200` · key lines: 183, 187, 195, 198

```ts
        const tickets = (await this.options.tickets(this.options.projectRoot(projectId))).filter(inWork)
        const now = new Set(tickets.map(ticketIdOf))
        // A Ticket that left work is forgotten: the next request reads it with its end.
        for (const id of this.working.get(projectId) ?? []) {
          const key = `${projectId}\n${id}`
          if (!now.has(id) && this.entries.get(key)?.running === null) this.entries.delete(key)
        }
        this.working.set(projectId, now)
        const readAt = (ref: TicketRef): number => {
          const state = this.entries.get(this.key(projectId, ref))?.state
          return state === null || state === undefined ? -Infinity : state.at
        }
        const order = [...tickets].sort((a, b) => readAt(a) - readAt(b))
        const start = this.ghCalls
        for (const ref of order) {
          if (this.ghCalls - start + GH_CALLS_PER_TICKET > POLL_GH_CALLS) break
          await (this.entries.get(this.key(projectId, ref))?.running ?? this.fetch(projectId, ref))
        }
```

- Что делает: раз в 5 минут перечитывает только Ticket-ы `work` и `blocked`, по одному, пока за опрос не набралось 30
  вызовов `gh`; первыми — прочитанные давнее всего. Ticket, вышедший из работы, забывается, и следующий запрос
  прочтёт его конец (merge, Done).
- Почему здесь: решение владельца 2026-12-04, вопрос 1 спецификации: «до 30 вызовов `gh` за пересчёт, около 360 в
  час»; квота общая с PR inbox и CI.
- Без него: Epic с 28 Ticket-ами в работе тратил бы 84 вызова за опрос, а Ticket в Done остался бы в памяти без своего
  конца.
- Требование: [Что строить, пункт 3](../issues/03-reader-жизни-ticket-а.md#что-строить)
- Риски и пробелы test-ов: счёт `gh` общий для reader-а — чтение по запросу во время опроса уменьшает долю опроса, но
  не увеличивает сумму. Таймер в test-ах подменён; настоящий `setInterval` не проверялся.

## 6. Что сознательно не меняли

- Канала IPC нет: ни renderer, ни Linked machine пока не спрашивают путь. Файлы канала не названы в «Где в коде»;
  reader принимает id Project-а, как сервис Flight Recorder-а, поэтому Linked machine получит тот же ответ.
- `all-at-once` бюджета main thread не тронут: сценарий `ticket-path` идёт отдельно.

## 7. Как проверено

- `node scripts/vitest-electron.mjs test/contract/ticket-path-reader.test.ts` до кода — exit 1 (модуля нет), после —
  exit 0, 11 test-ов.
- 16 файлов unit и contract test-ов модулей `src/main/flight-recorder` и `src/main/work-track`, с
  `test/unit/ticket-path.test.ts` и `test/contract/main-thread-budget.test.ts` — exit 0.
- `WORFY_PERF_BUDGET=full node scripts/vitest-electron.mjs test/contract/main-thread-budget.test.ts -t "ticket-path|wrote nothing"` —
  exit 0: p99 2.5 ms, самый длинный блок 21.3 ms.
- `pnpm typecheck`, `pnpm lint` — exit 0.
- Мутанты 7 из 7 красные: бюджет опроса ×10, опрос читает и Done, `read` без кэша, пустой путь вместо «читается»,
  Ticket, вышедший из работы, не забывается, `pathspec` не передаётся в `git log`, строки git с `\r`.

## Проверить себя

1. Почему Ticket в Done, который ещё недавно был в работе, читается заново при следующем запросе?
   - Ответ: опрос видит, что Ticket вышел из работы, и удаляет его путь из памяти; иначе остался бы путь без merge и
     Done.
   - Строки: `src/main/flight-recorder/ticket-path-reader.ts:185-188`
2. Что гарантирует не больше 360 вызовов `gh` в час, если в работе 15 Ticket-ов?
   - Ответ: опрос останавливается, когда следующий Ticket может вывести его за 30 вызовов; остальные идут первыми в
     следующем опросе, а опросов 12 в час.
   - Строки: `src/main/flight-recorder/ticket-path-reader.ts:195-198`
3. Почему у Ticket-а, для которого `gh` не ответил, не читаются marks file и reflog?
   - Ответ: без ответа GitHub неизвестно, что у Ticket-а нет PR (`withPr` равен null), а локальные источники читаются
     только для Ticket-а без PR.
   - Строки: `src/main/flight-recorder/ticket-path-reader.ts:262-265`
