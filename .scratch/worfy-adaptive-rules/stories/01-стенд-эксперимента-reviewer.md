# Code story — worfy-adaptive-rules 01: Стенд эксперимента Reviewer — снимки 40 PR, известные ошибки, токены и цена

Kind: pr · Epic: worfy-adaptive-rules · Ticket: 01 · PR: - · Language: ru

## 1. Что было не так

Стенда, который гоняет одного Reviewer по историческому снимку PR и сравнивает его находки с разметкой, не было.
Эксперимент Epic-а (контроль и варианты C1, A4, C4) платный: каждый запуск тратит подписку, а предел бюджета —
единственная защита.

- Требование: [Что происходит](../issues/01-стенд-эксперимента-reviewer.md#что-происходит)

## 2. Предел бюджета и предел запуска проверяются до любого вызова

Code: `scripts/eval-review.mjs:167-178` · key lines: 167, 168, 170, 171, 173, 178

```js
if (options.costs.length === 0) usage(`--max-cost-usd <usd> is required: every run is paid`)
if (options.costs.length > 1) usage(`--max-cost-usd is given ${options.costs.length} times; give it once`)
const limitUsd = parseCost(options.costs[0])
if (limitUsd === null) usage(`--max-cost-usd takes a plain decimal above 0 and at most ${COST_CEILING_USD}, not "${options.costs[0]}"`)
if (options.runCap !== undefined && options.runCap > limitUsd) usage(`--max-run-usd ${options.runCap} is above --max-cost-usd ${limitUsd}`)
/** The cap of one run: --max-run-usd, else DEFAULT_RUN_USD, never above the limit. */
const runCapUsd = options.runCap ?? Math.min(DEFAULT_RUN_USD, limitUsd)
if (options.variants.length === 0) usage('give at least one --variant')
const names = options.variants.map((v) => v.name)
if (new Set(names).size !== names.length) usage('two variants have the same name')
if (!SNAPSHOTS.includes(options.snapshot)) usage(`--snapshot takes ${SNAPSHOTS.join(' or ')}, not "${options.snapshot}"`)
if (!options.dryRun && process.env.CI !== undefined) usage('CI is in the environment: the stand makes paid calls and never runs in CI (a --dry-run does)')
```

- Что делает: без `--max-cost-usd`, с ним дважды, с нулём или больше 300 USD (`parseCost`) скрипт выходит с кодом 2;
  `--max-run-usd` выше общего предела — тоже. Без него предел запуска — 3 USD, но не выше общего предела. В CI запуск
  отказан с кодом 2. Всё это — до чтения разметки и до `claude --help`.
- Почему здесь: Ticket требует обязательный предел с потолком 300 и отказ в CI; предел запуска добавлен по review
  round 1 (вердикт `REJECTED`, пункт 1).
- Без него: опечатка в нулях или забытый предел дошли бы до платного вызова.
- Требование: [Что делаем, п. 2 и 3](../issues/01-стенд-эксперимента-reviewer.md#что-делаем)
- Риски и пробелы test-ов: `--dry-run` в CI разрешён намеренно (он ничего не зовёт); test на это не написан.

## 3. Остановка до запуска, который может превысить предел

Code: `scripts/eval-review/lib.mjs:222-225` · key lines: 224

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
- Риски и пробелы test-ов: работает ли `--max-budget-usd` у установленного `claude`, проверено только на поддельном.

## 4. Запуск без цены или с ответом-ошибкой считается не меньше своего предела

Code: `scripts/eval-review.mjs:487-493` · key lines: 490, 491, 493

```js
      // A run with no cost in its answer (killed, crashed) is counted at the cap it was given: never as free.
      // So is an error answer: a crash or start-up error may report a zeroed cost (sdk.d.ts, SDKResultError
      // total_cost_usd), and a run stopped by its cap reports about the cap; it counts at no less than the cap.
      const guessed = answer?.costUsd == null || (answer.isError && !limited)
      record.cost_usd = answer?.costUsd == null ? capUsd : guessed ? Math.max(answer.costUsd, capUsd) : answer.costUsd
      record.cost_estimated = guessed
      noCostInRow = guessed ? [...noCostInRow, entry.id] : []
```

- Что делает: запуск, убитый по timeout или упавший без JSON, стоит для бюджета столько, сколько ему разрешили
  (`--max-budget-usd` этого запуска). Ответ-ошибка (`is_error` или subtype `error_*`) стоит не меньше этого предела.
  Два таких запуска подряд останавливают стенд с кодом 1; запуск с ценой сбрасывает счёт.
- Почему здесь: review round 1 воспроизвёл, что прежнее `?? dearest` до первой цены давало 0, и все запуски шли с
  пределом всего бюджета. Review round 2 воспроизвёл то же для ответа `is_error: true, total_cost_usd: 0`.
- Без него: упавшие запуски были бы бесплатными, и бюджет не остановил бы ни один.
- Требование: [Что делаем, п. 2](../issues/01-стенд-эксперимента-reviewer.md#что-делаем)
- Риски и пробелы test-ов: если настоящий `claude` при превышении `--max-budget-usd` тратит больше предела, счёт
  стенда занижен; проверить это можно только платным запуском.

## 5. Что достаётся запуску

Code: `scripts/eval-review/lib.mjs:205-216` · key lines: 206, 210, 211, 213, 214

```js
export function runEnv(env, { harnessHome, ghConfigDir, pushUrl }) {
  const out = Object.fromEntries(Object.entries(env).filter(([key]) => !DROPPED_VARIABLES.includes(key)))
  const count = /^\d+$/.test(out.GIT_CONFIG_COUNT ?? '') ? Number(out.GIT_CONFIG_COUNT) : 0
  return {
    ...out,
    HARNESS_HOME: harnessHome,
    GH_CONFIG_DIR: ghConfigDir,
    GIT_CONFIG_COUNT: String(count + 1),
    [`GIT_CONFIG_KEY_${count}`]: 'remote.origin.pushurl',
    [`GIT_CONFIG_VALUE_${count}`]: pushUrl,
  }
}
```

- Что делает: убирает ключи API, токены GitHub и переменные eval-прогона; даёт свою папку состояния Harness (копия
  реестра и profile-ей, у которых `github` — `null`), пустой `GH_CONFIG_DIR` и адрес push, где нет репозитория.
- Почему здесь: Reviewer работает на хосте в `bypassPermissions`; review round 1 (пункт 2) показал, что hook
  `gh-token-env.mjs` копии плагина ставит `GH_TOKEN` заново, а снимок — worktree основного репозитория.
- Без него: запуск мог бы сделать `git push` в настоящий remote, писать комментарии в PR и писать в настоящее
  состояние Harness.
- Требование: [Что делаем, п. 3](../issues/01-стенд-эксперимента-reviewer.md#что-делаем)
- Риски и пробелы test-ов: `HOME` настоящий (в нём вход подписки); `gh` находит token в системном keyring, поэтому
  защита от `gh` — `--disallowedTools` и отсутствие `hosts.yml`, а не отсутствие входа.

## 6. Совпадение находки с известной ошибкой

Code: `scripts/eval-review/lib.mjs:302-308` · key lines: 303, 306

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
- Риски и пробелы test-ов: находка не в форме `path:line: [severity]` не читается вовсе.

## 7. Вариант со сбоями не получает вердикта

Code: `scripts/eval-review/lib.mjs:341-348` · key lines: 345, 347

```js
  const stop = []
  const incomplete = []
  for (const { name } of variants) {
    const failedRuns = runs.filter(
      (r) => r.variant === name && FAILED_STATUSES.includes(r.status) && (name === control ? (r.known?.length ?? 0) > 0 : (controlKeys.get(r.pr)?.size ?? 0) > 0),
    ).length
    if (failedRuns > 0) incomplete.push(`incomplete: ${name} ${failedRuns}`)
    const mine = counted.filter((r) => r.variant === name)
```

- Что делает: запуски `error`, `timeout` и `limit` варианта на PR, где контроль нашёл известную ошибку (у контроля —
  на PR с известной ошибкой), дают строку `incomplete: <вариант> <n>`, и стенд выходит с кодом 1. `env-failed` в счёт
  не идёт.
- Почему здесь: review round 1 (пункт 3) показал, что сбой выводил PR из знаменателя, и вариант со сбоями на нужных
  PR получал долю 1,0 без `stop:`. Выбран вариант «нет вердикта», а не «засчитать потерянными»: см. «Итог».
- Без него: вариант, упавший на PR с ошибками, прошёл бы как не потерявший ни одной.
- Требование: [Что делаем, п. 5](../issues/01-стенд-эксперимента-reviewer.md#что-делаем)
- Риски и пробелы test-ов: правило `stop:` (`lost * 10 > controlFound`) считается только по PR, где засчитаны оба.

## 8. Как проверено

`node scripts/vitest-electron.mjs test/contract/eval-review.test.ts test/contract/eval-pilot.test.ts
test/contract/eval-pilot-report.test.ts test/contract/harness-evals-outcome.test.ts
test/contract/test-timeout-scale.test.ts` — exit 0, 394 test-а. 23 мутанта, каждый красный: среди них ответ-ошибка с нулевой ценой без оценки по пределу, счёт «подряд» без сброса после запуска с ценой, `?? 0` и
`?? dearest` вместо `?? capUsd`, без остановки после двух запусков без цены, без отказа без `--max-budget-usd`, без
`HARNESS_HOME`, без `GH_CONFIG_DIR`, без адреса push, `github` в копии profile, без запрещённых инструментов, без
правила `incomplete`, без уборки `variants/` и `work/`. `pnpm typecheck` и `pnpm lint` — exit 0.

## Проверить себя

1. Почему второй запуск при пределе 1 USD и цене 0,6 не стартует, хотя потрачено меньше предела?
   Ответ: перед запуском к потраченному прибавляется самый дорогой запуск до сих пор: 0,6 + 0,6 больше 1.
   Строки: `scripts/eval-review/lib.mjs:224`
2. Первый запуск упал без JSON. Сколько он стоит для бюджета?
   Ответ: столько, сколько ему разрешили: его `--max-budget-usd`, а не 0.
   Строки: `scripts/eval-review.mjs:491`
3. Почему у копии profile-я `github` равен `null`, если `GH_TOKEN` и так убран из окружения?
   Ответ: hook `gh-token-env.mjs` берёт аккаунт из profile-я и ставит `GH_TOKEN` заново, а `gh` находит token в
   keyring даже с пустым `GH_CONFIG_DIR`.
   Строки: `scripts/eval-review/lib.mjs:210`
