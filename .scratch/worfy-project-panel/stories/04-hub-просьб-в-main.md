# Code story — worfy-project-panel 04: Hub просьб в main — канал, Linked machine, сценарий бюджета main-потока

Kind: pr · Epic: worfy-project-panel · Ticket: 04 · PR: - · Language: ru

## 1. Что было не так

Ticket 02 дал чистую функцию `asksOf` над снимком источников, но снимок никто не собирал: в main не было места, которое
держит просьбы каждого Project-а и отдаёт их окну. Без него Needs you панели (Ticket-ы 07 и 08) и число на карточке
Project-а (Ticket 09) не из чего строить.

- Требование: [Что строить](../issues/04-hub-просьб-в-main.md#что-строить)

## 2. Сборка не чаще раза в секунду на Project

Code: `src/main/asks/hub.ts:228-245` · key lines: 230, 231, 232, 235, 236, 240

```ts
  private schedule(projectId: string): void {
    const kept = this.keep(projectId)
    if (kept.timer !== null) return
    if (kept.building !== null) {
      kept.again = true
      return
    }
    const wait = kept.builtAt + this.timing.gapMs - this.timing.now()
    if (wait <= 0) {
      void this.build(projectId)
      return
    }
    kept.timer = setTimeout(() => {
      kept.timer = null
      void this.build(projectId)
    }, wait)
    kept.timer.unref?.()
  }
```

- Что делает: перемена источника строит список Project-а сразу, если прошлая сборка началась секунду назад или раньше;
  иначе — одной сборкой в конце секунды. Перемена во время сборки ставит `again`: после неё будет ещё одна, а не вторая
  параллельно.
- Почему здесь: Ticket называет папку `src/main/asks/` и `hub.ts`; «не чаще раза в секунду на Project» и «сам ничего не
  опрашивает» — пункт 1 «Что строить» и «Решения по реализации» spec-а. Почему именно секунда, не записано.
- Без него: Session, которая шлёт события подряд, или Autopilot с десятками строк journal-а строили бы список на каждое
  событие и грузили main-поток.
- Требование: [Что строить](../issues/04-hub-просьб-в-main.md#что-строить)
- Риски и пробелы test-ов: часы в contract test-е поддельные; у каждого Project-а свой промежуток, и test проверяет это
  на двух Project-ах, не на тридцати.

## 3. Одинаковый список второй раз не уходит

Code: `src/main/asks/hub.ts:276-284` · key lines: 278, 280, 283, 284

```ts
      const now = this.timing.now()
      const asks = asksOf({ ...sources, now, dismissedRuns: records.dismissedRuns, ticketAnswers: records.ticketAnswers })
      this.recheckAt(projectId, kept, asks)
      const key = JSON.stringify(asks)
      if (key === kept.key) return
      const first = kept.list === null
      kept.key = key
      kept.list = { projectId, revision: Math.max((kept.list?.revision ?? 0) + 1, Math.floor(now)), asks }
      if (!first) this.send(kept.list)
```

- Что делает: сравнивает новые просьбы с теми, что у окон; одинаковые не рассылает и revision не трогает. Новый список
  получает revision больше прежнего и не меньше времени в мс — окно после перезапуска worfy тоже берёт больший. Первый
  список Project-а не рассылается: его отдаёт `asks.get`.
- Почему здесь: «одинаковый ответ второй раз не отправляется; список несёт revision, окно берёт больший» — пункт 1
  «Что строить». Почему revision — время в мс, не записано: выбор этого Ticket-а, назван в «Итог».
- Без него: каждая сборка без перемены (а их много — источники зовут hub на любое событие) перерисовывала бы панель.
- Требование: [Что строить](../issues/04-hub-просьб-в-main.md#что-строить)
- Риски и пробелы test-ов: если часы Mac уйдут назад больше чем на число сборок, revision после перезапуска окажется
  меньше прежнего; test этого не проверяет.

## 4. «Sent» и Dismiss — в папке данных Project-а

Code: `src/main/asks/hub.ts:188-192` · key lines: 189, 191

```ts
  private keepRecords(projectId: string, kept: Kept, records: AskRecords): void {
    writeAskRecords(this.sources.dataDir(projectId), records)
    kept.records = records
    this.changed(projectId)
  }
```

- Что делает: `markSent` и `dismissRun` сразу пишут `<папка данных Project-а>/asks.json` (`store.ts`) и просят сборку.
  Новый hub читает файл при первой сборке, так что обе записи переживают перезапуск.
- Почему здесь: «Sent» и Dismiss — папка данных Project-а, в репозиторий ничего — пункт 3 «Что строить», ADR-0005.
- Без него: после перезапуска worfy отвеченный Ticket снова входил бы в число, а отклонённый Run снова просил Resume.
- Требование: [Что строить](../issues/04-hub-просьб-в-main.md#что-строить)
- Риски и пробелы test-ов: каналов записи нет — методы зовут Ticket-ы 07 и 08 из main; отказ при Read only будет там.

## 5. Linked machine видит только Project-ы с доступом

Code: `src/main/ipc/asks.ts:29-41` · key lines: 32, 34, 37

```ts
    defineHandler(asksGet, async ({ projectId }, { event }) => {
      const client = clientOf(event)
      if (client === undefined) throw new Error('asks.get: the call came from no client')
      const remote = isRemoteCall(event)
      // Read at every call and event: a Project may be made local-only while the client is subscribed.
      if (remote && localOnly().has(projectId)) throw new Error(`No Project with id ${projectId}`)
      if (!holders.hold(client)) throw new Error('asks.get: the client is gone')
      hub().subscribe(client.id, (list) => {
        if (client.isDestroyed() || (remote && localOnly().has(list.projectId))) return
        emit(client, asksChanged, list)
      })
      return hub().list(projectId)
    }),
```

- Что делает: список — чтение с правом Project-а (`project`, `read`), так что Linked machine читает его и при read-only
  доступе; Project `localOnly` она не видит — ни в ответе, ни в событиях, даже если он стал local-only после подписки.
- Почему здесь: пункт 2 «Что строить»; «Права» spec-а. Файл `src/main/ipc/asks.ts` — выбор этого Ticket-а:
  `src/main/ipc/index.ts` находит модули сам (ADR-0006).
- Без него: Linked machine получала бы вопросы Session-ов Project-а, который владелец держит только на своей Machine.
- Требование: [Что строить](../issues/04-hub-просьб-в-main.md#что-строить)
- Риски и пробелы test-ов: фильтр адаптера связи (`localProjectIn`) тоже отбросил бы такое событие по `projectId`; test
  проверяет только фильтр обработчика.

## 6. Journal Autopilot-а: просьба Resume переживает перезапуск

Code: `src/main/asks/sources.ts:263-273` · key lines: 264, 268, 269, 272

```ts
      const onLine = (line: JournalEvent): void => {
        if (line.kind === 'run-started') runs.set(line.project, runOf([line]))
        else if (line.kind === 'run-stopped' || line.kind === 'run-continued') {
          const run = runs.get(line.project)
          // A line of a Run the hub does not hold: the journal is read again at the next build.
          if (run !== undefined && run !== null && run.id === line.run) runs.set(line.project, runAfter(run, line))
          else runs.delete(line.project)
        }
        // Any line may come with a change of the Autopilot state (a cut-off Run, a Ticket left over side effects).
        tell(line.project)
      }
```

- Что делает: последний Run Project-а читается из файла journal-а один раз, дальше ведётся по строкам, которые пишет
  worfy: старт, остановка, продолжение после перезапуска. Любая строка зовёт сборку Project-а.
- Почему здесь: spec («Решено советником») требует брать причину из journal-а, «чтобы просьба пережила перезапуск
  worfy»; Ticket называет `src/main/autopilot/journal.ts`.
- Без него: просьба Resume жила бы только в памяти Autopilot-а и пропадала бы после перезапуска.
- Требование: [Что происходит](../issues/04-hub-просьб-в-main.md#что-происходит)
- Риски и пробелы test-ов: строку, которую дописал наблюдатель снаружи worfy, hub не слышит до следующего чтения файла.

## 7. Время просьбы — когда hub впервые её увидел

Code: `src/main/asks/sources.ts:144-160` · key lines: 146, 149, 153, 158, 159

```ts
        // A request event of main carries no `at` (only the renderer stamps one): its time is when it was first seen,
        // kept while it stays open, so a build for another reason gives the same Ask (and sends nothing).
        const seen = firstSeen.get(info.sessionId) ?? new Map<string, number>()
        const open = new Map<string, number>()
        const requests = (parts.sessions.find(info.sessionId)?.openRequests() ?? []).map((event) => {
          const at = event.at ?? seen.get(event.requestId) ?? now
          open.set(event.requestId, at)
          return requestOf({ ...event, at }, now)
        })
        if (open.size > 0) firstSeen.set(info.sessionId, open)
        else firstSeen.delete(info.sessionId)
        let error: AskSourceSession['error'] = null
        if (info.state === 'error') {
          // In `error` before the hub heard its `state` event: the error's time is when the hub first saw it.
          error = errors.get(info.sessionId) ?? { text: SESSION_ERROR, at: now }
          errors.set(info.sessionId, error)
        } else errors.delete(info.sessionId)
```

- Что делает: события вопроса и разрешения в main приходят без `at` (время ставит только окно). Hub запоминает, когда
  впервые увидел каждый открытый запрос Session-и и её `error`, и держит это время, пока запрос открыт.
- Почему здесь: ревью PR #2619 (раунд 1) нашло, что время просьбы было временем сборки: любая посторонняя перемена
  давала другой список и лишнюю рассылку. Пункт 1 «Что строить»: одинаковый ответ второй раз не уходит.
- Без него: каждое событие любого источника Project-а будило бы окно и сдвигало «ждёт с» у всех вопросов.
- Требование: [Что строить](../issues/04-hub-просьб-в-main.md#что-строить)
- Риски и пробелы test-ов: после перезапуска worfy время открытого запроса — время первой сборки нового hub-а.

## 8. Run, прерванный перезапуском, — без строки journal-а

Code: `src/main/ipc/autopilot.ts:268-275` · key lines: 272, 273, 274

```ts
    onChange: (state: AutopilotState) => {
      // Which Run owns the Project's Orchestrator, for live-sessions.json (worfy-continuity ticket 03).
      tellLiveSessions((live) => live.autopilot(state))
      if (state.status === 'stopped') heldMayGo(state.projectId)
      toEveryWindow((target) => emit(target, autopilotChanged, state))
      // The hub of Asks (worfy-project-panel ticket 04): a Run cut off by a restart is an Ask without a journal line.
      tellAutopilotState(state)
    },
```

- Что делает: каждое состояние, которое Autopilot приложения публикует окнам, уходит и в
  `src/main/autopilot/state-listeners.ts`; hub (`sources.ts:312`) слушает его и собирает список Project-а.
- Почему здесь: Run, прерванный перезапуском, и «unknown side effects» меняют состояние Autopilot-а без строки
  journal-а — ревью раунда 1 нашло, что просьба `run-cut-off` не появлялась. Отдельный модуль — чтобы hub не тянул
  `src/main/ipc/autopilot.ts` и не создавал Autopilot. Файл не из «Где в коде» Ticket-а: правка в две строки.
- Без него: просьба Resume прерванного Run-а появлялась бы только при следующей строке journal-а.
- Требование: [Что строить](../issues/04-hub-просьб-в-main.md#что-строить)
- Риски и пробелы test-ов: `test/contract/autopilot-wiring.test.ts` проверяет путь от Autopilot-а приложения до
  слушателя; перевод состояния в id Project-а в `src/main/asks/app.ts` своим test-ом не покрыт.

## 9. Schedules читаются один раз до события `changed`

Code: `src/main/asks/sources.ts:299-304` · key lines: 300, 301, 302, 304

```ts
      const onSchedules = (projectId: string): void => {
        schedules.delete(projectId)
        allSchedules = null
        tell(projectId)
      }
      parts.schedules.on('changed', onSchedules)
```

- Что делает: store Schedule-ов читает файлы при каждом вызове; hub держит Schedules и их историю в памяти и читает
  заново только после `changed` store-а (его шлёт каждая запись Schedule-а и его истории).
- Почему здесь: ревью раунда 1 нашло синхронные чтения файлов на каждой сборке; сценарий бюджета теперь меряет
  настоящий `askSources` над настоящим `ScheduleStore` с двадцатью Schedule-ами.
- Без него: каждая сборка любого Project-а читала бы с диска все Schedules и историю его Schedule-ов в main-потоке.
- Требование: [Что строить](../issues/04-hub-просьб-в-main.md#что-строить)
- Риски и пробелы test-ов: файл, который поменяли снаружи worfy, hub не увидит до следующего `changed` или
  перезапуска.

## 10. Что сознательно не меняли

Session, прерванная перезапуском, и Product Session, которая ждёт, в источниках приложения всегда `null`: их источники —
в «Где в коде» Ticket-а 08. Окна (панель, sidebar) этот Ticket не трогает: открыты PR Ticket-а 03 и Epic-а
`worfy-agent-activity`.

- Требование: [Где в коде](../issues/04-hub-просьб-в-main.md#где-в-коде)

## 11. Как проверено

`node scripts/vitest-electron.mjs` по десяти файлам (`test/contract/asks-hub.test.ts` — 19 test-ов,
`test/unit/asks.test.ts`, `test/unit/link-access.test.ts`, `test/contract/ipc.test.ts`,
`test/contract/main-ipc-wiring.test.ts`, `test/contract/project-pulse.test.ts`, `test/contract/push-channels.test.ts`,
`test/contract/linked-ipc.test.ts`, `test/contract/ipc-renderer.test.tsx`, `test/contract/main-thread-budget.test.ts`) —
exit 0; десять contract test-ов, которые грузят `src/main/ipc/autopilot.ts` (среди них `autopilot-wiring` и
`autopilot-faults-restart`), и `test/unit/autopilot-restart.test.ts` — exit 0. Сценарий `asks-hub` под
`WORFY_PERF_BUDGET=full` — exit 0, p99 2,5–3,6 мс, max 30,8–57,8 мс. `pnpm typecheck` и `pnpm lint` — exit 0. Шестнадцать
мутантов hub-а, обработчика, источников и вызова в `onChange` Autopilot-а — каждый красный в
`test/contract/asks-hub.test.ts` или `test/contract/autopilot-wiring.test.ts`.

- Требование: [Готово, когда](../issues/04-hub-просьб-в-main.md#готово-когда)

## Проверить себя

1. Двадцать перемен одного Project-а пришли за 950 мс. Сколько раз hub прочтёт его источники и что увидит окно?
   - Ответ: два раза — сразу и в конце секунды; окно получит первый и последний список
   - Строки: `src/main/asks/hub.ts:235-243`
2. Окно Linked machine подписалось, потом владелец сделал Project local-only. Придёт ли ей следующий список этого Project-а?
   - Ответ: нет: local-only читается при каждом событии, не при подписке
   - Строки: `src/main/ipc/asks.ts:36-38`
3. Почему сборка без перемены в источниках не будит окно?
   - Ответ: список сравнивается с отправленным по JSON; одинаковый не уходит и revision не растёт
   - Строки: `src/main/asks/hub.ts:279-280`

## 12. Что нашёл review и что осталось

> VERIFIED
>
> Narrow round 3 of worfy-project-panel 04 (the Asks hub in main), head 71ae0e43c, tests lens (the round-2 finding was this lens's; the correctness lens gave VERIFIED in round 2).
>
> Round-2 med fixed: the call `tellAutopilotState` in src/main/ipc/autopilot.ts:274 is now covered — test/contract/autopilot-wiring.test.ts publishes a state of the app's Autopilot without a journal line (a Run cut by quit, Project paused, continueCutOff) and expects it at an `onAutopilotState` listener with the right projectId; removing the call turns it red. Round-2 low fixed: `forget()` at src/main/asks/sources.ts:222 drops the caches on a read with no subscriber; test «a read with no listener keeps nothing» goes red without it.
>
> Low (not blocking): src/main/asks/app.ts:27 (passing each Autopilot state's projectId to the hub) survives a `void state` mutant; unchanged this round and the field choice is type-checked; one test of `appAskParts().onAutopilotChange` would close it.
>
> All round-1 findings stay closed (first-seen ask time, the three untested sources, the Run cut by restart, the budget scenario on the real sources with the Schedule cache).
>
> Ran: node scripts/vitest-electron.mjs test/contract/asks-hub.test.ts test/contract/autopilot-wiring.test.ts test/unit/link-access.test.ts test/contract/main-ipc-wiring.test.ts 66/66 exit 0; pnpm typecheck exit 0; 3 mutants, 2 red, 1 survived (the low). Not run: the live app (no Electron by rule); the full suite runs in CI.
>
> Review depth: medium — ticket «Кто:» line
> Review tokens: 136235

Code: `src/main/ipc/autopilot.ts:274-274` · key lines: 274

```ts
      tellAutopilotState(state)
```

Code: `src/main/asks/sources.ts:222-222` · key lines: 222

```ts
      if (!listening) forget()
```

Code: `src/main/asks/app.ts:27-27` · key lines: 27

```ts
    onAutopilotChange: (listener) => onAutopilotState((state) => listener(state.projectId)),
```
