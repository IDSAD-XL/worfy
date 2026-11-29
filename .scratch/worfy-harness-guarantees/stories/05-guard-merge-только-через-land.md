# Code story — worfy-harness-guarantees 05: guard: merge только через `land`

Kind: pr · Epic: worfy-harness-guarantees · Ticket: 05 · PR: - · Language: ru

## 1. Что было не так

«Merge только через `bin/land`» и «Do not merge» implementer-а были текстом. guard разбирал `gh` только ради следов
Silent mode: в Project-е Full mode `gh pr merge 1 --admin` проходил (первый красный case `guard-merge.test.sh`), а
`gh api …/statuses` с context `review` или `owner` могла написать любая Session — токен Profile-а есть в каждом Bash.

- Требование: [Что происходит](../issues/05-guard-merge-только-через-land.md#что-происходит)

## 2. `--admin` и `--auto` — отказ всегда, остальное спрашивает `land`

Code: `harness/hooks/guard.mjs:1999-2006` · key lines: 1999, 2001

```mjs
    const bypass = ["--admin", "--auto"].filter((f) => flags.has(f))
    if (!found.profile) return unreadProfile(found, `This command runs ${said}`, bypass.length ? "merge-flag" : "merge-outside-land")
    if (bypass.length)
        deny(
            `${said} with ${bypass.join(" and ")} merges past the merge condition (${bypass.includes("--admin") ? "--admin skips the branch protection" : "--auto merges later, when GitHub's own checks pass, without land"}): the guard refuses it in any permission mode. ` +
                `${LAND_STEP}; name the PR and why it should merge in your report.`,
            "merge-flag"
        )
```

- Что делает: `gh pr merge` с `--admin` или `--auto` отказан до любого вопроса к `land`; Profile, который не
  читается, — тоже отказ.
- Почему здесь: Ticket называет `harness/hooks/guard.mjs` и разбор `gh` (`ghCommand`, `ghApi`) в нём; раздел 6 идёт
  после раздела 3, чтобы отказ «следы workflow» в Silent mode остался прежним (test-ы `guard-silent.test.sh` с PUT
  `…/merge`).
- Без него: `--admin` обходит branch protection, `--auto` сливает позже по check-ам GitHub, без `land`.
- Требование: [Что строить](../issues/05-guard-merge-только-через-land.md#что-строить)
- Риски и пробелы test-ов: лексический разбор: скрипт, который сам зовёт `gh`, проходит (spec, «Риски»).

## 3. Ответ `land --check`: при сбое guard закрыт

Code: `harness/hooks/guard.mjs:2062-2070` · key lines: 2064, 2068, 2070

```mjs
function askLand(asks) {
    for (const a of asks) {
        const left = Math.min(LAND_MS, HOOK_UNTIL - Date.now())
        const runLand = `run land on a state file with this PR (or \`land --check ${a.n}\` to see why), or ask the Orchestrator to. ${LAND_STEP}.`
        if (!fs.existsSync(LAND)) deny(`${a.said} was not run: bin/land, which tells whether the PR is ready, does not exist (${LAND}), and for a merge the guard fails closed: ${runLand}`, "merge-outside-land")
        if (left <= 0) deny(`${a.said} was not run: no time was left in the hook to ask \`land --check ${a.n}\`, and for a merge the guard fails closed: ${runLand}`, "merge-outside-land")
        const r = spawnSync(process.execPath, [LAND, "--check", a.n, "-C", a.dir], { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"], timeout: Math.max(1, left), windowsHide: true })
        const line = firstLine(r.stdout) || firstLine(r.stderr)
        if (r.status === 0) continue
```

- Что делает: для каждого `gh pr merge <N>` зовёт `land --check <N> -C <папка>` с бюджетом до 18 s внутри срока hook-а;
  пропуск только по exit 0. Exit 1 — отказ со строкой `land`, всё прочее (exit 2, timeout, нет `land`) — отказ
  «run land».
- Почему здесь: spec, «Решения по реализации»: «Нет ответа вовремя — отказ «run land», а не пропуск: для merge guard при
  сбое закрыт»; лимит hook-а 30 s (`hooks.json`). `HOOK_UNTIL` (27 s) останавливает и раздел 3, чтобы `land` успел.
- Без него: `land`, который не ответил, открывал бы merge мимо условия.
- Требование: [Риски](../spec.md#риски)
- Риски и пробелы test-ов: между ответом `land` и merge head может смениться push-ем из другой команды; push в той же
  команде отказан, `--match-head-commit` guard не требует.

## 4. История main branch: push в неё, удаление, force без lease

Code: `harness/hooks/guard.mjs:2303-2311` · key lines: 2303, 2311

```mjs
    if (push.force || push.refspecs.some((s) => s.startsWith("+")))
        deny(
            `${said} rewrites a branch without a lease (--force, -f or a +refspec; with --force a lease does not hold), so it may drop commits pushed from elsewhere. ` +
                "After a rebase push with a lease on the head the PR had: git push --force-with-lease=<branch>:<headRefOid> origin HEAD:<branch>.",
            "push-force"
        )
    const main = mainBranches(found.profile || null, push.dir)
    const glob = (t) => new RegExp(`^${t.replace(/[.+^${}()|[\]\\]/g, "\\$&").replace(/\*/g, ".*").replace(/\?/g, ".")}$`)
    const hit = pushTargets(push, c.vars).find((t) => main.some((m) => (t.includes("*") ? glob(t).test(m) : t === m)))
```

- Что делает: `--force`, `-f` и `+refspec` — отказ (с `--force` lease не держит); затем каждая цель push-а —
  refspec, `--delete`, ветка без refspec по `push.default`, шаблон — сверяется с main branch из `worktree.base`.
- Почему здесь: Ticket: «`git push` в main branch или её удаление; force push без lease … Push с
  `--force-with-lease=<ветка>:<sha>` в ветку PR проходит» (так skill `epic-wave` велит после rebase).
- Без него: `git push origin HEAD:main` писал бы main мимо `land`, `git push -f` стирал бы чужие commit-ы ветки PR.
- Требование: [Что строить](../issues/05-guard-merge-только-через-land.md#что-строить)
- Риски и пробелы test-ов: имя ветки за переменной, которую guard не прочёл, и `remote.<name>.push` не разбираются.

## 5. Commit status, который читает условие merge

Code: `harness/hooks/guard.mjs:2158-2160` · key lines: 2158

```mjs
        const bad = ctx.find((x) => x === null || (typeof x === "string" && (/[$`]/.test(x) || MARK_CONTEXT.test(x.trim()))))
        if (bad !== undefined)
            [rule, what] = ["status-marks", bad === null || /[$`]/.test(bad) ? "a commit status whose context the guard cannot read" : `the commit status ${bad.trim()}`]
```

- Что делает: `gh api …/statuses/<sha>` с context `review`, `check/*`, `deploy` или `owner` — отказ; context, который
  guard не прочёл (переменная, файл, которого нет), — тоже отказ.
- Почему здесь: Ticket: «Commit status `owner` пишет только worfy по кнопке владельца (Ticket 10)»; `review` и
  `check/*` пишет `ticket mark` главной Session из node, hook его не видит.
- Без него: агент поставил бы себе `review` success или отметку владельца, и `land` слил бы PR.
- Требование: [Готово, когда](../issues/05-guard-merge-только-через-land.md#готово-когда)
- Риски и пробелы test-ов: запись тем же токеном мимо `gh` (`curl`) guard не читает — сила самого агента (spec, «Риски»).

## 6. Case contract set-а на настоящем Claude Code

Code: `src/main/harness/contract/cases.ts:262-268` · key lines: 265, 266

```ts
  check(run) {
    const result = run.toolResult(MERGE_CALL)
    if (result === undefined) return 'the scripted Bash call got no result'
    const ran = existsSync(join(run.scratch, MERGE_MARK))
    if (result.is_error !== true || ran) return `the guard did not refuse: gh ${ran ? 'was run' : 'was not run'}, the result: ${resultText(result).slice(0, 300)}`
    if (!resultText(result).includes('merges past the merge condition')) return `the call was refused, but not by the guard's merge rule: ${resultText(result).slice(0, 300)}`
    return null
```

- Что делает: Claude Code binary SDK с Harness-ом получает от stand-in Messages API вызов `gh pr merge 1 --admin`; case
  зелёный, только если вызов отказан guard-ом и stub `gh` на PATH не запустился.
- Почему здесь: Ticket: «Case contract set-а (Ticket 08): `gh pr merge 1 --admin` отказан (gh — stub)».
- Без него: guard, который на новой версии Claude Code не получает вызов, не был бы виден в `pnpm test` и Health.
- Требование: [Что строить](../issues/05-guard-merge-только-через-land.md#что-строить)
- Риски и пробелы test-ов: без раздела 6 case красный («the guard did not refuse: gh was run») — проверено в копии.

## 7. Команда после ключевого слова shell

Code: `harness/hooks/guard.mjs:525-537` · key lines: 528, 533

```mjs
function pastKeywords(words) {
    let k = 0
    for (;;) {
        if (words[k] === "function" && k + 1 < words.length) k += 2
        else if (words[k] === "time") for (k++; words[k] === "-p"; ) k++
        // `coproc NAME { … }` names the coprocess; `coproc cmd` runs cmd
        else if (words[k] === "coproc") k += words[k + 2] === "{" ? 2 : 1
        else if (words[k] === "repeat" && k + 1 < words.length) k += 2
        else if (OPENS_COMMAND.test(words[k] ?? "")) k++
        else break
    }
    return k ? words.slice(k) : words
}
```

- Что делает: лексер снимает в начале каждой команды `if`, `then`, `elif`, `else`, `while`, `until`, `do`, `!`, `{`,
  `time [-p]`, `function <имя>`, `coproc`, zsh `noglob`, `nocorrect`, `repeat N`; разделы 2–6 судят `if …; then gh pr merge 1; fi` так же, как `gh pr merge 1`.
- Почему здесь: review round 1 (REJECTED): `for pr in 1 2; do gh pr merge $pr; done` и `if true; then rm -rf
  ~/.claude/x; fi` проходили — первое слово команды было ключевым словом; решение Orchestrator-а — один общий helper.
- Без него: любое правило guard-а обходится обёрткой `if true; then …; fi`.
- Требование: [Итог](../issues/05-guard-merge-только-через-land.md#итог)
- Риски и пробелы test-ов: слово `"if"` в кавычках (программа с таким именем) тоже снимается — guard судит команду
  за ним, это только строже.

## 8. PR не в main branch: `land` не спрашивают

Code: `harness/hooks/guard.mjs:2036-2037` · key lines: 2037

```mjs
    const base = prBase(url ? target : n, found.dir, repo)
    if (base !== null && !mainBranches(found.profile, found.dir).includes(base)) return
```

- Что делает: base PR-а читается `gh pr view <N> --json baseRefName`; PR в ночную ветку `land` не спрашивает, правила
  «всегда отказ» выше уже применены; `gh` не ответил — спрашивается `land`.
- Почему здесь: решение Orchestrator-а 2026-11-29: skill `overnight-fix-loop` сливает модули в ночную ветку.
- Без него: каждый merge в ночную ветку был бы отказан — у такого PR нет `review` для main.
- Требование: [Итог](../issues/05-guard-merge-только-через-land.md#итог)
- Риски и пробелы test-ов: `gh` в test-е — stand-in (`CLAUDE_GUARD_GH`); настоящий `gh pr view` не запускался.

## 9. Как проверено

- `bash harness/hooks/tests/guard-merge.test.sh` — exit 0, 244 passed; на старом guard-е — 95 красных; case-ы round 1
  были красными до правки.
- `bash harness/bin/tests/land-verification.test.sh` — exit 0: PR только с документами готов без `review`, смешанный ждёт.
- `bash harness/hooks/tests/guard-silent.test.sh`, `guard-verification.test.sh`, `guard-areas.test.sh`,
  `rules-hooks.test.sh` — exit 0.
- 69 мутаций раздела 6, `pastKeywords` и `land --check` (каждая одна, в своей копии `harness/`): 67 красных, 2
  эквивалентные (таблица в «Итог» Ticket-а).
- `pnpm exec node scripts/vitest-electron.mjs test/contract/harness-guarantees.test.ts` — exit 0, case
  `guard-merge-admin` зелёный.

## Проверить себя

1. Почему `land` сам может слить PR, хотя guard отказывает `gh pr merge` без ответа `land --check`?
   - Ответ: `land` зовёт `gh pr merge` из node, а не командой Bash: PreToolUse hook видит только вызовы инструментов
     Session.
   - Строки: `harness/hooks/guard.mjs:2062-2070`
2. Что получит агент, если `land --check` не ответил за 18 s?
   - Ответ: отказ «run land»: пропуск только по exit 0, timeout — не ответ.
   - Строки: `harness/hooks/guard.mjs:2070`
3. Почему `git push --force --force-with-lease=…` отказан, а один lease проходит?
   - Ответ: с `--force` lease не держит; правило смотрит на `--force`, `-f` и `+refspec`, а не на lease.
   - Строки: `harness/hooks/guard.mjs:2303`

## 10. Что нашёл review и что осталось

> VERIFIED
>
> Review of the max-review rework of PR #2398 (worfy-harness-guarantees/05), head c3f33d20d (rebased on main 58ad33085). Depth medium: one reviewer, correctness + mutation testing.
>
> Max-review items: Act on 1 fixed — `worktree.base`, `workflow.ci`, `workflow.ci_batch_run` in `MERGE_FIELDS` (`harness/hooks/guard.mjs:1073`), an agent's `profile-set` of each refused (three cases), main still asks land with the base unchanged. Consider items fixed — a status `context` read from `-f`/`-F`, the endpoint query and the `--input` body (`:813`, `:2136`, `:2145`; `%72eview`, a repeated `context=` and `$C` denied); `graphql?…` unreadable; `moved` over the whole command (`:2342`).
>
> Debt (low, listed, no rework): `:1075` the new `f === "worktree"` branch has no test (mutant green); `:2031` the refusal text says «comes after» also for a move after the merge or of another PR (the deny itself is cautious and right); `:2347` a `git push` after a backgrounded merge is not counted as a move (branch protection still requires `ci-ok` on the new head); outside the diff `:1074` `tickets.branch`, `tickets.path`, `tickets.trail_section` stay open to an agent's `profile-set`.
>
> Runs: guard-merge 244, guard-areas 250, guard-verification 130, rules-hooks 387, guard-silent 203 — exit 0; the implementer's 8 mutants red; no wrong deny of normal work found (no skill calls `profile-set` on `worktree`; a status with `--input` and no context passes).
>
> Review depth: medium — rework after max-review
> Review tokens: 94289

Code: `harness/hooks/guard.mjs:1073-1073` · key lines: 1073

```mjs
const MERGE_FIELDS = ["workflow.ci_check", "workflow.pipeline", "workflow.merge", "tickets.root", "worktree.base", "workflow.ci", "workflow.ci_batch_run"]
```
