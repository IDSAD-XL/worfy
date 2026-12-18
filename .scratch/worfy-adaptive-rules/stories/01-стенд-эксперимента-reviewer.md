# Code story — worfy-adaptive-rules 01: Стенд эксперимента Reviewer — снимки 40 PR, известные ошибки, токены и цена

Kind: pr · Epic: worfy-adaptive-rules · Ticket: 01 · PR: - · Language: ru

## 1. Что было не так

Стенда, который гоняет одного Reviewer по историческому снимку PR и сравнивает его находки с разметкой, не было.
Эксперимент Epic-а (контроль и варианты C1, A4, C4) платный: каждый запуск тратит подписку, а предел бюджета —
единственная защита.

- Требование: [Что происходит](../issues/01-стенд-эксперимента-reviewer.md#что-происходит)

## 2. Предел бюджета проверяется до любого вызова

Code: `scripts/eval-review.mjs:144-152` · key lines: 144, 145, 147, 152

```js
if (options.costs.length === 0) usage(`--max-cost-usd <usd> is required: every run is paid`)
if (options.costs.length > 1) usage(`--max-cost-usd is given ${options.costs.length} times; give it once`)
const limitUsd = parseCost(options.costs[0])
if (limitUsd === null) usage(`--max-cost-usd takes a plain decimal above 0 and at most ${COST_CEILING_USD}, not "${options.costs[0]}"`)
if (options.variants.length === 0) usage('give at least one --variant')
const names = options.variants.map((v) => v.name)
if (new Set(names).size !== names.length) usage('two variants have the same name')
if (!SNAPSHOTS.includes(options.snapshot)) usage(`--snapshot takes ${SNAPSHOTS.join(' or ')}, not "${options.snapshot}"`)
if (!options.dryRun && process.env.CI !== undefined) usage('CI is in the environment: the stand makes paid calls and never runs in CI (a --dry-run does)')
```

- Что делает: без `--max-cost-usd`, с ним дважды, с нулём или больше 300 USD (`parseCost`) скрипт выходит с кодом 2;
  в CI отказывает так же. Всё это — до чтения разметки и до `claude --help`.
- Почему здесь: Ticket требует обязательный предел с потолком 300 и отказ в CI с кодом 2; проверка стоит сразу за
  разбором аргументов, так что ни одна ветка кода до вызова не доходит без предела.
- Без него: опечатка в нулях или забытый предел дошли бы до платного вызова.
- Требование: [Что делаем, п. 2 и 3](../issues/01-стенд-эксперимента-reviewer.md#что-делаем)
- Риски и пробелы test-ов: `--dry-run` в CI разрешён намеренно (он ничего не зовёт); test на это не написан.

## 3. Остановка до запуска, который может превысить предел

Code: `scripts/eval-review/lib.mjs:183-186` · key lines: 185

```js
export function budgetAllows(spent, dearest, limit) {
  const remaining = Math.max(0, limit - spent)
  return { go: spent < limit && spent + dearest <= limit, remaining }
}
```

- Что делает: запуск идёт, только если потраченное плюс самый дорогой запуск до сих пор не больше предела; остаток
  уходит в строку остановки `results.stopped`.
- Почему здесь: правило бюджета названо в Ticket-е дословно; чистая функция в `lib.mjs`, место — из «Где в коде».
- Без него: стенд остановился бы только после превышения, на запуске, который его перешёл.
- Требование: [Что делаем, п. 2](../issues/01-стенд-эксперимента-reviewer.md#что-делаем)
- Риски и пробелы test-ов: первый запуск ничем не ограничен, кроме `--max-budget-usd` самого `claude`, если его
  называет `claude --help`; работает ли этот флаг у установленного `claude`, проверено только на поддельном.

## 4. Совпадение находки с известной ошибкой

Code: `scripts/eval-review/lib.mjs:260-266` · key lines: 261, 264

```js
export function finds(finding, defect) {
  if (!COUNTED_SEVERITIES.includes(finding.severity)) return false
  return (Array.isArray(defect) ? defect : [defect]).some((text) => {
    const place = parsePlace(text)
    return sameFile(finding.path, place.path) && (place.line === null || Math.abs(finding.line - place.line) <= LINE_TOLERANCE)
  })
}
```

- Что делает: находка `high` или `med` находит ошибку, если хвост пути совпадает и строка не дальше 15; у места без
  строки хватает файла. Ошибка с несколькими местами (PR 1910, 2602, 2637) найдена любым из них.
- Почему здесь: правило совпадения записано в spec-е («Решено при нарезке», контроль эксперимента) и в Ticket-е.
- Без него: долю найденных ошибок нечем было бы считать.
- Требование: [Что делаем, п. 5](../issues/01-стенд-эксперимента-reviewer.md#что-делаем)
- Риски и пробелы test-ов: находка, где путь и строка записаны не в форме `path:line: [severity]`, не читается вовсе.

## 5. Условие остановки варианта

Code: `scripts/eval-review/lib.mjs:300-319` · key lines: 305, 318

```js
      const theirs = controlKeys.get(pr)
      if (!theirs) continue
      controlFound += theirs.size
      for (const key of theirs) if (found.has(key)) kept++
    }
    const lost = controlFound - kept
    const all = runs.filter((r) => r.variant === name)
    out[name] = {
      runs: mine.length,
      known_found: mine.reduce((n, r) => n + r.found.length, 0),
      control_found: controlFound,
      lost,
      share: controlFound === 0 ? null : kept / controlFound,
      new: mine.reduce((n, r) => n + r.new.length, 0),
      cost_usd: sum(all.map((r) => r.cost_usd)),
      tokens: sum(all.map((r) => r.tokens?.total)),
      duration_ms: sum(all.map((r) => r.duration_ms)),
    }
    if (name !== control && lost * 10 > controlFound) stop.push(`stop: ${name}`)
  }
```

- Что делает: по PR, где засчитаны и вариант, и контроль, считает, сколько ошибок, найденных контролем, вариант
  потерял; больше одной из каждых десяти — строка `stop: <вариант>`.
- Почему здесь: условие остановки — решение владельца 3 в spec-е; что контроль — вариант `control`, иначе первый,
  решено в этом Ticket-е.
- Без него: Ticket 18 считал бы остановку вручную.
- Требование: [Что делаем, п. 5](../issues/01-стенд-эксперимента-reviewer.md#что-делаем)
- Риски и пробелы test-ов: PR, где у контроля запуск упал, выпадает из сравнения для всех вариантов; это не
  отмечается отдельной строкой.

## 6. Как проверено

`node scripts/vitest-electron.mjs test/contract/eval-review.test.ts test/contract/eval-pilot.test.ts
test/contract/eval-pilot-report.test.ts test/contract/harness-evals-outcome.test.ts
test/contract/test-timeout-scale.test.ts` — exit 0, 382 test-а. Мутанты: без `spent + dearest` в `budgetAllows`,
`>=` вместо `>` в условии остановки, без ключей API в `DROPPED_VARIABLES`, без отказа в CI, допуск 16 строк вместо 15,
`--dry-run` без раннего выхода — каждый красный. `pnpm typecheck` и `pnpm lint` — exit 0.

## Проверить себя

1. Почему второй запуск при пределе 1 USD и цене 0,6 не стартует, хотя потрачено меньше предела?
   Ответ: перед запуском к потраченному прибавляется самый дорогой запуск до сих пор: 0,6 + 0,6 больше 1.
   Строки: `scripts/eval-review/lib.mjs:185`
2. Вариант потерял ровно одну из десяти ошибок контроля. Будет ли `stop:`?
   Ответ: нет: условие строгое, `lost * 10 > controlFound`, 10 не больше 10.
   Строки: `scripts/eval-review/lib.mjs:318`
3. Почему находка `low` в той же строке, что известная ошибка, не находит её?
   Ответ: `finds` сразу отвергает всё, кроме `high` и `med`.
   Строки: `scripts/eval-review/lib.mjs:261`
