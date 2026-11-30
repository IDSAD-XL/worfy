# Code story — worfy-limits-ledger 10: Chip-ы доли и доля недели вместо Cost

Kind: pr · Epic: worfy-limits-ledger · Ticket: 10 · PR: - · Language: ru

## 1. Что было не так

Поле Cost шапки Session view показывало доллары только у Orchestrator-а, у остальных Session — прочерк; Node
Orchestrator-а показывал сумму с tooltip-ом «Cost of this Session». Это цена token-ов по прайсу API, а не доля
подписки. Карточка Ticket-а и Node Session доли недели не показывали вовсе, а раздел Assistant-а и Settings →
Assistant считали долю недели только своим методом `cost-share`, хотя учёт (Ticket 07) уже давал оценку по token-ам.

- Требование: [Что происходит](../issues/10-chip-ы-и-доля-недели-вместо-cost.md#что-происходит)

## 2. Слова строки учёта: доля только у работы Claude с оценкой

Code: `src/renderer/canvas/badges/limits-share.ts:83-96` · key lines: 85, 86, 93, 95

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
  `limits-share.css` и проверяет высоту с chip-ом и без. Что chip действительно встал в эту строку на экране,
  проверяет только e2e `test/e2e/limits-share.spec.ts`, локально не запускавшийся.

## 4. Node Orchestrator-а: доля недели вместо суммы, доллары — в tooltip-е

Code: `src/renderer/canvas/nodes/OrchestratorNode.tsx:105-120` · key lines: 107, 111, 113, 116

```tsx
function OrchestratorShare({ view, saved }: { view: OrchestratorView | undefined; saved: string | null | undefined }) {
  const projectId = view?.projectId
  const claude = (view?.vendor ?? UNNAMED_VENDOR) === UNNAMED_VENDOR
  const { row, calibration } = useSessionLimits(projectId, transcriptIdOf(view, saved))
  const cost = view?.costUsd
  useEffect(() => {
    if (projectId !== undefined && cost !== undefined) void refreshLimits(projectId)
  }, [projectId, cost])
  const words = limitsWords(row, calibration, { claude, ...(claude && cost !== undefined ? { dollars: cost } : {}) })
  const lines = words?.lines ?? ['No response of this Session counted yet', ...(claude && cost !== undefined ? [apiDollars(cost)] : [])]
  return (
    <span className="w-mono" data-testid="orchestrator-cost" data-share={words?.share ? 'true' : undefined} title={[`This Session’s share of the week`, ...lines].join('\n')}>
      {view && words ? words.amount : '—'}
    </span>
  )
}
```

- Что делает: показывает долю недели Session Orchestrator-а из строки учёта; доллары CostCounter-а — строкой
  «API-equivalent» в tooltip-е, который начинается с «This Session’s share of the week». Когда цена хода меняется
  (ход закончился), snapshot учёта читается заново. Orchestrator Codex — только token-ы.
- Почему здесь: Ticket называет `OrchestratorNode.tsx` и решение владельца Q2 (а): доллары — в tooltip-е
  «API-equivalent», подпись называет долю, а не цену. `CostCounter` не менялся, как требует Ticket.
- Без него: Node по-прежнему показывал бы цену API под видом расхода подписки.
- Требование: [Решения](../issues/10-chip-ы-и-доля-недели-вместо-cost.md#решения)
- Риски и пробелы test-ов: `test/unit/orchestrator-node.test.tsx` проверяет долю, token-ы без оценки и Codex без
  долларов. testid `orchestrator-cost` сохранён, поэтому e2e `orchestrator.spec.ts` теперь проверяет доллары в
  `title`. Поле Week шапки Session view (`SessionView.tsx`) сделано так же; его проверяет `session-view.test.tsx`.

## 5. Assistant: доля учёта, `cost-share` — запасной

Code: `src/shared/assistant/budget.ts:235-248` · key lines: 241, 244, 245, 246

```ts
/**
 * The shares with the 7-day window's by the Limits ledger (method `ledger`) when its calibration has an estimate of the
 * same window: `k` times the Assistant's calls from the window start to the moment the window's share was read, as the
 * calibration counts them. Without an estimate, or for another window, the `cost-share` estimate stays.
 */
export function withLedgerShare(shares: readonly LimitsShareEstimate[], calibration: ShareEstimate | NoShareEstimate | null, calls: UsageLedger['calls']): LimitsShareEstimate[] {
  if (calibration === null || !calibration.estimate) return [...shares]
  const { since, until } = calibration
  return shares.map((share) => {
    if (share.window !== 'seven_day' || share.since !== since) return share
    const found = shareOf(calibration, windowWeight({ since, until }, [], calls))
    return found === null ? share : { ...share, method: 'ledger', share: found.share }
  })
}
```

- Что делает: заменяет долю 7-дневного окна Assistant-а оценкой учёта (метод `ledger`), когда последняя калибровка
  учёта имеет оценку того же окна (`since` совпадает). Иначе остаётся `cost-share`. Метод доходит до раздела
  Assistant-а (`data-method`) и Settings → Assistant.
- Почему здесь: Ticket называет `src/main/assistant/window/app.ts` и `src/main/assistant/settings/app.ts`; они вызывают
  эту функцию с калибровкой, которую запомнил обработчик `ledger.read` (`src/main/usage/last-calibration.ts`). Почему
  калибровка берётся из последнего ответа, а не читается заново, — не записано; так main не читает транскрипты второй
  раз.
- Без него: Assistant и карточки показывали бы две разные оценки доли одной недели («Риски», «Две оценки доли
  Assistant-а» в spec).
- Требование: [Решения](../issues/10-chip-ы-и-доля-недели-вместо-cost.md#решения)
- Риски и пробелы test-ов: `test/unit/assistant-usage-ledger.test.ts` проверяет замену, запасной `cost-share` без
  оценки и при другом окне. Пока ни один экран не прочитал `ledger.read` после запуска, калибровки нет и Assistant
  показывает `cost-share`.

## 6. Что сознательно не меняли

- `CostCounter` (`src/main/agent/orchestrator.ts`) и цена хода для журнала Assistant-а (`src/main/agent/turn-cost.ts`) —
  как требует Ticket.
- Правила оценки `src/main/usage/service.ts` и `src/shared/ipc/ledger.ts` (Ticket 07) и Work track (Ticket 09).
- `costNumber` в `src/renderer/session/format.ts` остался: его использует `test/unit/animated-number.test.tsx`.
- Строка в `scripts/e2e-specs.table.json` для нового e2e не добавлена: это файл проверки, а не из списка Ticket-а;
  spec без строки запускается всё равно.

## 7. Как проверено

- Сначала падающий test: новые и изменённые test-ы на исходниках origin/main — 18 failed, 2 файла не импортируются
  (`limits-share.test.tsx`, `ledger-last-calibration.test.ts`), exit 1; после кода — зелёные.
- Unit и contract test-ы затронутых модулей: `node scripts/vitest-electron.mjs <66 файлов>` — 1478 passed, exit 0.
- `pnpm lint` — exit 0; `pnpm typecheck` — exit 0; `node scripts/check-feature-docs.mjs` — exit 0.
- e2e `test/e2e/limits-share.spec.ts`, `orchestrator.spec.ts`, `session-view.spec.ts` локально не запускались (правило
  владельца): вердикт — CI.

## Проверить себя

1. Почему chip Session Codex никогда не показывает «≈0%», даже если калибровка недели есть?
   - Ответ: доля считается, только когда `claude` — true, а это требует и не-Codex Session, и вес строки больше нуля;
     иначе `share` — null и chip показывает token-ы.
   - Строки: `src/renderer/canvas/badges/limits-share.ts:85`, `src/renderer/canvas/badges/limits-share.ts:86`
2. Когда раздел Assistant-а всё ещё показывает `cost-share`, хотя учёт уже есть?
   - Ответ: когда последняя калибровка без оценки, или её окно начинается не там же, где 7-дневное окно Assistant-а.
   - Строки: `src/shared/assistant/budget.ts:241`, `src/shared/assistant/budget.ts:244`
3. Откуда Node Orchestrator-а знает, что пора перечитать долю?
   - Ответ: эффект следит за ценой хода CostCounter-а (`costUsd`); она меняется в конце хода, и snapshot учёта
     Project-а читается заново.
   - Строки: `src/renderer/canvas/nodes/OrchestratorNode.tsx:111`
