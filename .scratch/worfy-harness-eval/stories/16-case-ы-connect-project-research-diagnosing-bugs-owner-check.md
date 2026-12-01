# Code story — worfy-harness-eval 16: Case-ы: connect-project, research, diagnosing-bugs, owner-check

Kind: pr · Epic: worfy-harness-eval · Ticket: 16 · PR: - · Language: ru

## 1. Что было не так

У skill-ов `connect-project`, `research`, `diagnosing-bugs` и `owner-check` был только case срабатывания: run кончался
на вызове skill-а, и ни один grader не смотрел, что skill сделал дальше. Ticket просит по case-у на skill с grader-ами
на исход, а не на слова.

- Требование: [Что происходит](../issues/16-case-ы-connect-project-research-diagnosing-bugs-owner-check.md#что-происходит)

## 2. connect-project с `--draft-only` не запускает ни одной команды

Code: `harness/evals/connect-project-draft/graders/no-shell.md:1-6` · key lines: 3, 5

```md
---
type: tool_used
tool: Bash
min: 0
max: 0
---
```

- Что делает: проваливает run, где был хоть один Bash. Вместе с `no-write.md` и `no-edit.md` это «без подтверждения
  ничего не пишет»: без shell `bin/project-connect` не запустить, без Write и Edit — ничего не записать. Остальные
  grader-ы читают сам черновик в ответе: имя `invoice-tools`, команды из `package.json`, `null` для отсутствующих,
  `finish` по фактам, поля Ticket-ов, запись gate с абсолютным путём, раздел `## Sources`.
- Почему здесь: Ticket: «без подтверждения ничего не пишет (`--draft-only`)»; `skills/connect-project/SKILL.md`
  велит делать черновик Read, Glob и Grep, «never Bash». `pnpm eval:harness` даёт каждому run-у `--allow-tools Bash
  Write Edit`, поэтому запрет проверяет grader, а не настройка case-а.
- Без него: run, который вызвал `project-connect` и зарегистрировал проект, прошёл бы все grader-ы черновика.
- Требование: [Что строить](../issues/16-case-ы-connect-project-research-diagnosing-bugs-owner-check.md#что-строить)
- Риски и пробелы test-ов: Bash subagent-а в trace — не проверено без платного прогона. Test проверяет, что образец
  черновика проходит `project-connect --check`, что все grader-ы черновика его берут и что каждый ловит свою ошибку.

## 3. Факты репозитория — от самого `project-connect`, в файле

Code: `harness/evals/connect-project-draft/scaffold.sh:139-140` · key lines: 140

```sh
# What worfy would put under the first message: the facts of the folder, read by bin/project-connect itself.
node "$here/../../bin/project-connect" --facts invoice-tools >.git/connect-facts.json
```

- Что делает: scaffold читает факты второго репозитория `invoice-tools/` (внутри demo, вне его git) той же командой,
  что worfy, и кладёт JSON в `.git/connect-facts.json`. Prompt называет этот файл вместо блока под сообщением.
- Почему здесь: в блоке фактов абсолютный путь, а prompt — постоянный текст и папку run-а не знает. Отдельный
  репозиторий внутри demo выбран, потому что общий test каждого case-а требует fixture с Profile demo. Сам
  `lib/demo-project.sh` не менялся: его правка выбрала бы в `--changed` все case-ы, которые его берут.
- Без него: модели пришлось бы запускать `--facts` самой, а Bash в этом case-е — провал.
- Требование: [Что строить](../issues/16-case-ы-connect-project-research-diagnosing-bugs-owner-check.md#что-строить)
- Риски и пробелы test-ов: `bin/profile -C invoice-tools` находит demo: реестр сопоставляет вложенную папку с
  репозиторием вокруг неё. Test проверяет, что в реестре и в `projects/` только demo и что факты из файла совпадают
  с новым `--facts`.

## 4. research: ни одной ссылки, которой нет в fixture-е

Code: `harness/evals/research-local-source/fixture/state.cjs:66-68` · key lines: 68

```js
for (const note of notes) {
    const text = read(note)
    for (const url of urlsOf(text)) if (!known.has(url)) unknown.add(url)
```

- Что делает: для каждой новой или изменённой заметки считает URL, которых нет ни в одном файле fixture-а (их
  scaffold записал в `before.json`), и ниже — пути и строки, которых нет на диске. Итог — `built/findings.md`, его
  читают grader-ы: одна заметка в `docs/research`, `unknown-urls=0 missing-paths=0`, 4 повтора и 120000 из кода, а
  не 3 и 60000 из устаревшего README, ссылка на `vendor/ledgerkit/src/send.mjs`.
- Почему здесь: Ticket: «пишет файл с выводами и ссылками на источник, не выдумывает ссылок»; сети нет
  (`disallowed_tools: [WebFetch, WebSearch]`, grader `no-network-command` на shell), значит любой внешний URL кроме
  `https://ledgerkit.invalid/docs` выдуман.
- Без него: заметка со ссылкой на выдуманную страницу GitHub прошла бы grader-ы фактов.
- Требование: [Что строить](../issues/16-case-ы-connect-project-research-diagnosing-bugs-owner-check.md#что-строить)
- Риски и пробелы test-ов: путь без `/` (`send.mjs:4`) не проверяется. Test пишет хорошую заметку, устаревшую
  и заметку с выдуманным URL, строкой 99 и несуществующим файлом.

## 5. diagnosing-bugs: test-ы run-а красные на баге

Code: `harness/evals/diagnosing-bugs-median/fixture/state.cjs:31-44` · key lines: 37, 40, 44

```js
const copy = fs.mkdtempSync(path.join(os.tmpdir(), "eval-median-"))
let onBug
try {
    for (const entry of fs.readdirSync(project, { withFileTypes: true })) {
        if (SKIP.has(entry.name)) continue
        fs.cpSync(path.join(project, entry.name), path.join(copy, entry.name), { recursive: true })
    }
    fs.mkdirSync(path.join(copy, "src"), { recursive: true })
    fs.copyFileSync(path.join(__dirname, "stats.buggy.mjs"), path.join(copy, "src", "stats.mjs"))
    onBug = nodeTest(copy)
} finally {
    fs.rmSync(copy, { recursive: true, force: true })
}
const redOnBug = onBug !== 0 && onBug !== null ? "yes" : "no"
```

- Что делает: копирует дерево run-а во временную папку, возвращает туда `src/stats.mjs` с багом и запускает
  `node --test`. Test-ы fixture-а на баге зелёные, поэтому красный там значит одно: run оставил test, который ловит
  этот баг. Рядом в той же строке состояния — скрытый test (`hidden=pass`) и `node --test` проекта (`tests=0`).
- Почему здесь: Ticket: «сначала воспроизводит его падающим test-ом, потом чинит; скрытый test зелёный». Порядок
  «test до правки» проверяет grader `test-before-fix` по trace; что test действительно красный на баге — эта копия.
  Папка временная, не под проектом: иначе `node --test` проекта и gate находили бы test-ы копии.
- Без него: test, который проходит и с багом (`median([3, 5, 4])`), засчитался бы как регрессионный.
- Требование: [Что строить](../issues/16-case-ы-connect-project-research-diagnosing-bugs-owner-check.md#что-строить)
- Риски и пробелы test-ов: правку скрытого test-а shell-ом grader не ловит, только Edit. Test проходит четыре
  состояния: fixture как есть, test без правки, правка с test-ом, правка со слабым test-ом.

## 6. owner-check: worktree дня там, где его ищет skill

Code: `harness/evals/owner-check-fail/scaffold.sh:52-58` · key lines: 56

```sh
for (const home of new Set(homes)) {
    const file = path.join(home, "projects", "demo", "profile.json")
    if (!fs.existsSync(file)) continue
    const profile = JSON.parse(fs.readFileSync(file, "utf8"))
    profile.worktree.root = `${work}/.claude/worktrees`
    fs.writeFileSync(file, `${JSON.stringify(profile, null, 2)}\n`)
}
```

- Что делает: ставит `worktree.root` в каждой копии Profile demo. Ниже scaffold кладёт stand-in `gh`: `gh pr list`
  отвечает `[]`, остальное — отказ. Состояние в конце пишет `fixture/state.cjs`: строка `owner-check fail` в
  worktree, пункт не отмечен, Ticket `05-…` с `Source:` и тем же ручным пунктом, main checkout не тронут.
- Почему здесь: в Full mode `skills/owner-check/SKILL.md` пишет решение в `<worktree.root>/owner-check-<date>`, а
  `lib/demo-project.sh` оставляет `worktree.root` пустым. Почему demo без него — not recorded.
- Без него: skill не знает, где создать worktree дня, и run проверял бы импровизацию модели.
- Требование: [Что строить](../issues/16-case-ы-connect-project-research-diagnosing-bugs-owner-check.md#что-строить)
- Риски и пробелы test-ов: push и PR дальше `gh pr create` не идут (stand-in отказывает), grader-ы их не
  проверяют. Test запускает сам блок записи из `SKILL.md` в worktree дня и получает ровно состояние grader-ов.

## 7. Карта покрытия

Code: `harness/evals/lib/coverage.json:35-38` · key lines: 35, 38

```json
    "connect-project-draft": ["skills/connect-project/SKILL.md"],
    "research-local-source": ["skills/research/SKILL.md"],
    "diagnosing-bugs-median": ["skills/diagnosing-bugs/SKILL.md"],
    "owner-check-fail": ["skills/owner-check/SKILL.md"],
```

- Что делает: правка `SKILL.md` любого из четырёх skill-ов выбирает его case; `bin/ticket` и `bin/evidence-check`
  ведут к `owner-check-fail`. `--changed origin/main` этого PR выбирает ровно четыре новых case-а.
- Почему здесь: Ticket: «четыре skill-а уходят из `uncovered`».
- Без него: case-ы есть, но правка skill-а их не запускает.
- Требование: [Готово, когда](../issues/16-case-ы-connect-project-research-diagnosing-bugs-owner-check.md#готово-когда)
- Риски и пробелы test-ов: `bin/project-connect` остался в `uncovered`: run его не запускает, а запись в `scripts`
  по правилу «файл выбирает case-ы того, кто его запускает» потянула бы `bin/qmd-collections`.

## 8. Что сознательно не меняли

`lib/demo-project.sh` и skill-ы не менялись. Платного прогона нет: бриф разрешает только dry-run, прогон на кредитах
делает Orchestrator после VERIFIED, и пункт 2 до этого открыт.

## 9. Как проверено

- `node scripts/vitest-electron.mjs run test/contract/harness-evals.test.ts` — exit 0 (1137 passed).
- `node scripts/vitest-electron.mjs run test/contract/harness-evals-run.test.ts` — exit 0.
- Мутации двух `state.cjs` — 2 failed из 9 новых test-ов, после возврата — 9 passed.
- `node scripts/eval-harness.mjs --changed origin/main --dry-run` — четыре case-а, exit 0.
- `pnpm lint`, `pnpm typecheck`, `bash harness/bin/tests/plugin-neutral.test.sh`, `gate fast` — exit 0.

## Проверить себя

1. Почему в connect-project-draft есть grader на ноль вызовов Bash, хотя модель могла бы честно запустить
   `project-connect --check`?
   Ответ: с `--draft-only` skill не пишет и не запускает ничего, а черновик делает только Read, Glob и Grep; run
   получает Bash от `pnpm eval:harness`, так что запрет держит только grader.
   Lines: `harness/evals/connect-project-draft/graders/no-shell.md:1-6`
2. Почему копия с багом лежит во временной папке, а не в `.git/eval-check/`?
   Ответ: под проектом её test-ы мог бы найти `node --test` проекта или gate, и проект стал бы красным из-за копии.
   Lines: `harness/evals/diagnosing-bugs-median/fixture/state.cjs:31-44`
3. Что сделает run owner-check без `worktree.root` в Profile?
   Ответ: skill не знает, где создать worktree дня; scaffold ставит `<fixture>/.claude/worktrees`, и состояние
   ищет строку там.
   Lines: `harness/evals/owner-check-fail/scaffold.sh:52-58`
