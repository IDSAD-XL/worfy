# Code story — worfy-polish 450: Harness: `land --docs-add` не теряет правку, gate видит пакет без `name`, `settings.json` остаётся ссылкой

Kind: pr · Epic: worfy-polish · Ticket: 450 · PR: - · Language: ru

## 1. Что было не так

Шесть мест теряли правку или отвечали «готово» раньше времени. `land` (script, который вливает PR-ы) клал в очередь старый текст файла, считал слитым PR из merge queue и переносил отметку `review` по пустому diff-у. Gate (проверка lint и test-ов) пропускал пакет без `name`. First run заменял ссылку `settings.json` файлом. Hook с токеном gh называл любой сбой отказом во входе.

- Требование: [Что происходит и что делаем](../issues/450-land-docs-add-gate-without-name-and-settings-link.md#что-происходит-и-что-делаем)

## 2. Файл читается и сбрасывается под одним lock-ом

Code: `harness/bin/land:2228-2251` · key lines: 2229, 2239, 2246

```js
        // the bytes are in the queue: the checkout's copies go back to HEAD, unless one was saved again since it was read
        const changed = files.find((f) => !asRead(f))
        if (changed) {
            q.edits = editsOf(q).filter((x) => x !== a)
            save(qf, q)
            return (refused = `--docs-add: ${changed.file} changed while it was being queued: nothing is queued and no file of the checkout is touched, run the command again`)
        }
        const fresh = files.filter((f) => f.base === null)
        const known = files.filter((f) => f.base !== null)
        try {
            // git first: when it cannot write its index (another git holds the lock), no file has been touched yet; the
            // checkout right after the check of the bytes, so that no other git call gives a save time to come between
            if (known.length) git(["checkout", "-q", "HEAD", "--", ...known.map((f) => f.file)], top)
            if (fresh.length) git(["rm", "-q", "-f", "--cached", "--ignore-unmatch", "--", ...fresh.map((f) => f.file)], top)
            for (const f of fresh) {
                if (!asRead(f)) throw new Error(`${f.file} changed while it was being queued`)
                fs.rmSync(f.abs)
            }
        } catch (e) {
            if (!files.every(asRead))
                return (refused = `--docs-add: ${e.message}: the edit ${a.id} is queued, but not every file of the checkout is back to HEAD. Look at git status, then send the edit (land --docs-flush) or take it out (land --docs-drop ${a.id})`)
            q.edits = editsOf(q).filter((x) => x !== a)
            save(qf, q)
            return (refused = `--docs-add: ${e.message}: nothing is queued and no file of the checkout is touched, run the command again`)
```

- Что делает: сравнивает байты на диске с теми, что ушли в очередь. Не совпали — правка вынимается из очереди, ни один файл не тронут, exit 1. Совпали — сначала git сбрасывает index и известные файлы, потом с диска удаляются новые. Если git не смог, правка вынимается; если часть уже сброшена, она остаётся в очереди и сообщение это говорит.
- Почему здесь: ticket требует читать и сбрасывать под main-branch lock-ом и сверять прямо перед сбросом. Чтение вынесено в `editFile`, она вызывается второй раз уже под lock-ом.
- Без него: текст, сохранённый за время ожидания lock-а, стирался с exit 0. При занятом `.git/index.lock` новый файл исчезал с диска, а про правку в очереди никто не говорил.
- Требование: [Что происходит и что делаем](../issues/450-land-docs-add-gate-without-name-and-settings-link.md#что-происходит-и-что-делаем)
- Риски и пробелы test-ов: между сверкой и `git checkout` остаются миллисекунды; закрыть их полностью без блокировки файла нельзя. Случай «сохранён между чтением и сбросом» на Windows пропущен: node не запускает там shell script вместо git.

## 3. Слит только тот PR, который GitHub показал слитым

Code: `harness/bin/land:1243-1256` · key lines: 1247, 1253

```js
        for (let read = 1; ; read++) {
            let seen
            try {
                const after = prView(st, n)
                if (after.state === "MERGED") return (after.mergeCommit && after.mergeCommit.oid) || "unknown"
                seen = `it is ${after.state}`
            } catch (e) {
                if (!(e instanceof Wait)) throw e
                seen = e.message
            }
            if (read >= MERGED_READS) throw new Wait(`gh pr merge exited 0, but the PR is not merged yet (${seen}): GitHub may hold it in a merge queue`, "ci")
            log(`#${n}: gh pr merge exited 0, not merged yet (${seen}), reading it again in ${T.retry} s`)
            await sleep(T.retry)
        }
```

- Что делает: после `gh pr merge` с exit 0 читает PR до четырёх раз с паузой 10 s. `MERGED` — возвращает commit; иначе PR ждёт так же, как ждут CI.
- Почему здесь: ticket называет `mergeOne`; через неё идут и PR с кодом, и documents PR.
- Без него: PR из merge queue записывался как `merged unknown`, его ticket закрывался, а кода в main не было.
- Требование: [Что происходит и что делаем](../issues/450-land-docs-add-gate-without-name-and-settings-link.md#что-происходит-и-что-делаем)
- Риски и пробелы test-ов: с настоящей merge queue не проверялось, только со stub-ом gh. Если GitHub выбросит PR из очереди, следующий проход `--watch` поставит его туда снова, до предела `LAND_WATCH_S`.

## 4. Diff PR-а не зависит от настроек git человека

Code: `harness/bin/land:519-527` · key lines: 522

```js
function prDiff(st, sha) {
    const remote = st.remote || "origin"
    const base = git(["merge-base", sha, `refs/remotes/${remote}/${st.branch}`], st.repo)
    const d = gitOut(["diff", "--binary", "--no-ext-diff", "--no-textconv", "--no-color", "--ignore-submodules=none", base, sha, "--", ".", `:(exclude)${st.tickets_root || ".scratch"}`], st.repo, undefined, "latin1")
    return d
        .split("\n")
        .filter((l) => !l.startsWith("index "))
        .join("\n")
}
```

- Что делает: сравнивает изменение PR-а на двух head-ах, отключив внешнюю программу diff, textconv, цвет и пропуск submodule-ей. Читает diff побайтово (latin1) и не обрезает края.
- Почему здесь: по этому тексту `sameChange` решает, то же ли изменение на новом head; ticket называет первые три опции.
- Без него: оба diff-а пустые и равные, и отметка `review` переходит на код, который никто не читал. То же с заменой байта не в UTF-8 или с пробелами и CR в самом конце.
- Требование: [Что происходит и что делаем](../issues/450-land-docs-add-gate-without-name-and-settings-link.md#что-происходит-и-что-делаем)
- Риски и пробелы test-ов: `--ignore-submodules=none` добавлена сверх ticket-а: `diff.ignoreSubmodules` прячет правку тем же способом, test был красным. Пустой diff отметку не переносит, поэтому PR только с ticket-ами после нового push-а ждёт своего review.

## 5. `package.json`, который не читается, останавливает gate

Code: `harness/hooks/gate-resolve.mjs:124-136` · key lines: 131, 135

```js
function readPkg(dir) {
    const file = path.posix.join(dir, "package.json")
    let why = "it holds no JSON object"
    try {
        const pkg = JSON.parse(fs.readFileSync(path.join(repoPath, file), "utf8").replace(/^\uFEFF/, ""))
        if (pkg && typeof pkg === "object" && !Array.isArray(pkg)) return pkg
    } catch (e) {
        if (e.code === "ENOENT") return null
        why = e.message
    }
    process.stderr.write(`gate-resolve: the packages are not known, ${JSON.stringify(file)} cannot be read: ${why.replace(/\s+/g, " ")}\n`)
    process.exit(5)
}
```

- Что делает: возвращает `package.json` папки или `null`, если файла нет. Файл, который не разбирается, даёт код 5, и gate отвечает «not verified» с именем файла.
- Почему здесь: ticket требует «not verified» вместо молчания; код 5 уже означает «список пакетов не прочитан».
- Без него: пакет пропадал из проверки, а остальные давали green.
- Требование: [Что происходит и что делаем](../issues/450-land-docs-add-gate-without-name-and-settings-link.md#что-происходит-и-что-делаем)
- Риски и пробелы test-ов: проверяются все пакеты, а не только изменённые: зависимости сломанного файла не известны. Репозиторий с одним сломанным `package.json` не получит green, пока его не починят.

## 6. Пакет без имени запускается в своей папке

Code: `harness/hooks/gate.mjs:820-826` · key lines: 822, 826

```js
async function runScript(pkg, dir, script, env) {
    let words
    if (!pkg) words = [PM, "run", script]
    else if (PM === "pnpm") words = ["pnpm", "--filter", pkg, "run", script]
    else if (PM === "yarn") words = ["yarn", "workspace", pkg, "run", script]
    else words = ["npm", "run", script, "--workspace", pkg]
    const { result, out } = await start(words, env, pkg ? repo : path.join(repo, dir))
```

- Что делает: для пакета с именем команда прежняя, из корня. Без имени — `npm run <script>` в папке пакета.
- Почему здесь: ticket запрещает выбирать пакет по имени, которого нет; рабочая папка одинаково понятна npm, pnpm и yarn.
- Без него: пакет без `name` не попадал в план, и gate говорил green при его красном test-е.
- Требование: [Что происходит и что делаем](../issues/450-land-docs-add-gate-without-name-and-settings-link.md#что-происходит-и-что-делаем)
- Риски и пробелы test-ов: npm 11, pnpm и yarn 1 проверены вручную во временном репозитории; yarn 2+ не проверялся. На Windows test смотрит на итог, а не на папку запуска.

## 7. Кто зависит от пакета без имени

Code: `harness/hooks/gate-resolve.mjs:243-256` · key lines: 246, 249, 255

```js
const hasName = (p) => typeof p?.name === "string" && p.name !== ""
// The name a workspace is depended on by. One without a name goes by that of its folder, as in npm, with the
// folder above when that is a scope: «packages/@acme/ui» is @acme/ui.
const calledBy = (d, p) => (hasName(p) ? p.name : d.split("/").slice(/(^|\/)@[^/]+\/[^/]+$/.test(d) ? -2 : -1).join("/"))
// Two may go by one name (a folder and a package named so): both count, one too many is only a run more.
const dirsByName = new Map()
for (const [d, p] of pkgOf) dirsByName.set(calledBy(d, p), [...(dirsByName.get(calledBy(d, p)) || []), d])
const dirByPath = new Map(dirs.map((d) => [path.resolve(repoPath, d), d]))
// The workspace a version leads to as a path: file:, link:, portal:, workspace: or the path alone, from the folder
// of the package or, as yarn reads workspace:, from the root of the repository.
function dirOfVersion(version, d) {
    const at = /^(?:(?:file|link|portal|workspace):|(?=\.{1,2}[\\/]))(.+)$/.exec(version)?.[1]
    return at && (dirByPath.get(path.resolve(repoPath, d, at)) ?? dirByPath.get(path.resolve(repoPath, at)))
}
```

- Что делает: даёт каждому пакету имя, по которому на него ссылаются: своё или имя папки, как в npm. Вторая функция находит пакет по пути в версии: `file:`, `link:`, `portal:`, `workspace:` или голый путь.
- Почему здесь: по этим связям строятся и список проверяемых пакетов, и ключ cache.
- Без него: правка в `libs/ui` без имени давала green, а зависящий от неё `apps/site` с падающим test-ом не запускался.
- Требование: [Что происходит и что делаем](../issues/450-land-docs-add-gate-without-name-and-settings-link.md#что-происходит-и-что-делаем)
- Риски и пробелы test-ов: если папка и другой пакет зовутся одинаково, считаются оба: лишний запуск лучше пропуска. Путь внутрь пакета (`file:../ui/dist`) и путь в другом регистре букв не распознаются.

## 8. `settings.json` остаётся ссылкой

Code: `src/main/harness/migrate/apply.ts:654-658` · key lines: 656, 657

```ts
function writtenFile(path: string): string {
  if (lstatSync(path, { throwIfNoEntry: false })?.isSymbolicLink() !== true) return path
  if (!existsSync(path)) throw new Error(`${path} is a link to a file that is not there: it was not changed`)
  return realpathSync(path)
}
```

- Что делает: возвращает файл, на который ведёт ссылка. Ссылка в никуда — отказ с её путём.
- Почему здесь: ticket ставит в пример `writtenFile` из `src/main/vendors/account-folders.ts`; здесь запись синхронная, поэтому функция своя.
- Без него: rename поверх ссылки заменял её обычным файлом, и папка dotfiles отставала.
- Требование: [Что происходит и что делаем](../issues/450-land-docs-add-gate-without-name-and-settings-link.md#что-происходит-и-что-делаем)
- Риски и пробелы test-ов: форма переноса старого Harness-а (`writeSettings`) по-прежнему заменяет ссылку: ticket говорит только про «Limits from terminal». Два аккаунта с одним файлом `settings.json` получают отказ до вопроса пользователю (`limitsBridge` в `src/main/first-run/actions.ts`): команда называет один аккаунт.

## 9. «Нет входа» — только со слов gh

Code: `harness/hooks/gh-token-env.mjs:108-109` · key lines: 108, 109

```js
    if (check.status !== 0 && NO_LOGIN.test(check.stderr)) return note(account, "no gh login under it", `looks at gh auth status and, when ${account} is not signed in there, runs gh auth login for it`)
    if (check.status !== 0) return note(account, `gh gave no token (${check.signal ? `ended by ${check.signal}` : `exit ${check.status}`}) and did not say that the login is missing`, "looks at gh auth status and puts right what it names")
```

- Что делает: фразу «no gh login under it» и совет войти даёт только ответ gh «no oauth token found». Другой сбой назван кодом выхода. Совет в обоих случаях начинается с `gh auth status`.
- Почему здесь: так же решает `accountAuth` в приложении; это просил Orchestrator.
- Без него: старый gh без `-u` или остановленный по сигналу выглядел как отказ во входе, и человека посылали входить заново.
- Требование: [Added by the orchestrator (2026-12-25)](../issues/450-land-docs-add-gate-without-name-and-settings-link.md#added-by-the-orchestrator-2026-12-25)
- Риски и пробелы test-ов: слова gh не повторяются, чтобы токен не попал в контекст. О keychain, который не отвечает, gh 2.97 говорит те же слова (это нашёл review), поэтому совет сначала велит посмотреть `gh auth status`.

## 10. Что сознательно не меняли

`harness/bin/wave-gate` не тронут: после `gh pr merge` он сам сверяет дерево main и при расхождении останавливается. `guard.mjs` правит другой ticket.

- Требование: [Что происходит и что делаем](../issues/450-land-docs-add-gate-without-name-and-settings-link.md#что-происходит-и-что-делаем)

## 11. Как проверено

- `bash harness/bin/tests/land-moved.test.sh`, `bash harness/hooks/tests/gate-scope.test.sh`, `bash harness/hooks/tests/gh-token-env.test.sh`: exit 0, по 9 раз. До исправления новые случаи красные: 20, 9 и 4; случаи второго круга на прежнем head-е: 10, 18 и 1.
- `node scripts/vitest-electron.mjs test/unit/first-run-windows.test.ts --repeats 9`: exit 0; до исправления 2 красных, во втором круге ещё 2.
- 34 mutant-а из 35 красные, во втором круге 25 из 25. Последний читает файл для hash-а второй раз; его закрывает сверка байтов из шага 2.

- Требование: [Готово, когда](../issues/450-land-docs-add-gate-without-name-and-settings-link.md#готово-когда)

## Проверить себя

### 1. Почему файл читается второй раз, если он уже прочитан до lock-а?
Ответ: lock можно ждать долго; первое чтение только отказывает заранее, а в очередь идут байты, прочитанные под lock-ом.
Строки: `harness/bin/land:2218`

### 2. Что станет с ticket-ом PR-а, который GitHub держит в merge queue?
Ответ: он останется открытым; PR ждёт как CI, и слияние запишет следующий проход или запуск.
Строки: `harness/bin/land:1243-1256`

### 3. Почему gate не выбирает пакет без имени через `--workspace <папка>`?
Ответ: `yarn workspace` принимает только имя, а рабочую папку понимают npm, pnpm и yarn одинаково.
Строки: `harness/hooks/gate.mjs:820-826`
