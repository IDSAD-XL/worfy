# Code story — worfy-limits-ledger 10: Chip-ы доли и доля недели вместо Cost

Kind: pr · Epic: worfy-limits-ledger · Ticket: 10 · PR: - · Language: ru

## 1. Что было не так

Поле Cost шапки Session view показывало доллары только у Orchestrator-а, у остальных Session — прочерк; Node
Orchestrator-а показывал сумму с tooltip-ом «Cost of this Session». Это цена token-ов по прайсу API, а не доля
подписки. Карточка Ticket-а и Node Session доли недели не показывали вовсе, а раздел Assistant-а и Settings →
Assistant считали долю недели только своим методом `cost-share`, хотя учёт (Ticket 07) уже давал оценку по token-ам.

- Требование: [Что происходит](../issues/10-chip-ы-и-доля-недели-вместо-cost.md#что-происходит)

## 2. Слова строки учёта: доля только у работы Claude с оценкой

Code: `src/renderer/canvas/badges/limits-share.ts:86-99` · key lines: 88, 89, 96, 98

```ts
export function limitsWords(row: LedgerRow | undefined, calibration: LedgerCalibration | undefined, options: LimitsWordsOptions = {}): LimitsWords | null {
  if (row === undefined || row.tokens <= 0) return null
  const claude = (options.claude ?? true) && row.weight > 0
  const share = claude ? shareFor(row.weight, calibration) : null
  const cached = row.cacheReadShare === null ? null : `${Math.round(row.cacheReadShare * 100)}% cached`
  const lines: string[] = []
  if (share !== null && calibration?.estimate === true) lines.push(`${approxShare(share)} of the week: an estimate from tokens at this window’s rate (week at ${shareText(calibration.utilization)})`)
  else if (claude) lines.push(`No share of the week yet: ${why(calibration)}`)
  else lines.push('No share of Claude’s week: Codex work, or responses with no API price, weigh nothing in it')
  lines.push(`${tokensShort(row.tokens)} tokens${row.cacheReadShare === null ? '' : ` · ${Math.round(row.cacheReadShare * 100)}% of the context read from the prompt cache`}`)
  if (claude) lines.push(apiDollars(options.dollars ?? row.weight))
  lines.push(`The last ${LIMITS_DAYS} days`)
  return { amount: share === null ? `${tokensShort(row.tokens)} tokens` : approxShare(share), share: share !== null, cached, lines }
}
```

- Что делает: из строки учёта (Ticket-а или Session) и калибровки окна делает текст chip-а и строки tooltip-а. Доля
  «≈N%» — только когда у строки есть вес и у калибровки есть оценка; иначе — token-ы. Доллары «API-equivalent» —
  только у работы Claude. Session Codex (`claude: false`) и строка без веса не получают ни доли, ни «≈0%», ни долларов.
- Почему здесь: Ticket называет `src/renderer/canvas/badges/LimitsShare.tsx`; функция слов лежит рядом, в `.ts`, потому
  что lint (`react-refresh/only-export-components`) не даёт экспортировать функции из файла компонента. Те же слова
  читают chip, Node Orchestrator-а и поле Week шапки Session view.
- Без него: у Codex работы с нулевым весом chip показал бы «≈0%» и «$0.00 API-equivalent» — ложную оценку.
- Требование: [Что строить](../issues/10-chip-ы-и-доля-недели-вместо-cost.md#что-строить)
- Риски и пробелы test-ов: `test/unit/limits-share.test.tsx` проверяет Claude с оценкой, без оценки, Codex с нулевым и
  с ненулевым весом (`claude: false`). Snapshot учёта — один на Project за 28 дней и обновляется раз в 120 с, пока
  окно в фокусе: доля на карточке отстаёт от только что закончившегося хода до двух минут.

## 3. Строка под chip — только у карточки, которую называет snapshot

Code: `src/renderer/canvas/ticket-card.ts:78-84` · key lines: 84

```ts
/**
 * A Ticket the Limits ledger has tokens for draws the chip of its share of the week (badges/LimitsShare.tsx,
 * worfy-limits-ledger ticket 10) on a line of its own under the badges and actions: 2 px and the 16 px chip
 * (badges/limits-share.css). The chip comes from the ledger's snapshot, not from the Ticket, so only a card the snapshot
 * names gets the room (`limits`, from limitsLinesOf of badges/limits-share.ts).
 */
export const LIMITS_LINE = 2 + 16
```

- Что делает: высота карточки растёт на 18 px, только когда `limits` карточки — true. Значение приходит из
  `limitsLinesOf(snapshot)` через `sources/epics.ts` и `epic-layout.ts`, как число chip-ов ревью у `REVIEW_LINE`.
- Почему здесь: Ticket называет `src/renderer/canvas/ticket-card.ts` и требует строку «только у карточки, которую
  называет snapshot учёта, как у chip-ов ревью».
- Без него: chip лёг бы поверх нижнего края карточки или раздвинул бы её, а раскладка Epic-а (ELK) считала бы
  прежнюю высоту — соседние карточки наехали бы друг на друга.
- Требование: [Что строить](../issues/10-chip-ы-и-доля-недели-вместо-cost.md#что-строить)
- Риски и пробелы test-ов: `test/unit/ticket-card.test.tsx` сверяет `LIMITS_LINE` с `padding-bottom` в
  `limits-share.css` и проверяет высоту с chip-ом и без; `test/unit/limits-share.test.tsx` проверяет, что источник
  Epic-ов (`sources/epics.ts`) даёт строку только карточке из snapshot-а. Что chip действительно встал в эту строку на
  экране, проверяет только e2e `test/e2e/limits-share.spec.ts`, локально не запускавшийся.

## 4. Node Orchestrator-а: chip доли вместо суммы, доллары — в tooltip-е

Code: `src/renderer/canvas/nodes/OrchestratorNode.tsx:107-135` · key lines: 109, 114, 117, 128, 132

```tsx
function OrchestratorShare({ view, saved }: { view: OrchestratorView | undefined; saved: string | null | undefined }) {
  const projectId = view?.projectId
  const claude = (view?.vendor ?? UNNAMED_VENDOR) === UNNAMED_VENDOR
  const session = transcriptIdOf(view, saved)
  const { row, calibration } = useSessionLimits(projectId, session)
  const cost = view?.costUsd
  useEffect(() => {
    if (projectId !== undefined && cost !== undefined) void refreshLimits(projectId)
  }, [projectId, cost])
  const [want, setWant] = useState(false)
  const details = useLimitsDetails(projectId ?? '', sessionScope(session ?? ''), want && projectId !== undefined && row !== undefined)
  const words = limitsWords(row, calibration, { claude, ...(claude && cost !== undefined ? { dollars: cost } : {}) })
  const lines = words?.lines ?? ['No response of this Session counted yet', ...(claude && cost !== undefined ? [apiDollars(cost)] : [])]
  // What LimitsShare.tsx adds for a Session on hover: its rounds, roles, models and cache losses.
  const more = words === null ? [] : details === undefined ? (want ? ['Counting the rounds, roles, models and cache losses…'] : []) : detailLines(details)
  const shown = view !== undefined && words !== null
  return (
    <span
      className={shown ? 'w-mono w-limits-share' : 'w-mono'}
      data-testid="orchestrator-cost"
      data-share={words?.share ? 'true' : undefined}
      title={[shareHeading(claude), ...lines, ...more].join('\n')}
      onPointerEnter={() => setWant(true)}
      onFocus={() => setWant(true)}
    >
      {shown ? chipText(words) : '—'}
    </span>
  )
}
```

- Что делает: показывает chip Session Orchestrator-а, как на Node Session: доля недели и доля чтения из cache
  (`≈15% · 95% cached`), без оценки — token-ы. Доллары CostCounter-а — строкой «API-equivalent» в tooltip-е; при
  наведении tooltip добавляет первый проход и доработку, роли, модели и потери cache этой Session, как
  `LimitsShare.tsx`. Когда цена хода меняется (ход закончился), snapshot учёта читается заново. У Orchestrator-а Codex
  — только token-ы, и первая строка tooltip-а «This Session’s tokens» (`shareHeading`), без «of the week» и без «$».
- Почему здесь: Ticket называет `OrchestratorNode.tsx`; пункт 1 «Готово, когда» требует chip «≈ · cached» на Node
  Orchestrator-а, решение владельца Q2 (а) — доллары в tooltip-е «API-equivalent». `CostCounter` не менялся, как
  требует Ticket.
- Без него: Node по-прежнему показывал бы цену API под видом расхода подписки, а Orchestrator Codex с известной ценой
  получил бы «$0.0125 API-equivalent».
- Требование: [Готово, когда](../issues/10-chip-ы-и-доля-недели-вместо-cost.md#готово-когда)
- Риски и пробелы test-ов: `test/unit/orchestrator-node.test.tsx` проверяет chip, детали при наведении, token-ы без
  оценки, Codex со строкой учёта и Codex без неё (с ценой 0.0125 — ни «$», ни «of the week»). Поле Week шапки Session
  view (`SessionView.tsx`) проверяет vendor так же; его Codex-случаи — в `session-view.test.tsx`. testid
  `orchestrator-cost` сохранён, поэтому e2e `orchestrator.spec.ts` проверяет доллары в `title`.

## 5. Assistant: доля учёта, которая растёт с каждым вызовом; `cost-share` — запасной

Code: `src/shared/assistant/budget.ts:235-249` · key lines: 242, 245, 246, 247

```ts
/**
 * The shares with the 7-day window's by the Limits ledger (method `ledger`) when its calibration has an estimate of the
 * same window: `k` — the window's rate per API dollar, as the calibration found it — times the Assistant's calls from
 * the window start up to `now`. So the share grows with each call made after the calibration was read, as `cost-share`
 * did, and never goes above the window's own share. Without an estimate, or for another window, `cost-share` stays.
 */
export function withLedgerShare(shares: readonly LimitsShareEstimate[], calibration: ShareEstimate | NoShareEstimate | null, calls: UsageLedger['calls'], now: number): LimitsShareEstimate[] {
  if (calibration === null || !calibration.estimate) return [...shares]
  const { since } = calibration
  return shares.map((share) => {
    if (share.window !== 'seven_day' || share.since !== since) return share
    const found = shareOf(calibration, windowWeight({ since, until: now }, [], calls))
    return found === null ? share : { ...share, method: 'ledger', share: Math.min(found.share, share.utilization) }
  })
}
```

- Что делает: заменяет долю 7-дневного окна Assistant-а оценкой учёта (метод `ledger`), когда последняя калибровка
  учёта имеет оценку того же окна (`since` совпадает): `k` калибровки умножается на вызовы Assistant-а от начала окна
  до сейчас, не выше доли самого окна. Иначе остаётся `cost-share`. Обе панели берут результат из одной функции
  `assistantShares()` (`src/main/assistant/window/app.ts`); метод доходит до раздела Assistant-а (`data-method`) и
  Settings → Assistant.
- Почему здесь: Ticket называет `src/main/assistant/window/app.ts` и `src/main/assistant/settings/app.ts`; калибровку
  запоминает обработчик `ledger.read` (`src/main/usage/last-calibration.ts`), а окно читает её раз в 120 с и только в
  фокусе главного окна. Поэтому вызовы считаются до `now`, а не до `until` калибровки: иначе доля застыла бы на
  последнем чтении учёта (замечание review раунда 1).
- Без него: Assistant и карточки показывали бы две разные оценки доли одной недели («Риски», «Две оценки доли
  Assistant-а» в spec); с `until` калибровки — долю, которая не растёт, пока главное окно не в фокусе.
- Требование: [Решения](../issues/10-chip-ы-и-доля-недели-вместо-cost.md#решения)
- Риски и пробелы test-ов: `test/unit/assistant-usage-ledger.test.ts` проверяет замену, рост после калибровки ($1,
  затем ещё $2 — с ≈5% до ≈15%), потолок доли окна и запасной `cost-share`; `test/unit/assistant-window-app.test.ts`
  проверяет то же через `appAssistantWindow().view()` и `appAssistantSettings().view()`. Пока ни один экран не прочитал
  `ledger.read` после запуска, калибровки нет и Assistant показывает `cost-share`. Если `k` устарел (неделя пошла
  быстрее), доля растёт по старой ставке до следующего чтения учёта.

## 6. Что сознательно не меняли

- `CostCounter` (`src/main/agent/orchestrator.ts`) и цена хода для журнала Assistant-а (`src/main/agent/turn-cost.ts`) —
  как требует Ticket.
- Правила оценки `src/main/usage/service.ts` и `src/shared/ipc/ledger.ts` (Ticket 07) и Work track (Ticket 09).
- `costNumber` убран из `src/renderer/session/format.ts`: в `src/` его больше никто не вызывал; правило округления
  осталось в `test/unit/animated-number.test.tsx`, рядом с проверкой `AnimatedNumber`.
- Строка в `scripts/e2e-specs.table.json` для нового e2e не добавлена: это файл проверки, а не из списка Ticket-а;
  spec без строки запускается всё равно.

## 7. Как проверено

- Сначала падающий test: новые и изменённые test-ы на исходниках origin/main — 18 failed, 2 файла не импортируются
  (`limits-share.test.tsx`, `ledger-last-calibration.test.ts`), exit 1; после кода — зелёные.
- Раунд 1 review: 12 мутантов (доля до `until` калибровки, без потолка, прежний `ledger.limitsShare` в каждой из двух
  панелей, `words.amount` вместо chip-а, без деталей, `claude = true` и доллары без проверки vendor на Node и в шапке,
  заголовок без проверки vendor, карточки без `limits`) — все убиты.
- Unit и contract test-ы затронутых модулей: `node scripts/vitest-electron.mjs <66 файлов>` — 1484 passed, exit 0.
- `pnpm lint` — exit 0; `pnpm typecheck` — exit 0; `node scripts/check-feature-docs.mjs` — exit 0.
- e2e `test/e2e/limits-share.spec.ts` (Epic — из stand-in-а `epic-status`, как в других spec-ах Epic-ов),
  `orchestrator.spec.ts`, `session-view.spec.ts` локально не запускались (правило владельца): вердикт — CI.

## Проверить себя

1. Почему chip Session Codex никогда не показывает «≈0%», даже если калибровка недели есть?
   - Ответ: доля считается, только когда `claude` — true, а это требует и не-Codex Session, и вес строки больше нуля;
     иначе `share` — null и chip показывает token-ы.
   - Строки: `src/renderer/canvas/badges/limits-share.ts:88`, `src/renderer/canvas/badges/limits-share.ts:89`
2. Почему доля Assistant-а растёт, даже если главное окно давно не читало учёт?
   - Ответ: вызовы Assistant-а считаются от начала окна до `now`, а калибровка даёт только ставку `k`; доля не выше доли
     самого окна.
   - Строки: `src/shared/assistant/budget.ts:246`, `src/shared/assistant/budget.ts:247`
3. Что увидит пользователь в tooltip-е Node Orchestrator-а Codex, который учёт ещё не посчитал, но у которого есть цена?
   - Ответ: «This Session’s tokens» и «No response of this Session counted yet» — без «$» и без «of the week»: и
     заголовок, и строка долларов зависят от `claude`.
   - Строки: `src/renderer/canvas/nodes/OrchestratorNode.tsx:119`, `src/renderer/canvas/nodes/OrchestratorNode.tsx:128`

## 8. Что нашёл review и что осталось

> VERIFIED
> Consider: none.
> Noted:
> - `test/e2e/limits-share.spec.ts:31`: `const removeDir =(dir: string)` misses a space after `=`; lint has no formatting check (low).
> Dismissed: none.
> Checked: every round-1 med fixed and held by a test that fails without it — the Assistant share counts calls up to now, capped at the window's `utilization` (`src/shared/assistant/budget.ts:241-249`; `assistant-usage-ledger.test.ts:213`, `assistant-window-app.test.ts:103`); both Assistant panels take the ledger share (`window/app.ts:101`, `settings/app.ts:41` — plain `ledger.limitsShare` gives `cost-share 40` against `ledger 15`); the Orchestrator Node chip with the detail tooltip (`OrchestratorNode.tsx:107-135`, `orchestrator-node.test.tsx:119`); the Codex check on the Node and the Session header (`orchestrator-node.test.tsx:147`, `session-view.test.tsx:789`). The windows-e2e fix by reading: the `bin/epic-status` stand-in matches `binding.spec.ts:94-117` and the app looks there first (`src/main/harness/locate.ts:70`); expected «≈15%», «90% cached» and `/Models: claude-opus-5-5/` hold for the fixture. The Assistant share can exceed neither the window nor a window the calibration does not cover (`share.since !== since` keeps cost-share). 7 unit files 161 passed; typecheck, eslint exit 0; 12 mutants, 12 caught.
> Review depth: medium — narrow round 2
> Review tokens: 89020
>
> Rebase re-check (orchestrator): head 360921678567c176b6a79b59c4cef142180ccc4b is 2aa34bf9d rebased on main after ticket 11 (#2441); git range-diff: commits 2–5 identical, commit 1 differs only by ticket 11's context (the ledger.cache handler in src/main/ipc/ledger.ts, its lines in docs/features/sessions.md), one new commit gives the test stand-in in test/unit/ledger-last-calibration.test.ts the cache read; the round-2 verdict stands. Implementer after rebase: 72 unit+contract files 1574 passed, typecheck, lint, check-feature-docs, gate fast green.

Code: `test/e2e/limits-share.spec.ts:31-31` · key lines: 31

```ts

```

Code: `src/shared/assistant/budget.ts:241-249` · key lines: 241

```ts
export function withLedgerShare(shares: readonly LimitsShareEstimate[], calibration: ShareEstimate | NoShareEstimate | null, calls: UsageLedger['calls'], now: number): LimitsShareEstimate[] {
  if (calibration === null || !calibration.estimate) return [...shares]
  const { since } = calibration
  return shares.map((share) => {
    if (share.window !== 'seven_day' || share.since !== since) return share
    const found = shareOf(calibration, windowWeight({ since, until: now }, [], calls))
    return found === null ? share : { ...share, method: 'ledger', share: Math.min(found.share, share.utilization) }
  })
}
```

Code: `src/main/harness/locate.ts:70-70` · key lines: 70

```ts
  const checked: HarnessLocation['checked'] = [join(legacyBin, 'epic-status'), join(pluginBin, 'epic-status')]
```
