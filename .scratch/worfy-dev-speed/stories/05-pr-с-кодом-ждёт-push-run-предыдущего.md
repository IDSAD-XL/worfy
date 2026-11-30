# Code story — worfy-dev-speed 05: Следующий PR с кодом ждёт, пока push run предыдущего пройдёт `lint-typecheck` и `linux-tests`

Kind: pr · Epic: worfy-dev-speed · Ticket: 05 · PR: - · Language: ru

## 1. Что было не так

`land` держал PR с кодом, только пока последний push-run на `main` с вердиктом красный; run в работе он пропускал.
Push-run с кодом идёт медиану 37 min, и за это время вливались следующие PR: 2026-11-28 — 5 merge-ей с кодом за 40 min,
все поверх красного. Решение владельца (Q2 (б)): следующий PR с кодом ждёт, пока push-run предыдущего пройдёт
`lint-typecheck` и `linux-tests`.

- Требование: [Что сделать](../issues/05-pr-с-кодом-ждёт-push-run-предыдущего.md#что-сделать)

## 2. Стадия — из поля Profile-а, без поля всё как раньше

Code: `harness/bin/land:651-657` · key lines: 652, 653, 655

```js
function stageJobs(st) {
    const v = field(profileOf(st), "workflow", "main_stage_jobs")
    if (v === undefined || v === null) return null
    if (!Array.isArray(v) || !v.length || !v.every((x) => typeof x === "string" && x.trim() !== "" && x === x.trim()))
        throw mainUnread(`the profile's workflow.main_stage_jobs is ${JSON.stringify(v)}, not a list of job names`)
    return v
}
```

- Что делает: читает `workflow.main_stage_jobs` из Profile-а. Нет поля или Profile-а — `null`, и `mainGreen` ведёт себя
  как до Ticket-а. Не непустой список имён без пробелов по краям настоящий `bin/profile` отвергает
  (`harness/lib/profile-rules.cjs`, exit 1) — тогда ждут все PR; своя проверка `land` (`mainUnread`) держит только PR с
  кодом, если Profile прочитан без этого правила.
- Почему здесь: Ticket, п. 2 — состав стадии задаёт поле Profile-а, без поля прежнее поведение; `main: true` — review
  round 1, п. 4.
- Без него: имена job-ов worfy были бы зашиты в `land`, а Harness должен оставаться нейтральным к проекту.
- Требование: [Что сделать, п. 2](../issues/05-pr-с-кодом-ждёт-push-run-предыдущего.md#что-сделать)
- Риски и пробелы test-ов: случаи `stage-badfield-*` на четырёх плохих значениях, `stage-docs-bad-field`.

## 3. Job-ы одного run-а: красный, открыт, прошёл или ничего не говорит

Code: `harness/bin/land:670-685` · key lines: 675, 681, 683, 684

```js
function stageOf(st, r, entries) {
    let res
    try {
        res = ghJson(st, ["api", `repos/{owner}/{repo}/actions/runs/${r.databaseId}/jobs?per_page=100`], `the jobs of the push run ${r.url || r.databaseId}`)
    } catch (e) {
        throw e instanceof Wait ? mainUnread(e.message) : e
    }
    const jobs = (res && Array.isArray(res.jobs) ? res.jobs : []).filter((j) => j && typeof j.name === "string" && entries.some((e) => inStage(j.name, e)))
    const red = jobs
        .filter((j) => j.status === "completed" && STAGE_RED.has(j.conclusion))
        .sort((a, b) => String(a.completed_at || "~").localeCompare(String(b.completed_at || "~")))[0]
    if (red) return { red }
    const mine = entries.map((e) => jobs.filter((j) => inStage(j.name, e)))
    if (mine.some((js) => js.length === 0 || js.some((j) => j.status !== "completed" || !STAGE_PASSED.has(j.conclusion)))) return { open: true }
    return mine.every((js) => js.some((j) => j.conclusion === "success")) ? { passed: true } : { none: true }
}
```

- Что делает: оставляет job-ы, чьё имя — элемент списка или элемент с суффиксом matrix (`linux-tests (2/4)`). Красный —
  `red`, первый по `completed_at`. У элемента нет job-а, или job в очереди, идёт, отменён — `open`. Всё закончено, у
  каждого элемента есть `success` — `passed`. Всё закончено, но у элемента зелёного нет (пропущен целиком, упал
  `changes`) — `none`. Сбой gh — `mainUnread`.
- Почему здесь: Ticket, п. 1 называет endpoint `actions/runs/<id>/jobs`; `none` и `mainUnread` — review round 1, п. 1 и
  п. 4: целиком пропущенная стадия давала `land --check` «ready» поверх красного `main`.
- Без него: `land` не отличил бы «стадия прошла» от «стадия ещё идёт» и от «тесты не запускались».
- Требование: [Что сделать, п. 1](../issues/05-pr-с-кодом-ждёт-push-run-предыдущего.md#что-сделать)
- Риски и пробелы test-ов: читается одна страница в 100 job-ов (`shortcut:`); у worfy их 9–20.

## 4. В `mainGreen`: run в работе больше не пропускается молча

Code: `harness/bin/land:809-841` · key lines: 810, 818, 828, 836, 839

```js
        // a run in progress, or (with a stage) one cancelled: its stage decides, as far as it got
        if (!done || (stage && r.conclusion === "cancelled")) {
            if (!done && !first && Number(r.attempt) > 1) {
                // the main-red marker stays: a red run is what gets rerun, the branch is red until its verdict
                mainRed = null
                throw mainWait(`the push run ${r.url || r.databaseId} on ${st.branch} (${short(r.headSha)}) is being rerun (attempt ${r.attempt}): code PRs wait for its verdict`, "ci")
            }
            // running: a run newer than the culprit may bring the green verdict; the red run itself is not one
            const before = running
            if (!done && !first) running = true
            // a newer run past its stage covers this one: the branch at its commit holds this merge too
            if (stagePassed) continue
            if (!stage || documentsCommit(st, r.headSha)) continue
            const how = done ? r.conclusion : "in progress"
            let s
            try {
                s = stageOf(st, r, stage)
            } catch (e) {
                // below a red run an unread one does not take the red verdict away
                if (!(e instanceof Wait) || !first) throw e
                log(`push run ${r.databaseId} (${how}): its jobs cannot be read (${e.message}), passed over below the red one`)
                continue
            }
            if (s.red) {
                // red as a finished red run is, since its red job finished: the run will end red
                log(`push run ${r.databaseId} on ${short(r.headSha)} (${how}): ${s.red.name} ${s.red.conclusion}, red`)
                first = { ...r, updatedAt: s.red.completed_at || r.updatedAt }
                running = before
            } else if (s.passed) stagePassed = true
            // open, or no green job of an entry (changes failed): code PRs wait for the verdict of this run
            else if (!open) open = r
            continue
        }
