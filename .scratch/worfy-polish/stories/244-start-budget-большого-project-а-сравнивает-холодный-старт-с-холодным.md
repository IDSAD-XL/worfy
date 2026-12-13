# Code story — worfy-polish 244: Start budget большого Project-а сравнивает холодный старт с холодным

Kind: pr · Epic: worfy-polish · Ticket: 244 · PR: - · Language: ru

## 1. Что было не так

Test «an Auberge-sized Project is interactive within 3 s…» в `test/e2e/epic-frame.spec.ts` на GitHub Actions судит
старт большого Project-а относительно: бюджет — 5 × R, где R — медиана трёх стартов Project-а с одним Ticket-ом. Но
`startBudget` обрезал бюджет на 7300 ms, и при R выше 1460 ms относительная проверка молча становилась проверкой
wall time: два push run-а `main` 2026-12-05 упали при отношениях 3.0–4.9, то есть ниже 5. Вдобавок три reference
старта шли в одной папке данных приложения (второй и третий — тёплые), а большой Project — в свежей.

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

## 3. Бюджет без потолка

Code: `test/e2e/start-budget.ts:48-51` · key lines: 50

```ts
export function startBudget(referenceMs: number, env: Readonly<Record<string, string | undefined>>): number {
  if (env.GITHUB_ACTIONS !== 'true') return START_MS
  return Math.max(START_MS, START_RATIO * referenceMs)
}
```

- Что делает: на runner-е бюджет большого старта — `max(3000, 5 × R)`, без `Math.min(RUNNER_START_CAP_MS, …)`.
- Почему здесь: тикет просит заменить `Math.min` в `startBudget` своей проверкой R.
- Без него: при R выше 1460 ms бюджет стоит на 7300 ms, и падение зависит от скорости runner-а, а не от отношения.
- Требование: [Что строить, пункт 2](../issues/244-start-budget-большого-project-а-сравнивает-холодный-старт-с-холодным.md#что-строить)
- Риски и пробелы test-ов: при R до 4400 ms бюджет большого старта доходит до 22 s — абсолютного предела у
  большого старта больше нет; его держит только отношение 5, а R — проверка из шага 4.

## 4. Своя проверка медленного R

Code: `test/e2e/start-budget.ts:58-66` · key lines: 59, 61

```ts
export function slowReference(referenceMs: number, env: Readonly<Record<string, string | undefined>>): string | null {
  if (env.GITHUB_ACTIONS !== 'true' || referenceMs <= REFERENCE_LIMIT_MS) return null
  return (
    `a one-Ticket Project became interactive in ${referenceMs} ms (median of the reference starts), over ${REFERENCE_LIMIT_MS} ms: ` +
    `the runner's slowest known ${RUNNER_REFERENCE_START.slowestMs} ms times ${RUNNER_REFERENCE_START.margin} ` +
    `(test/e2e/runner-reference-start.ts; usually ${RUNNER_REFERENCE_START.typicalMs} ms). The start of a one-Ticket Project got slower, ` +
    `or the runner did: the Auberge-sized start is not judged against it`
  )
}
```

- Что делает: на GitHub Actions возвращает текст отказа, когда R больше `REFERENCE_LIMIT_MS` (2924 × 1.5,
  округлено вверх до 4400 ms); иначе `null`. Предел и его источник (run 47479800901, 2026-12-05, retry) лежат в новом
  файле `test/e2e/runner-reference-start.ts`.
- Почему здесь: тикет просит файл с записанным R runner-а, его источником и запасом рядом с `start-budget.ts`;
  запас 1.5 взят тот же, что у `RUNNER_START_CAP_MS` над самым медленным стартом большого Project-а.
- Без него: медленный старт с одним Ticket-ом поднимал бы бюджет большого старта вместе с собой.
- Требование: [Что строить, пункт 2](../issues/244-start-budget-большого-project-а-сравнивает-холодный-старт-с-холодным.md#что-строить)
- Риски и пробелы test-ов: самый медленный R, 2924 ms, взят из красного run-а; если runner станет медленнее
  1.5 × этого, test упадёт на этой проверке — с понятным текстом, но и на шуме.

## 5. Проверка R идёт раньше проверки большого старта

Code: `test/e2e/epic-frame.spec.ts:1229-1231` · key lines: 1230

```ts
    // The one-Ticket start is checked on its own first: a slow one must not raise the budget with it.
    expect(slowReference(referenceMs, process.env), `the one-Ticket start against the runner's known start, at most ${REFERENCE_LIMIT_MS} ms`).toBeNull()
    expect(interactiveMs, `interactive within ${budget} ms: 3 s, or on GitHub Actions ${START_RATIO} × the ${referenceMs} ms of a one-Ticket Project`).toBeLessThanOrEqual(budget)
```

- Что делает: после строки `perf` (она по-прежнему печатается) test сначала проверяет R, потом большой старт.
- Почему здесь: тикет требует, чтобы медленный R падал на своей проверке, а не внутри проверки большого старта.
- Без него: медленный R либо прятался бы в большом бюджете, либо ронял проверку большого старта с текстом не о том.
- Требование: [Готово, когда](../issues/244-start-budget-большого-project-а-сравнивает-холодный-старт-с-холодным.md#готово-когда)
- Риски и пробелы test-ов: сама строка e2e локально не запускалась; её текст проверяет unit test
  `test/unit/e2e-start-budget.test.ts`.

## 6. Что сознательно не меняли

- `START_RATIO` = 5, `RUNNER_START_CAP_MS` = 7300 и все timeout-ы. `RUNNER_START_CAP_MS` остался бюджетом
  `conversationStartBudget` для `test/e2e/orchestrator-start.spec.ts`.
- Отдельного тикета на регресс нет: замер в «Итог» тикета показал шум runner-а, а не регресс.

## 7. Как проверено

- `node scripts/vitest-electron.mjs test/unit/e2e-start-budget.test.ts`: до правки exit 1, красные 6 из 13; после —
  exit 0, 13 из 13.
- Mutant-ы: вернуть `Math.min(RUNNER_START_CAP_MS, …)` в `startBudget` — 2 красных; предел `slowReference` вдвое
  выше — 1 красный; `slowReference` и вне GitHub Actions — 1 красный.
- Unit и contract test-ы, которые читают e2e исходники (`e2e-no-spawn-on-load`, `stale-leftovers`,
  `assistant-attention-sources`, `reader-imports`, `ci-workflow`) — exit 0.
- `pnpm typecheck` — exit 0, `pnpm lint` — exit 0.

## Проверить себя

1. Почему потолок 7300 ms в `startBudget` ронял test, хотя отношение старта большого Project-а к R было ниже 5?
   Ответ: при R выше 1460 ms 5 × R больше 7300, и `Math.min` оставлял бюджет 7300 — проверка шла уже по wall time,
   а не по отношению; теперь бюджет — 5 × R, а медленный R ловит своя проверка.
   Строки: `test/e2e/start-budget.ts:50-50`
2. Почему второй и третий reference старт получают новые папки данных, а не ту же?
   Ответ: папка данных — `userData` Electron-а, в ней остаются кэши прошлого старта; в той же папке старт тёплый,
   а большой Project стартует в свежей, холодным.
   Строки: `test/e2e/epic-frame.spec.ts:1134-1137`
