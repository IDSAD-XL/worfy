# Code story — worfy-agent-turn 09: Live Work track — service шлёт обновления

Kind: pr · Epic: worfy-agent-turn · Ticket: 09 · PR: - · Language: ru

## 1. Что было не так

Work track читал данные только при открытии и при смене периода: за работой не следил. Владелец решил, что Day и
Week, в которые входит «сейчас», должны расти на глазах. Этот Ticket — сторона main: подписка, пересчёт по сигналам
и push. Вид подписывается в Ticket 10.

- Требование: [Что происходит](../issues/09-live-work-track-service.md#что-происходит)

## 2. Пересчёт не чаще раза в 5 с

Code: `src/main/work-track/service.ts:334-346` · key lines: 336, 337, 341

```ts
  private schedule(entry: Followed): void {
    if (entry.timer !== null || entry.busy !== null || entry.first !== null || this.followed.get(entry.key) !== entry) return
    const wait = entry.computedAt + LIVE_RECOMPUTE_MS - this.now()
    if (wait <= 0) {
      this.recompute(entry)
      return
    }
    entry.timer = setTimeout(() => {
      entry.timer = null
      this.recompute(entry)
    }, wait)
    entry.timer.unref?.()
  }
```

- Что делает: каждый сигнал зовёт `schedule`. Если прошлый пересчёт начался 5 с назад или раньше, пересчёт идёт
  сразу. Иначе ставится один таймер на момент «прошлый + 5 с», и все сигналы до него сливаются в один пересчёт. Пока
  идёт пересчёт, новый не начинается: сигнал оставляет `dirty`, и после конца пересчёта `schedule` зовётся снова.
- Почему здесь: тикет называет `service.ts` в «Где в коде»; 5 с — решение советника в spec («Live Work track»).
- Без него: каждая строка transcript-а пересчитывала бы весь период, а это чтение journal-ов, gate и transcript-ов.
- Требование: [Что строить, пункт 2](../issues/09-live-work-track-service.md#что-строить)
- Риски и пробелы test-ов: test проверяет границы 4,999 с и 5 с на fake timers; реальную нагрузку пересчёта Week не
  мерил никто, бюджет кадров — Ticket 11.

## 3. Ticket status — раз в минуту, push — только при изменении

Code: `src/main/work-track/service.ts:349-373` · key lines: 353, 356, 364

```ts
  private recompute(entry: Followed): void {
    const at = this.now()
    entry.dirty = false
    entry.computedAt = at
    const readStatuses = entry.statuses === null || (entry.ticketsChanged && at - entry.statusesAt >= LIVE_TICKET_STATUS_MS)
    if (readStatuses) entry.ticketsChanged = false
    const kept = readStatuses ? null : entry.statuses
    entry.busy = this.compose(entry.projectId, entry.period, { wait: true, ...(kept === null ? {} : { statuses: kept }) })
      .then(({ view, statuses }) => {
        if (readStatuses) {
          entry.statuses = statuses
          entry.statusesAt = at
        }
        const before = entry.last
        entry.last = view
        if (this.followed.get(entry.key) !== entry || (before !== null && sameWork(before, view))) return
        for (const subscriber of [...entry.subscribers.values()]) subscriber.send(view)
      })
      .catch((error: unknown) => {
        console.warn(`[work-track] the followed ${entry.period.kind} could not be recomputed: ${messageOf(error)}`)
      })
      .finally(() => {
        entry.busy = null
        if (entry.dirty) this.schedule(entry)
      })
```

- Что делает: пересчёт собирает вид тем же `compose`, что и `read`, и ждёт медленные источники. Ticket status из git
  читается заново, только если файл Ticket-а менялся и с прошлого чтения прошла минута; иначе берётся прежний.
  Готовый вид уходит окнам, только если `sameWork` видит разницу в фактах, Session-ах, gaps или `loading`: `now` и
  summary меняются всегда и в счёт не идут.
- Почему здесь: правила «не чаще раза в минуту» и «только когда что-то выросло» записаны в тикете и в spec.
- Без него: каждый пересчёт запускал бы два `git log -p` по всем Ticket-ам, а окно получало бы тот же вид каждые 5 с.
- Требование: [Что строить, пункты 2 и 4](../issues/09-live-work-track-service.md#что-строить)
- Риски и пробелы test-ов: идущая Session даёт `end` = now (transcripts.ts), поэтому её факты меняются при каждом
  пересчёте, и push уходит на каждый сигнал, даже от transcript-а другого Project-а. Test-ы этого не проверяют.

## 4. Month и прошлый период не подписываются

Code: `src/main/work-track/service.ts:260-265` · key lines: 261, 264

```ts
  private holdsNow(period: Period): boolean {
    if (period.kind === 'month') return false
    const bounds = periodBounds(period)
    const now = this.now()
    return bounds.start <= now && now < bounds.end
  }
```

- Что делает: `watch` следит за периодом, только если это Day или Week и в нём есть «сейчас». Иначе отвечает видом
  с `live: false`, не слушает сигналы и снимает прежнее слежение того же окна: так работает смена периода на прошлый.
- Почему здесь: spec, «Решено советником»: «Month не следит: там ячейки по дням».
- Без него: Month и прошлая неделя пересчитывались бы по каждому сигналу, хотя не растут.
- Требование: [Что строить, пункты 1 и 5](../issues/09-live-work-track-service.md#что-строить)
- Риски и пробелы test-ов: Day, открытый через полночь, остаётся под слежением, пока окно не сменит период; test-а
  на это нет.

## 5. GitHub — раз в минуту, сигналы — в один пересчёт

Code: `src/main/work-track/service.ts:295-301` · key lines: 299, 301

```ts
    const changed = (): void => {
      entry.dirty = true
      this.schedule(entry)
    }
    const github = setInterval(changed, LIVE_GITHUB_MS)
    github.unref?.()
    entry.stop = [signals.transcripts(changed), signals.journals(projectId, changed), signals.tickets(projectId, root, () => this.ticketsChanged(entry)), () => clearInterval(github)]
```

- Что делает: сигналы transcript-ов и journal-ов и минута GitHub ведут в один `changed`. Сигнал Ticket-ов идёт в
  `ticketsChanged`, который ставит чтение статуса на конец минуты. Все остановки собраны в `entry.stop`; их зовёт
  уход последнего окна.
- Почему здесь: GitHub раз в минуту — пункт 3 тикета; reader GitHub и так держит ответ минуту (`github.ts`), поэтому
  частые сигналы gh не зовут.
- Без него: новый PR появлялся бы только при чужом сигнале.
- Требование: [Что строить, пункт 3](../issues/09-live-work-track-service.md#что-строить)
- Риски и пробелы test-ов: не записано

## 6. Сигналы приложения

Code: `src/main/ipc/work-track.ts:47-63` · key lines: 51, 52, 55

```ts
async function appSignals(): Promise<WorkTrackSignals> {
  const [{ onTranscriptChange }, { onJournalLine }, { workflowHub }] = await Promise.all([import('../usage/transcript-index/changes'), import('../autopilot/journal'), import('./workflow')])
  let made = 0
  return {
    transcripts: (changed) => onTranscriptChange(() => changed()),
    journals: (projectId, changed) => onJournalLine((event) => (event.project === projectId ? changed() : undefined)),
    tickets: (projectId, root, changed) => {
      const id = `work-track:${projectId}:${++made}`
      workflowHub.open(root, { id, fieldsOnly: true, send: () => changed() }).catch((error: unknown) => {
        console.warn(`[work-track] the Tickets of ${projectId} are not watched: ${error instanceof Error ? error.message : String(error)}`)
      })
      return () => {
        void workflowHub.close(root, id).catch(() => undefined)
      }
    },
  }
}
```

- Что делает: связывает service с тем, что main уже слышит: изменения файлов от индекса transcript-ов, строки
  journal-ов Run-ов этого Project-а и изменения Ticket-ов из модели workflow (`fieldsOnly`: правка текста Ticket-а без
  смены полей сигнала не даёт).
- Почему здесь: тикет требует сигнал индекса «только вызовом»; файла `src/main/ipc/work-track.ts` нет в «Где в
  коде», но обработчики канала живут там.
- Без него: в приложении `signals` не задан, и `watch` всегда отвечал бы `live: false`.
- Требование: [Где в коде](../issues/09-live-work-track-service.md#где-в-коде)
- Риски и пробелы test-ов: сами сигналы приложения не проверены test-ом: в contract test-е их заменяет stand-in.
  Подписка на модель workflow запускает её watch для Project-а, если окно его ещё не открыло.

## 7. Что сознательно не меняли

- Renderer: вид Work track подписывается в Ticket 10 (`WorkTrackView.tsx`, `store.ts` — в его «Где в коде»). До него
  вид читает данные как раньше.
- Русский перевод `docs/features/ru/work-track.md`: в PR с поведением правится только английская страница.

## 8. Как проверено

- `node scripts/vitest-electron.mjs test/contract/work-track-service.test.ts` до кода — exit 1 (6 новых test-ов
  красные: нет `watch`, нет каналов), после — exit 0.
- `node scripts/vitest-electron.mjs` на 13 файлах (`work-track-*` contract, `ledger-live-run`, `usage-ledger`,
  `work-track-panel`, `work-track-view`, `link-access`, `ipc`, `ipc-renderer`, `reader-imports`, `runs-ipc`) — exit 0,
  177 test-ов.
- Mutant-ы, каждый красный: `LIVE_RECOMPUTE_MS` 5 с → 1 с; `LIVE_GITHUB_MS` минута → 2 минуты; Month подписывается;
  Ticket status без минуты; push без сравнения `sameWork`.
- `pnpm typecheck` — exit 0, `pnpm lint` — exit 0.

## Проверить себя

1. Почему пересчёт по сигналу transcript-а не показывает новый статус Ticket-а, если файл Ticket-а изменился 10 с
   назад?
   Ответ: Статус читается из git заново, только когда файл менялся и с прошлого чтения прошла минута; до того
   пересчёт берёт прежний `statuses`.
   Строки: `src/main/work-track/service.ts:353-356`
2. Сигналы пришли на 1-й, 2-й, 3-й и 4-й секунде после пересчёта. Сколько пересчётов будет и когда?
   Ответ: Один, на 5-й секунде: первый сигнал ставит таймер на «прошлый + 5 с», остальные видят таймер и выходят.
   Строки: `src/main/work-track/service.ts:334-346`
3. Почему push не уходит каждый пересчёт, хотя `now` в виде каждый раз новое?
   Ответ: `sameWork` сравнивает только факты, Session-ы, gaps и `loading`; `now` и summary в сравнение не входят.
   Строки: `src/main/work-track/service.ts:364`