```

- Что делает: для каждого push-run-а с кодом в работе или отменённого (`cancelled`), от нового к старому, читает
  стадию. Красная — run становится красным вердиктом с временем первого красного job-а, и сам он не считается «новым
  run-ом, который ещё может стать зелёным» (`running = before`): `--watch` выходит с причиной красного `main`. Прошла —
  старые run-ы в работе не читаются: `main` на коммите нового run-а содержит и их merge-и. Открыта или `none` (упал
  `changes`) — запоминается самый новый такой run: PR с кодом ждёт его вердикта. Job-ы run-а не читаются, а выше уже
  красный — run пропускается со строкой в log, красный вердикт остаётся. Run коммита только с документами пропускается.
- Почему здесь: Ticket, п. 1 и п. 3; шапка `land` прежде говорила, что run в работе пропускается. `cancelled`,
  `none` в работе, `running` и сбой чтения под красным — max review (Consider, четыре low).
- Без него: следующий merge снова шёл бы поверх push-run-а, который ещё не прошёл unit + contract.
- Требование: [Что сделать, п. 1, п. 3](../issues/05-pr-с-кодом-ждёт-push-run-предыдущего.md#что-сделать)
- Риски и пробелы test-ов: красная стадия старого run-а после прошедшей стадии нового не читается — новая её
  перекрывает, как зелёный run перекрывает старый красный.

## 5. Нет красного: коммит без run-а, потом открытая стадия

Code: `harness/bin/land:872-881` · key lines: 875, 877, 878, 879

```js
    if (!first) {
        mainRed = null
        markMain(st, null)
        if (!stage) return
        // the merge of a moment ago may have no push run listed yet: it is newer than every run above
        const runless = runlessCode(st, runs, silent)
        if (runless) throw runlessWait(st, runless)
        if (open) throw stageWait(st, open, stage)
        return
    }
