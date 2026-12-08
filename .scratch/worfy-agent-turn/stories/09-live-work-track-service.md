# Code story — worfy-agent-turn 09: Live Work track — service шлёт обновления

Kind: pr · Epic: worfy-agent-turn · Ticket: 09 · PR: - · Language: ru

## 1. Что было не так

Work track читал данные только при открытии и при смене периода: за работой не следил. Владелец решил, что Day и
Week, в которые входит «сейчас», должны расти на глазах. Этот Ticket — сторона main: подписка, пересчёт по сигналам
и push. Вид подписывается в Ticket 10.

- Требование: [Что происходит](../issues/09-live-work-track-service.md#что-происходит)

## 2. Пересчёт не чаще раза в 5 с

Code: `src/main/work-track/service.ts:360-372` · key lines: 362, 363, 367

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

Code: `src/main/work-track/service.ts:375-406` · key lines: 377, 384, 396

```ts
  private recompute(entry: Followed): void {
    // A Day or a Week left open past its end does not grow any more: its following ends at the first signal after it.
    if (!this.holdsNow(entry.period)) {
      this.forget(entry)
      return
    }
    const at = this.now()
    entry.dirty = false
    entry.computedAt = at
    const readStatuses = entry.statuses === null || (entry.ticketsChanged && at - entry.statusesAt >= LIVE_TICKET_STATUS_MS)
    if (readStatuses) entry.ticketsChanged = false
    const kept = readStatuses ? null : entry.statuses
    entry.busy = this.compose(entry.projectId, entry.period, { wait: true, ...(kept === null ? {} : { statuses: kept }) })
      .then(({ view, work, statuses }) => {
        if (readStatuses) {
          entry.statuses = statuses
          entry.statusesAt = at
        }
        const before = entry.work
        entry.last = view
        entry.work = work
        if (this.followed.get(entry.key) !== entry || (before !== null && isDeepStrictEqual(before, work))) return
        for (const subscriber of [...entry.subscribers.values()]) subscriber.send(view)
      })
      .catch((error: unknown) => {
        console.warn(`[work-track] the followed ${entry.period.kind} could not be recomputed: ${messageOf(error)}`)
      })
      .finally(() => {
        entry.busy = null
        if (entry.dirty) this.schedule(entry)
      })
  }
```

- Что делает: Day или Week, который кончился, пока за ним следили, снимается с первого сигнала после конца (минута
  GitHub приходит всегда). Иначе пересчёт собирает вид тем же `compose`, что и `read`, и ждёт медленные источники.
  Ticket status из git читается заново, только если файл Ticket-а менялся и с прошлого чтения прошла минута; иначе
  берётся прежний. Готовый вид уходит окнам, только если его `work` (шаг 4) отличается от прошлого.
- Почему здесь: правила «не чаще раза в минуту» и «только когда что-то выросло» записаны в тикете и в spec; снятие
  кончившегося Day попросил review первого круга PR.
- Без него: каждый пересчёт запускал бы два `git log -p` по всем Ticket-ам, окно получало бы тот же вид каждые 5 с, а
  Day, оставленный открытым после полуночи, пересчитывался бы и дальше.
- Требование: [Что строить, пункты 2 и 4](../issues/09-live-work-track-service.md#что-строить)
- Риски и пробелы test-ов: окно не узнаёт, что слежение снято: это решает вид в Ticket 10. Идущая Session держит
  `end` null, поэтому сама по себе push-а не даёт.

## 4. Что считается изменением

Code: `src/main/work-track/service.ts:201-204` · key lines: 202

```ts
function workOf(view: WorkTrackView, clips: readonly Iso[]): unknown {
  const gaps = view.gaps.map((gap) => (clips.includes(gap.end) ? { ...gap, end: 'now' } : gap))
  return [view.facts, view.sessions, gaps, view.loading]
}
```

- Что делает: сравнивает факты, Session-ы, gaps и `loading`; `now` и summary в счёт не идут. Gap, который тянется до
  «сейчас» (archived-потоки Codex, источник с ошибкой), кончается на `now` того чтения, которое его сделало. `compose`
  передаёт в `clips` все такие `now`: своё, медленных источников и прочитанного Ticket status. Такой конец считается
  «now», а не временем.
- Почему здесь: review первого круга PR нашёл, что без этого Week Project-а с одним потоком Codex получал push каждые
  5 с от чужих transcript-ов.
- Без него: любой gap до «сейчас» отличался бы при каждом пересчёте, и push уходил бы на каждый сигнал.
- Требование: [Что строить, пункт 2](../issues/09-live-work-track-service.md#что-строить)
- Риски и пробелы test-ов: gap, который кончается в прошлом ровно в момент одного из этих `now`, тоже станет «now»;
  на деле такие концы — граница периода или старейшая запись gate.

## 5. Month и прошлый период не подписываются

Code: `src/main/work-track/service.ts:285-290` · key lines: 286, 289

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
- Риски и пробелы test-ов: тот же `holdsNow` снимает слежение за кончившимся Day (шаг 3); test «stops following a
  Day once it is over».

## 6. GitHub — раз в минуту, сигналы — в один пересчёт

Code: `src/main/work-track/service.ts:321-327` · key lines: 325, 327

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

## 7. Сигналы приложения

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

## 8. Что сознательно не меняли

- Renderer: вид Work track подписывается в Ticket 10 (`WorkTrackView.tsx`, `store.ts` — в его «Где в коде»). До него
  вид читает данные как раньше.
- Русский перевод `docs/features/ru/work-track.md`: в PR с поведением правится только английская страница.

## 9. Как проверено

- `node scripts/vitest-electron.mjs test/contract/work-track-service.test.ts` до кода — exit 1 (6 новых test-ов
  красные: нет `watch`, нет каналов), после — exit 0.
- `node scripts/vitest-electron.mjs` на 13 файлах (`work-track-*` contract, `ledger-live-run`, `usage-ledger`,
  `work-track-panel`, `work-track-view`, `link-access`, `ipc`, `ipc-renderer`, `reader-imports`, `runs-ipc`) — exit 0,
  182 test-а.
- Mutant-ы, каждый красный: `LIVE_RECOMPUTE_MS` 5 с → 1 с; `LIVE_GITHUB_MS` минута → 2 минуты; Month подписывается;
  Ticket status без минуты; push без сравнения.
- Второй круг: test-ы gap-а до «сейчас» (Codex, источник с ошибкой) красные до `workOf`, зелёные после; test
  кончившегося Day красный до проверки `holdsNow` в пересчёте. Mutant-ы, каждый красный: `workOf` без замены конца;
  `clips` без `now` медленных источников; `clips` без `now` Ticket status; без снятия кончившегося Day.
- `pnpm typecheck` — exit 0, `pnpm lint` — exit 0.

## Проверить себя

1. Почему пересчёт по сигналу transcript-а не показывает новый статус Ticket-а, если файл Ticket-а изменился 10 с
   назад?
   Ответ: Статус читается из git заново, только когда файл менялся и с прошлого чтения прошла минута; до того
   пересчёт берёт прежний `statuses`.
   Строки: `src/main/work-track/service.ts:384-387`
2. Сигналы пришли на 1-й, 2-й, 3-й и 4-й секунде после пересчёта. Сколько пересчётов будет и когда?
   Ответ: Один, на 5-й секунде: первый сигнал ставит таймер на «прошлый + 5 с», остальные видят таймер и выходят.
   Строки: `src/main/work-track/service.ts:360-372`
3. Почему Week Project-а с потоком Codex не получает push каждые 5 с, хотя gap archived-потоков кончается на `now`?
   Ответ: `workOf` заменяет конец gap-а, равный одному из `now` чтения, на «now», и такие виды совпадают.
   Строки: `src/main/work-track/service.ts:201-204`

## 10. Что нашёл review и что осталось

> VERIFIED
>
> Round 2 (head 3cc9b51b4, rebased on main; main changed none of this branch's files), checked by the orchestrator with git range-diff against 959e29f14: the two reviewed commits carry over unchanged; cbb181351 is the fix, 6c867345b and 3cc9b51b4 the result, story and evidence.
> - The med of r1 is fixed: `src/main/work-track/service.ts` compares views through `workOf`, which maps a gap whose end is one of the reads' own `now` values (Codex archived threads, a failed source, git not starting, a slow read started earlier) to the end "now"; the decision to push is `isDeepStrictEqual` on that, so a gap running up to now no longer makes every recompute a change. Four new contract tests (Codex gap, failed source, kept git status, slow read) were red first.
> - The r1 low on the story's «Риски» line is fixed (a running Session keeps end null).
> - The r1 optional low is taken: a followed period that has ended is let go at its next signal (`holdsNow` in recompute), with a test red first.
> - Implementer's runs: 13 test files of the touched modules incl. work-track-github, -ticket-status, -transcripts (182 tests) exit 0 before and after the rebase; pnpm typecheck 0; pnpm lint 0; story-check 0 on the new head; evidence-check --changed 0. Mutants, 4 red: no end replacement in workOf; the slow read's now missing; the Ticket status read's now missing; an ended Day still followed.
>
> Review depth: medium — the ticket's review depth; round 2 checked on the delta by the orchestrator
> Review tokens: not measured
