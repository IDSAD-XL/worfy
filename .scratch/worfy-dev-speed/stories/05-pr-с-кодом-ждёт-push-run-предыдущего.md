# Code story — worfy-dev-speed 05: Следующий PR с кодом ждёт, пока push run предыдущего пройдёт `lint-typecheck` и `linux-tests`

Kind: pr · Epic: worfy-dev-speed · Ticket: 05 · PR: - · Language: ru

## 1. Что было не так

`land` держал PR с кодом, только пока последний push-run на `main` с вердиктом красный; run в работе он пропускал.
Push-run с кодом идёт медиану 37 min, и за это время вливались следующие PR: 2026-11-28 — 5 merge-ей с кодом за 40 min,
все поверх красного. Решение владельца (Q2 (б)): следующий PR с кодом ждёт, пока push-run предыдущего пройдёт
`lint-typecheck` и `linux-tests`.

- Требование: [Что сделать](../issues/05-pr-с-кодом-ждёт-push-run-предыдущего.md#что-сделать)

## 2. Стадия — из поля Profile-а, без поля всё как раньше

Code: `harness/bin/land:632-638` · key lines: 634, 636

```js
function stageJobs(st) {
    const v = field(profileOf(st), "workflow", "main_stage_jobs")
    if (v === undefined || v === null) return null
    if (!Array.isArray(v) || !v.length || !v.every((x) => typeof x === "string" && x.trim() !== "" && x === x.trim()))
        throw unread(`the profile's workflow.main_stage_jobs is ${JSON.stringify(v)}, not a list of job names`)
    return v
}
```

- Что делает: читает `workflow.main_stage_jobs` из Profile-а (тот же `profileOf`, что и пути проверок). Нет поля или
  Profile-а — `null`, и `mainGreen` пропускает run в работе, как до Ticket-а. Не непустой список имён — `unread`: PR с
  кодом ждёт как непроверенный, а не вливается.
- Почему здесь: Ticket, п. 2 — состав стадии задаёт поле Profile-а, без поля прежнее поведение.
- Без него: имена job-ов worfy были бы зашиты в `land`, а Harness обязан оставаться нейтральным к проекту.
- Требование: [Что сделать, п. 2](../issues/05-pr-с-кодом-ждёт-push-run-предыдущего.md#что-сделать)
- Риски и пробелы test-ов: `bin/profile` поле не проверяет (не в trail-е); проверка — здесь и в `draft.schema.json`.

## 3. Job-ы одного run-а: красный, прошёл или ещё идёт

Code: `harness/bin/land:647-657` · key lines: 648, 650, 653

```js
function stageOf(st, r, entries) {
    const res = ghJson(st, ["api", `repos/{owner}/{repo}/actions/runs/${r.databaseId}/jobs?per_page=100`], `the jobs of the push run ${r.url || r.databaseId}`)
    const jobs = (res && Array.isArray(res.jobs) ? res.jobs : []).filter((j) => j && typeof j.name === "string" && entries.some((e) => inStage(j.name, e)))
    const red = jobs.find((j) => j.status === "completed" && STAGE_RED.has(j.conclusion))
    if (red) return { red }
    const passed = entries.every((e) => {
        const mine = jobs.filter((j) => inStage(j.name, e))
        return mine.length > 0 && mine.every((j) => j.status === "completed" && STAGE_PASSED.has(j.conclusion))
    })
    return passed ? { passed: true } : { open: true }
}
```

- Что делает: берёт job-ы run-а и оставляет те, чьё имя — элемент списка или элемент с суффиксом matrix
  (`linux-tests (2/4)`; matrix, пропущенная целиком, приходит как `linux-tests`). Любой красный — `red`. Каждый элемент
  имеет job-ы, и все `completed` с `success`, `skipped` или `neutral` — `passed`. Иначе стадия открыта: job в очереди,
  идёт, отменён или ещё не создан.
- Почему здесь: Ticket, п. 1 называет endpoint `actions/runs/<id>/jobs`; имена job-ов проверены на настоящем push-run-е
  `main` (`linux-tests` skipped — под голым именем).
- Без него: `land` не отличил бы «стадия прошла, macOS ещё идёт» от «стадия ещё идёт».
- Требование: [Что сделать, п. 1](../issues/05-pr-с-кодом-ждёт-push-run-предыдущего.md#что-сделать)
- Риски и пробелы test-ов: читается одна страница в 100 job-ов (`shortcut:`); у worfy их 9–20. Отменённый job стадии
  держит PR до предела 30 min.

## 4. В `mainGreen`: run в работе больше не пропускается молча

Code: `harness/bin/land:742-752` · key lines: 743, 745, 749, 750, 752

```js
            // a newer run past its stage covers this one: the branch at its commit holds this merge too
            if (stagePassed) continue
            if (stage === undefined) stage = stageJobs(st)
            if (!stage || documentsCommit(st, r.headSha)) continue
            const s = stageOf(st, r, stage)
            if (s.red) {
                // red as a finished red run is, since its red job finished: the run will end red
                log(`push run ${r.databaseId} on ${short(r.headSha)} (in progress): ${s.red.name} ${s.red.conclusion}, red`)
                first = { ...r, updatedAt: s.red.completed_at || r.updatedAt }
            } else if (s.passed) stagePassed = true
            else if (!open) open = r