```

- Что делает: когда красного вердикта нет, маркер `main-red` снимается. Без поля — выход, как раньше. С полем сначала
  ищется коммит с кодом без push-run-а, потом самый новый run с открытой стадией превращается в ожидание (kind `ci`,
  через 30 min — unverified).
- Почему здесь: review round 1, п. 2 — второй PR с кодом в одном проходе вливался раньше, чем GitHub создавал push-run
  первого merge-а (на живом репозитории разрыв был 2 s); почему коммит без run-а проверяется раньше стадии — не записано.
- Без него: два PR с кодом из одного state-файла вливались бы подряд — ровно тот случай, ради которого Ticket.
- Требование: [Что сделать, п. 1, п. 4](../issues/05-pr-с-кодом-ждёт-push-run-предыдущего.md#что-сделать)
- Риски и пробелы test-ов: ожидание не пишет маркер `main-red` — `main` ещё не красный.

## 6. Коммит с кодом на `main`, у которого push-run ещё не появился

Code: `harness/bin/land:706-727` · key lines: 709, 710, 716, 720, 721

```js
function runlessCode(st, runs, silent) {
    const remote = st.remote || "origin"
    try {
        if (!readOnly) git(["fetch", "-q", remote, `+refs/heads/${st.branch}:refs/remotes/${remote}/${st.branch}`], st.repo)
        const shas = git(["rev-list", "--first-parent", `--max-count=${MAIN_RUNS}`, `refs/remotes/${remote}/${st.branch}`], st.repo).split(/\s+/).filter(Boolean)
        const withRun = new Set(runs.map((r) => r.headSha))
        const oldest = runs.reduce((m, r) => (r.createdAt && (!m || r.createdAt < m) ? r.createdAt : m), null)
        for (const sha of shas) {
            const docs = documentsCommit(st, sha)
            if (withRun.has(sha)) {
                if (docs || silent.has(sha)) continue
                return null
            }
            if (docs) continue
            if (oldest && Date.parse(commitTime(st, sha)) < Date.parse(oldest)) return null
            return sha
        }
        return null
    } catch (e) {
        throw e instanceof Wait ? mainUnread(`the commits of ${st.branch} without a push run: ${e.message}`) : e
    }
}
```

- Что делает: делает fetch `main` (`land --check` уже сделал его сам), идёт по first parent от вершины. Коммит с кодом и
  с run-ом — конец поиска: его run читает `mainGreen`. Коммит только с документами пропускается, и коммит из `silent`
  тоже: его законченный зелёный run пропустил стадию, `mainGreen` его тоже пропустил. Коммит с кодом без run-а —
  ответ; старше самого старого run-а в списке — за окном, не ответ. Сбой git — `mainUnread`.
- Почему здесь: review round 1, п. 2 — после merge-а в этом проходе или когда вершина `main` — код без run-а. `silent` —
  max review (med): над коммитом C5 без run-а — коммит только с `HANDOFF.md`, его run зелёный, `linux-tests` пропущен.
  `land` (с `docs_only`) считал его документами и ждал C5; `land --check` (без `docs_only`) считал его кодом с run-ом,
  останавливал поиск и отвечал «ready».
- Без него: `land` видел бы только run-ы, которые `gh run list` уже показывает.
- Требование: [Что сделать, п. 1](../issues/05-pr-с-кодом-ждёт-push-run-предыдущего.md#что-сделать)
- Риски и пробелы test-ов: fetch на каждый `mainGreen` с полем — один запрос к origin до lock-а и один под ним.

## 7. Час красного `main` и для законченного run-а — от первого красного job-а стадии

Code: `harness/bin/land:882-891` · key lines: 885, 886, 889

```js
    if (stage && first.status === "completed") {
        // the hour runs from the first red job of the stage, as while the run was in progress, not from the end of the run
        try {
            const s = stageOf(st, first, stage)
            if (s.red && s.red.completed_at) first = { ...first, updatedAt: s.red.completed_at }
        } catch (e) {
            if (!(e instanceof Wait)) throw e
            log(`push run ${first.databaseId}: the time of its red stage job is not known (${e.message}), the run's end stands`)
        }
    }
