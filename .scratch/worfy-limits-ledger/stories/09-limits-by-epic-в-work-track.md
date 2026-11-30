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
- Риски и пробелы test-ов: test раунда 2 отдаёт ответ Day раньше ответа Week — ответ Week выброшен; и проверяет, что
  смена периода сразу убирает учёт старого. Мутанты «без проверки `mine`» и «без сброса `limits`» убиты.

## 3. «Limits by Epic» и итог периода — доля этого Project-а

Code: `src/renderer/work-track/SummaryRow.tsx:51-74` · key lines: 53, 55, 63, 64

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
  if (unweighed({ weight, tokens })) return { value: `${tokensText(tokens)} tokens`, words: NO_WEIGHT, title: `${NO_WEIGHT}: tokens only` }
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
  последним, даже если он тяжелее; строка «Other Projects on this Machine» из полос и из итога вычтена. Итог — доля
  этого Project-а и доля потерь cache; без оценки — token-ы и «not enough data yet» с причиной в tooltip-е; если вся
  работа периода — Codex (token-ы без веса), итог — token-ы и «no share». Epic только с работой Codex показывает свои
  token-ы, а не `≈0%` (`valueOf` ниже по файлу).
- Почему здесь: Ticket требует `—` последним, «как у часов», и итог «≈41% of the week · cache losses ≈6%». Вычитать
  чужие Project-ы из итога — решение этого Ticket-а: учёт кладёт их строкой в каждый срез, но Epic-ом этого Project-а
  они не являются. Вес есть только у ответов Claude (`countsOf` в `src/shared/usage/ledger.ts`) — ревью раунда 1.
- Без него: в сводке появилась бы полоса «Other Projects on this Machine» среди Epic-ов, итог смешивал бы чужую работу
  со своей, а Epic Codex показывал бы `≈0%`.