```

- Что делает: для каждого push-run-а с кодом в работе, от нового к старому, читает стадию. Красная — run становится
  красным вердиктом (`first`) с временем конца красного job-а, дальше поиск зелёного и виноватого PR идёт как раньше.
  Прошла — более старые run-ы в работе не читаются: `main` на коммите нового run-а содержит и их merge-и. Открыта —
  запоминается самый новый такой run. Run коммита только с документами пропускается (`documentsCommit`).
- Почему здесь: Ticket, п. 1 и п. 3; шапка `land` прежде прямо говорила, что run в работе пропускается.
- Без него: следующий merge снова шёл бы поверх push-run-а, который ещё не прошёл unit + contract.
- Требование: [Что сделать, п. 1, п. 3](../issues/05-pr-с-кодом-ждёт-push-run-предыдущего.md#что-сделать)
- Риски и пробелы test-ов: красная стадия более старого run-а после прошедшей стадии нового не читается — новая
  стадия её перекрывает, как зелёный run перекрывает старый красный.

## 5. Нет красного, но стадия открыта — PR ждёт

Code: `harness/bin/land:767-772` · key lines: 770

```js
    if (!first) {
        mainRed = null
        markMain(st, null)
        if (open) throw stageWait(st, open, stage)
        return
    }
```

- Что делает: когда красного вердикта нет, `main-red` маркер снимается, а самый новый run со стадией открытой
  превращается в ожидание PR с кодом.
- Почему здесь: Ticket, п. 1; почему красный вердикт проверяется раньше ожидания стадии — не записано.
- Без него: запомненный открытый run ничего бы не держал.
- Требование: [Что сделать, п. 1](../issues/05-pr-с-кодом-ждёт-push-run-предыдущего.md#что-сделать)
- Риски и пробелы test-ов: ожидание стадии не пишет маркер `main-red` — `main` ещё не красный.

## 6. Ожидание — `mainWait`, поэтому `main_fix` и документы проходят

Code: `harness/bin/land:660-666` · key lines: 661, 664, 665

```js
function stageWait(st, r, entries) {
    const of = `${st.branch} push run ${r.url || r.databaseId} of ${culpritPr(st, r.headSha) || short(r.headSha)}`
    const started = Date.parse(r.createdAt || "")
    if (Number.isFinite(started) && Date.now() - started > T.stage * 1000)
        return mainWait(`${of}: stage did not finish in ${Math.round(T.stage / 60)} min — ${listed(entries)} have not passed; unverified, look at the run`, "waits")
    return mainWait(`${of} has not passed ${listed(entries)} yet`, "ci")
}
```

- Что делает: когда красного нет, а стадия самого нового run-а открыта, PR с кодом ждёт с причиной из п. 1 Ticket-а,
  kind `ci` — `--watch` повторяет через `POLL_S`. Через `LAND_STAGE_S` (1800 s) после создания run-а причина — `stage
  did not finish in 30 min … unverified`, kind `waits`: `--watch` больше не ждёт. Обе — `mainWait`, и `mainAllows`
  пропускает их для PR только с документами; PR с `main_fix` до `mainGreen` не доходит.
- Почему здесь: Ticket, п. 3 и п. 4.
- Без него: PR только с документами ждал бы стадию, хотя п. 3 его освобождает.
- Требование: [Что сделать, п. 3, п. 4](../issues/05-pr-с-кодом-ждёт-push-run-предыдущего.md#что-сделать)
- Риски и пробелы test-ов: gh не отдал job-ы — `unread`, не `mainWait`: ждёт и PR с документами, как при сбое чтения
  самих run-ов.

## 7. Test: красный job стадии — красный `main` сразу

Code: `harness/bin/tests/land.test.sh:749-761` · key lines: 753, 757, 759

```bash
new_world stage-red 1
gate_state stage-red
state 1
stage_on; stage_run
jobs_of 5 "$(job lint-typecheck completed success)" "$(job 'linux-tests (1/4)' completed success)" "$(job 'linux-tests (2/4)' in_progress)" \
    "$(job 'linux-tests (3/4)' completed failure 2026-11-09T10:20:00Z)" "$(job 'linux-tests (4/4)' completed success)" "$(job macos-tests in_progress)"
