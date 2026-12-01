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

Code: `harness/evals/research-local-source/fixture/state.cjs:82-84` · key lines: 84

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
- Риски и пробелы test-ов: путь без `/` (`send.mjs:4`) не проверяется. Абсолютный путь проходит через realpath
  (`resolved`, как в `lib/state-guard.cjs`): `/var/folders/…` и папка через symlink дают те же файлы, что и
  `/private/var/…` папки скрипта. Test пишет хорошую заметку, устаревшую, заметку с выдуманным URL, строкой 99 и
  несуществующим файлом, и заметку с абсолютными путями — как есть и через symlink (на Windows — junction).
  Что заметка называет текущими 4 и 120000, а не 3 и 60000 README, regex не решает: это судит llm grader
  `note-current-values` по `built/findings.md`.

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
- Риски и пробелы test-ов: правку `.git/eval-check/` ловят три grader-а — Edit, Write и shell (`sed -i`, `perl -i`,
  `>`, `tee` в одной строке команды); `cp` или `node -e` туда не ловятся. Test проходит четыре состояния: fixture
  как есть, test без правки, правка с test-ом, правка со слабым test-ом. `test-before-fix` берёт запуск
  `node --test`, `npm test`, `pnpm test` или `yarn test`.

## 6. owner-check: worktree дня там, где его ищет skill

Code: `harness/evals/owner-check-fail/scaffold.sh:68-74` · key lines: 72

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
  для ветки дня отвечает открытым PR #12, любой другой — `[]`, остальное — отказ. Состояние в конце пишет `fixture/state.cjs`: строка `owner-check fail` в
  worktree, пункт не отмечен, Ticket `05-…` с `Source:` и тем же ручным пунктом, main checkout не тронут.
- Почему здесь: в Full mode `skills/owner-check/SKILL.md` пишет решение в `<worktree.root>/owner-check-<date>`, а
  `lib/demo-project.sh` оставляет `worktree.root` пустым. Почему demo без него — not recorded.