- Требование: [Что строить](../issues/09-limits-by-epic-в-work-track.md#что-строить),
  [Экран](../spec.md#экран)
- Риски и пробелы test-ов: прошлые недели считаются по нынешнему `k` (риск spec-а), test-ом это не проверяется —
  заголовок панели говорит «at this window's rate». Работа Codex внутри смешанного Epic-а в долю не входит: доля
  занижена ровно на неё, отдельной пометки нет.

## 4. Доля строки: у работы Codex — token-ы, без доли и долларов

Code: `src/renderer/work-track/LimitsPanel.tsx:24-34` · key lines: 30, 32, 33

```tsx
/**
 * A row's share and its tooltip. Work with tokens and no weight is Codex's: no share and no API dollars (the ledger
 * weighs only Claude responses). Else the share — none without an estimate — and the tooltip with the API dollars,
 * «API-equivalent», and the spread of the share.
 */
function shareCell(calibration: LedgerCalibration, weight: number, tokens: number): { text: string; title: string } {
  if (unweighed({ weight, tokens })) return { text: '—', title: `${NO_WEIGHT}: tokens only` }
  const share = shareOfWeight(calibration, weight)
  const dollars = `$${weight.toFixed(2)} API-equivalent`
  return share === null ? { text: '—', title: dollars } : { text: percentText(share.share), title: `${dollars} · ${spreadText(share)}` }
}
```

- Что делает: каждая строка вкладок Tickets, Roles, Rounds, Models, Vendors и Cache losses получает долю недели
  (`k` × вес строки) и tooltip с долларами API «API-equivalent» и разбросом; строка с token-ами и без веса — работа
  Codex — получает `—` и tooltip «no share: Codex responses are not weighed: tokens only», без долларов.
- Почему здесь: Ticket называет `LimitsPanel.tsx` (имя — предложение); доля строки — шаг renderer-а по
  `src/shared/ipc/ledger.ts`; доллары только в tooltip-е — решение владельца Q2; у Codex только token-ы и доля чтения
  из cache — spec, раздел Codex; ревью раунда 1 нашло `≈0%` и «$0.00» у строки Codex.
- Без него: строка Vendor-а Codex, модели Codex и Ticket-а, сделанного только Codex, показывали бы `≈0%` и
  «$0.00 API-equivalent» — как будто работа ничего не стоила.
- Требование: [Что строить](../issues/09-limits-by-epic-в-work-track.md#что-строить)
- Риски и пробелы test-ов: правило «вес 0 и token-ы > 0 — это Codex» верно, пока у каждой модели Claude есть цена в
  `response.mjs`; модель Claude без цены тоже получила бы «no share» с текстом про Codex.

## 5. Подсказка Eco mode во вкладке Roles

Code: `src/renderer/work-track/LimitsPanel.tsx:167-179` · key lines: 171, 172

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
  этого Project-а (`openOrchestratorModes` из `src/renderer/autopilot/start-modal.ts`).
- Почему здесь: решение владельца Q6 (а) — «только текст со ссылкой на Modes»; Ticket просит ту же подсказку, что в
  Run history (Ticket 08 идёт параллельно, общий текст пока не вынесен).
- Без него: пункт Ticket-а про подсказку Eco mode не выполнен.
- Требование: [Что строить](../issues/09-limits-by-epic-в-work-track.md#что-строить)
- Риски и пробелы test-ов: test проверяет вызов `openOrchestratorModes` с Project-ом; что меню Modes действительно
  открывается в Session view, проверяют test-ы `start-modal`, не этот.

## 6. Панель Span-а: чьи это token-ы и когда у них нет доли

Code: `src/renderer/work-track/SpanPanel.tsx:108-129` · key lines: 110, 111, 115, 123, 127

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
  // Codex work of any scope — a Run, a Ticket or a Session — has tokens and no weight: no share, whatever the window.
  if (unweighed(view.ledger.total)) return <>{NO_WEIGHT}</>
  if (!calibration.estimate) return <span title={notEnoughText(calibration)}>not enough data yet</span>
  // A Run's estimate is null only for a Run of another Vendor: its responses are not weighed.
  const share = view.run === null ? view.share : view.run.estimate
  if (share === null) return <>{NO_WEIGHT}</>
  return <span title={`${spreadText(share)} · $${view.ledger.total.weight.toFixed(2)} API-equivalent`}>{percentText(share.share)}</span>
}
```

- Что делает: учёт режет по Run-у, Ticket-у и Session, не по Span-у; панель выбирает ближайший scope и пишет над
  числами, чей он. Работа Codex любого scope-а (token-ы без веса) — «no share», и раньше проверки калибровки; у Run-а
  доля берётся из `run.estimate`, null там только у Run-а Codex.
- Почему здесь: Ticket называет `SpanPanel.tsx` и просит «token-ы, долю чтения из cache и оценку доли»; правило
  «оценка null только у Codex Run-а» — Ticket 07 (`src/main/usage/service.ts`, `runEstimate`), бриф велит его не
  менять. Для Session и Ticket service отдаёт `share` = `k` × 0 — ревью раунда 1 нашло «≈0%» у Session Codex.
- Без него: панель Span-а показывала бы token-ы всей Session для Subagent-а с Ticket-ом, а Session или Ticket Codex —
  «Share of the week ≈0%» с «$0.00».
- Требование: [Что строить](../issues/09-limits-by-epic-в-work-track.md#что-строить)
- Риски и пробелы test-ов: token-ы Wave-а — это token-ы всего Run-а; Subagent без Ticket-а показывает свою Session
  целиком. Строка над числами говорит об этом, test проверяет каждую ветку и Codex у Run-а, Session и Ticket-а.

## 7. Потеря cache у ответа Codex ничего не стоит

Code: `src/shared/usage/cache-loss.ts:59-68` · key lines: 64, 65

```ts
/**
 * The weight a loss cost: the written tokens times the write weight less the read weight, in API dollars. A response
 * of another Vendor (a Codex record carries `vendor`) weighs nothing, as in the ledger (countsOf of ledger.ts): the
 * prices are Claude's.
 */
export function lossCostOf(record: UsageRecord & { vendor?: string }): number {
  if ((record.vendor ?? 'claude') !== 'claude') return 0
  const [, , read, write5m, write1h] = pricesOf(record.model)
  return (record.write5m * (write5m - read) + record.write1h * (write1h - read)) * scaleOf(record)
}
```

- Что делает: цена потери считается по ценам Claude только у ответа Claude (без `vendor` или с `claude`); у ответа
  другого Vendor-а — 0. Сама потеря остаётся: число и переписанные token-ы идут во вкладку Cache losses.
- Почему здесь: ревью раунда 1 — `src/main/vendors/codex/items.ts` заполняет `write5m` из `cacheWriteInputTokens`
  Codex, и такая потеря получала цену Claude в «cache losses ≈N%»; правило то же, что `countsOf` в
  `src/shared/usage/ledger.ts`. Файл — модуль Ticket-а 04, вне списка этого Ticket-а; правка поручена Orchestrator-ом.
- Без него: потеря Codex увеличивала бы долю потерь cache в итоге периода и во вкладке Cache losses.
- Требование: [Что строить](../issues/09-limits-by-epic-в-work-track.md#что-строить)
- Риски и пробелы test-ов: пишет ли app-server Codex записи в cache вообще — не подтверждено; test берёт запись Codex
  с `write5m` > 0 и проверяет цену 0 при найденной потере.

## 8. Что сознательно не меняли

- `src/main/usage/service.ts` и `src/shared/ipc/ledger.ts`: правила оценки, «Not counted» и Codex — как их принял
  Ticket 07.
- `src/renderer/flight-recorder/`: ту же ловушку Codex в Run history чинит Ticket 08 (PR #2439).
- `WorkTrackView.tsx`: сводка сама берёт учёт из store и рисует панель под собой, поэтому файл вне списка Ticket-а не
  тронут.
- Тексты долей и token-ов лежат в `store.ts`, а не в `LimitsPanel.tsx`: lint (`react-refresh/only-export-components`)
  не даёт экспортировать функции из файла компонента.

## 9. Как проверено

- Раунд 1: `pnpm test test/unit/work-track-panel.test.tsx` до кода — 6 failed, 10 passed, exit 1; после — 16 passed.
- Раунд 2: 19 test-ов файла панели и 26 test-ов `test/unit/usage-cache-loss.test.ts` — exit 0. Мутанты убиты все
  восемь: без проверки Codex в строках панели, в сводке, в панели Span-а и в `lossCostOf`; без переноса `—` в конец;
  без проверки `mine`; без сброса `limits` при смене периода; без вызова `openOrchestratorModes`.
- Unit и contract test-ы Work track и модуля usage (20 файлов, 406 test-ов) — exit 0; `pnpm lint`, `pnpm typecheck` —
  exit 0; gate fast с временным HOME — exit 0, `[gate] green`.
- e2e `test/e2e/work-track.spec.ts` (четвёртый test, настоящий `ledger.read` на fixture-ах) локально не запускался
  (правило владельца): вердикт — CI.

## Проверить себя

1. Почему итог «≈N% of the week» не равен сумме строки «Other Projects on this Machine» и Epic-ов из учёта?
   - Ответ: итог — доля этого Project-а: вес чужих Project-ов вычитается из итога учёта, а их доля названа только в
     tooltip-е и в панели.
   - Строки: `src/renderer/work-track/SummaryRow.tsx:61`, `src/renderer/work-track/SummaryRow.tsx:62`
2. Что покажет панель Span-а для Session, которую вёл Codex, когда калибровки ещё нет, и почему?
   - Ответ: «no share: Codex responses are not weighed»: проверка веса идёт раньше проверки калибровки, а у работы
     Codex веса нет никогда, так что «not enough data yet» вводило бы в заблуждение.
   - Строки: `src/renderer/work-track/SpanPanel.tsx:123`, `src/renderer/work-track/SpanPanel.tsx:124`
3. Что будет, если учёт периода ответит после того, как пользователь сменил период?
   - Ответ: ответ выброшен: `mine` не равен `asked`, и в store остаётся пусто до ответа на новый период.
   - Строки: `src/renderer/work-track/store.ts:121`

## 10. Что нашёл review и что осталось

> VERIFIED
> Consider: none.
> Noted:
> - `src/renderer/work-track/SummaryRow.tsx:64`: no test holds the branch for a period whose total is Codex only; without it the total would read «≈0% of the week» (low).
> - `src/renderer/work-track/LimitsPanel.tsx:103`: no test holds «—» for a Cache losses cause that is Codex only (low).
> - Outside the diff: `src/shared/usage/share-estimate.mjs:33` `windowWeight` weighs every record with `costOf` whatever its vendor; W stays right only because `src/main/usage/service.ts:315` passes it Claude transcripts alone.
> Dismissed: none.
> Checked: every round-1 high and med fixed and held by a test that fails without it — Codex rows «—» with «no share…» (`LimitsPanel.tsx:30`, test `:340`), Span panel Codex Session/Ticket before «not enough data yet» (`SpanPanel.tsx:123`, test `:459`), Codex-only Epic bar (`SummaryRow.tsx:83`, test `:321`), `lossCostOf` 0 for a non-Claude record (`src/shared/usage/cache-loss.ts:65`, test `usage-cache-loss.test.ts:175`; live Codex records carry `vendor: 'codex'`), no-Epic row last now held (2 tests fail without it), stale period answer and reset held (test `:481`); a mixed Epic or Ticket keeps the Claude share and never shows «≈0%». 8 test files, 194 passed; typecheck, lint exit 0; 9 mutants, 7 caught.
> Review depth: medium — narrow round 2
> Review tokens: 78325

Code: `src/renderer/work-track/SummaryRow.tsx:64-64` · key lines: 64

```tsx
  if (unweighed({ weight, tokens })) return { value: `${tokensText(tokens)} tokens`, words: NO_WEIGHT, title: `${NO_WEIGHT}: tokens only` }
```

Code: `src/renderer/work-track/LimitsPanel.tsx:103-103` · key lines: 103

```tsx
          const share = shareCell(view.calibration, row.cost, row.tokens)
```

Code: `src/shared/usage/share-estimate.mjs:33-33` · key lines: 33

```mjs
  return weight
```

Code: `src/main/usage/service.ts:315-315` · key lines: 315

```ts
      records: [...(windowRead?.usage ?? []), ...others],
```

Code: `src/shared/usage/cache-loss.ts:65-65` · key lines: 65

```ts
  if ((record.vendor ?? 'claude') !== 'claude') return 0
```