```

- Что делает: у законченного красного run-а с полем читает job-ы: красный job стадии есть — `since` и час на
  исправление от его `completed_at`. Красное вне стадии (macOS) — прежний конец run-а. gh не ответил — строка в log и
  прежний конец run-а.
- Почему здесь: review round 1, п. 3 — пока run шёл, час считался от job-а, а после конца run-а сдвигался к концу run-а
  (на run-е 46272442345 — около 35 min).
- Без него: маркер `main-red` и причина меняли бы срок revert-а между двумя чтениями.
- Требование: [Что сделать, п. 1](../issues/05-pr-с-кодом-ждёт-push-run-предыдущего.md#что-сделать)
- Риски и пробелы test-ов: случай `stage red finished`.

## 8. Законченный зелёный run — вердикт, только если его стадия прошла

Code: `harness/bin/land:848-869` · key lines: 851, 854, 858, 861, 863

```js
        if (verdict === "green") {
            // with a stage, a green run is a verdict on the code only when its stage ran: skipped as a whole (a commit the
            // CI scope gives no tests) or not listed, it says nothing, as a run in progress with such a stage
            if (stage) {
                let ran
                try {
                    ran = stageOf(st, r, stage).passed
                } catch (e) {
                    // below a red run the green one only bounds the search for the culprit: an unread stage does not stop it
                    if (!(e instanceof Wait) || !first) throw e
                    log(`push run ${r.databaseId} (success): its jobs cannot be read (${e.message}), taken as the green run below the red one`)
                    ran = true
                }
                if (!ran) {
                    log(`push run ${r.databaseId} on ${short(r.headSha)} (success): its stage ${listed(stage)} did not run, no verdict on the code`)
                    silent.add(r.headSha)
                    continue
                }
            }
            green = true
            break
        }
```

- Что делает: с полем законченный зелёный run с кодом считается зелёным вердиктом, только если `stageOf` говорит
  `passed`. Стадия пропущена целиком (`none`) или job-ов стадии нет (`open`) — run пропускается, поиск идёт ниже, а его
  коммит идёт в `silent`: поиск коммита без run-а (шаг 6) его тоже проходит. Если
  job-ы такого run-а не читаются, а выше уже найден красный — run только ограничивает поиск виноватого.
- Почему здесь: review round 2 — зелёный run на коммите только с `HANDOFF.md` (его `linux-tests` пропущен) над красным
  run-ом с кодом: `land` (с `docs_only`) говорил «красный», `land --check` (без `docs_only`) — «ready».
- Без него: guard по `land --check` пропускал бы `gh pr merge` агента поверх красного `main`.
- Требование: [Что сделать, п. 1](../issues/05-pr-с-кодом-ждёт-push-run-предыдущего.md#что-сделать)
- Риски и пробелы test-ов: лишний запрос job-ов на каждое чтение — для самого нового законченного зелёного run-а с
  кодом. Правила документов проекта у `--check` по-прежнему нет: его знает только state-файл.

## 9. Test: два PR с кодом в одном проходе

Code: `harness/bin/tests/land.test.sh:914-921` · key lines: 916, 918, 919

```bash
new_world stage-two 1 2
state 1 2
stage_on; main_runs "$(base_run)"
"$LAND" "$S" --docs now >"$W/out" 2>&1; rc=$?
m1="$(q "$S" 's.prs[0].result.sha')"
[ "$rc" = 3 ] && [ "$(merged_of 1)" = 1 ] && [ "$(merged_of 2)" = 0 ] && grep -qxF "#2 waits: main push run of #1 (${m1:0:8}) has not started yet" "$W/out" \
    && [ "$(q "$S" 's.prs[1].result.kind')" = ci ] \
    && ok "stage: two code PRs in one pass -> #1 merges, #2 waits for the push run of #1's merge" || bad "stage two: exit $rc: $(cat "$W/out")"
```

- Что делает: стадия настроена, push-run-ов новее базового нет. `land` вливает #1, а #2 ждёт с причиной
  `main push run of #1 (<sha>) has not started yet`, kind `ci`.
