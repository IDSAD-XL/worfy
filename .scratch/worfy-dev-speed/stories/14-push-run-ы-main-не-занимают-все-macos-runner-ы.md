# Code story — worfy-dev-speed 14: Push run-ы `main` не занимают все macOS runner-ы — PR не ждёт macOS в очереди, красный `main` виден за минуты

Kind: pr · Epic: worfy-dev-speed · Ticket: 14 · PR: - · Language: ru

## 1. Что было не так

Бесплатный план GitHub даёт 5 macOS job-ов одновременно, а push в `main` просит 8, и так на каждый merge с кодом. Наборы
вставали в очередь друг за другом: `macos-e2e (1/3)` push run-а 47429696673 ждал runner 4 h 17 min, красный `macos-e2e`
дошёл до `main` после ещё 37 merge-ей, а macOS job-ы PR ждали за этой очередью (Ticket 10: macOS — critical path в 39.5 %
code run-ов PR при цели ≤ 20 %).

- Требование: [Что сделать, п. 1](../issues/14-push-run-ы-main-не-занимают-все-macos-runner-ы.md#что-сделать)

## 2. Одна группа `concurrency` на все push-и, по shard-у

Code: `.github/workflows/ci.yml:367-372` · key lines: 371, 372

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

## 3. `ci-ok` читает job-ы своего run-а

Code: `.github/workflows/ci.yml:841-845` · key lines: 845

```yaml
      - name: The jobs of this run
        if: github.event_name == 'push'
        env:
          GH_TOKEN: ${{ github.token }}
        run: gh api "repos/$GITHUB_REPOSITORY/actions/runs/$GITHUB_RUN_ID/jobs?filter=latest&per_page=100" >"$RUNNER_TEMP/ci-jobs.json" || echo 'The jobs of this run cannot be read, so a cancelled macOS job stays red'
```

- Что делает: на push-е сохраняет ответ REST API со всеми job-ами этого run-а (последняя попытка каждого, одна страница)
  в файл, который `scripts/ci-ok.mjs` получает в `CI_JOBS_FILE`. Право `actions: read` есть только у job-а `ci-ok`.
  Ошибка чтения оставляет файл пустым, без файла или с ответом-ошибкой, и отмена остаётся красной.
- Почему здесь: review первого раунда (PR #2933, REJECTED) показал, что `needs.<job>.result` не отличает отмену группой
  `concurrency` от отмены по `timeout-minutes`: оба `cancelled`. Отличие видно только в job-ах run-а.
- Без него: зависший macOS job на `main` читался бы как «superseded», и ни один run не стал бы красным, пока идут merge-и.
- Требование: [Что сделать, п. 1](../issues/14-push-run-ы-main-не-занимают-все-macos-runner-ы.md#что-сделать)
- Риски и пробелы test-ов: contract test сверяет текст шага и права; сам вызов GitHub API локально не проверен. В
  раунде 3 текст `echo` содержал `: ` без кавычек YAML, и GitHub отклонял весь файл; теперь contract test ищет `: ` в
  значениях без кавычек.

## 4. «Superseded» — только отмена job-а, который не начинался

Code: `scripts/ci-ok.mjs:62-83` · key lines: 64, 66, 76, 77, 78

```js
/** Whether a runner ever took the job: a runner, or a step. Missing fields count as started. */
function started(part) {
  const empty = (field) => field in part && (part[field] === null || part[field] === '' || part[field] === 0)
  const noRunner = empty('runner_name') && empty('runner_id')
  return !(noRunner && Array.isArray(part.steps) && part.steps.length === 0)
}

/** Whether every part of job `name` succeeded or waited until a newer push cancelled it: { waited } or { why }. */
function superseded(name, jobs, inGroup) {
  const parts = jobs.filter((part) => typeof part?.name === 'string' && (part.name === name || part.name.startsWith(`${name} (`)))
  if (parts.length === 0) return { why: `no job of this run is named ${name}` }
  const waited = []
  for (const part of parts) {
    if (part.conclusion === 'success') continue
    if (part.conclusion !== 'cancelled') return { why: `${part.name}: ${part.conclusion}` }
    if (started(part)) return { why: `${part.name} was cancelled after it started (its timeout-minutes, or by hand)` }
    if (!inGroup(part.name)) return { why: `${part.name} was cancelled before it started, but has no group across pushes` }
    waited.push(part.name)
  }
  if (waited.length === 0) return { why: `no part of ${name} was cancelled while it waited` }
  return { waited }
}
```

- Что делает: на push-е, commit которого `main` уже прошёл, отменённый job из списка — зелёный, только если каждая его
  часть успешна или отменена до старта: поля `runner_name` и `runner_id` есть и пусты, `steps` — пустой массив. Часть, которую runner взял и которая кончилась
  `cancelled` (timeout или вручную), упавшая часть, часть без полей runner-а — красный. У `harness-standalone` группу на
  все push-и имеет только часть `harness-standalone (macos-latest)`; отмена или падение частей Linux и Windows — красный.
- Почему здесь: `scripts/ci-ok.mjs` назван в «Где в коде»; правило — из review первого раунда. `started_at` не
  используется: GitHub заполняет его и у job-а, который ждёт.
- Без него: отмена по `timeout-minutes` и падение Linux-части `harness-standalone` под общим `cancelled` читались бы как
  вытеснение.
- Требование: [Что сделать, п. 1](../issues/14-push-run-ы-main-не-занимают-все-macos-runner-ы.md#что-сделать)
- Риски и пробелы test-ов: что GitHub отдаёт у job-а, отменённого группой до старта, пустые `runner_name`/`runner_id` и
  `steps: []`, локально не проверено; если нет — отмена остаётся красной (как до тикета), а не ложно зелёной.

## 5. `land` называет виновника диапазоном

Code: `harness/bin/land:892-896` · key lines: 892, 894, 896

```js
    const also = untestedBefore(st, cancelledBelow, stageRed)
    const whose = also.length > 1 ? "whose push runs were" : "whose push run was"
    const head = `${st.branch} red since ${short(first.headSha)} (${pr || "no PR"}, ${since}${also.length ? `; or ${listed(also)} before it, ${whose} cancelled` : ""})`
    const culprit = pr || short(first.headSha)
    const tail = `code PRs wait; fix forward until ${plusHour(since)}, then revert ${also.length ? `the culprit among ${listed([...also, culprit])}` : culprit}`
```

- Что делает: если между последним зелёным run-ом и красным есть отменённые run-ы с кодом, а красный job — не из стадии
  `workflow.main_stage_jobs`, строка называет и их PR: виновник — один из них. Красный job стадии — по-прежнему один
  виновник: стадия отменённых run-ов прошла. Отменённый run новее первого красного не назван никем (красный, отменённый,
  красный — виновник старший красный). Marker `main-red-<key>.json`: `pr` — только виновник, список кандидатов — в `line`.
- Почему здесь: Ticket, п. 1 («как `land` находит виновника: диапазон commit-ов вместо одного») и бриф: правка `land` —
  минимальная, в своей функции (`untestedBefore`), потому что Ticket 15 правит тот же файл.
- Без него: `land` назвал бы виновником только PR красного run-а и предложил бы revert не того PR.
- Требование: [Что сделать, п. 1](../issues/14-push-run-ы-main-не-занимают-все-macos-runner-ы.md#что-сделать)
- Риски и пробелы test-ов: run, отменённый целиком до своей стадии, при красном job-е стадии не назван (`shortcut:` у
  `untestedBefore`); сейчас у каждого push-а своя группа run-а, и целиком он не отменяется.

## 6. Что сознательно не меняли

- Вариант (б), расписание: contract test запрещает workflow по таймеру, и `land` пришлось бы читать run-ы другого события.
- `max-parallel` набора push-а: macOS-вердикт пришёл бы ещё позже; решать по замеру п. 3.
- Amendment ADR-0083: бриф не назвал номер и форму.

## 7. Как проверено

- `node scripts/vitest-electron.mjs test/contract/ci-workflow.test.ts`: раунд 1 — до правки 7 failed, после exit 0;
  раунд 2 — до правки 24 failed, после exit 0, 359 passed.
- `bash harness/bin/tests/land-stage.test.sh`: раунд 1 — до правки 2 failed, после exit 0; раунд 2 — exit 0, 64 passed.
  `bash harness/bin/tests/plugin-neutral.test.sh` — exit 0.
- Мутанты раунда 2 в `scripts/ci-ok.mjs`, все убиты: `started` всегда `false` (6 test-ов красные), любая часть
  `harness-standalone` в группе (1), упавшая часть пропускается (2), без проверки `total_count` (1). В `land`:
  `cancelledBelow = []` → `void 0` — красный случай «красный A, отменённый B, красный C». Раунд 3: случаи «нет полей
  runner-а, `steps: []`» и «нет `runner_id`, `steps: []`» красные до правки (2 failed), после — exit 0, 363 passed; mutant
  `noRunner` → `true` убит (4 test-а красные).
- `pnpm typecheck`, `pnpm lint` — exit 0. Windows verdict и push run-ы — CI после PR и merge.

## Проверить себя

1. Почему в имени группы shard, а не только имя job-а?
   - Ответ: в группе может ждать один job; три shard-а одного push-а в общей группе отменяли бы друг друга.
   - Строки: `.github/workflows/ci.yml:371`
2. Почему `ci-ok` не верит одному `needs.<job>.result == 'cancelled'`?
   - Ответ: так же кончается job, упёршийся в `timeout-minutes`, и общий результат matrix-а `harness-standalone`; только
     отмена до старта (без runner-а и шагов) — вытеснение.
   - Строки: `scripts/ci-ok.mjs:77`
3. Когда `land` не добавляет отменённые run-ы в строку?
   - Ответ: когда красный job — из стадии: стадия отменённых run-ов прошла, так что красное — код красного run-а.
   - Строки: `harness/bin/land:766`

## 8. Что нашёл review и что осталось

> VERIFIED: round 4 — the workflow file parses again
>
> Narrow round 4 (orchestrator) over f1349d101: GitHub rejected `.github/workflows/ci.yml` of ed4d75f72 before any job started (runs with zero jobs, "a workflow file issue", no pull_request run, so ci-ok never appeared). The cause is the unquoted `run:` value of the step "The jobs of this run" in job ci-ok, which held `: ` inside `echo '…cannot be read: a cancelled…'` — invalid YAML (js-yaml: bad indentation of a mapping entry at 845:181). The fix rewrites the text without `: ` (`.github/workflows/ci.yml:845`); the job-level concurrency groups stay (job-level `concurrency` may use `github`, `needs`, `strategy` and `matrix`). `test/contract/ci-workflow.test.ts` gains a check that an unquoted value holds no `: `, red on line 845 before the fix. After the push GitHub queued a pull_request run on f1349d101.
>
> Checked by the implementer: ci-workflow.test.ts exit 0 (364 passed), plugin-neutral.test.sh, typecheck, lint, story-check, evidence-check --changed exit 0. Not explained: why the round 1 head 63fe30832 (without this line) also ended with zero jobs.

Code: `.github/workflows/ci.yml:845-845` · key lines: 845

```yml
        run: gh api "repos/$GITHUB_REPOSITORY/actions/runs/$GITHUB_RUN_ID/jobs?filter=latest&per_page=100" >"$RUNNER_TEMP/ci-jobs.json" || echo 'The jobs of this run cannot be read, so a cancelled macOS job stays red'
```
