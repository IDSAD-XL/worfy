# Code story — worfy-agent-turn 10: Live Work track — вид: дорожки до «сейчас», ожидания и ошибки из журнала

Kind: pr · Epic: worfy-agent-turn · Ticket: 10 · PR: - · Language: ru

## 1. Что было не так

После Ticket-а 09 main умел следить за Day или Week, в которые входит «сейчас», и присылать изменения, но вид Work
track этим не пользовался: он читал период при открытии и при смене периода. Журнал состояний Session (Ticket 02)
писался, но Work track его не читал: на дорожках не было видно, кто ждёт ответа человека и где ошибка.

- Требование: [Что строить](../issues/10-live-work-track-вид.md#что-строить)

## 2. Ожидания и ошибки из строк журнала

Code: `src/main/work-track/service.ts:648-674` · key lines: 652, 661, 662, 665, 673

```ts
  for (const [index, line] of lines.entries()) {
    switch (line.kind) {
      case 'wait': {
        if (line.phase === 'start') {
          open.set(line.requestId, { start: line.at, ask: line.ask, index })
          break
        }
        const begun = open.get(line.requestId)
        open.delete(line.requestId)
        if (begun !== undefined) wait(begun, line.at)
        break
      }
      case 'state':
        if (line.state === 'error') error(index, line.at, SESSION_ERROR_TITLES.stopped)
        if (ENDS_WAITS.has(line.state)) endAll(line.at)
        break
      case 'result':
        if (line.isError && !line.interrupted) error(index, line.at, SESSION_ERROR_TITLES.result)
        endAll(line.at)
        break
      case 'status':
        break
    }
  }
  const last = lines.at(-1)
  for (const begun of open.values()) wait(begun, live || last === undefined ? null : last.at)
  return facts.sort((a, b) => Date.parse(a.start) - Date.parse(b.start) || a.id.localeCompare(b.id))
```

- Что делает: строки журнала одной Session (их читает только `readSessionStates` модуля Ticket-а 02) становятся
  фактами Work track. Ожидание — от строки `wait start` до `wait end` того же запроса. Ожидание без конца кончается,
  когда Session запустилась заново (`starting`), стала `idle`, `closed` или `error` или пришёл `result`. Если ничего
  из этого не было, оно идёт (`end: null`), пока приложение держит Session (`live`, реестр Session-ов), и кончается на
  последней строке журнала, если не держит. Ошибка — момент состояния `error` или `result` с ошибкой, кроме
  прерванного человеком. Заголовок — постоянные слова worfy (`Waits for you · permission`), id запроса и `toolUseId`
  в факт не попадают.
- Почему здесь: тикет называет `service.ts` в «Где в коде» («журнал состояний как сигнал, модуль Ticket-а 02, только
  вызов»). Почему ожидание без конца закрывается на этих состояниях — не записано; это моё решение. Ревью первого
  раунда показало дыру: если worfy упал или Machine выключилась во время ожидания, в журнале остаётся только
  `wait start`, и ожидание тянулось до «сейчас» на каждом следующем Day и Week. Поэтому `starting` (новый процесс
  Session) закрывает ожидание, а Session, которую приложение не держит, закрывает его на последней строке.
- Без него: на дорожках нет ни штриховки ожидания, ни отметок ошибок.
- Требование: [Что строить, пункт 2](../issues/10-live-work-track-вид.md#что-строить); Privacy —
  [Решено советником](../spec.md#решено-советником)
- Риски и пробелы test-ов: «держит ли приложение Session» — `find` реестра по id worfy или Vendor-а
  (`src/main/ipc/work-track.ts`); contract test подменяет его функцией, связка с настоящим реестром test-ом не
  покрыта. Если Session пропала из реестра без события, пересчёта нет до следующего сигнала. Порядок
  `state needs_permission` → `busy` без `wait end` не закрывает ожидание (`busy` нет в `ENDS_WAITS`); такого порядка в
  журнале test-ы не видели.

## 3. Чьи журналы читаются

Code: `src/main/work-track/service.ts:553-588` · key lines: 557, 558, 565, 569, 581, 585

```ts
  private async sessionStates(period: Period, now: Iso, work: readonly WorkFact[], transcripts: Part): Promise<Part> {
    const known = new Set((transcripts.sessions ?? []).map((session) => session.id))
    const canvas = new Map((transcripts.canvas ?? []).map((node) => [node.id, node]))
    const ids = new Set<string>()
    for (const fact of work) if (fact.session !== null) ids.add(fact.session)
    for (const id of [...known, ...canvas.keys()]) ids.add(id)
    const bounds = periodBounds(period)
    const until = Date.parse(now)
    const folder = sessionStatesFolder(this.env)
    // In the order of the ids, whatever order the files are read in: a recompute compares the facts as they come.
    const read = await Promise.all(
      [...ids]
        .filter((id) => JOURNAL_ID.test(id))
        .map(async (id): Promise<{ id: string; facts: WorkFact[] } | { id: string; error: unknown }> => {
          try {
            const lines = await readSessionStates(id, folder)
            return { id, facts: sessionStateFacts(id, lines, this.options.sessionLive(id)).filter((fact) => inPeriod(fact, bounds, until)) }
          } catch (error) {
            return { id, error }
          }
        }),
    )
    const part: Part & { sessions: SessionInfo[] } = { facts: [], gaps: [], sessions: [] }
    for (const each of read) {
      if ('error' in each) continue
      part.facts.push(...each.facts)
      const node = canvas.get(each.id)
      // The Vendor of a Session no transcript names is not known here: Claude Code, as lanes.ts takes it too.
      if (each.facts.length > 0 && !known.has(each.id) && node !== undefined) part.sessions.push({ id: each.id, name: node.title, vendor: 'claude', hidden: node.hidden, archived: false })
    }
    const failed = read.find((each) => 'error' in each)
    if (failed !== undefined && 'error' in failed) {
      part.gaps.push({ source: 'session-state', start: iso(bounds.start), end: iso(Math.max(bounds.start, Math.min(bounds.end, until))), why: `The journals of Session states could not be read: ${messageOf(failed.error)}` })
    }
    return part
  }
```

- Что делает: журнал не знает Project-а, поэтому читаются журналы только тех Session, которые период уже связал с
  Project-ом: их называет работа периода, знают transcript-ы или держит Canvas. Session с Canvas без transcript-а, у
  которой в периоде есть ожидание или ошибка, получает имя своего Node. Журнал, который не прочитался, — пробел
  источника `session-state` в сводке; Session без журнала не даёт ничего.
- Почему здесь: Canvas уже читается вместе с transcript-ами (`transcripts()` теперь возвращает его в `Part`), второго
  вызова `canvas` нет — contract test считает по нему пересчёты. Зачем Canvas вообще: fake agent и Session на первом
  вызове ещё не пишут transcript, а ждать ответа уже могут.
- Без него: Session, ждущая permission на первом вызове, не появилась бы на дорожках.
- Требование: [Что строить, пункты 1–3](../issues/10-live-work-track-вид.md#что-строить)
- Риски и пробелы test-ов: Vendor такой Session берётся `claude`; Session на Codex с Node и без истории получит
  дорожку Claude Code. Журналы читаются на каждом пересчёте целиком, не чаще раза в 5 с; объём не мерили, бюджет —
  Ticket 11.

## 4. Запись в журнал — сигнал пересчёта

Code: `src/main/ipc/work-track.ts:66-69` · key lines: 67, 68

```ts
    states: (changed) =>
      sharedRegistry().observe((_sessionId, event) => {
        if (DRAWN_STATE_EVENTS.has(event.type)) void sessionStatesWritten().then(changed)
      }),
```

- Что делает: сигнал `states` (новое поле `WorkTrackSignals`) слушает реестр Session-ов. На событиях, которые журнал
  пишет и дорожки рисуют (ожидание, состояние, `result`, переименование; без `status`), он ждёт, пока журнал допишет
  очередь (`sessionStatesWritten` — `flush()` журнала приложения из `app-registry.ts`), и только потом зовёт
  пересчёт.
- Почему здесь: «Service подключает журналы состояний как сигнал пересчёта» — пункт 3 тикета. Ожидание `flush()` —
  из-за того, что журнал пишет файл асинхронно: пересчёт сразу по событию мог прочитать файл без новой строки, и
  следующего сигнала могло не быть.
- Без него: ожидание появлялось бы на дорожке только со следующим сигналом transcript-а или минутой GitHub.
- Требование: [Что строить, пункт 3](../issues/10-live-work-track-вид.md#что-строить)
- Риски и пробелы test-ов: сами сигналы приложения test-ом не проверены: в contract test-е их заменяет stand-in, как
  и в Ticket-е 09. `app-registry.ts` нет в «Где в коде» тикета; правка — две строки и экспорт `sessionStatesWritten`.

## 5. Ожидания и ошибки — на дорожке Session, не на дорожке Run-ов

Code: `src/shared/work-track/lanes.ts:324-330` · key lines: 325, 327, 328

```ts
  for (const span of spans) {
    if (span.source === STATES_SOURCE) {
      if (span.session === null) continue
      if (span.kind === 'wait') entry(span.session, span.start).waits.push(span)
      else if (span.kind === 'error') entry(span.session, span.start).errors.push(span)
    } else if (span.kind === 'turn') entry(span.session ?? '', span.start).turns.push(span)
    else if (span.kind === 'subagent') entry(span.session ?? '', span.start).subagents.push(span)
```

- Что делает: факты источника `session-state` уходят в новые поля дорожки Session `waits` и `errors`, отдельно от
  turn-ов. Дорожка Run-ов берёт `wait` только не из этого источника (`lanes.ts:359`), так что Wait `restart` журнала
  Run-а остаётся на ней. Дорожки Epic-ов и часы их не видят: `WORK_KINDS` не менялся.
- Почему здесь: тикет называет `lanes.ts` — «ожидания и ошибки на дорожках». Новый вид факта `error` и источник
  `session-state` добавлены в `facts.ts`; ожидание — это `wait`, как в словаре (`CONTEXT.md`, Wait: причина —
  человек).
- Без него: ожидание Session попало бы на дорожку «Autopilot Runs» (`RUNS_KINDS` содержит `wait`).
- Требование: [Test-ы, Unit](../issues/10-live-work-track-вид.md#test-ы)
- Риски и пробелы test-ов: `facts.ts` и `SpanPanel.tsx` (слово `Error` для нового вида) не названы в «Где в коде»;
  без них не собирается тип. Ожидание Subagent-а на его собственную дорожку не попадает: журнал — на Session.

## 6. Push берётся только для периода на экране

Code: `src/renderer/work-track/store.ts:147-153` · key lines: 150, 151

```ts
function onChanged(view: WorkTrackView): void {
  const state = useWorkTrack.getState()
  const period = periodOf(state)
  if (state.projectId !== view.projectId || view.period.kind !== period.kind || Date.parse(view.period.start) !== Date.parse(period.start)) return
  pushedFor = asked
  useWorkTrack.setState({ view })
}
```

- Что делает: `workTrack.changed` заменяет только `view`, и только когда Project и период совпадают с тем, что на
  экране. Развёрнутые Session-ы (`expanded`), плотность и выбор Span — другие поля состояния, push их не трогает.
  `pushedFor` не даёт ответу `watch`, пришедшему позже push-а, затереть более новый вид.
- Почему здесь: тикет называет `store.ts`. Сверка периода — потому что push старого периода может прийти уже после
  переключения: main узнаёт о новом периоде только из следующего `watch`.
- Без него: push прошлой Week показал бы её работу на экране текущей.
- Требование: [Что строить, пункт 4](../issues/10-live-work-track-вид.md#что-строить)
- Риски и пробелы test-ов: прокрутка сохраняется, потому что `Lanes` не пересоздаёт элементы; test проверяет тот же
  элемент `.w-wt-rows` и его `scrollTop`, но в jsdom, без настоящей раскладки.

## 7. Чтение через watch, конец слежения при уходе

Code: `src/renderer/work-track/store.ts:164-180` · key lines: 167, 174, 176

```ts
async function readWork(mine: number, input: { projectId: string; period: Period }): Promise<void> {
  ensureSubscribed()
  useWorkTrack.setState({ error: null })
  const first = await invoke('workTrack.watch', input)
  if (mine !== asked) return
  if (!first.ok) {
    useWorkTrack.setState({ error: first.error, live: false })
    return
  }
  const { view, live } = first.value
  useWorkTrack.setState(pushedFor === mine ? { live } : { view, live })
  // A followed period has its slow sources pushed as soon as they are in; if main cannot read them, it pushes them as gaps.
  if (live || view.loading.length === 0) return
  const full = await invoke('workTrack.read', { ...input, wait: true })
  if (mine !== asked) return
  if (full.ok) useWorkTrack.setState({ view: full.value })
  else useWorkTrack.setState({ error: full.error, view: { ...view, loading: [] } })
```

- Что делает: каждое чтение — `workTrack.watch`. Если main следит (`live`), медленные источники придут push-ем, и
  второго чтения нет. Если пересчёт в main не удался, пока вид ждёт медленные источники, main (`recompute` в
  `src/main/work-track/service.ts`) присылает тот же вид без `loading`, а каждый недочитанный источник — пробелом
  «Work track could not read again: …»; иначе строка `Reading …` висела бы вечно (находка ревью первого раунда).
  Month и прошлый период читаются как раньше: с `loading` — ещё раз с `wait`. Уход вида (`WorkTrackView` снимает
  эффект) зовёт `leaveWorkTrack`, а тот — `workTrack.unwatch`.
- Почему здесь: тикет называет `store.ts`; каналы `watch`/`unwatch` сделал Ticket 09.
- Без него: main следил бы, но вид не получал бы ничего, а после ухода из вида main продолжал бы пересчитывать.
- Требование: [Что строить, пункт 1](../issues/10-live-work-track-вид.md#что-строить)
- Риски и пробелы test-ов: e2e-стаб `workTrack.read` теперь стоит и на `workTrack.watch` (`live: false`), иначе вид
  обошёл бы стаб.

## 8. «Сейчас» движется между push-ами

Code: `src/renderer/work-track/WorkTrackView.tsx:119-129` · key lines: 121, 126, 129

```tsx
  // While main follows the period, «now» moves on between its pushes and the open spans grow to it (LIVE_TICK_MS).
  const live = useWorkTrack((state) => state.live)
  const ticking = active && live && view !== undefined
  const [tick, setTick] = useState(() => Date.now())
  useEffect(() => {
    if (!ticking) return
    // A tick older than the view's own «now» draws nothing: the view's now stands until the next one.
    const timer = setInterval(() => setTick(Date.now()), LIVE_TICK_MS)
    return () => clearInterval(timer)
  }, [ticking])
  const drawn = useMemo(() => (view === undefined || !ticking || tick <= Date.parse(view.now) ? view : { ...view, now: new Date(tick).toISOString() }), [view, ticking, tick])
```

- Что делает: main присылает вид только при изменении, а идущий turn — один и тот же факт до своего конца. Поэтому
  раз в `LIVE_TICK_MS` (15 с) вид подставляет в `now` текущее время, и открытые полосы и линия «сейчас» растут.
  Дорожкам уходит `drawn`; сводке и панели Span — вид как пришёл.
- Почему здесь: «дорожки растут до линии «сейчас»» — пункт 1 тикета. 15 с выбраны мной: Day на ~1400 px сдвигается
  на ~0,25 px; другой причины не записано.
- Без него: ожидание, на которое ещё не ответили, стояло бы на месте до следующего push-а.
- Требование: [Что строить, пункты 1 и 4](../issues/10-live-work-track-вид.md#что-строить)
- Риски и пробелы test-ов: каждые 15 с дорожки пересобираются заново (`lanesBySession`); цену на большой Week не
  мерили — бюджет кадров у Ticket-а 11. Прокрутки вбок у Work track нет (позиции в процентах, `overflow-x: hidden`),
  поэтому линия «сейчас» всегда в кадре; отдельного механизма «держать в кадре» нет.

## 9. Штриховка и черта — без текста

Code: `src/renderer/work-track/Lanes.tsx:184-195` · key lines: 188, 191

```tsx
function States({ lane, scale, facts }: { lane: Lane; scale: Scale; facts: ReadonlyMap<string, WorkFact> }) {
  return (
    <>
      {lane.waits.map((span) => (
        <div key={span.id} className="w-wt-waiting" data-testid="work-track-wait" role="img" aria-label={span.title} title={spanTip(span, facts.get(span.id))} style={stretch(span.start, span.end, scale)} />
      ))}
      {lane.errors.map((span) => (
        <span key={span.id} className="w-wt-lane-error" data-testid="work-track-lane-error" role="img" aria-label={span.title} title={spanTip(span, facts.get(span.id))} style={{ left: `${percent(span.start, scale)}%` }} />
      ))}
    </>
  )
}
```

- Что делает: ожидание — штриховка поверх turn-ов, ошибка — тонкая черта цветом проблемы. Ни у той, ни у другой нет
  текста на дорожке; слова и время — только в tooltip-е. `data-span-id` нет: щелчок по ним панель Span не открывает.
- Почему здесь: тикет называет `Lanes.tsx` и `work-track.css`; «Текст — только имена» — пункт 2 тикета и
  `docs/features/work-track.md`.
- Без него: факты журнала дошли бы до вида, но не были бы видны.
- Требование: [Что строить, пункт 2](../issues/10-live-work-track-вид.md#что-строить)
- Риски и пробелы test-ов: штриховка закрывает turn под собой для щелчка: на коротком ожидании это незаметно, на
  длинном turn под ней открыть нельзя. Как это выглядит в обеих темах — только снимок e2e, локально не запускался.

## 10. Что сознательно не меняли

- Русский перевод `docs/features/ru/work-track.md`: по `docs/features/README.md` (ADR-0088) PR с поведением правит
  только английскую страницу. Перевод уже отстаёт (Limits ledger, #2610, #2806), а частичная правка не ложится ни на
  `same-pr`, ни на один SHA.
- `src/main/agent/session-states.ts` (Ticket 02): только вызовы `readSessionStates` и `sessionStatesFolder`.
- Прокрутка вбок: её у Work track нет, добавлять не стали.

## 11. Как проверено

- До кода: `node scripts/vitest-electron.mjs test/unit/work-track-lanes.test.ts` — exit 1 (4 новых test-а красные),
  `test/contract/work-track-service.test.ts` — exit 1 (5 красных), `test/unit/work-track-view.test.tsx` — exit 1
  (4 красных). После — exit 0.
- `node scripts/vitest-electron.mjs` на 40 файлах test-ов, которые импортируют тронутые модули, — 1045 зелёных, один
  красный: `test/unit/vendor-homes-readers.test.ts` про `src/main/ipc/vendors.ts`, который этот PR не трогает.
- Mutant-ы, каждый красный: дорожка Run-ов без фильтра источника; прерванный `result` как ошибка; без сигнала
  `states`; push без сверки периода; без `leaveWorkTrack` при уходе вида.
- `pnpm typecheck` — exit 0, `pnpm lint` — exit 0. e2e `test/e2e/work-track.spec.ts` локально не запускался.

## Проверить себя

1. Session ждёт permission на первом вызове и ещё не написала transcript. Откуда Work track знает, что это Session
   этого Project-а, и как называет её дорожку?
   Ответ: Из Canvas: её Node передаётся вместе с чтением transcript-ов, журнал читается по id Node-а, а имя дорожки —
   заголовок Node.
   Строки: `src/main/work-track/service.ts:536-539`
2. Почему сигнал `states` зовёт пересчёт не сразу по событию реестра?
   Ответ: Журнал пишет файл асинхронно; пересчёт ждёт `flush()`, чтобы прочитать уже записанную строку.
   Строки: `src/main/ipc/work-track.ts:66-69`
3. Push пришёл для Week, а на экране уже Day того же Project-а. Что будет с экраном?
   Ответ: Ничего: `onChanged` сверяет вид и начало периода с тем, что на экране, и выходит.
   Строки: `src/renderer/work-track/store.ts:147-153`

## 12. Что нашёл review и что осталось

> VERIFIED
>
> Rebase only. PR #2820 (worfy-agent-turn 10) rebased onto main f61974654 (holds #2819, which fixed the red main guard test); new head 4c1a1cd0f.
> git range-diff against the r2 head aa05298b1: all 4 commits are identical. The round-2 verdict (2820-r2) stands.
> Implementer checks after the rebase: test/unit/vendor-homes-readers.test.ts 4 passed 0; pnpm typecheck 0; story-check 0.
>
> Review depth: medium — rebase check by the orchestrator
> Review tokens: not measured
