# Code story — worfy-limits-ledger 09: «Limits by Epic» в Work track

Kind: pr · Epic: worfy-limits-ledger · Ticket: 09 · PR: - · Language: ru

## 1. Что было не так

Work track показывал только часы: «Hours by Epic» за Day, Week или Month и панель Span-а. Канал учёта `ledger.read`
(Ticket 07) уже отдавал срезы, потери cache и калибровку `k`, но ни один экран Work track его не читал: доли недели
по Epic-ам, Ticket-ам, ролям и моделям не было видно.

- Требование: [Что происходит](../issues/09-limits-by-epic-в-work-track.md#что-происходит)

## 2. Учёт периода читается рядом с часами, а не после них

Code: `src/renderer/work-track/store.ts:104-123` · key lines: 110, 121

```ts
export async function readWorkTrack(): Promise<void> {
  const state = useWorkTrack.getState()
  if (state.projectId === null) return
  asked += 1
  const mine = asked
  const input = { projectId: state.projectId, period: periodOf(state) }
  await Promise.all([readWork(mine, input), readPeriodLimits(mine, input)])
}

/** The ledger of a Project for a scope: a Span's Ticket, Session or Run (SpanPanel.tsx). */
export function readLimits(projectId: string, scope: LedgerScope): Promise<IpcResult<LedgerView>> {
  return invoke('ledger.read', { projectId, scope })
}

async function readPeriodLimits(mine: number, { projectId, period }: { projectId: string; period: Period }): Promise<void> {
  useWorkTrack.setState({ limitsError: null })
  const answer = await readLimits(projectId, { kind: 'period', period })
  if (mine !== asked) return
  useWorkTrack.setState(answer.ok ? { limits: answer.value } : { limitsError: answer.error })
}
```

- Что делает: при каждом чтении периода store просит `workTrack.read` и `ledger.read` одновременно; ответ учёта
  кладётся в `limits` сам по себе. Счётчик `asked` общий: ответ на старый период или Project выбрасывается.
- Почему здесь: Ticket называет `src/renderer/work-track/store.ts`; почему учёт не ждёт часов (и наоборот) — не
  записано, но учёт читает транскрипты с начала окна и может отвечать дольше.
- Без него: «Limits by Epic» нечем заполнить; при последовательном чтении часы ждали бы token-ов.
- Требование: [Что строить](../issues/09-limits-by-epic-в-work-track.md#что-строить)
- Риски и пробелы test-ов: test проверяет, что учёт спрошен за Week при открытии и за Day после смены периода; гонку
  двух ответов (старый приходит после нового) отдельный test не воспроизводит.

## 3. «Limits by Epic» и итог периода — доля этого Project-а

Code: `src/renderer/work-track/SummaryRow.tsx:50-72` · key lines: 52, 54, 61, 63

```ts
/** The Epics of the Project in the ledger of the period, the heaviest first, the work of no Epic last as «—». */
function limitsByEpic(limits: LedgerView): EpicLimits[] {
  const rows = limits.ledger.epics.filter((row) => row.key !== OTHER_PROJECTS.key)
  const of = (epic: string, row: (typeof rows)[number]): EpicLimits => ({ epic, weight: row.weight, tokens: row.tokens })
  return [...rows.filter((row) => row.key !== NO_EPIC.key).map((row) => of(row.label, row)), ...rows.filter((row) => row.key === NO_EPIC.key).map((row) => of(NO_EPIC_NAME, row))]
}

/** The period's total: this Project's share and its cache losses, or its tokens without an estimate. */
function totalOf(limits: LedgerView): { value: string; words: string; title: string } {
  const { calibration } = limits
  const others = limits.ledger.epics.find((row) => row.key === OTHER_PROJECTS.key)
  const weight = Math.max(0, limits.ledger.total.weight - (others?.weight ?? 0))
  const tokens = Math.max(0, limits.ledger.total.tokens - (others?.tokens ?? 0))
  if (!calibration.estimate) return { value: `${tokensText(tokens)} tokens`, words: 'not enough data yet', title: notEnoughText(calibration) }
  const share = shareOfWeight(calibration, weight)!
  const losses = shareOfWeight(calibration, limits.cacheLosses.total.cost)!
  const elsewhere = others === undefined ? '' : `\nOther Projects on this Machine ${percentText(shareOfWeight(calibration, others.weight)!.share)} more, in the panel.`
  return {
    value: percentText(share.share),
    words: `of the week · cache losses ${percentText(losses.share)}`,
    title: `This Project's share of the 7-day window in this period, ${spreadText(share)}.${elsewhere}\n${LIMITS_TIP}`,
  }
}
```

- Что делает: полосы — Epic-и Project-а в порядке учёта (тяжёлые первыми), «No Epic» переименован в `—` и стоит
  последним; строка «Other Projects on this Machine» из полос и из итога вычтена. Итог — доля этого Project-а и доля
  потерь cache; без оценки — token-ы и «not enough data yet» с причиной в tooltip-е.
- Почему здесь: Ticket требует `—` последним, «как у часов», и итог «≈41% of the week · cache losses ≈6%». Вычитать
  чужие Project-ы из итога — решение этого Ticket-а: учёт кладёт их строкой в каждый срез, но Epic-ом этого Project-а
  они не являются; потери cache учёт считает только по ответам Project-а, так что итог и потери говорят об одном.
- Без него: в сводке появилась бы полоса «Other Projects on this Machine» среди Epic-ов, а итог смешивал бы чужую
  работу со своей.
- Требование: [Что строить](../issues/09-limits-by-epic-в-work-track.md#что-строить),
  [Экран](../spec.md#экран)
- Риски и пробелы test-ов: прошлые недели считаются по нынешнему `k` (риск spec-а), test-ом это не проверяется —
  заголовок панели говорит «at this window's rate».

## 4. Панель периода: вкладки, доллары только в tooltip-е

Code: `src/renderer/work-track/LimitsPanel.tsx:55-75` · key lines: 63, 65, 69, 71

```tsx
function SliceTable({ view, tab }: { view: LedgerView; tab: SliceTab }) {
  const rows = view.ledger[tab]
  if (rows.length === 0) return <p className="w-wt-limits__none">No responses in this period</p>
  const most = Math.max(...rows.map((row) => row.weight), Number.MIN_VALUE)
  return (
    <table className="w-wt-limits__table">
      <tbody>
        {rows.map((row) => {
          const share = shareOfWeight(view.calibration, row.weight)
          return (
            <tr key={row.key} data-testid="work-track-limits-row" data-row-key={row.key} title={rowTitle(row.weight, share)} className={row.key === OTHER_PROJECTS.key ? 'w-wt-limits__others' : undefined}>
              <td className="w-wt-limits__name">{row.label}</td>
              <td className="w-wt-limits__share">
                <span className="w-wt-limits__bar" aria-hidden="true" style={{ width: `${Math.max(2, (row.weight / most) * BAR_PX)}px` }} />
                {share === null ? '—' : percentText(share.share)}
              </td>
              <td className="w-wt-limits__tokens">{tokensText(row.tokens)} tok</td>
              <td className="w-wt-limits__cached">{row.cacheReadShare === null ? '—' : `${cachedText(row.cacheReadShare)} cached`}</td>
            </tr>
          )
        })}
```

- Что делает: строка среза — название, полоса и доля недели (`k` × вес строки), token-ы и доля чтения из cache;
  доллары API — в tooltip-е строки с пометкой «API-equivalent». Чужие Project-ы — одна строка, как её назвал учёт.
- Почему здесь: Ticket называет `LimitsPanel.tsx` (имя — предложение); доля строки — шаг renderer-а по
  `src/shared/ipc/ledger.ts`; доллары только в tooltip-е — решение владельца Q2, одна строка без имён — Q7.
- Без него: щелчок по итогу ничего бы не открывал; вкладки Vendors и Cache losses Ticket требует явно.
- Требование: [Что строить](../issues/09-limits-by-epic-в-work-track.md#что-строить)
- Риски и пробелы test-ов: test проверяет вкладки Tickets, Vendors, Rounds, Models, Roles и Cache losses на готовом
  ответе учёта; что учёт не отдаёт имён чужих Project-ов, проверяет contract test Ticket-а 07, а не этот.

## 5. Подсказка Eco mode во вкладке Roles

Code: `src/renderer/work-track/LimitsPanel.tsx:160-172` · key lines: 164, 165

```tsx
          <TabPanel key={each.id} value={each.id} className="w-wt-limits__body">
            {each.id === 'cache' ? <LossTable view={view} /> : <SliceTable view={view} tab={each.id} />}
            {each.id === 'roles' ? (
              <p className="w-wt-limits__hint" data-testid="work-track-limits-eco">
                {ECO_HINT}{' '}
                <button type="button" className="w-wt-limits__link" title="The Modes menu of the Orchestrator" onClick={() => openOrchestratorModes(view.projectId)}>
                  Modes
                </button>
                .
              </p>
            ) : null}
          </TabPanel>
        ))}
