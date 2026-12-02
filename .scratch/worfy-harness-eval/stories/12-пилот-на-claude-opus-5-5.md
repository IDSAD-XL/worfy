# Code story — worfy-harness-eval 12: Пилот на `claude-opus-5-5` на подписке: все ветки, отчёт, публикация после поиска секретов

Kind: pr · Epic: worfy-harness-eval · Ticket: 12 · PR: - · Language: ru

## 1. Что было не так

Runner пишет записи о run-ах, но отчёта пилота и правила перерасхода из них никто не собирал. PR — только код этой
части, до данных: run-ов нет, Ticket-ы 12 и 13 не закрываются.

- Требование: [Что строить](../issues/12-пилот-на-claude-opus-5-5.md#что-строить)

## 2. Что засчитывается, а что становится отклонением

Code: `scripts/eval-pilot/report.mjs:309-325` · key lines: 310, 311, 314, 316, 324

```js
    if (last.status === 'counted' && last.model === null) fail(`${last.key}: the run is counted and has no model`)
    if (last.status === 'counted' && last.cost_usd === 0) fail(`${last.key}: the run is counted and its cost_usd is 0`)
    last.counts = true
    entry.run = last
    const which = `${last.key} (${entry.task} ${entry.branch} #${entry.index + 1}, ${last.status})`
    if (costUnknown(last)) deviations.push(`${which}: its cost is unknown, its last turn has no result event; no price holds it`)
    const spec = specs[entry.task] ?? fail(`${entry.task} has no score.json`)
    if (last.outcome === null) {
      deviations.push(`${which} counts by the rule and was not scored; no rate holds it`)
      return
    }
    checkOutcome(last, spec, last.key)
    const success = successOf(entry.family, spec)
    for (const metric of new Set([freeze.families[entry.family].headline ?? success, success])) {
      if (!Object.hasOwn(spec, metric)) fail(`${entry.task}: its score.json has no metric ${metric}`)
      if (last.outcome[metric] === null) deviations.push(`${which}: ${metric} is unknown (a check could not tell); the rate of ${metric} does not hold it`)
    }
```

- Что делает: засчитывает последнюю попытку run-а; странное поле — ошибка, а чего записи не дают правилу — отклонение,
  с которым отчёт без `--allow-deviations` не пишется.
- Почему здесь: пункт 6 правила анализа `scripts/eval-pilot/tasks/FREEZE.md`; файл отчёта Ticket не называет.
- Без него: оборванный run с ценой 0 или без исхода молча занизил бы цену или долю.
- Требование: [Test-ы](../issues/12-пилот-на-claude-opus-5-5.md#test-ы)
- Риски и пробелы test-ов: этот же PR меняет runner (`scripts/eval-pilot.mjs`, `notScored`): `timeout` и `error`
  scorer теперь считает по оставленной рабочей папке; без trace-а или без папки run остаётся отклонением.

## 3. Test Cochran–Mantel–Haenszel по задачам

Code: `scripts/eval-pilot/report.mjs:112-124` · key lines: 118, 119, 120, 122

```js
export function cmh(tables) {
  let delta = 0
  let variance = 0
  for (const [a1, a0, b1, b0] of tables) {
    const [a, b, ones, zeros] = [a1 + a0, b1 + b0, a1 + b1, a0 + b0]
    const n = a + b
    if (ones === 0 || zeros === 0 || a === 0 || b === 0) continue
    delta += a1 - (a * ones) / n
    variance += (a * b * ones * zeros) / (n * n * (n - 1))
  }
  const statistic = variance > 0 ? delta ** 2 / variance : null
  return { delta, variance, statistic, p: statistic === null ? null : chiSquare1P(statistic) }
}
```

- Что делает: двусторонний test без поправки на непрерывность; таблица с одним исходом ничего не добавляет.
- Почему здесь: пункт 4 правила анализа; в `scripts/eval-outcome-stats.mjs` такого test-а нет, `holm` и `quantile`
  взяты оттуда.
- Без него: у семейства не было бы p-value, а у пяти семейств — поправки Holm.
- Требование: [Что строить](../issues/12-пилот-на-claude-opus-5-5.md#что-строить)
- Риски и пробелы test-ов: сверено с опубликованным UCBAdmissions; на данных пилота не запускалось — их ещё нет.

## 4. Правило перерасхода на простом запросе

Code: `scripts/eval-pilot/overspend.mjs:79-93` · key lines: 83, 86, 88, 90, 91

```js
export function simpleOverspend({ worfy, bare }) {
  const [a, b] = [medianCost('worfy', worfy), medianCost('bare-bypass', bare)]
  const ratio = a.known === null || b.known === null ? null : a.known / b.known
  const unknown = a.unknown + b.unknown
  const over = (value) => value > OVERSPEND_FACTOR * (1 + RATIO_TOLERANCE)
  const atLeast = a.low / b.high
  const causes = []
  if (over(atLeast)) causes.push({ kind: 'cost', ratio, ...(unknown ? { atLeast } : {}) })
  const subagents = [...new Set(worfy.flatMap((run) => run.subagents))]
  if (subagents.length > 0 && bare.some((run) => run.correct === true && run.subagents.length === 0)) causes.push({ kind: 'subagent', subagents })
  const gates = worfy.filter((run) => run.gates > 0).length
  if (gates > 0 && bare.some((run) => run.correct === true && run.gates === 0)) causes.push({ kind: 'gate', runs: gates })
  const undecided = causes.length === 0 && over(a.high / b.low)
  return { overspend: undecided ? null : causes.length > 0, ratio, unknown, causes }
}
```

- Что делает: сравнивает медианы цены и ищет subagent или gate там, где ветка без plugin-а ответила верно без них.
  Неизвестная цена берётся дважды: известная часть и бесконечность; разные итоги — «не решено» (`null`).
- Почему здесь: место `scripts/eval-pilot/overspend.mjs` назвал Ticket 13.
- Без него: перерасход решался бы на глаз.
- Требование: [Что строить](../issues/13-замер-расхода.md#что-строить)
- Риски и пробелы test-ов: gate ищется в Bash-командах trace-а по тексту; gate, запущенный из скрипта, не виден.

## 5. Цена run-а — бегущая сумма Session

Code: `scripts/eval-pilot/lib.mjs:437-445` · key lines: 440, 442, 444

```js
export function runCostUsd(events) {
  const totals = new Map() // Session id → { done: the counters that ended, last: the running one }
  for (const e of events) {
    if (e.type !== 'result' || !(e.total_cost_usd > 0)) continue
    const { done, last } = totals.get(e.session_id) ?? { done: 0, last: 0 }
    totals.set(e.session_id, { done: e.total_cost_usd < last ? done + last : done, last: e.total_cost_usd })
  }
  return [...totals.values()].reduce((sum, { done, last }) => sum + done + last, 0)
}
```

- Что делает: берёт последнее значение `total_cost_usd` в Session; меньшее значение — счётчик начался заново, и оно
  прибавляется; 0 не значит ничего.
- Почему здесь: runner брал сумму всех result-ов в той же функции `runTotals`; ревью первого круга показало двойной счёт.
- Без него: run с двумя result-ами одной Session стоил бы вдвое дороже.
- Требование: [Что строить](../issues/12-пилот-на-claude-opus-5-5.md#что-строить)
- Риски и пробелы test-ов: счётчик, который начался заново и обогнал прежний, неотличим от бегущей суммы.

## 6. Как проверено

Contract test-ы `test/contract/eval-pilot-report.test.ts` и `test/contract/eval-pilot-overspend.test.ts` на записях в
форме runner-а; `pnpm lint` и `pnpm typecheck` — exit 0.

## Проверить себя

1. Почему отчёт не пишется, если run с `timeout` не получил исхода?
   - Ответ: правило считает такой run с исходом scorer-а; без исхода это отклонение, и его нужно разрешить явно.
   - Строки: `scripts/eval-pilot/report.mjs:316-319`
2. Почему ровно двойная цена — не перерасход?
   - Ответ: сравнение строгое: больше чем в 2 раза, с допуском 1e-9 на округление отношения.
   - Строки: `scripts/eval-pilot/overspend.mjs:83-83`
