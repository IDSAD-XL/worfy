# Code story — worfy-harness-eval 09: Ветка worfy-Autopilot: проект Harness с локальным finish, Ticket, `/worfy:epic-wave`

Kind: pr · Epic: worfy-harness-eval · Ticket: 09 · PR: - · Language: ru

## 1. Что было не так

Runner пилота (Ticket 08) знал ветку `worfy-autopilot` только по имени и отказывал в ней с exit 2. Внешний читатель не
видел отдельно, что даёт сам plugin и что даёт конвейер Autopilot: implementer, reviewer-ы и gate. Autopilot шлёт
`/worfy:epic-wave tickets <NN> of epic <epic>`, а этой команде нужен проект Harness: Profile, папка Ticket-ов, команда
test-ов.

- Требование: [Что происходит](../issues/09-ветка-worfy-autopilot.md#что-происходит)

## 2. Проект Harness собирается внутри container-а, до `claude`

Code: `scripts/eval-pilot.mjs:410-419` · key lines: 412, 414, 416

```mjs
async function autopilotProject(name, task, log) {
  const node = (argv, input = null) => container(['exec', ...(input === null ? [] : ['-i']), '-w', CONTAINER_WORK, name, 'node', ...argv], { out: log, err: log, input })
  const ticket = await node(['-e', WRITE_STDIN, `${CONTAINER_WORK}/${AUTOPILOT_TICKET}`], autopilotTicket(task))
  if (ticket.code !== 0) return `the Ticket of the task was not written (exit ${ticket.code})`
  const connect = await node([`${CONTAINER_PLUGIN}/bin/project-connect`, '--no-qmd'], JSON.stringify(autopilotDraft(task)))
  if (connect.code !== 0) return `the Harness project of the task was not registered (project-connect exit ${connect.code})`
  const found = await node([`${CONTAINER_PLUGIN}/bin/profile`, '-C', CONTAINER_WORK, '--field', 'workflow.finish'])
  if (found.code !== 0) return `bin/profile does not find the Harness project of the task (exit ${found.code})`
  return null
}
```

- Что делает: после команды `seed` задачи пишет Ticket `.scratch/eval/issues/01-task.md` в рабочую папку, регистрирует
  её вызовом `bin/project-connect` из копии plugin-а и проверяет `bin/profile`, что проект находится. Все три шага —
  `docker exec … node`, поэтому Profile называет рабочую папку так, как её видит container (`/eval/home/cwd`).
  Состояние Harness — `HARNESS_HOME=/eval/home/.claude/worfy-harness`, папка run-а, а не машины.
- Почему здесь: Ticket называет `scripts/eval-pilot/` местом ветки, а `harness/bin/project-connect` и
  `harness/bin/profile` — «только вызов: регистрация проекта задачи». Почему запись идёт изнутри container-а, а не с
  хоста, — not recorded.
- Без него: команда Autopilot пришла бы в репозиторий без Profile, и `epic-wave` остановился бы на шаге 0 («project is
  not registered»).
- Требование: [Что строить](../issues/09-ветка-worfy-autopilot.md#что-строить)
- Риски и пробелы test-ов: test идёт через stub container-а, который переводит пути container-а в папки хоста и
  отказывает (exit 125), если runner передал в container путь хоста; в настоящем образе нужны `node` и `git` (для
  `project-connect`), это не проверено без платного run-а.

## 3. Сбой сборки проекта — сломанная установка, а не run

Code: `scripts/eval-pilot.mjs:462-465` · key lines: 465

```mjs
      const failed = await autopilotProject(name, task, errFd)
      // A broken setup of the runner's own (no git in the image, a failed exec), not of the task: it
      // stops the runner and runs again on --resume, as a container that did not start.
      if (failed) [status, reason] = ['infra', `${failed}; ${relative(resultsDir, errFile)}`]
```

- Что делает: если Ticket не записался, `project-connect` или проверка `bin/profile` упали, run получает статус
  `infra`: runner останавливается с exit 1, а run остаётся сделать на `--resume`. Сбой команды `seed` самой задачи
  остаётся ошибкой run-а (`error`).
- Почему здесь: правило Ticket-а 08 «нет ответа модели или container не поднялся — `infra`, повтор на `--resume`»;
  ревью, раунд 1, нашло, что статус `error` его нарушал.
- Без него: образ без `git` делал бы каждый run ветки окончательной ошибкой: `--resume` их пропускал бы, scorer
  отбрасывал бы, а runner тратил бы неделю на остальные ветки и опубликовал бы ветку Autopilot без засчитанного run-а.
- Требование: [Что строить](../issues/09-ветка-worfy-autopilot.md#что-строить)
- Риски и пробелы test-ов: «нет git в образе» в test-е — stub убирает из PATH папки с `git`; настоящий образ без `git`
  не запускался.

## 4. Profile задачи: локальный finish и команда test-ов задачи

Code: `scripts/eval-pilot/lib.mjs:99-103` · key lines: 99, 100, 103

```mjs
    commands: { install: null, lint: null, typecheck: null, test: task.test, test_one: null, contract: null, e2e: null, build: null, verify: task.test, prepare_tree: null, requires: [] },
    parallel: 'single',
    worktree: { root: null, base: null, implementer: null, reviewer: null },
    tickets: { root: '.scratch/', path: '.scratch/<epic>/issues/NN-*.md', trail_section: '## Where in the code', spec: '.scratch/<epic>/spec.md', branch: '<epic>/<NN>', done_section: '## Done when' },
    workflow: { folder: null, ticket_skill: 'ship-ticket', implementer_steps: 'steps 1-8', finish: 'local-green', merge: 'orchestrator' },
```

- Что делает: черновик `project-connect` по схеме `harness/profiles/draft.schema.json`: Full mode, один implementer в
  checkout-е, `finish: local-green`, команда test-ов задачи (`test` в `task.json`) — и `test`, и `verify`.
- Почему здесь: «Profile с локальным finish (`local-green`) и командой test-ов задачи» — слова Ticket-а. Выбор
  `parallel: single` и `worktree.base: null` (у репозитория задачи нет remote) — not recorded.
- Без него: у проекта не было бы команды проверки, и local finish не на чем было бы закрыть.
- Требование: [Что строить](../issues/09-ветка-worfy-autopilot.md#что-строить)
- Риски и пробелы test-ов: запись gate (`pm: null`, пустые `root`) ничего не запускает — gate умеет только scripts
  пакета; вердикт тогда — `commands.verify`. Дойдёт ли `epic-wave` до local merge без зелёного gate full, покажет только
  платный run отбора (Ticket 11).

## 5. Правило 15 USD — чистая функция

Code: `scripts/eval-pilot/lib.mjs:143-159` · key lines: 145, 155, 156

```mjs
export function autopilotTasks(tasks, medianCostUsd, seed) {
  const candidates = tasks.filter((task) => task.test)
  if (medianCostUsd === null || medianCostUsd === undefined || !(medianCostUsd > AUTOPILOT_HALF_ABOVE_USD)) return candidates.map((task) => task.name)
  const families = new Map()
  for (const task of candidates) {
    const key = task.family ?? ''
    if (!families.has(key)) families.set(key, [])
    families.get(key).push(task.name)
  }
  const next = random(seed)
  const kept = new Set()
  for (const key of [...families.keys()].sort()) {
    const names = shuffle(families.get(key).sort(), next)
    for (const name of names.slice(0, Math.ceil(names.length / 2))) kept.add(name)
  }
  return candidates.filter((task) => kept.has(task.name)).map((task) => task.name)
}
```

- Что делает: при медиане цены run-а выше 15 USD берёт половину задач с командой test-ов, из каждого семейства —
  половину с округлением вверх, выбор по seed плана; иначе берёт все. Медиану в план передаёт
  `--autopilot-median-usd <n>`, `makePlan` берёт в ветку только названные задачи.
- Почему здесь: Ticket: «Функция выбора задач — здесь, решение — в Ticket-е 11». Округление вверх, чтобы семейство из
  одной задачи не выпало, — решение этого Ticket-а, в spec-е не записано.
- Без него: ветка Autopilot шла бы на всех задачах при любой цене, а риск spec-а «Autopilot-ветка может оказаться
  дорогой» остался бы без ответа.
- Требование: [Что строить](../issues/09-ветка-worfy-autopilot.md#что-строить)
- Риски и пробелы test-ов: при нечётных семействах выходит чуть больше половины (7 задач — 4). Семейство берётся из
  нового поля `family` в `task.json`; задачи Ticket-а 10 должны его заполнить.

## 6. Цена каждого subagent-а в записи run-а

Code: `scripts/eval-pilot/lib.mjs:414-426` · key lines: 418, 419, 422

```mjs
export function subagentCosts(events) {
  const calls = uses(events).filter((u) => u.name === 'Agent' || u.name === 'Task')
  return calls.map((call) => {
    // A stream event has no time; responseOf needs one, and the time plays no part here.
    const responses = events.filter((e) => e.type === 'assistant' && e.parent_tool_use_id === call.id).map((e) => responseOf({ ...e, timestamp: '1970-01-01T00:00:00Z' }))
    const { records } = mergeById(responses.filter((r) => r !== null))
    return {
      subagent: subagentType(call),
      cost_usd: Math.round(records.reduce((sum, r) => sum + costOf(r).cost, 0) * 1e6) / 1e6,
      tokens: records.reduce((sum, r) => sum + tokensOf(r), 0),
    }
  })
}
```

- Что делает: на каждый вызов subagent-а складывает ответы модели, у которых `parent_tool_use_id` — этот вызов; ответ
  считается один раз по `message.id`, цена — по таблице API `src/shared/usage/response.mjs`, ответы `<synthetic>`
  пропускаются.
- Почему здесь: Ticket: «Запись run-а этой ветки — та же, что у остальных, плюс вызванные subagent-ы и стоимость
  каждого». Почему правило счёта взято из `src/shared/usage/response.mjs` — по его заголовку это одно правило счёта
  worfy.
- Без него: в записи были бы только имена subagent-ов, без цены; цену конвейера нельзя было бы разложить по ролям.
- Требование: [Что строить](../issues/09-ветка-worfy-autopilot.md#что-строить)
- Риски и пробелы test-ов: события subagent-ов в `stream-json` проверены на stub-е; ответ subagent-а, запущенного
  subagent-ом, идёт во внутренний вызов, а не во внешний.

## 7. Как проверено

- Сначала красный: 6 новых test-ов в `test/contract/eval-pilot.test.ts` (в том числе «ветка Autopilot в плане
  `--dry-run`»), `node scripts/vitest-electron.mjs run test/contract/eval-pilot.test.ts` — exit 1; после правки —
  exit 0.
- Ревью, раунд 1: test «сбой сборки проекта — `infra`» (нет `project-connect`, нет `git` в образе, `bin/profile` не
  находит проект) красный при статусе `error`, exit 1; после правки — exit 0. Mutant-ы «Ticket пишется по пути хоста»,
  «проверка `bin/profile` выключена» и «`match` — HOME, а не рабочая папка» — каждый даёт exit 1.
- `pnpm lint` — exit 0, `pnpm typecheck` — exit 0, gate fast — exit 0, `[gate] green (fast)`.

## Проверить себя

1. Почему регистрация проекта идёт через `docker exec`, а не записью файлов с хоста в папку run-а?
   - Ответ: `project-connect` записывает в реестр путь репозитория, и `bin/profile` ищет проект по нему; изнутри
     container-а это путь `/eval/home/cwd`, тот, где агент работает.
   - Строки: `scripts/eval-pilot.mjs:411-416`
2. Что выберет правило 15 USD при медиане ровно 15 USD?
   - Ответ: все задачи с командой test-ов: половина берётся только при медиане строго выше 15 USD.
   - Строки: `scripts/eval-pilot/lib.mjs:145-145`
3. Какие задачи ветка Autopilot не возьмёт никогда, при любой медиане?
   - Ответ: задачи без `test` в `task.json`: Profile нужна команда test-ов.
   - Строки: `scripts/eval-pilot/lib.mjs:144-144`

## 8. Что нашёл review и что осталось

> VERIFIED
> Consider: none
> Noted: [low] test/fixtures/eval-pilot-stub/container.mjs:110-112 — the host-path check matches by substring and counts bare /tmp as a host root: a future fixture whose seed command or prompt mentions /tmp gets a false exit 125; compare by path prefix. [low] :111 — the check misses the repo checkout and HARNESS_DIR: mutant using PLUGIN_SOURCE instead of CONTAINER_PLUGIN for project-connect (scripts/eval-pilot.mjs:414) stays green 30/30, while in docker every Autopilot run would end infra; add those roots. [low] scripts/eval-pilot.mjs:413 — «Ticket 01 not written» has no own test (same line 465 path).
> Dismissed: none
> Round-1 med fixed: a failed Autopilot setup is infra (:465), the task's own seed failure stays error (:459); the setup, seed, noGit and failExec cases each turn red under their mutants; node in a real image is still checked at :455.
> Review depth: medium — narrow round 2, one reviewer
> Review tokens: 71310

Code: `test/fixtures/eval-pilot-stub/container.mjs:110-112` · key lines: 110

```mjs
  const tmp = tmpdir()
  const roots = [...new Set([...container.mounts.map((m) => m.source), state, tmp, existsSync(tmp) ? realpathSync(tmp) : tmp, homedir()])]
  const hostPath = (text) => /(?:^|[^A-Za-z])[A-Za-z]:[\\/]/.test(text) || roots.some((root) => text.includes(root))
```

Code: `scripts/eval-pilot.mjs:414-414` · key lines: 414

```mjs
  const connect = await node([`${CONTAINER_PLUGIN}/bin/project-connect`, '--no-qmd'], JSON.stringify(autopilotDraft(task)))
```

Code: `scripts/eval-pilot.mjs:413-413` · key lines: 413

```mjs
  if (ticket.code !== 0) return `the Ticket of the task was not written (exit ${ticket.code})`
```