```

- Что делает: под вкладкой Roles — текст про Eco mode и ссылка Modes, которая открывает меню Modes Orchestrator-а
  (`openOrchestratorModes` из `src/renderer/autopilot/start-modal.ts`).
- Почему здесь: решение владельца Q6 (а) — «только текст со ссылкой на Modes»; Ticket просит ту же подсказку, что в
  Run history (Ticket 08 идёт параллельно, общий текст пока не вынесен).
- Без него: пункт Ticket-а про подсказку Eco mode не выполнен.
- Требование: [Что строить](../issues/09-limits-by-epic-в-work-track.md#что-строить)
- Риски и пробелы test-ов: test проверяет текст и кнопку Modes, но не щелчок по ней.

## 6. Панель Span-а: чьи это token-ы

Code: `src/renderer/work-track/SpanPanel.tsx:107-126` · key lines: 109, 110, 114, 123

```tsx
/** Whose tokens the panel shows for a Span, in the ledger's scopes; null — the work of no Session, Ticket or Run. */
function limitsScope(span: Pick<WorkSpan, 'kind' | 'epic' | 'ticket'>, run: string | null, session: string | null, period: WorkTrackView['period']): { scope: LedgerScope; words: string } | null {
  if (run !== null && (span.kind === 'run' || span.kind === 'wave')) return { scope: { kind: 'run', run }, words: 'Limits of the Run' }
  if (span.epic !== undefined && span.ticket !== undefined && /^\d+$/u.test(span.ticket)) {
    const ticket = `${span.epic}/${span.ticket}`
    return { scope: { kind: 'ticket', ticket, period }, words: `Limits of Ticket ${ticket} in this period` }
  }
  if (session !== null) return { scope: { kind: 'session', session, period }, words: 'Limits of the Session in this period' }
  return null
}

