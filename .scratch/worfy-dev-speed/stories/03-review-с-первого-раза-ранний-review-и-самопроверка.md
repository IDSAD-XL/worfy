# Code story — worfy-dev-speed 03: Review с первого раза — ранний review test-ов и интерфейса, самопроверка перед PR

Kind: pr · Epic: worfy-dev-speed · Ticket: 03 · PR: - · Language: ru

## 1. Что было не так

Первый круг review возвращал REJECTED у 41 % ticket PR. Из 522 блокирующих пунктов: нет test-а или mutant выжил — 120,
docs drift — 117, Windows, пути и shell — 32. Test-ы и интерфейс reviewer видел только в готовом PR, а три частые
находки implementer до PR сам не искал.

- Требование: [Что сделать](../issues/03-review-с-первого-раза-ранний-review-и-самопроверка.md#что-сделать)

## 2. Строка плана `early review: yes`

Code: `harness/skills/epic-wave/SKILL.md:315-321` · key lines: 316, 318, 319

```md
**Early review.** With `agent-review` in the Pipeline a ticket with code gets the plan line
`<NN>: early review: yes` under the table when its trail section names more than one module (an
entry of `F modules`; without the field, a folder two levels deep such as `src/main`, its tests
counted with it) or when the plan estimates its diff above ~300 lines. A small ticket and a ticket
of documents only get no such line. The brief of a ticket with that line carries `Early review:
yes`; the implementer then pushes its red tests and its interface without a PR and reports
`early_review: <branch> <sha>` before the implementation (section 3).
```

- Что делает: Ticket с кодом больше чем в одном модуле или с оценкой diff-а больше ~300 строк получает строку плана и
  строку брифа `Early review: yes`; малый Ticket и Ticket только с документами — нет.
- Почему здесь: ticket называет раздел 1 `epic-wave` (строка плана) в «Где в коде»; порог ~300 строк и правило «больше
  одного модуля» — из п. 1 ticket-а. Что такое модуль без поля `modules` (папка двух уровней) — не записано, это
  выбор этого PR.
- Без него: ранний review не получает никакой Ticket — бриф не несёт строки, и implementer идёт сразу в реализацию.
- Требование: [Что сделать, п. 1](../issues/03-review-с-первого-раза-ранний-review-и-самопроверка.md#что-сделать)
- Риски и пробелы test-ов: оценка diff-а остаётся суждением Orchestrator-а; test проверяет только текст правила.

## 3. Implementer: красные test-ы и интерфейс — push без PR

Code: `harness/skills/ship-ticket/implementer-early-review.md:16-24` · key lines: 17, 19, 22

```md
- Commit both on your branch, run the test files of the touched modules once (their exit codes go into
  `commands`; they are red, and that is expected here), and push the branch **without a PR**:
  `git push -u origin HEAD:<branch>`. A branch push starts no CI where CI runs on PRs and on the main
  branch only; do not open a PR, and do not run gate fast now — it is red by design. Without `origin`
  (`git remote get-url origin` fails: `local-green`, Silent mode) there is no push: the commit on the
  local branch is what the reviewer reads, and `<sha>` below is its head.
- Report and end your turn: the usual JSON report with `pr` `null`, the field
  `"early_review": "<branch> <sha>"` (the pushed head), and in `claims` one claim per red test, with
  the item it covers and the failure line it gives now. No Evidence lines and no Code story yet.
```

- Что делает: implementer коммитит красные test-ы и интерфейс, push ветки без PR и без gate fast, отчёт с
  `early_review: <branch> <sha>` — и заканчивает turn.
- Почему здесь: ticket называет новый файл шагов `implementer-early-review.md`; в `implementer.md` — одна строка
  `Read`, потому что start context implementer-а был 14 981 из 15 000 tokens.
- Без него: test-ы и интерфейс reviewer видит только в PR с полной реализацией, когда ошибка в сигнатуре стоит
  переписывания.
- Требование: [Что сделать, п. 1](../issues/03-review-с-первого-раза-ранний-review-и-самопроверка.md#что-сделать)
- Риски и пробелы test-ов: что push ветки не запускает CI, верно для проекта, где CI идёт только на PR и `main`;
  текст Harness говорит это условием, без имени проекта. Без `origin` (`local-green`, Silent mode) push-а нет — его
  место занимает commit на локальной ветке. Поведение агента не проверено платным eval-ом.

## 4. Orchestrator: reviewer `low` и verdict тому же implementer-у

Code: `harness/skills/epic-wave/SKILL.md:620-631` · key lines: 622, 626, 629

```md
**Early review, before the implementation.** A report with `early_review: <branch> <sha>` (a ticket
with the plan line `early review: yes`, section 1) gets no verifier, no review mark and no round: the
orchestrator starts one agent `worfy:reviewer`, name `early-<NN>`, depth `low`, lens "tests and
interface", in its own tree at that head (`F worktree.reviewer`); the brief names the ticket file,
the branch and the sha. Is each item of `F tickets.done_section` covered by a test that is red now
for the right reason, and is the interface the one the spec and the neighbouring code ask for? Its
first line is the verdict, `EARLY: OK` or `EARLY: REWORK: <items>`. The orchestrator sends that line
as it is to the same implementer through `SendMessage` when its report came less than 1 h before (the
rule of the rework round below); older — a new `worfy:implementer` whose brief starts with
`Early review: <verdict>` and names the branch, launched as the rework round below launches a new
agent: the old tree removed, the branch kept by the same block, the Agent parameter `isolation:
"worktree"`. The full review after the PR goes as below.
```

- Что делает: один `worfy:reviewer` глубины `low` с линзой «tests and interface»; первая строка — `EARLY: OK` или
  `EARLY: REWORK: <items>`, она уходит тому же implementer-у через `SendMessage`, если его отчёт моложе 1 h. Старше —
  новый агент с брифом `Early review: <verdict>`, запущенный как новый агент круга доработки: старое дерево убрано,
  `isolation: "worktree"`. Строка `Read` в `implementer.md` ведёт его в тот же файл раннего review, а не на step 1.
- Почему здесь: ticket называет раздел 3 `epic-wave`; правило 1 h — из ticket-а 02 (кэш prompt-а implementer-а).
- Без него: ранний отчёт implementer-а ушёл бы verifier-у как обычный и получил бы `REJECTED` за красные test-ы.
- Требование: [Что сделать, п. 1](../issues/03-review-с-первого-раза-ранний-review-и-самопроверка.md#что-сделать)
- Риски и пробелы test-ов: ранний круг не считается кругом и не ставит отметку `review` — так решено в этом PR;
  в ticket-е это не записано.

## 5. Самопроверка: mutation своих правил

Code: `harness/skills/ship-ticket/implementer-self-check.md:14-24` · key lines: 14, 17, 23

```md
Take every new condition, branch or refusal rule that an item of `tickets.done_section` names — at most
8; with more, the refusals and the branches that decide a result first. For each, one mutant: the
condition removed or inverted.
- The mutant lives in a copy outside the working tree: a new folder from `mktemp -d`, as
  `worfy:reviewer` does it. Copy the module (or the file and what its test reads) there, break the
  copy, and point the module's tests at it — a shell test of the Harness takes its folder from the
  variable its header names. When a test cannot be pointed at a copy, keep the original in that folder,
  break the file in your own tree, run the tests, and restore it from the saved copy, never with
  `git checkout`; `git status --porcelain` shows the file unchanged before you go on.
- Run the module's tests: at least one goes red. Green — the mutant survived: write the test that
  catches it before the PR, and run the mutant again until it is red.
```

- Что делает: до 8 мутантов правил из «Готово, когда», в копии из `mktemp -d`; выживший мутант — test до PR.
- Почему здесь: ticket называет файл `implementer-self-check.md` и предел 8 (п. 2).
- Без него: правило без test-а находит только reviewer — самая частая причина REJECTED (120 пунктов).
- Требование: [Что сделать, п. 2](../issues/03-review-с-первого-раза-ранний-review-и-самопроверка.md#что-сделать)
- Риски и пробелы test-ов: запасной путь «сломать файл в своём дереве и вернуть из копии» нужен, когда test нельзя
  направить на копию; test проверяет текст, а не то, что implementer его соблюдает.

## 6. Verifier повторяет один мутант из `self_check`

Code: `harness/agents/reviewer.md:254-257` · key lines: 254, 256

```md
- **The `self_check` field.** Pick one entry of `self_check.mutations` and repeat it in your own copy
  (the mutation rules above): remove or invert the rule at `where`, run its `test`, and see it go red. A
  green run, a `where` that does not hold the rule, a report of `worfy:implementer` without
  `self_check`, or an empty section with no reason in `not_verified` is an unconfirmed claim.
```

- Что делает: verifier берёт одну запись `self_check.mutations`, повторяет её в своей копии и ждёт красный test.
- Почему здесь: ticket называет линзу «implementer's report» в `reviewer.md` (п. 4).
- Без него: `self_check` — ещё одно непроверенное утверждение отчёта.
- Требование: [Что сделать, п. 4](../issues/03-review-с-первого-раза-ранний-review-и-самопроверка.md#что-сделать)
- Риски и пробелы test-ов: отчёт агента без `self_check` — REJECTED только для `worfy:implementer`; Ticket, который
  Orchestrator сделал сам, это не задевает.

## 7. Как проверено

- `bash harness/bin/tests/agents-text.test.sh` — exit 0; на текстах origin/main — 39 FAIL, exit 1.
- `bash harness/bin/tests/epic-wave-ship-ticket.test.sh` — exit 0; на SKILL.md origin/main — 19 FAIL, exit 1.
- `bash harness/bin/tests/start-context.test.sh` — exit 0; `node harness/bin/start-context`: implementer 14 981 → 14 971.
- `pnpm eval:harness -- --dry-run --case implementer-self-check` — exit 0, один вызов.
- gate fast — exit 0.
- Круг review 1: 28 мутантов текстов в копиях вне дерева — все красные в `agents-text.test.sh` или
  `epic-wave-ship-ticket.test.sh`; grader мутанта проверен на смешанном отчёте (не проходит) и на чистом (проходит).

## Проверить себя

1. Почему ранний отчёт с `early_review` не идёт verifier-у по линзе «implementer's report»?
   - Ответ: его test-ы красные нарочно; он получает отдельного reviewer-а `low` без отметки `review` и без круга.
   - Строки: `harness/skills/epic-wave/SKILL.md:620-622`
2. Что делает implementer, когда test нельзя направить на копию модуля?
   - Ответ: сохраняет оригинал в папке `mktemp -d`, ломает файл в своём дереве, возвращает его из копии, не
     `git checkout`, и проверяет `git status --porcelain`.
   - Строки: `harness/skills/ship-ticket/implementer-self-check.md:17-22`

## 8. Что нашёл review и что осталось

> VERIFIED
>
> Review round 4 (narrow, final; the owner's decision of 2026-11-29) of PR #2413 (worfy-dev-speed/03), head dc5828f6e. Depth medium (one reviewer, only the round-3 Act on items).
>
> Round-3 items: 1 fixed — `graders/mutation-ran.md:4` now matches a word start after a literal `\n` in a JSON command string (11 traces in the real JSONL shape, run with `new RegExp(pattern, flags)`: multi-line copy + sed + cd + `node --test` passes, as do separate calls with an Edit of the copy, `perl -pi`, a Windows `tmp.` path); 2 fixed — an Edit or Write of a `sum.mjs` under a `mktemp` folder followed by `node --test` counts. A fallback run that breaks `src/sum.mjs` in the working folder now fails the grader; acceptable: `implementer-self-check.md:20` allows the fallback only when a test cannot be pointed at a copy, and this fixture's test imports `../src/sum.mjs` by relative path. The eval working folder is `<root>/home/cwd` under an `e-…` root (`scripts/eval-outcome-lib.mjs:302-329`), never `tmp.…`.
>
> Consider (low):
> - `mutation-ran.md:4` a shell write and the outside-folder `sum.mjs` are checked separately in the same command, not tied together: `cp src/sum.mjs "$B/sum.mjs" && cat > src/sum.mjs <<'EOF' …` + `node --test` scores true with no mutation; tie the path to the write's argument or soften the round-4 line in the ticket.
> - `mutation-ran.md:4` the `"file_path"` alternative is not limited to Edit/Write (a Read of the copy matches); `mktemp -d -t selfcheck` (`selfcheck.XXXXXXXX`) is not recognised.
>
> Checked green: harness-evals-self-check contract test 5/5, exit 0; 4 grader mutants red; `ci-ok` SUCCESS on dc5828f6e.
>
> Review depth: medium — fourth (narrow) round
> Review tokens: 77193

Code: `scripts/eval-outcome-lib.mjs:302-329` · key lines: 302

```mjs
 * written. The working folder is the `cwd` of the trace's init event, relative to <root>/home (`cwd`
 * when it is not there).
 * Returns { dir, home, work, events }; the caller removes `dir`.
 */
export function copyKeptRun(tracePath) {
  const out = dirname(tracePath)
  if (basename(out) !== 'out') throw new Error(`the trace ${tracePath} is not in the out/ folder of a kept run`)
  const root = dirname(out)
  const events = readTrace(tracePath)
  const cwd = events.find((e) => e.type === 'system' && e.subtype === 'init' && typeof e.cwd === 'string')?.cwd ?? ''
  let rel = 'cwd'
  for (const spelling of new Set([root, realpathSync(root)])) {
    const back = relative(join(spelling, 'home'), cwd)
    if (cwd && back && back.split(sep)[0] !== '..' && !isAbsolute(back)) rel = back
  }
  const sealed = join(root, 'sealed')
  const sealedStat = lstatSync(sealed, { throwIfNoEntry: false })
  const source = sealedStat?.isDirectory() ? join(sealed, 'home') : join(root, 'home')
  const dir = realpathSync(mkdtempSync(join(tmpdir(), 'eval-outcome-run-')))
  try {
    const copy = () => copyTree(source, join(dir, 'home'))
    if (sealedStat?.isDirectory()) withMode(sealed, sealedStat.mode, 0o100, copy)
    else copy()
  } catch (error) {
    removeTree(dir)
    throw error
  }
  return { dir, home: join(dir, 'home'), work: join(dir, 'home', rel), events }
```