"$LAND" "$S" --docs now >"$W/out" 2>&1; rc=$?
[ "$rc" = 3 ] && [ "$(merges)" = 0 ] \
    && grep -qxF '#1 waits: main red since 55555555 (#42, 2026-11-09T10:20:00Z), run https://github.com/o/r/actions/runs/5 — code PRs wait; fix forward until 2026-11-09T11:20:00Z, then revert #42' "$W/out" \
    && grep -qxF 'main red since 55555555 (#42, 2026-11-09T10:20:00Z) — code PRs wait; fix forward until 2026-11-09T11:20:00Z, then revert #42' "$W/out" \
    && [ "$(q "$MR" 's.pr')" = 42 ] && [ "$(q "$MR" 's.since')" = 2026-11-09T10:20:00Z ] \
    && ok "stage: linux-tests (3/4) red while the run goes on -> main red, culprit #42, 1 h from the red job, the marker written" || bad "stage red: exit $rc: $(cat "$W/out")"
# a PR with documents only and a PR marked main_fix do not wait for the stage
```

- Что делает: run #5 (merge #42) в работе, `linux-tests (3/4)` красный, остальное идёт. PR с кодом ждёт с причиной
  красного `main`, час считается от 10:20 — конца красного job-а; маркер `main-red` называет #42.
- Почему здесь: Ticket, «Готово, когда», первый пункт.
- Без него: красный job было бы видно только после конца всего run-а, через 30+ min.
- Требование: [Готово, когда](../issues/05-pr-с-кодом-ждёт-push-run-предыдущего.md#готово-когда)
- Риски и пробелы test-ов: gh — stand-in (`land-world.sh`, файлы `jobs-<id>`); настоящий ответ GitHub проверен один
  раз вручную на push-run-е `main`.

## 8. Что сознательно не меняли

- Profile worfy (вне репозитория): `workflow.main_stage_jobs` ставит Orchestrator после merge; до этого поведение
  прежнее.
- `bin/profile` поле не проверяет: его нет в trail-е Ticket-а.
- Часы красного `main` и merge-и поверх красного push-run-а — Ticket 10.

## 9. Как проверено

- `bash harness/bin/tests/land.test.sh` — до правки `land` 9 FAIL в новых случаях `stage:`; после — `passed 157,
  failed 0`, exit 0.
- `land-docs-hold`, `land-docs-queue`, `land-epic-story`, `land-story`, `land-verification`, `plugin-neutral`,
  `agents-text`, `epic-wave-ship-ticket`, `project-connect`, `review-depth`, `profile-set` — exit 0.
- `pnpm lint`, `pnpm typecheck` — exit 0.

## Проверить себя

1. Почему PR с документами вливается, пока стадия идёт, а при сбое чтения job-ов — нет?
   - Ответ: ожидание стадии — `mainWait`, его `mainAllows` прощает PR с документами; сбой gh — `unread`, его не прощает.
   - Строки: `harness/bin/land:664`, `harness/bin/land:665`
2. Почему прошедшая стадия нового run-а снимает ожидание старого run-а, который ещё в стадии?
   - Ответ: новый run проверяет `main` на своём коммите, а он содержит и merge старого run-а.
   - Строки: `harness/bin/land:743`, `harness/bin/land:750`
3. С какого момента считается час на исправление, если красный job стадии в run-е, который ещё идёт?
   - Ответ: с `completed_at` красного job-а, а не с конца run-а.
   - Строки: `harness/bin/land:749`
