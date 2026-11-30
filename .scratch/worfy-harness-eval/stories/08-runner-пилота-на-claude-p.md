# Code story — worfy-harness-eval 08: Runner пилота на `claude -p`: container на run, ветки, вход, лимиты, секреты; счёт — scorer

Kind: pr · Epic: worfy-harness-eval · Ticket: 08 · PR: - · Language: ru

## 1. Что было не так

Сравнить worfy с Claude Code без plugin-а было нечем: у `claude plugin eval` нет выбора режима разрешений, значит нет
auto mode и Autopilot-ветки. Пилот должен идти на подписке в свежих container-ах, останавливаться у лимитов и не
публиковать token. Подсчёт исхода уже был — `scripts/eval-outcome-score.mjs`.

- Требование: [Что происходит](../issues/08-runner-пилота-на-claude-p.md#что-происходит)

## 2. Container на run: одинаковые лимиты, вход по имени переменной, только папка run-а и копия plugin-а

Code: `scripts/eval-pilot/lib.mjs:140-168` · key lines: 151, 153, 158, 159, 160

```js
export function containerRunArgs({ name, image, home, plugin, loginVariable }) {
  const mount = (source, target, readonly) => {
    if (source.includes(',')) throw new Error(`a folder with a comma cannot be mounted: ${source}`)
    return ['--mount', `type=bind,source=${source},target=${target}${readonly ? ',readonly' : ''}`]
  }
  return [
    'run',
    '-d',
    '--name',
    name,
    '--cpus',
    LIMITS.cpus,
    '--memory',
    LIMITS.memory,
    '-e',
    `HOME=${CONTAINER_HOME}`,
    '-e',
    'DISABLE_AUTOUPDATER=1',
    ...(loginVariable ? ['-e', loginVariable] : []),
    ...mount(home, CONTAINER_HOME, false),
    ...(plugin ? mount(plugin, CONTAINER_PLUGIN, true) : []),
    '-w',
    CONTAINER_WORK,
    '--entrypoint',
    'sleep',
    image,
    'infinity',
  ]
}
```

- Что делает: собирает аргументы `docker run -d` одного run-а: `--cpus 4 --memory 8g`, `HOME`, `DISABLE_AUTOUPDATER` и
  переменную входа только по имени (значение docker берёт из своего окружения), папку run-а как HOME и, в ветках с
  plugin-ом, копию plugin-а только для чтения. Папка задачи со скрытыми test-ами не монтируется.
- Почему здесь: Ticket называет `scripts/eval-pilot/` местом runner-а; одинаковые лимиты, «нет GH_TOKEN» и «grader-ы
  вне container-а» — из «Решено советником» spec-а.
- Без него: token попал бы в аргументы процесса (их видит список процессов), а агент мог бы прочитать скрытые test-ы.
- Требование: [Что строить](../issues/08-runner-пилота-на-claude-p.md#что-строить)
- Риски и пробелы test-ов: настоящий docker не запускался, только stub; путь с запятой отказывается, потому что
  `--mount` его не примет.

## 3. Окружение самой команды container-а — короткий список

Code: `scripts/eval-pilot/lib.mjs:170-179` · key lines: 175, 177, 178

```js
/**
 * The environment of the container command itself: what docker needs to reach its daemon and the
 * login variable, nothing else of this process (no GH_TOKEN, no other token). The container gets only
 * the variables containerRunArgs names.
 */
const CONTAINER_CLI_VARIABLES = ['PATH', 'Path', 'HOME', 'USERPROFILE', 'SystemRoot', 'TEMP', 'TMP', 'TMPDIR', 'XDG_RUNTIME_DIR', 'DOCKER_HOST', 'DOCKER_CONTEXT', 'DOCKER_CONFIG', 'DOCKER_CERT_PATH', 'DOCKER_TLS_VERIFY']
export function containerCliEnv(env, login) {
  const kept = Object.fromEntries(CONTAINER_CLI_VARIABLES.filter((key) => env[key] !== undefined).map((key) => [key, env[key]]))
  return { ...kept, ...login }
}
```

- Что делает: команде `docker` достаются только переменные, нужные ей для связи с daemon-ом, и переменная входа.
- Почему здесь: `-e NAME` берёт значение из окружения docker; с полным окружением runner-а лишняя переменная попала бы
  в container одной правкой аргументов.
- Без него: GH_TOKEN и другие token-ы shell-а были бы в окружении процесса, который создаёт container.
- Требование: [Готово, когда](../issues/08-runner-пилота-на-claude-p.md#готово-когда)
- Риски и пробелы test-ов: на Windows docker может понадобиться переменная вне списка — не проверено.

## 4. Стоп у лимитов до run-а

Code: `scripts/eval-pilot.mjs:464-478` · key lines: 466, 471, 475

```js
    if (billing === 'subscription') {
      const week = weekNow()
      if (week.percent === null) {
        stoppedBy = `the weekly share is unknown (${week.problem ?? 'the usage answer has no weekly window'})`
        break
      }
      weekBefore = week.percent
      if (week.percent >= WEEK_STOP_PERCENT) {
        stoppedBy = `${week.percent.toFixed(1)} % of the week is used (stop at ${WEEK_STOP_PERCENT} %); the week resets ${week.resetsAt ?? 'at an unknown time'}`
        break
      }
    } else if (spent >= plan.maxCostUsd) {
      stoppedBy = `${spent.toFixed(2)} USD spent, the ceiling is ${plan.maxCostUsd} USD`
      break
    }
```

- Что делает: на подписке перед каждым run-ом спрашивает долю недели (тот же usage-запрос, что у Limits worfy) и
  останавливается на 80 % или когда доля неизвестна; на кредитах — у потолка в USD.
- Почему здесь: правило «стоп на 80 % недели, продолжение после сброса» — решение владельца Q22 в spec-е.
- Без него: ночной пилот съел бы неделю подписки, общую с работой владельца.
- Требование: [Что строить](../issues/08-runner-пилота-на-claude-p.md#что-строить)
- Риски и пробелы test-ов: `scripts/eval-pilot/usage.mjs` на настоящем SDK не запускался; test-ы дают stub ответа.

## 5. Что считается: лимит и сломанная установка — повтор, другая модель — не в счёт

Code: `scripts/eval-pilot.mjs:424-430` · key lines: 425, 428, 429

```js
  if (signal) [status, reason] = ['stopped', `stopped by ${signal}`]
  else if (limits.refused) [status, reason] = ['limit', 'refused by a usage limit: not a failure, runs again on --resume']
  // No answer of a model at all — claude missing in the image, a refused login, an empty trace — is a
  // broken setup, not a run on another model: it stops the runner and runs again on --resume.
  else if (!status && models.length === 0) [status, reason] = ['infra', `no answer of the model (claude exit ${record.claude_exit ?? 'none'}; ${relative(resultsDir, errFile)})`]
  else if (!status && !onlyModel(models, plan.model)) [status, reason] = ['excluded', `the run's model is ${models.join(', ') || 'unknown'}, not ${plan.model}: not counted`]
  else if (!status && !events.some((e) => e.type === 'result')) [status, reason] = ['error', 'the run left no result event']
```

- Что делает: run, оборванный лимитом, получает статус `limit` и повторяется на `--resume`. Run, на который не ответила
  ни одна модель (`claude` нет в образе, отказ входа — только сообщения `<synthetic>`), получает `infra`: runner
  останавливается, run повторяется. Run не на `claude-opus-5-5` получает `excluded`, scorer видит его как ошибку и не
  считает.
- Почему здесь: правила лимита и модели — в разделе spec-а «Решения по реализации», «Runner пилота»; правило `infra` —
  ревью раунда 1.
- Без него: отказ по лимиту выглядел бы провалом ветки, смена модели по умолчанию — разницей веток, а образ без
  `claude` дал бы «2 excluded», exit 0 и пустой `--resume`.
- Требование: [Готово, когда](../issues/08-runner-пилота-на-claude-p.md#готово-когда)
- Риски и пробелы test-ов: отказ узнаётся по `rate_limit_event` и тексту ошибки результата; какие ещё тексты отказа
  бывают у Claude Code — not recorded.

## 6. Подсчёт — только scorer

Code: `scripts/eval-pilot.mjs:523-526` · key lines: 525, 526

```js
let failed = false
if (finished && options.score) {
  writeAggregate()
  const scored = spawnSync(process.execPath, [SCORER, resultsDir, '--hidden-dir', TASKS_DIR], { cwd: resultsDir, env: cleanEnv(), stdio: ['ignore', 'inherit', 'inherit'] })
```

- Что делает: пишет `aggregate-result.json` в форме `claude plugin eval` и отдаёт папку результатов
  `scripts/eval-outcome-score.mjs`, папка задач — его скрытая папка.
- Почему здесь: возражение 1 критика 2026-11-24, принятое владельцем: подсчёт не пишется заново.
- Без него: у пилота был бы второй, непроверенный подсчёт.
- Требование: [Что строить](../issues/08-runner-пилота-на-claude-p.md#что-строить)
- Риски и пробелы test-ов: ветки названы по имени (`worfy`, `bare-bypass`), а сравнение двух рук scorer делает только
  для `with` и `without`; сравнение веток пилота — анализ Ticket-а 12.

## 7. Поиск секретов до публикации

Code: `scripts/eval-pilot/lib.mjs:314-332` · key lines: 322, 324, 329

```js
export function scanSecrets(dir, values) {
  const found = []
  const exact = Object.entries(values).filter(([, value]) => typeof value === 'string' && value.length >= 8)
  for (const path of filesUnder(dir)) {
    if (statSync(path).size === 0) continue
    const content = readFileSync(path)
    const text = content.toString('latin1')
    const kinds = new Set()
    for (const [kind, value] of exact) if (content.includes(value)) kinds.add(kind)
    for (const [kind, pattern] of SECRET_FORMS) {
      if (kinds.size === 0 && pattern.test(text)) {
        kinds.add(kind)
        break
      }
    }
    for (const kind of kinds) found.push({ file: relative(dir, path), kind })
  }
  return found
}
```

- Что делает: ищет в каждом файле результатов значения token-а и ключа с этой машины, а если их нет — их формы
  `sk-ant-…`; возвращает файл и вид находки, никогда значение.
- Почему здесь: риск spec-а «Token в container-е»: агент в `bypassPermissions` может прочитать token из окружения.
- Без него: token мог бы уйти в публикуемые сырые результаты.
- Требование: [Готово, когда](../issues/08-runner-пилота-на-claude-p.md#готово-когда)
- Риски и пробелы test-ов: token в другой кодировке (base64, URL-кодирование) не находится.

## 8. Публикация без личных данных и путей этой машины

Code: `scripts/eval-pilot.mjs:553-562` · key lines: 554, 556, 558, 561

```js
  const privacy = createRequire(import.meta.url)(join(REPO, 'harness', 'lib', 'privacy.cjs'))
  const personalOptions = { hostname: hostname(), deny: privacy.personal(harnessState()).deny }
  const files = publishedFiles(resultsDir)
  const personal = files.flatMap((rel) => personalRules(publishedContent(resultsDir, rel, REPO).toString('utf8'), privacy.findings, personalOptions).map((rule) => ({ rel, rule })))
  for (const { rel, rule } of personal) process.stderr.write(`eval:pilot: personal data: ${join(resultsDir, rel)} holds a ${rule} finding\n`)
  if (personal.length > 0) stop(EXIT.secret, `${personal.length} personal finding(s) in ${resultsDir}: nothing is published`)
  for (const rel of files) {
    mkdirSync(dirname(join(options.publish, rel)), { recursive: true })
    writeFileSync(join(options.publish, rel), publishedContent(resultsDir, rel, REPO))
  }
```

- Что делает: берёт файлы публикации без состояния Claude Code в HOME run-а (`.claude.json*`, `.claude/`). В JSON-файлах
  runner-а и scorer-а заменяет папку результатов на `.`, а репозиторий — на `<repo>`. Каждый файл в том виде, в каком
  он будет опубликован, проверяет правилами `home-path`, `host` и `deny` из `harness/lib/privacy.cjs` со списком
  `deny`, который читают hook-и. Одна находка — exit 4, файл и правило в stderr, значение не печатается, ничего не
  публикуется.
- Почему здесь: ревью, раунды 1 и 2: `outcome.json` scorer-а пишет абсолютные пути (aggregate, judge), а папка
  результатов по умолчанию лежит в репозитории, то есть в домашней папке владельца. Правила `uuid` и `email` не
  берутся: в trace-ах всегда есть UUID, а в git-истории репозиториев задач — e-mail-ы авторов.
- Без него: опубликованные файлы несли бы `/Users/<имя>/…`, имя машины или слово из личного списка.
- Требование: [Что строить](../issues/08-runner-пилота-на-claude-p.md#что-строить)
- Риски и пробелы test-ов: правило `host` может сработать на чужом `*.local` в файлах задачи. Тогда публикация
  отказывает, и файл называется: решать человеку.

## 9. Как проверено

- `pnpm test test/contract/eval-pilot.test.ts -t 'no GH_TOKEN'` без runner-а — exit 1, с runner-ом — exit 0.
- `pnpm test test/contract/eval-pilot.test.ts test/contract/harness-evals-run.test.ts test/contract/harness-evals-outcome.test.ts` — exit 0.
- `pnpm lint` — exit 0, `pnpm typecheck` — exit 0, gate fast — exit 0.
- Ревью, раунд 1: mutant-ы `pending = plan.runs`, без проверки потолка, без `Math.min` со 100 USD и при `--resume`, без
  правила `infra` и без фильтра публикации `.claude.json` — каждый даёт exit 1 в `test/contract/eval-pilot.test.ts`.
- Ревью, раунд 2: test-ы путей и отказа публикации красные до правки (3 из 24, exit 1). Mutant-ы «публиковать
  несмотря на находку» и «не заменять папку результатов» — каждый даёт exit 1.

## Проверить себя

1. Почему token передаётся в `docker run` как `-e CLAUDE_CODE_OAUTH_TOKEN` без значения?
   - Ответ: значение docker берёт из своего окружения, и в аргументы процесса, видные в списке процессов, оно не
     попадает.
   - Строки: `scripts/eval-pilot/lib.mjs:158-158`
2. Почему run, где ответили только сообщения `<synthetic>`, не считается run-ом на другой модели?
   - Ответ: `<synthetic>` пишет сам Claude Code при ошибке API; модель не ответила, значит сломана установка, и run
     повторяется на `--resume`, а run на другой модели закончен и хранится, но в счёт не идёт.
   - Строки: `scripts/eval-pilot.mjs:425-429`

## 10. Что нашёл review и что осталось

> VERIFIED
> Consider: none
> Noted: [low] scripts/eval-pilot.mjs:555 — the publish check reads file contents, not file names: a file the agent names with a word of the personal deny list is published under that name; run the relative path through the same rules. [low] scripts/eval-pilot.mjs:40-41, :49 — the header comment still says exit 4 means «a secret found» and does not mention the personal-data refusal and the path rewrite. [low] the infra branch «container did not start» (:391) has no direct mutant.
> Dismissed: none
> Round-2 med fixed: plan/outcome in pilot.json, tracePath and both infra reasons are relative to the results folder; the scorer runs with cwd resultsDir; --publish checks every file with privacy findings, rules home-path, host and deny (deny from the personal list, host from os.hostname()), refuses with exit 4 naming file and rule only, creates no publish folder; publishedContent checks and publishes the same rewritten text, so any other /Users/<name> path still refuses; the secret scan still runs first. 6/6 mutants red.
> Review depth: high — narrow round 3, one reviewer
> Review tokens: 82602

Code: `scripts/eval-pilot.mjs:555-555` · key lines: 555

```mjs
  const files = publishedFiles(resultsDir)
```

Code: `scripts/eval-pilot.mjs:40-41` · key lines: 40

```mjs
// key of this machine and their forms; a find publishes nothing and names the files. --publish copies
// the results to a new folder only when the search is clean.
```
