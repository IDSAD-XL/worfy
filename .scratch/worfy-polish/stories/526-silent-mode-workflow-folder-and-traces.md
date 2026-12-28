# Code story — worfy-polish 526: Silent mode: агент пишет в Workflow folder без вопросов, а проверка следов смотрит в тот репозиторий

Kind: pr · Epic: worfy-polish · Ticket: 526 · PR: - · Language: ru

## 1. Что было не так

В Silent mode Workflow folder по умолчанию лежит внутри Harness home, а Harness home закрыт целиком. Агент без человека не мог записать туда ни Ticket, ни spec. Проверка следов читала `cd` и `git -C` буквально: с `$HOME`, переменной или `pushd`
она смотрела в чужую папку и пропускала номер Ticket-а в commit.

- Требование: [Что делаем](../issues/526-silent-mode-workflow-folder-and-traces.md#что-делаем)

## 2. Какая папка открыта

Code: `harness/lib/protected-areas.cjs:205-217` · key lines: 212, 215

```js
function inWorkflowFolder(file, areas, { platform = process.platform, whole = false } = {}) {
    const key = keyOf(file, platform)
    if (key === null) return false
    const keys = areas.map((a) => ({ id: a.id, key: keyOf(a.path, platform) })).filter((a) => a.key !== null)
    return keys.some((home) => {
        if (home.id !== "harness-home" || !within(key, join(home.key, "projects"))) return false
        const [name, folder, ...rest] = key.slice(join(home.key, "projects").length + 1).split("/")
        if (!name || folder !== "workflow" || (whole && rest.length === 0)) return false
        // Windows drops a dot or a space at the end of a name and reads ":" as a stream: such a name may be another file.
        if (platform === "win32" && [name, ...rest].some((part) => /[. ]$|:/.test(part))) return false
        return keys.every((a) => within(home.key, a.key) || !(within(key, a.key) || within(a.key, key)))
    })
}
```

- Что делает: отвечает, лежит ли путь в `<Harness home>/projects/<name>/workflow`. Сама папка не считается, когда её удаляют или переносят.
- Почему здесь: ticket называет этот файл; области и открытые места guard берёт из него.
- Без него: запись Ticket-а в папку по умолчанию отклоняется.
- Требование: [Что делаем](../issues/526-silent-mode-workflow-folder-and-traces.md#что-делаем)
- Риски и пробелы test-ов: то же правило написано второй раз в `src/main/agent/auto-approve/roots.ts`; их сверяет `test/contract/guard-policy-parity.test.ts` на списке команд.

## 3. Каждое имя пути судится отдельно

Code: `harness/hooks/guard.mjs:2505-2518` · key lines: 2512, 2516

```js
        const inWorkflow = (p) => inWorkflowFolder(p, areas, { platform, whole: t.gone === true })
        // as named, by the links of the nearest folder that exists, and, with a "..", name by name as the system opens it
        const kernel = t.from && HAS_PARENT.test(t.from[1]) ? [kernelPath(...t.from)] : []
        // a pattern in it may go through a link: each name it matches; past a ".." or with too many, the folder stays closed
        const pattern = bash && /[*?[]/.test(t.abs) && inWorkflow(t.abs)
        const matches = pattern && !HAS_PARENT.test(t.from[1]) ? matchesOf(t.abs) : null
        // nor when the folder a relative path starts from cannot be told, or the command goes through too many
        const closed = (pattern && matches === null) || /[$`]/.test(t.abs) || t.cds?.lost === true || t.cds?.places.size > 50
        let opened = false
        for (const p of [t.abs, realTarget(t.abs).real, ...kernel, ...(matches ?? []).map((m) => realTarget(m).real)]) {
            const at = { platform, folder: t.folder === true }
            const free = !closed && inWorkflow(p)
            opened ||= free
            let area = free ? null : areaOf(p, areas, open, at)
```

- Что делает: берёт путь как написан, по ссылкам, с `..` и по каждому имени, которое подходит под `*`. Область снимается только с того имени, которое само лежит в Workflow folder.
- Почему здесь: ticket требует, чтобы ссылка и `..` наружу не открывали ничего.
- Без него: `workflow/up/profile.json`, где `up` ведёт в папку выше, открыл бы Profile.
- Требование: [Что делаем](../issues/526-silent-mode-workflow-folder-and-traces.md#что-делаем)
- Риски и пробелы test-ов: `cd` может не сработать, поэтому относительный путь должен остаться в папке из каждого места, где команда побывала. Ссылку, созданную той же командой, guard ловит на `ln`. Запись из script-а он не видит, как и раньше.

## 4. Если папку узнать нельзя

Code: `harness/hooks/guard.mjs:987-997` · key lines: 989, 995

```js
    const placesOf = ({ at, diff }) => {
        const near = nearestFolder(at.dir)
        if (at.sure && near === at.dir) return [{ dir: near, texts: true, diff }]
        if (own === null) own = workspaceCheckouts(base)
        const others = (own.length ? own : [base]).filter((dir) => fs.existsSync(dir))
        const inMade = made.some((m) => at.dir === m || at.dir.startsWith(m + path.sep))
        const places = [{ dir: near, texts: true, diff: inMade ? [] : diff }]
        if (others.length && !others.includes(near)) places.push({ dir: others[0], texts: true, diff: [] })
        if (!at.sure && diff.length) for (const dir of others) if (dir !== near && hasChanges(dir, diff)) places.push({ dir, texts: false, diff })
        return places
    }
```

- Что делает: известная папка проверяется одна. Неизвестная или ещё не созданная проверяется вместе с Project-ом самой Session: текст один раз на Project, изменения только в тех репозиториях, где они есть.
- Почему здесь: ticket: «папка, которую нельзя узнать, не означает „проверять нечего“».
- Без него: `cd "$X" && git commit` из Silent-проекта проходит без проверки.
- Требование: [Что делаем](../issues/526-silent-mode-workflow-folder-and-traces.md#что-делаем)
- Риски и пробелы test-ов: commit в новый посторонний репозиторий из Silent-проекта получит отказ, если в тексте есть след. Это строгий случай, он выбран намеренно; отказ советует назвать папку буквально.

## 5. Файл, который пишет та же команда

Code: `harness/hooks/guard.mjs:1251-1260` · key lines: 1254, 1257

```js
function mayWriteText(seen, { written, abs }) {
    let how = null
    for (const s of seen) {
        if (s.written.has(abs)) how = s.writes === "heredoc" || (s.writes === "append" && how !== "maybe") ? s.writes : "maybe"
        else if (s.writes === "script") {
            if (s.scripts.some((x) => x.includes(path.basename(abs)) && path.resolve(s.dir, expandPath(x)) !== abs)) how = "maybe"
        } else if (s.writes !== "none" && (s.paths.has(abs) || s.scripts.some((x) => x.includes(written)))) how = "maybe"
    }
    return how
}
```

- Что делает: идёт по командам до commit-а и помнит последнюю, которая могла записать файл с текстом.
- Почему здесь: guard читает файл до запуска команды; ticket просит отказ, как у `gh api`.
- Без него: `echo 'Ticket 05' > b.md && git commit -F b.md` проходит.
- Требование: [Что делаем](../issues/526-silent-mode-workflow-folder-and-traces.md#что-делаем)
- Риски и пробелы test-ов: имя файла, которое script собирает сам, не видно. Программа вне списка читающих считается пишущей, и отказ может быть лишним.

## 6. Главная ветка

Code: `harness/lib/tickets-place.cjs:44-74` · key lines: 51, 73

```js
function baseBranch(profile, git) {
    const written = typeof profile?.worktree?.base === "string" ? profile.worktree.base.trim() : ""
    if (written === "" || /(?:^|\/)HEAD$/.test(written)) {
        const head = git(["symbolic-ref", "--short", "refs/remotes/origin/HEAD"])
        const branch = head.startsWith("origin/") ? head.slice("origin/".length) : ""
        return branch ? { base: head, remote: "origin", branch, names: [branch] } : { base: written || head, remote: null, branch: null, names: [] }
    }
    const own = written.replace(/^refs\/(?:heads|remotes\/origin)\//, "").replace(/^origin\//, "")
    if (own === "" || own.startsWith("/") || own.endsWith("/")) return { base: written, remote: null, branch: null, names: [] }
    const places = [{ remote: "origin", branch: own }]
    const names = []
    if (own.includes("/")) {
        const full = written.replace(/^refs\/remotes\//, "")
        const remotes = git(["remote"])
        // git told no remote: the first part may be one all the same, so the rest is a name of the branch too
        if (remotes === "" && !/^(?:origin|refs)\//.test(full)) names.push(full.slice(full.indexOf("/") + 1))
        const [remote] = remotes
            .split(/\r?\n/)
            .filter((r) => r !== "" && full.startsWith(`${r}/`) && full.length > r.length + 1)
            .sort((a, b) => b.length - a.length)
        if (remote !== undefined && remote !== "origin") {
            const other = { remote, branch: full.slice(remote.length + 1) }
            // Written in full, `refs/remotes/up/dev`, it is that remote's and no branch of origin.
            if (full === written) places.push(other)
            else places[0] = other
        }
    }
    const has = (place) => git(["rev-parse", "-q", "--verify", `refs/remotes/${place.remote}/${place.branch}^{commit}`]) !== ""
    const place = places.length === 1 || has(places[0]) ? places[0] : places[1]
    return { base: written, ...place, names: [...places.map((each) => each.branch), ...names] }
}
```

- Что делает: сводит все формы `worktree.base` к ветке и remote. `names` — все имена, под которыми она может быть.
- Почему здесь: ticket просит одну функцию по правилу `mainRefs`; guard и `land` зовут её обе.
- Без него: при `feature/main` guard закрывал `main`, а push в `feature/main` проходил.
- Требование: [Добавлено из области «seams»](../issues/526-silent-mode-workflow-folder-and-traces.md#добавлено-из-области-seams)
- Риски и пробелы test-ов: `preflight` и `qmd-sync-main` читают это поле по-своему, их ticket не называет.

## 7. Origin с именем из ssh config

Code: `harness/lib/github-remote.cjs:36-45` · key lines: 43

```js
function githubRepository(url) {
    const written = String(url ?? "").trim()
    const https = HTTPS.exec(written)
    const ssh = https || DRIVE.test(written) ? null : (SSH_URL.exec(written) ?? SCP.exec(written))
    const place = https ? https[1] : ssh?.[2]
    const repository = place === undefined ? null : /^\/?([^/\s]+)\/([^/\s]+?)(?:\.git)?\/?$/.exec(place)
    if (!repository) return null
    if (ssh && !onGithub(ssh[1]) && (ssh[1].startsWith("-") || !onGithub(sshHost(ssh[1])))) return null
    return { owner: repository[1], name: repository[2] }
}
```

- Что делает: узнаёт репозиторий GitHub по адресу remote. Имя, которое не github.com, проверяет через `ssh -G`.
- Почему здесь: ticket называет `ticket mark` и `review-history`; раньше у каждого было своё регулярное выражение.
- Без него: у человека со вторым аккаунтом GitHub отметка review не ставится.
- Требование: [Добавлено из области «seams»](../issues/526-silent-mode-workflow-folder-and-traces.md#добавлено-из-области-seams)
- Риски и пробелы test-ов: в test-ах вместо ssh отвечает stand-in; настоящий ssh config не читался.

## 8. Что сознательно не меняли

- `land` делает commit с документами вместе с hooks репозитория. Husky 8 на нём падает, но обходить ли чужие hooks, решает владелец.
- Run Autopilot не называет политике `worktree.base`: push туда и так доходит до человека.

## 9. Как проверено

- Test-ы guard, `ticket mark`, `review-history`, `silent-check`, `wave-gate`, `land --check`, `project-connect` и `profile-set`: exit 0. На guard до ticket-а красные 27, 68 и 18 случаев в трёх его файлах, новые test-ы второго круга на первой версии PR: 13, 43 и 2.
- Своих мутаций 47: каждая убирает одно правило в guard, в общих модулях или в политике; test-ы краснеют на каждой. Три сначала прошли, для них дописаны test-ы.
- Пробы из отчёта о поиске ошибок повторены на новом коде. 76 обычных команд сравнены с guard до ticket-а в Full- и Silent-проекте: новые отказы только у двух, где файл текста пишет та же команда.
- Не запускались настоящий Claude Code, Windows, Linux и bash 5.2.

## Проверить себя

### 1. Почему ссылка внутри Workflow folder не открывает Profile, хотя путь начинается с открытой папки?
Ответ: область снимается отдельно с каждого имени пути. Имя по ссылке ведёт в Profile, и для него область остаётся.
Строки: `harness/hooks/guard.mjs:2505-2518`

### 2. Что проверит guard для `cd "$X" && git commit`, если `X` он не знает?
Ответ: ближайшую известную папку и Project самой Session. В Silent-проекте след будет найден.
Строки: `harness/hooks/guard.mjs:987-997`

### 3. Почему `names` возвращает два имени для `up/dev`?
Ответ: это может быть ветка `up/dev` в `origin` или `dev` в remote `up`. Guard закрывает обе, чтобы не пропустить главную.
Строки: `harness/lib/tickets-place.cjs:44-74`
