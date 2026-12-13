# Code story — worfy-polish 244: Start budget большого Project-а сравнивает холодный старт с холодным

Kind: pr · Epic: worfy-polish · Ticket: 244 · PR: - · Language: ru

## 1. Что было не так

Test «an Auberge-sized Project is interactive within 3 s…» в `test/e2e/epic-frame.spec.ts` на GitHub Actions судит
старт большого Project-а относительно: бюджет — 5 × R, где R — медиана трёх стартов Project-а с одним Ticket-ом. Но
`startBudget` прятал потолок 7300 ms внутри `Math.min`. При R выше 1460 ms test падал на потолке с текстом про
отношение: так упали два push run-а `main` 2026-12-05, хотя отношения были 3.0–4.9, то есть ниже 5. Вдобавок три
reference старта шли в одной папке данных приложения (второй и третий — тёплые), а большой Project — в свежей.

- Требование: [Что происходит](../issues/244-start-budget-большого-project-а-сравнивает-холодный-старт-с-холодным.md#что-происходит)

## 2. Каждый reference старт — в своей папке данных

Code: `test/e2e/epic-frame.spec.ts:1130-1139` · key lines: 1134, 1135, 1137

```ts
    for (let n = 0; n < REFERENCE_STARTS; n += 1) {
      // Every reference start gets app data of its own, as the Auberge-sized start below does: the app
      // data is Electron's userData, so a start in it again would find the caches of the one before and
      // start warm, against a cold Auberge-sized start (worfy-polish ticket 244).
      if (n > 0) {
        dataDir = join(scratch, `data-reference-${n}`)
        mkdirSync(dataDir)
        listProject(repo)
      }
      const reference = await launch()
```

- Что делает: первый reference старт идёт в нетронутой папке `data`, второй и третий — в новых
  `data-reference-1` и `data-reference-2`, куда `listProject` вписывает тот же репозиторий как единственный активный
  Project. Все три старта и старт большого Project-а — холодные.
- Почему здесь: тикет называет reference старты и `data-auberge` в этом файле; выбор между свежей папкой и
  чередованием оставлен implementer-у. Папка данных — `userData` Electron-а (`app.setPath('userData', dataRoot())`
  в `src/main/index.ts`), поэтому её кэши переходят от старта к старту.
- Без него: R меряется на двух тёплых стартах из трёх, большой старт — на холодном.
- Требование: [Что строить, пункт 1](../issues/244-start-budget-большого-project-а-сравнивает-холодный-старт-с-холодным.md#что-строить)
- Риски и пробелы test-ов: e2e test локально не запускался; доказательство — job `macos-e2e` на head PR. По трём
  run-ам, где видны все три старта, холодный первый не медленнее тёплых, так что R от этой правки заметно не
  вырастет.

## 3. Отношение — отдельно от потолка

Code: `test/e2e/start-budget.ts:47-50` · key lines: 49

```ts
export function startBudget(referenceMs: number, env: Env): number {
  if (env.GITHUB_ACTIONS !== 'true') return START_MS
  return Math.max(START_MS, START_RATIO * referenceMs)
}
```

- Что делает: `startBudget` теперь только бюджет по отношению — 5 × R, не меньше 3000 ms; потолок из него вынесен.
- Почему здесь: тикет просит заменить `Math.min(RUNNER_START_CAP_MS, …)` в `startBudget` отдельной проверкой;
  review первого раунда и решение Orchestrator-а требуют, чтобы потолок остался и ни одна проверка не стала мягче
  `main`.
- Без него: падение на потолке выглядит как падение по отношению, и непонятно, что именно медленное.
- Требование: [Что строить, пункт 2](../issues/244-start-budget-большого-project-а-сравнивает-холодный-старт-с-холодным.md#что-строить)
- Риски и пробелы test-ов: сама по себе `startBudget` пропускает старт выше 7300 ms; его держит `overCeiling` из
  шага 4, и test гоняет обе проверки вместе через `startFailures` (шаг 5).

## 4. Медленный R и потолок — каждый своей проверкой

Code: `test/e2e/start-budget.ts:56-69` · key lines: 57, 67

```ts
export function slowReference(referenceMs: number, env: Env): string | null {
  if (env.GITHUB_ACTIONS !== 'true' || referenceMs <= REFERENCE_LIMIT_MS) return null
  return (
    `a one-Ticket Project became interactive in ${referenceMs} ms (median of the reference starts), over ${REFERENCE_LIMIT_MS} ms: ` +
    `${RUNNER_REFERENCE_START.margin} × the runner's 90th percentile of ${RUNNER_REFERENCE_START.p90Ms} ms on normal runs ` +
    `(test/e2e/runner-reference-start.ts; usually ${RUNNER_REFERENCE_START.typicalMs} ms). The start of a one-Ticket Project got slower, or the runner did`
  )
}

/** Why the Auberge-sized start `interactiveMs` is over the runner's ceiling, or null: only on GitHub Actions. */
export function overCeiling(interactiveMs: number, env: Env): string | null {
  if (env.GITHUB_ACTIONS !== 'true' || interactiveMs <= RUNNER_START_CAP_MS) return null
  return `the Auberge-sized Project became interactive in ${interactiveMs} ms, over the runner's ceiling of ${RUNNER_START_CAP_MS} ms, whatever the one-Ticket start`
}
```

- Что делает: `slowReference` на GitHub Actions отказывает R выше `REFERENCE_LIMIT_MS` = 2500 ms (p90 нормальных
  run-ов, 1658 ms × 1.5, из нового файла `test/e2e/runner-reference-start.ts`), с текстом о старте Project-а с одним
  Ticket-ом. `overCeiling` отказывает старту большого Project-а выше 7300 ms, с текстом о потолке.
- Почему здесь: тикет просит файл с записанным R runner-а, источником и запасом рядом с `start-budget.ts`. Выбор p90
  нормальных run-ов вместо медленного R красного run-а и сохранение потолка — решение Orchestrator-а после review
  первого раунда. Запас 1.5 — тот же, что у потолка над самым медленным стартом большого Project-а.
- Без него: медленный старт с одним Ticket-ом поднимал бы бюджет большого старта вместе с собой, а потолок
  молчал бы о том, что сработал именно он.
- Требование: [Что строить, пункт 2](../issues/244-start-budget-большого-project-а-сравнивает-холодный-старт-с-холодным.md#что-строить)
- Риски и пробелы test-ов: на медленном runner-е, как 2026-12-05 (R до 2924 ms), test падает — как и на `main`,
  но теперь с текстом, который называет потолок или медленный R.

## 5. Test гоняет все три проверки

Code: `test/e2e/epic-frame.spec.ts:1230-1232` · key lines: 1232

```ts
    // Three checks, each failing with its own text: the one-Ticket start against the runner's known start,
    // the Auberge-sized start against the runner's ceiling, and against 5 × the one-Ticket start (3 s off GitHub Actions).
    expect(startFailures(interactiveMs, referenceMs, process.env), `interactive in ${interactiveMs} ms against a one-Ticket Project's ${referenceMs} ms`).toEqual([])
```

- Что делает: после строки `perf` test проверяет, что список провалов пуст; при падении видны тексты всех проваленных
  проверок сразу.
- Почему здесь: тикет требует, чтобы медленный R падал на своей проверке, а не внутри проверки большого старта.
- Без него: в e2e работала бы только одна из проверок.
- Требование: [Готово, когда](../issues/244-start-budget-большого-project-а-сравнивает-холодный-старт-с-холодным.md#готово-когда)
- Риски и пробелы test-ов: сама строка e2e локально не запускалась; `startFailures` и тексты проверяет unit test
  `test/unit/e2e-start-budget.test.ts`.

## 6. Что сознательно не меняли

- `START_RATIO` = 5, `RUNNER_START_CAP_MS` = 7300 и все timeout-ы. `RUNNER_START_CAP_MS` остаётся и бюджетом
  `conversationStartBudget` для `test/e2e/orchestrator-start.spec.ts`.
- Отдельного тикета на регресс нет: замер в «Итог» тикета показал шум runner-а, а не регресс.

## 7. Как проверено

- `node scripts/vitest-electron.mjs test/unit/e2e-start-budget.test.ts`, раунд 2: до правки exit 1, красные 11 из 20;
  после — exit 0, 20 из 20.
- Mutant-ы: потолок убран из `startFailures` — 3 красных; предел `slowReference` снова 4400 ms — 3 красных; потолок
  и вне GitHub Actions — 1 красный.
- Unit и contract test-ы, которые читают e2e исходники (`e2e-no-spawn-on-load`, `stale-leftovers`,
  `assistant-attention-sources`, `reader-imports`, `ci-workflow`) — exit 0.
- `pnpm typecheck` — exit 0, `pnpm lint` — exit 0.

## Проверить себя

1. Почему потолок 7300 ms вынесен в `overCeiling`, а не убран и не поднят?
   Ответ: правило владельца запрещает делать проверку мягче `main`, а прежний `Math.min` прятал срабатывание потолка
   под текстом отношения; своя проверка держит тот же предел и называет его в тексте отказа.
   Строки: `test/e2e/start-budget.ts:67-67`
2. Почему второй и третий reference старт получают новые папки данных, а не ту же?
   Ответ: папка данных — `userData` Electron-а, в ней остаются кэши прошлого старта; в той же папке старт тёплый,
   а большой Project стартует в свежей, холодным.
   Строки: `test/e2e/epic-frame.spec.ts:1134-1137`

## 8. Что нашёл review и что осталось

> VERIFIED: round 2 — no check is softer than main
>
> Narrow round 2 (orchestrator) over 44a1603b3, against the r1 findings:
> - `test/e2e/start-budget.ts` — on GitHub Actions a start now fails when it is over the ceiling (`overCeiling`, 7300 ms), over max(3000, 5 × R) (`startBudget`), or when R > 2500 ms (`slowReference`); off GitHub Actions over 3000 ms. main failed exactly when it was over min(7300, max(3000, 5 × R)) on GitHub Actions, or over 3000 ms elsewhere. Every input the PR passes, main passes too: the budget is not raised. Each check has its own failure text.
> - `test/e2e/runner-reference-start.ts` — the known R now comes from normal runs (p90 1658 ms × 1.5 → 2500 ms, 108 macos-e2e jobs of 2026-11-09..25), not from the failed run.
> - `test/unit/e2e-start-budget.test.ts` — the four starts of 2026-12-05 now fail (on the ceiling; 8661/2924 also on slowReference); R = 1658 with a start of 8000 ms fails on the ceiling; R = 3221 never passes a start over 7300 ms. Implementer: red first (11/20 red), then 20/20; mutants (no ceiling in `startFailures`, limit 4400, ceiling off GitHub Actions) red.
> - Cold against cold kept: every reference start after the first gets app data of its own.
> Proof of the e2e itself is the PR's macos-e2e job.
