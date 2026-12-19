# Code story — worfy-polish 252: Eval outcome: сохранённые папки run-ов `claude --keep-temp` удаляются после вызова

Kind: pr · Epic: worfy-polish · Ticket: 252 · PR: - · Language: ru

## 1. Что было не так

`pnpm eval:outcome` передаёт `claude plugin eval` флаг `--keep-temp`: score, проверка профиля `--compare-profiles` и
`compare.json` читают рабочую папку и trace каждого run-а из папки, которую оставил claude. После этого скрипт папки не
удалял. Каждый вызов оставлял во временной папке по папке на run (`e-XXXXXX` в режиме 0500, внутри `sealed/` в режиме
000), и обычный `rm -rf` их не берёт. `pnpm eval:harness` после #3176 такие папки удаляет, `pnpm eval:outcome` — нет.

- Требование: [Что происходит](../issues/252-eval-outcome-kept-run-folders-removed.md#что-происходит)

## 2. Удаление при выходе процесса

Code: `scripts/eval-outcome.mjs:394-402` · key lines: 397, 399, 400, 401

```js
// The calls made: their kept run folders go as this process exits, on every path from here on, after the score
// and compare.json have read them (see the top of this file). removeKeptRuns is synchronous, as an exit handler must be.
const called = []
process.on('exit', () => {
  if (called.length === 0) return
  if (userKeepsRuns) say('the run folders stay: --keep-temp was given')
  else if (!score) say('the run folders stay: --no-score was given, and the score reads them')
  else for (const run of called) for (const line of removeKeptRuns(run.outputDir)) say(line)
})
```

- Что делает: при выходе процесса для каждого сделанного вызова (`called`) удаляет сохранённые папки run-ов его
  `aggregate-result.json` через `removeKeptRuns` из `scripts/eval-trace-excerpt.mjs` (#3176): открывает папку и `sealed/`,
  трогает только папку прямо во временной папке, остальные называет. `--keep-temp` пользователя и `--no-score` оставляют
  папки и говорят об этом.
- Почему здесь: у скрипта много путей выхода через `process.exit` (`stop`, `exitStopped`, обычный конец), и `finally`
  на них не выполняется; обработчик `exit` срабатывает на каждом из них, уже после score и `compare.json`. Ticket
  называет файл в «Где в коде».
- Без него: каждый вызов оставляет папки run-ов во временной папке; удаление до score сломало бы сам score.
- Требование: [Что делаем, пункты 1 и 3](../issues/252-eval-outcome-kept-run-folders-removed.md#что-делаем)
- Риски и пробелы test-ов: SIGKILL обработчик не вызывает, папки тогда остаются. Путь сигнала на Windows test не
  проходит (сигналов там нет, как и у прежнего test-а).

## 3. Вызов попадает в список до запуска claude

Code: `scripts/eval-outcome.mjs:416-418` · key lines: 417

```js
      say(`claude ${args.join(' ')}`)
      called.push(run)
      const call = runClaude(claude, args, { stdio: 'inherit', cwd: REPO, env: { ...childEnv, ...billing.vars } })
```

- Что делает: запоминает вызов до его запуска, так что и вызов, прерванный сигналом, получает удаление своих папок;
  если отчёта нет, `removeKeptRuns` ничего не находит.
- Почему здесь: not recorded.
- Без него: обработчику не из чего брать папки run-ов.
- Требование: [Что делаем, пункт 1](../issues/252-eval-outcome-kept-run-folders-removed.md#что-делаем)
- Риски и пробелы test-ов: вызов без `aggregate-result.json` (stub падает на scaffold-е) проходит прежний test только
  по exit code, папки там не проверяются.

## 4. `--keep-temp` пользователя

Code: `scripts/eval-outcome.mjs:284-294` · key lines: 285, 293, 294

```js
// --keep-temp is claude's, and every call gets it once from argsOf; given by the user, it keeps the run folders.
const OWN_FLAGS = ['--no-score', '--compare-profiles', '--dry-run', '--keep-temp']
/** The highest --max-cost-usd this script passes on: a typo of a few zeros must not reach a paid call. */
const COST_CEILING_USD = 1000
const given = process.argv.slice(2)
if (given[0] === '--') given.shift()
const score = !given.includes('--no-score')
const compare = given.includes('--compare-profiles')
const dryRun = given.includes('--dry-run')
const userKeepsRuns = given.includes('--keep-temp')
const passThrough = given.filter((arg) => !OWN_FLAGS.includes(arg))
```

- Что делает: `--keep-temp` пользователя больше не уходит в `claude` вторым флагом, а включает `userKeepsRuns`;
  `--keep-temp=<что-то>` отказ с exit 2, как у остальных флагов скрипта.
- Почему здесь: так же сделано в `scripts/eval-harness.mjs` (#3176).
- Без него: пользователь не мог бы оставить папки для повторного score.
- Требование: [Что делаем, пункт 2](../issues/252-eval-outcome-kept-run-folders-removed.md#что-делаем)
- Риски и пробелы test-ов: нет.

## 5. Test: папки удалены после score

Code: `test/contract/harness-evals-outcome.test.ts:2020-2034` · key lines: 2025, 2029, 2031

```ts
  it('removes the kept run folders after the score: each 0500 with a sealed/ of 000, right inside its temporary folder', () => {
    const temp = keptInTemp()
    const { results, run } = stubRun(['--max-cost-usd', '5'], true, temp.env)
    expect(run.status, run.stderr).toBe(0)
    // The score read them before they went.
    expect(scored(results)).toHaveLength(1)
    const roots = keptRoots(results)
    expect(roots).toHaveLength(2)
    for (const root of roots) {
      expect(dirname(root)).toBe(temp.dir)
      expect(existsSync(root)).toBe(false)
    }
    expect(readdirSync(temp.dir)).toEqual([])
    expect(run.stdout).not.toMatch(/kept run|run folders stay/)
  }, RUN_TIMEOUT)
```

- Что делает: stub `claude` кладёт run-ы прямо во временную папку скрипта (0500, `sealed/` 000, как claude 2.1.289);
  после вызова `outcome.json` есть, а папок нет. Рядом: папка не во временной папке остаётся и названа; `--keep-temp` и
  `--no-score` оставляют; сигнал во время score и профиль, не дошедший до plugin-а, — удаляют.
- Почему здесь: brief просит test со stub-ом `claude` в стиле прежних test-ов `pnpm eval:outcome`.
- Без него: ни один test не заметил бы, что папки остаются.
- Требование: [Готово, когда](../issues/252-eval-outcome-kept-run-folders-removed.md#готово-когда)
- Риски и пробелы test-ов: настоящий `claude` не запускался; где он кладёт папки (`$TMPDIR` или `/tmp`), взято из
  #3176, `removeKeptRuns` принимает обе.

## 6. Что сознательно не меняли

- `removeKeptRuns` не менялась и не копировалась: `pnpm eval:outcome` вызывает ту же функцию.
- `scripts/eval-outcome-score.mjs` не удаляет папки: он только читает их и может запускаться повторно.

## 7. Как проверено

- `node scripts/vitest-electron.mjs test/contract/harness-evals-outcome.test.ts` — exit 0 (197 test-ов).
- `pnpm lint` — exit 0, `pnpm typecheck` — exit 0, `node scripts/check-personal.mjs` — exit 0.
- Мутанты (без вызова удаления, без chmod, без проверки `--keep-temp` и `--no-score`, удаление до score, без проверки
  родителя, `--keep-temp` не свой флаг) — каждый даёт красный test.

## Проверить себя

1. Почему удаление стоит в обработчике `exit`, а не в `finally` после цикла вызовов?
   - Строки: `scripts/eval-outcome.mjs:394-402`
   - Ответ: score и `compare.json` читают папки после цикла, а пути выхода идут через `process.exit`, при котором
     `finally` не выполняется; обработчик `exit` срабатывает на каждом из них последним.
2. Почему `--no-score` оставляет папки?
   - Строки: `scripts/eval-outcome.mjs:400`
   - Ответ: score потом, `node scripts/eval-outcome-score.mjs <results>`, читает именно сохранённые папки.