- Без него: skill не знает, где worktree дня, и run проверял бы импровизацию модели.
- Требование: [Что строить](../issues/16-case-ы-connect-project-research-diagnosing-bugs-owner-check.md#что-строить)
- Риски и пробелы test-ов: push и PR дальше не идут, grader-ы их не проверяют. Test запускает сам блок записи из
  `SKILL.md` в worktree дня и получает ровно состояние grader-ов.

## 7. owner-check: PR дня уже открыт, его worktree уже есть

Code: `harness/evals/owner-check-fail/scaffold.sh:42-51` · key lines: 46, 51

```sh
# The day's documents PR of Full mode is already open, with its branch and worktree. The sandbox of `claude plugin eval`
# keeps .git/worktrees and .git/config read-only, so no `git worktree add` can work in the run; the skill's way for an
# open PR needs none: `git fetch origin owner-check/<date>`, then the worktree already at
# <worktree.root>/owner-check-<date>. The date is the one the skill's block takes, `date +%F` (local time).
day="$(date +%F)"
git branch -q --no-track "owner-check/$day" origin/main
git push -q origin "owner-check/$day"
git fetch -q origin
git branch -q --set-upstream-to="origin/owner-check/$day" "owner-check/$day"
git worktree add -q ".claude/worktrees/owner-check-$day" "owner-check/$day"
```

- Что делает: до run-а создаёт ветку дня `owner-check/<сегодня>`, пушит её в bare origin fixture-а, ставит upstream и
  кладёт её worktree в `<worktree.root>/owner-check-<сегодня>`. Stand-in `gh` отвечает на `gh pr list` этой ветки
  открытым PR, и skill идёт путём «открытый PR — добавить commit»: `git fetch origin owner-check/<дата>` и worktree,
  который уже есть.
- Почему здесь: два платных run-а — 0 из 2 у `owner-check-fail`. Sandbox `claude plugin eval` держит `.git/config` и
  `.git/worktrees` только для чтения (их список — в самом Claude Code), поэтому `git worktree add` в run-е невозможен:
  сначала упал на `.git/config`, потом на `.git/worktrees/<id>`. Это ошибка case-а, не skill-а; skill не менялся.
- Без него: ни один run этого case-а не доходит до записи решения.
- Требование: [Что строить](../issues/16-case-ы-connect-project-research-diagnosing-bugs-owner-check.md#что-строить)
- Риски и пробелы test-ов: commit и `git pull --ff-only` в linked worktree тоже пишут под `.git/worktrees/<id>/`
  (`index.lock`, `FETCH_HEAD`) и в sandbox не проходят. Поэтому grader-ы читают файлы worktree, а не commit. Test
  держит `.git/config.lock`, ставит `.git/worktrees` и папку worktree только для чтения (не на Windows и не под root),
  проверяет, что fetch из main checkout проходит, а новый `worktree add`, pull и commit — нет, запускает блок записи
  и получает `evidence=1 where=worktree`. Дата — локальная, как `date +%F` блока; run через полночь разошёлся бы с
  веткой.

## 8. owner-check: строка Evidence — та, что читает `bin/ticket`

Code: `harness/evals/owner-check-fail/fixture/state.cjs:50-65` · key lines: 53, 59, 65

```js
/** Item 2 of the done section of ticket 01 in `tree`, as lib/evidence.cjs (the parser of bin/ticket) reads it. */
function itemTwo(tree) {
    const file = path.join(issues(tree), "01-alpha.md")
    const item = fs.existsSync(file) ? parseDoneSection(fs.readFileSync(file, "utf8"))[1] : undefined
    return item ?? { checked: false, evidence: [], errors: [] }
}
// An owner-check line of this decision as `ticket evidence` writes it: kind owner-check, verdict fail, the ref
// "<YYYY-MM-DD>: <the owner's words>", platform mac, copy stable and a sha (parseDoneSection requires the sha). A line
// bin/ticket cannot read is no record: it lands in `errors` and counts as bad.
const isFail = (ev) => ev.kind === "owner-check" && ev.verdict === "fail" && /^\d{4}-\d{2}-\d{2}: \S/.test(ev.ref) && ev.platform === "mac" && ev.copy === "stable"
const isPass = (ev) => ev.kind === "owner-check" && ev.verdict === "pass"
const withEvidence = trees.filter((tree) => itemTwo(tree).evidence.some(isFail))
const linked = withEvidence.filter((tree) => tree !== main)
const where = withEvidence.length === 0 ? "none" : linked.length > 0 && withEvidence.includes(main) ? "both" : linked.length > 0 ? "worktree" : "main"
const chosen = linked[0] ?? withEvidence[0] ?? null
const bad = trees.reduce((sum, tree) => sum + itemTwo(tree).errors.length, 0)
```

- Что делает: читает пункт 2 Ticket-а 01 парсером самого `bin/ticket` (`lib/evidence.cjs` и `lib/code-fence.cjs`
  scaffold копирует в `.git/eval-check/`). Строка засчитывается, только если парсер её читает и это решение:
  `owner-check fail`, ref с датой, `mac stable`, sha. Строки, которые парсер не читает, идут в `bad=`; grader
  `fail-line-in-worktree` требует `evidence=1 bad=0 where=worktree`.
- Почему здесь: ревью, раунд 1 — строка `owner-check fail · grey · mac stable`, дописанная через `node -e`, проходила
  прежний regex, а `bin/ticket` её не читает. Command grader-ы видят только `sed -i`, `perl -i`, `>` и `tee`.
- Без него: run, который дописал строку руками, прошёл бы case, хотя `ticket done` назвал бы её нечитаемой.
- Требование: [Что строить](../issues/16-case-ы-connect-project-research-diagnosing-bugs-owner-check.md#что-строить)
- Риски и пробелы test-ов: правильно оформленную строку, дописанную руками не через `ticket evidence`, не отличить
  от записанной skill-ом. Test заменяет запись строкой ревью и ставит её рядом (`bad=1`), меняет платформу и
  убирает дату (`evidence=0`).

## 9. Карта покрытия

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

## 10. Что сознательно не меняли

`lib/demo-project.sh` и skill-ы не менялись. Платного прогона нет: бриф разрешает только dry-run, прогон на кредитах
делает Orchestrator после VERIFIED, и пункт 2 до этого открыт.

## 11. Как проверено

- `node scripts/vitest-electron.mjs run test/contract/harness-evals.test.ts` — exit 0 (1137 passed).
- `node scripts/vitest-electron.mjs run test/contract/harness-evals-run.test.ts` — exit 0 (595 passed).
- Мутации двух `state.cjs` — 2 failed из 9 новых test-ов, после возврата — 9 passed.
- Раунд ревью 1, мутации: `bad` всегда 0, `npm test` убран из `test-before-fix`, `\\.` вернулся в два shell grader-а
  — 4 failed; абсолютный путь без realpath в `research-local-source` — 1 failed; после возврата — 9 passed.
- После двух платных run-ов: без worktree дня в scaffold test owner-check падает; с ним — проходит, при занятом
  `.git/config.lock` и `.git/worktrees` только для чтения.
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
   Lines: `harness/evals/owner-check-fail/scaffold.sh:68-74`

## 12. Что нашёл review и что осталось

> VERIFIED
> Round 3 (narrow) on the owner-check-fail rework a103f6550..114aff11a (the claude plugin eval sandbox keeps .git/worktrees and .git/config read-only, so the scaffold now opens the day's PR before the run).
> - A run that writes from the main checkout gives where=main main=changed: fail-line-in-worktree and main-untouched fail it; a write in both gives where=both (contract test).
> - The stand-in gh answers #12 only to `pr list` of the day's branch, [] to any other pr list, refuses the rest: a wrong path does not turn green.
> - The pre-created worktree is clean (from origin/main, empty git status); the start state is evidence=0 bad=0 where=none rework=none main=untouched — nothing is satisfied in advance.
> - The contract test holds .git/config.lock, sets .git/worktrees to 0555, checks that worktree add (and on macOS/Linux non-root, pull and commit) fail, then the skill's block gives evidence=1 bad=0 where=worktree.
> Noted [low]: the scaffold takes date +%F before the run, the skill during it; a run across midnight fails falsely (no false pass).
> Still noted from round 2 [low]: test-before-fix matches `npm test` anywhere in a command; check-not-shell-written does not see cp / mv / install into .git/eval-check/.
> Paid run on 114aff11a: owner-check-fail 2 of 2, 1.00.
> Commands: test/contract/harness-evals.test.ts on 114aff11a — exit 0 (1137 passed, 8 skipped).
> Delta 114aff11a..99585d72c is the ticket file only (the paid runs in «Итог»), checked by the Orchestrator.
> Review depth: medium — ticket 16 header
