# Code story — worfy-polish 594: Wave в Silent mode сохраняет свой итог, а land верно читает revert

Kind: pr · Epic: worfy-polish · Ticket: 594 · PR: - · Language: ru

## 1. Что было не так

В Silent mode Wave кончается commit-ом в Workflow folder. Skill писал его как `git -C "$W" commit`, guard не мог узнать папку из текста команды и отказывал, поэтому итог Wave оставался без commit-а. `land`, решая, попал ли PR из stack-а в основную ветку, не понимал revert, чей commit не прочитать, принимал переименованный файл за потерянный, не видел `Reverts <repo>#<N>` и верил словам `This reverts commit` посреди строки.

- Требование: [Что случилось](../issues/594-silent-wave-сохраняет-итог-и-land-читает-revert.md#что-случилось)

## 2. Commit итога делает script, который сам находит папку

Code: `harness/bin/workflow-commit:72-91` · key lines: 77

```js
const prefix = fs.existsSync(folder) ? git(folder, "rev-parse", "--show-prefix") : { ok: false, said: "it does not exist" }
if (!prefix.ok && fs.existsSync(path.join(folder, ".git"))) die(1, `git does not read the Workflow folder ${folder}: ${prefix.said}`)
if (!prefix.ok || prefix.out !== "") done(`the Workflow folder ${folder} is not a git repository of its own: the files are saved, nothing to commit`)
const history = historyOf(folder)
const shared = repos.map((r) => r.path).find((repo) => fs.existsSync(repo) && historyOf(repo) === history)
if (shared) die(1, `the Workflow folder ${folder} is a checkout of the project's repository ${shared}: no workflow file goes into its history, nothing committed`)

const step = (...args) => {
    const r = git(folder, ...args)
    if (!r.ok) die(1, `git ${args[0]} in ${folder} failed, nothing committed: ${r.said}`)
    return r.out
}
// `git add` would take a conflict for resolved, its marks in the file.
const conflicts = [...new Set(step("ls-files", "-u").split("\n").map((line) => line.split("\t")[1]).filter(Boolean))]
if (conflicts.length) die(1, `the Workflow folder ${folder} has unresolved conflicts (${conflicts.join(", ")}): resolve them first, nothing committed`)
step("add", "-A", ".")
// What is staged decides, not the status: that also names an edit inside a repository in the folder, which nothing stages.
if (git(folder, "diff", "--cached", "--quiet").ok) done(`nothing to commit in ${folder}`)
step("commit", "-q", "-m", message)
done(`committed ${step("rev-parse", "--short", "HEAD")} in ${folder}, not pushed`)
```

- Что делает: папку берёт из Profile, а не из аргумента. Не отдельный репозиторий — файлы и так сохранены, exit code 0. Checkout репозитория Project-а или неразрешённый конфликт в папке — отказ. Иначе commit всего, что git не игнорирует, без push.
- Почему здесь: ticket решил не ослаблять guard, а дать skill-у script Harness-а, который сам проверяет папку.
- Без него: guard отклонял бы последний шаг Wave, а commit с другой командой мог бы положить файлы workflow в историю Project-а.
- Требование: [Решения](../issues/594-silent-wave-сохраняет-итог-и-land-читает-revert.md#решения)
- Риски и пробелы test-ов: отдельный clone репозитория Project-а script не узнаёт, только его checkout и worktree. В папке над несколькими репозиториями без `.gitignore` commit берёт всё, что там лежит, а репозитории — как ссылки. На Windows не запускалось.

## 3. Какие слова считаются revert-ом

Code: `harness/bin/land:556-569` · key lines: 557

```js
function takenBack(st, message) {
    const words = /^(?:This reverts commit ([0-9a-f]{7,40})\b|Reverts (?:([\w.-]+\/[\w.-]+))?#(\d+)\.?[ \t]*$)/gm
    return [...message.matchAll(words)].map(([, commit, repository, pr]) => {
        let sha = commit
        if (pr) {
            try {
                sha = ghJson(st, ["pr", "view", pr, ...(repository ? ["--repo", repository] : []), "--json", "mergeCommit"], `gh pr view ${pr}`).mergeCommit?.oid
            } catch (e) {
                if (!(e instanceof Wait)) throw e
            }
        } else if (!SHA.test(commit)) sha = run([GIT, []], ["rev-parse", "-q", "--verify", `${commit}^{commit}`], st.repo).out.trim()
        return { name: pr ? `#${pr}` : short(commit), sha: SHA.test(sha || "") && haveCommit(st, sha) ? sha : null }
    })
}
```

- Что делает: собирает из сообщения commit-а то, что он отменяет: SHA из слов `git revert`, в том числе короткий, и номер PR из слов кнопки Revert на GitHub. Commit PR-а спрашивает у `gh`.
- Почему здесь: ticket называет обе ошибки: `Reverts <repo>#<N>` не читался, а цитата посреди строки засчитывалась.
- Без него: отменённая кнопкой работа закрывала бы свой Ticket, а упоминание revert-а в тексте держало бы его открытым.
- Требование: [Что случилось](../issues/594-silent-wave-сохраняет-итог-и-land-читает-revert.md#что-случилось)
- Риски и пробелы test-ов: свободный текст вроде «Reverts #12 partially» revert-ом не считается. Настоящий `gh` не запускался, в test-ах stand-in.

## 4. Revert, чей commit не прочитать

Code: `harness/bin/land:586-604` · key lines: 591

```js
    for (const entry of log.split("\0")) {
        const commit = entry.trim().slice(0, 40)
        let known = false
        let unknown = null
        for (const { name, sha: named } of takenBack(st, entry)) {
            const of = named ? keys(named) : [patchId(commit, `${commit}^`)]
            if (of.some((k) => inside.has(k))) reverted = true
            else if (of.some((k) => outside.has(k))) reverted = false
            else {
                if (!named) unknown = name
                continue
            }
            known = true
            for (const k of keys(commit)) (reverted ? outside : inside).add(k)
        }
        if (unknown && (known || changedFiles(st, `${commit}^`, commit).some((f) => filesOf(st, sha, head).has(f))))
            throw unread(`whether a change merged into another branch is on ${st.branch} cannot be told: the commit ${short(commit)} reverts ${unknown}, which cannot be read here, and may take the change back — look at ${st.branch}, and when the change is there, close the ticket by hand`)
    }
    return reverted
```

- Что делает: для непрочитанного commit-а берёт обратное изменение самого revert-а. Совпало с известным — ответ есть. Не совпало, но revert меняет те же файлы — PR ждёт, и причина велит закрыть Ticket руками. Другие файлы — revert не о нём.
- Почему здесь: ticket предлагал любой из двух путей; взяты оба, сначала сравнение, потом слова для человека.
- Без него: один чужой revert после rebase навсегда оставлял бы PR непроверенным с причиной, из которой неясно, что делать.
- Требование: [Что случилось](../issues/594-silent-wave-сохраняет-итог-и-land-читает-revert.md#что-случилось)
- Риски и пробелы test-ов: файл PR-а переименовали и в том же commit-е переписали больше чем наполовину, а потом сняли revert-ом с нечитаемым SHA — такой revert `land` не относит к этому файлу и закрывает Ticket. Test-а на это нет.

## 5. Переименованный файл — тот же файл

Code: `harness/bin/land:608-615` · key lines: 612

```js
function filesOf(st, sha, head) {
    const names = new Set(changedFiles(st, `${sha}^`, sha))
    for (const line of readChange(st, ["log", "--no-show-signature", "--reverse", "--topo-order", "-M", "--diff-filter=R", "--name-status", "--format=", `${sha}..${head}`]).split("\n")) {
        const [, from, to] = line.split("\t")
        if (to && names.has(from)) names.add(to)
    }
    return names
}
```

- Что делает: идёт по commit-ам от изменения до head-а и добавляет новое имя файла, если старое было среди изменённых.
- Почему здесь: ticket называет переименованный файл, который читался как потерянный; имена нужны и здесь, и в шаге 4.
- Без него: merge останавливался бы на `LAND=red`, хотя изменение в основной ветке есть.
- Требование: [Что случилось](../issues/594-silent-wave-сохраняет-итог-и-land-читает-revert.md#что-случилось)
- Риски и пробелы test-ов: переименование узнаёт git по сходству содержимого; файл, переписанный в том же commit-е больше чем наполовину, остаётся потерянным.

## 6. Непрочитанный блок skill-а виден

Code: `harness/hooks/tests/guard-skill-commands.test.sh:88-90` · key lines: 89

```bash
fences() {
    (cd "$1" && grep -rciE --include='*.md' '^[^A-Za-z0-9`~]*(`{3,}|~{3,}) *(bash|sh|shell|zsh|ksh|console|shellsession|shell-session|powershell|pwsh|cmd|bat)([^A-Za-z0-9]|$)' .) | sed -nE 's|^\./(.*):([1-9][0-9]*)$|\2 \1|p' | LC_ALL=C sort
}
```

- Что делает: считает shell-блоки по одним открывающим строкам, с любым словом для shell-а и любым отступом. Test сравнивает этот счёт с тем, сколько блоков он прочитал в каждом файле.
- Почему здесь: ticket просит сверить два числа в test-е, который даёт guard-у команды skill-ов.
- Без него: блок, записанный как `sh` вместо `bash`, test пропускал бы молча.
- Требование: [Что случилось](../issues/594-silent-wave-сохраняет-итог-и-land-читает-revert.md#что-случилось)
- Риски и пробелы test-ов: блок совсем без слова после ограды за shell не считается.

## 7. Что сознательно не меняли

`guard.mjs` не тронут: прежняя команда с `$W` по-прежнему получает отказ, и test это держит. Skill `owner-check` тоже просит commit в Workflow folder, но словами, без команды; его текст не менялся. Merge commit, влитый в ветку, которую потом перебазировали, `land` не находит, как и раньше.

- Требование: [Решения](../issues/594-silent-wave-сохраняет-итог-и-land-читает-revert.md#решения)

## 8. Как проверено

49 файлов shell test-ов Harness: все, которые называют изменённый файл, и ещё несколько, по одному; 32 файла vitest, которые называют изменённые файлы или сканируют весь репозиторий; eslint на изменённой библиотеке — exit code 0. `guard-pipe` и `guard-cache` читают настоящую память компьютера: её сейчас не хватает, и отказ guard-а в их выводе называет эту причину; с заданной памятью (`WORFY_MEMORY_GB=48:40`) — exit code 0. На прежнем `land` красны десять новых проверок, на прежнем тексте skill-а — одна. Ещё 15 mutant-ов делают test-ы красными. После review ещё раз прошли `skill-blocks`, `land-base`, `plugin-neutral` и `guard-skill-commands`; три новые проверки `workflow-commit` были красными до правки. Windows, настоящий `gh` и `gate fast` не запускались.

- Требование: [Готово, когда](../issues/594-silent-wave-сохраняет-итог-и-land-читает-revert.md#готово-когда)

## Проверить себя

### 1. Почему `workflow-commit` не принимает папку аргументом?
Ответ: Тогда ей верили бы со слов модели. Script берёт папку из Profile и сам проверяет, что это не checkout репозитория Project-а.
Строки: `harness/bin/workflow-commit:75-77`

### 2. Ветку перебазировали до push, и revert называет commit, которого нигде нет. Что ответит `land`?
Ответ: Сравнит обратное изменение revert-а с известными. Совпало — отменено или возвращено; не совпало и файлы те же — PR ждёт, а человек смотрит сам; файлы другие — revert не мешает.
Строки: `harness/bin/land:591-603`

### 3. Файл переименовали, а потом удалили без слова о revert-е. Засчитается ли изменение?
Ответ: Нет. Новое имя известно, но влитый PR этого файла не принёс, и Ticket остаётся открытым.
Строки: `harness/bin/land:608-624`
