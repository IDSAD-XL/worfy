# Code story — worfy-dev-speed 14: Push run-ы `main` не занимают все macOS runner-ы — PR не ждёт macOS в очереди, красный `main` виден за минуты

Kind: pr · Epic: worfy-dev-speed · Ticket: 14 · PR: - · Language: ru

## 1. Что было не так

Бесплатный план GitHub даёт 5 macOS job-ов одновременно, а push в `main` просит 8, и так на каждый merge с кодом. Наборы
вставали в очередь друг за другом: `macos-e2e (1/3)` push run-а 47429696673 ждал runner 4 h 17 min, красный `macos-e2e`
дошёл до `main` после ещё 37 merge-ей, а macOS job-ы PR ждали за этой очередью (Ticket 10: macOS — critical path в 39.5 %
code run-ов PR при цели ≤ 20 %).

- Требование: [Что сделать, п. 1](../issues/14-push-run-ы-main-не-занимают-все-macos-runner-ы.md#что-сделать)

## 2. Одна группа `concurrency` на все push-и, по shard-у

Code: `.github/workflows/ci.yml:365-370` · key lines: 369, 370

```yaml
    # A push to main runs each part for its newest commit only: one runs, the newest waits, an older
    # waiting one is cancelled ("The macOS jobs of a push" at the top). Any other run, and a rerun,
    # gets a group of its own and waits for nothing.
    concurrency:
      group: ${{ github.event_name == 'push' && github.run_attempt == '1' && format('ci-push-macos-tests-{0}', matrix.shard) || format('ci-{0}-macos-tests-{1}', github.run_id, matrix.shard) }}
      cancel-in-progress: false
```

- Что делает: у `macos-tests` каждого shard-а одна группа на все push-и в `main`. В группе идёт один job, ждёт один —
  самого нового push-а; более старый ждущий GitHub отменяет. Так же устроены `macos-e2e`, `macos-package` и macOS-часть
  `harness-standalone`. PR, ручной запуск и повтор (`run_attempt` не `1`) получают группу своего run-а и не ждут никого.
- Почему здесь: Ticket, п. 1, вариант (а); файл и job-ы названы в «Где в коде». Shard — в имени группы: иначе три shard-а
  одного push-а встали бы в одну группу и отменяли бы друг друга.
- Без него: каждый merge с кодом добавляет в очередь 8 macOS job-ов, и PR ждёт их все.
- Требование: [Что сделать, п. 1](../issues/14-push-run-ы-main-не-занимают-все-macos-runner-ы.md#что-сделать)
- Риски и пробелы test-ов: contract test сверяет текст группы, а не поведение GitHub. Сам набор — всё ещё 8 job-ов
  на 5 runner-ов: исчезает очередь наборов, но не очередь внутри одного.

## 3. `ci-ok` считает отменённый так job вытесненным

Code: `scripts/ci-ok.mjs:28-34` · key lines: 28, 33

```js
const SUPERSEDED_ON_PUSH = ['macos-tests', 'macos-e2e', 'macos-package', 'harness-standalone']

/** The tip of main when this run is a push that main has moved past since, else null. */
function newerTip(env) {
  const tip = env.CI_MAIN_TIP ?? ''
  return env.CI_EVENT === 'push' && tip !== '' && (env.CI_SHA ?? '') !== '' && tip !== env.CI_SHA ? tip : null
}
```

- Что делает: на push-е, commit которого уже не верхушка `main` (`CI_MAIN_TIP` читает шаг `The tip of main now` через `git
  ls-remote`), `cancelled` у job-а из этого списка — не красный: его прогонит push run более нового commit-а. Пустая
  верхушка, PR, ручной запуск, другой job или `failure` — красный, как раньше.
- Почему здесь: `scripts/ci-ok.mjs` назван в «Где в коде». Без правила каждый вытесненный run кончался бы красным `ci-ok`,
  и `land` видел бы красный `main` на каждом merge-е.
- Без него: run-конклюзия `failure` вместо `cancelled`, ложный «main red since …».
- Требование: [Что сделать, п. 1](../issues/14-push-run-ы-main-не-занимают-все-macos-runner-ы.md#что-сделать)
- Риски и пробелы test-ов: job, отменённый по своему `timeout-minutes` на commit-е, который `main` уже прошёл, тоже
  читается как вытесненный; новый run гоняет тот же job снова. Что GitHub даёт run-у с зелёным `ci-ok` и отменённым job-ом
  конклюзию `cancelled`, локально не проверено.

## 4. `land` называет виновника диапазоном

Code: `harness/bin/land:891-895` · key lines: 891, 893, 895

```js
    const also = untestedBefore(st, cancelledBelow, stageRed)
    const whose = also.length > 1 ? "whose push runs were" : "whose push run was"
    const head = `${st.branch} red since ${short(first.headSha)} (${pr || "no PR"}, ${since}${also.length ? `; or ${listed(also)} before it, ${whose} cancelled` : ""})`
    const culprit = pr || short(first.headSha)
    const tail = `code PRs wait; fix forward until ${plusHour(since)}, then revert ${also.length ? `the culprit among ${listed([...also, culprit])}` : culprit}`
```

- Что делает: если между последним зелёным run-ом и красным есть отменённые run-ы с кодом, а красный job — не из стадии
  `workflow.main_stage_jobs`, строка называет и их PR: виновник — один из них. Красный job стадии — по-прежнему один
  виновник: стадия отменённых run-ов прошла. Marker `main-red-<key>.json` хранит PR красного run-а.
- Почему здесь: Ticket, п. 1 («как `land` находит виновника: диапазон commit-ов вместо одного») и бриф: правка `land` —
  минимальная, в своей функции (`untestedBefore`), потому что Ticket 15 правит тот же файл.
- Без него: `land` назвал бы виновником только PR красного run-а и предложил бы revert не того PR.
- Требование: [Что сделать, п. 1](../issues/14-push-run-ы-main-не-занимают-все-macos-runner-ы.md#что-сделать)
- Риски и пробелы test-ов: run, отменённый целиком до своей стадии, при красном job-е стадии не назван (`shortcut:` у
  `untestedBefore`); сейчас у каждого push-а своя группа run-а, и целиком он не отменяется.

## 5. Что сознательно не меняли

- Вариант (б), расписание: contract test запрещает workflow по таймеру, и `land` пришлось бы читать run-ы другого события.
- `max-parallel` набора push-а: macOS-вердикт пришёл бы ещё позже; решать по замеру п. 3.
- Amendment ADR-0083: бриф не назвал номер и форму.

## 6. Как проверено

- `node scripts/vitest-electron.mjs test/contract/ci-workflow.test.ts` до правки — 7 failed; после, вместе с
  `ci-scope-e2e` — exit 0, 398 passed.
- `bash harness/bin/tests/land-stage.test.sh` до правки — 2 failed; после — exit 0, 63 passed. `land.test.sh`,
  `land-check`, `land-story`, `land-docs-hold`, `land-docs-queue`, `land-epic-story` — exit 0.
- Мутанты: без проверки верхушки в `ci-ok.mjs` — 4 test-а красные; без `stageRed` в `untestedBefore` — красный случай
  «linux-tests red».
- `pnpm typecheck`, `pnpm lint` — exit 0. Windows verdict и push run-ы — CI после PR и merge.

## Проверить себя

1. Почему в имени группы shard, а не только имя job-а?
   - Ответ: в группе может ждать один job; три shard-а одного push-а в общей группе отменяли бы друг друга.
   - Строки: `.github/workflows/ci.yml:369`
2. Почему повтор упавшего job-а получает группу своего run-а?
   - Ответ: иначе повтор старого run-а встал бы ждущим в общую группу и отменил бы ждущий job самого нового push-а.
   - Строки: `.github/workflows/ci.yml:369`
3. Когда `land` не добавляет отменённые run-ы в строку?
   - Ответ: когда красный job — из стадии: стадия отменённых run-ов прошла, так что красное — код красного run-а.
   - Строки: `harness/bin/land:765`