- Почему здесь: review round 1, п. 2.
- Без него: мутант без `runlessCode` проходит — #2 вливается следом.
- Требование: [Готово, когда](../issues/05-pr-с-кодом-ждёт-push-run-предыдущего.md#готово-когда)
- Риски и пробелы test-ов: gh — stand-in (`land-world.sh`, файлы `jobs-<id>`); имена job-ов проверены один раз на
  настоящем push-run-е `main`.

## 10. Что сознательно не меняли

- Profile worfy (вне репозитория): `workflow.main_stage_jobs` записывает Orchestrator после merge — ручной пункт 6
  Ticket-а; до этого поведение прежнее.
- Часы красного `main` и merge-и поверх красного push-run-а — Ticket 10.

## 11. Как проверено

- `bash harness/bin/tests/land.test.sh` — на `land` round 0 9 FAIL, на `land` round 1 10 FAIL, на `land` round 2 5 FAIL,
  на `land` round 3 5 FAIL новых случаев; после — `passed 190, failed 0`, exit 0.
- `profile.test.sh` (временный HOME) — на старом `profile-rules.cjs` 4 FAIL, после — 77 passed, exit 0.
- `land-story`, `land-docs-hold`, `land-docs-queue`, `land-epic-story`, `land-verification`, `profile-set`,
  `plugin-neutral`, `agents-text`, `epic-wave-ship-ticket` — exit 0.
- Мутанты `land` на урезанной копии случаев `stage:`: 12 в round 1 и 13 в round 2 — все убиты.

## Проверить себя

1. Почему PR с документами вливается, пока стадия идёт или job-ы не читаются, а PR с кодом — нет?
   - Ответ: обе причины — ожидание на `main` (`main: true`), а `mainAllows` прощает такое ожидание PR с документами.
   - Строки: `harness/bin/land:675`, `harness/bin/land:655`
2. Почему стадия, где `linux-tests` пропущен целиком, не покрывает более старый run в работе?
   - Ответ: `stageOf` отдаёт `none`, а покрывает только `passed`: тестов на этом коммите не было.
   - Строки: `harness/bin/land:684`, `harness/bin/land:837`
3. Что держит второй PR с кодом, если GitHub ещё не создал push-run первого merge-а?
   - Ответ: `runlessCode` находит коммит с кодом без run-а на вершине `main`, и `runlessWait` держит PR.
   - Строки: `harness/bin/land:721`, `harness/bin/land:878`

## 12. Что нашёл review и что осталось

> VERIFIED
> Consider: none.
> Noted: `harness/bin/land:713` with `:827-829` — on a main where code commit C5 has no push run and a documents-only commit D above it has a run that passed the stage (a multi-commit push, or a `[skip ci]` squash followed by a documents push), `land` holds code PRs (CI wait, then unverified after 1800 s) while `land --check` answers ready; D's run compared from `event.before` (`ci.yml:173`, `scripts/ci-scope.mjs:613-620`), so it tested a tree holding C5 and the "ready" is not false — the hold is fail-closed and visible (low: raised as med, the reviewer agreed to low after the Orchestrator's challenge); the paragraph added to `docs/features/gate-and-github.md` that limits the difference between `land` and `land --check` to a red run below D is incomplete (low).
> Dismissed: none.
> Max-review items fixed: runlessCode goes past a commit whose finished green run gave no stage verdict — on C5 under D (stage skipped) both `land` and `land --check` wait; D in progress, D cancelled, two documents commits over C5 agree; a run in progress with stage none holds a code PR (kind ci) until it ends (`land:837`); a finished cancelled run holds as unverified, "rerun it" (`land:691`; push runs are never cancelled by the `ci.yml` concurrency, `:141`); the red run no longer counts as running (`land:836`), so `--watch` exits with the red reason; an unreadable jobs read under a red run keeps the red verdict (`land:827-829`). Tests (temp HOME): land.test.sh 190/0, land-docs-hold 35/0, land-docs-queue 32/0, land-verification 76/0, profile.test.sh 77/0, owner-check.test.sh 35/0 (one run) — all EXIT=0; 5 of 5 mutants killed.
> Review depth: medium — narrow round 4 after MAX-REVIEW REJECTED
> Review tokens: 194217

Code: `harness/bin/land:713-713` · key lines: 713

```
        for (const sha of shas) {
```

Code: `scripts/ci-scope.mjs:613-620` · key lines: 613

```mjs
  if (event !== 'pull_request' && event !== 'push') return { error: `event ${JSON.stringify(event)}: expected pull_request, push or workflow_dispatch` }
  const files = changedFiles(env.BASE ?? '')
  if (files === null) return { expect: only(JOBS), why: `the files changed since ${JSON.stringify(env.BASE ?? '')} could not be read` }
  if (files.length === 0) return { expect: only(JOBS), why: 'no file changed' }
  const code = files.filter((file) => !isDocument(file))
  if (code.length === 0) return { expect: only(['lint-typecheck']), why: `documents only: ${files.join(' ')}` }
  const why = `code changed: ${code.slice(0, 20).join(' ')}${code.length > 20 ? ` and ${code.length - 20} more` : ''}`
  if (event === 'push') return { expect: only(JOBS), why }
```