/** The share of the week of the ledger's scope: its estimate, or why there is none. */
function ShareOfWeek({ view }: { view: LedgerView }) {
  const { calibration } = view
  if (!calibration.estimate) return <span title={notEnoughText(calibration)}>not enough data yet</span>
  // A Run's estimate is null only for a Run of another Vendor: its responses are not weighed.
  const share = view.run === null ? view.share : view.run.estimate
  if (share === null) return <>no share: Codex responses are not weighed</>
  return <span title={`${spreadText(share)} · $${view.ledger.total.weight.toFixed(2)} API-equivalent`}>{percentText(share.share)}</span>
}
```

- Что делает: учёт режет по Run-у, Ticket-у и Session, не по Span-у; панель выбирает ближайший scope и пишет над
  числами, чей он. Доля Run-а берётся из `run.estimate`: null там только у Run-а Codex, и панель пишет «no share», а
  не «not enough data».
- Почему здесь: Ticket называет `SpanPanel.tsx` и просит «token-ы, долю чтения из cache и оценку доли»; правило
  «оценка null только у Codex Run-а» — Ticket 07 (`src/main/usage/service.ts`, `runEstimate`), бриф велит его не
  менять. Выбор scope-а для Span-а — решение этого Ticket-а: точнее учёт не режет.
- Без него: панель Span-а показывала бы token-ы всей Session для Subagent-а с Ticket-ом или долю 0 у Run-а Codex.
- Требование: [Что строить](../issues/09-limits-by-epic-в-work-track.md#что-строить)
- Риски и пробелы test-ов: token-ы Wave-а — это token-ы всего Run-а; Subagent без Ticket-а показывает свою Session
  целиком. Строка над числами говорит об этом, test проверяет каждую ветку.

## 7. Что сознательно не меняли

- `src/main/usage/service.ts` и `src/shared/ipc/ledger.ts`: правила оценки, «Not counted» и Codex — как их принял
  Ticket 07.
- `WorkTrackView.tsx`: сводка сама берёт учёт из store и рисует панель под собой, поэтому файл вне списка Ticket-а не
  тронут.
- Тексты долей и token-ов лежат в `store.ts`, а не в `LimitsPanel.tsx`: lint (`react-refresh/only-export-components`)
  не даёт экспортировать функции из файла компонента.

## 8. Как проверено

- `pnpm test test/unit/work-track-panel.test.tsx` до кода: 6 failed, 10 passed, exit 1; после — 16 passed, exit 0.
- Unit и contract test-ы модуля (work-track-panel, work-track-view, work-track-lanes, work-track-summary,
  work-track-status-value, palette-commands, flight-recorder-view, open-layers, error-boundary, work-track-*,
  usage-service) — exit 0.
- `pnpm lint`, `pnpm typecheck` — exit 0; gate fast с временным HOME — exit 0, `[gate] green`.
- e2e `test/e2e/work-track.spec.ts` (четвёртый test, настоящий `ledger.read` на fixture-ах) локально не запускался
  (правило владельца): вердикт — CI.

## Проверить себя

1. Почему итог «≈N% of the week» не равен сумме строки «Other Projects on this Machine» и Epic-ов из учёта?
   - Ответ: итог — доля этого Project-а: вес чужих Project-ов вычитается из итога учёта, а их доля названа только в
     tooltip-е и в панели.
   - Строки: `src/renderer/work-track/SummaryRow.tsx:60`, `src/renderer/work-track/SummaryRow.tsx:61`
2. Что панель Span-а покажет для Wave-а Run-а Codex при готовой калибровке и почему не «not enough data yet»?
   - Ответ: token-ы Run-а и «no share»: `run.estimate` null только у Run-а Codex, а «not enough data yet» — только когда
     у калибровки нет оценки.
   - Строки: `src/renderer/work-track/SpanPanel.tsx:121`, `src/renderer/work-track/SpanPanel.tsx:123`
3. Что будет, если учёт периода ответит после того, как пользователь сменил период?
   - Ответ: ответ выброшен: `mine` не равен `asked`, и в store остаётся пусто до ответа на новый период.
   - Строки: `src/renderer/work-track/store.ts:121`
