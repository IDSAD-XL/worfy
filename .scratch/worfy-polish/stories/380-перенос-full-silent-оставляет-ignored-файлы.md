# Code story — worfy-polish 380: Перенос между Full mode и Silent mode не бросает файлы, которые git игнорирует

Kind: pr · Epic: worfy-polish · Ticket: 380 · PR: - · Language: ru

## 1. Что было не так

Перенос берёт только файлы из `git ls-files`. Если `.scratch/` стоял в `.gitignore`, форма говорила «Moved to Silent mode», а Tickets оставались в
репозитории, где worfy их больше не читает. В обратную сторону игнорируемый `.scratch/.DS_Store` считался занятым местом и не давал вернуться.

- Требование: [Что происходит](../issues/380-перенос-full-silent-оставляет-ignored-файлы.md#что-происходит)

## 2. Отказ до первой записи, с именами файлов

Code: `harness/lib/workflow-move.cjs:372-394` · key lines: 375, 379, 390

```js
    let unseen = []
    for (const pair of pairs) {
        const ignoredHere = listFiles(source, pair.rel, ["--others", "--ignored", "--exclude-standard"]).filter((f) => !isSystemFile(f))
        unseen = unseen.concat(ignoredHere)
        const files = listFiles(source, pair.rel)
        if (files.length === 0) {
            // Files on the disk that git knows under another name (docs/ADR for docs/adr), or behind a link it ignores.
            if (ignoredHere.length === 0 && isTaken(path.join(source, ...pair.rel.split("/"))))
                problems.push(`git lists no file under ${pair.rel} in ${sourceSide}, though files are there: the move would leave them behind. Its name in git differs in case, or a link leads there: make the path in git and in the Profile the same`)
            continue
        }
        const there = (file) => path.join(target, ...file.split("/"))
        // A system file takes no place, but the move does not write over one either: the rollback would delete it.
        const taken = isTaken(there(pair.to)) ? pair.to : files.map((f) => pair.to + f.slice(pair.rel.length)).find((f) => fs.existsSync(there(f)))
        if (taken !== undefined) problems.push(`${taken} is already in ${targetSide}: nothing is moved over it`)
        moves.push({ ...pair, files })
    }
    // A repository inside this one is listed as a folder, with "/" at the end: git adds none of its files.
    const [nested, loose] = [unseen.filter((f) => f.endsWith("/")), unseen.filter((f) => !f.endsWith("/"))]
    if (loose.length > 0)
        problems.push(`git ignores workflow files in ${sourceSide}, and the move would leave them behind (${shown(loose)}): add them to git (git add -f) and commit, or take them out of there`)
    if (nested.length > 0)
        problems.push(`git ignores repositories of their own among the workflow files in ${sourceSide}, and the move would leave them behind (${shown(nested)}): take these folders out of there`)
```

- Что делает: по каждому пути workflow спрашивает у git игнорируемые файлы на стороне, откуда уезжают, и складывает их в причину отказа; репозиторий внутри назван отдельно, `git add -f` его не добавит. Если git не числит под путём ничего, а файлы на диске есть, отказ называет путь. Там же проверка места на другой стороне.
- Почему здесь: ticket называет `planMove`; план ничего не пишет, поэтому отказ приходит до marker-а, копий и commit-ов.
- Без него: Ticket уезжает, а его снимки остаются, и форма об этом молчит.
- Требование: [Что делаем](../issues/380-перенос-full-silent-оставляет-ignored-файлы.md#что-делаем)
- Риски и пробелы test-ов: игнорируемый `node_modules` внутри `.scratch/` тоже останавливает перенос. Если под `docs/adr` в git часть файлов, а часть под `docs/ADR`, про вторые перенос молчит. Файл, который появился после плана, он не увидит, как и раньше.

## 3. Когда место свободно

Code: `harness/lib/workflow-move.cjs:179-188` · key lines: 183, 184

```js
/** Whether `p` is a file or a link, or a folder with anything but system files below it (or one that cannot be read). */
function isTaken(p) {
    if (!fs.existsSync(p) && !isLink(p)) return false
    try {
        if (!fs.lstatSync(p).isDirectory()) return true
        return fs.readdirSync(p, { withFileTypes: true }).some((e) => (e.isDirectory() ? isTaken(path.join(p, e.name)) : !isSystemFile(e.name)))
    } catch {
        return true
    }
}
```

- Что делает: место занято файлом, ссылкой или папкой, в которой на любой глубине есть что-то кроме `.DS_Store`, `Thumbs.db` и `desktop.ini`. Папка, которую нельзя прочитать, занята.
- Почему здесь: ticket решает, что папка, где кроме них ничего нет, свободна. Тем же правилом план узнаёт новую Workflow folder.
- Без него: один `.DS_Store` от Finder не даёт вернуться в Full mode.
- Требование: [Что делаем](../issues/380-перенос-full-silent-оставляет-ignored-файлы.md#что-делаем)
- Риски и пробелы test-ов: пустая папка тоже свободна, и откат её удаляет. Папка без прав на чтение test-ом не проверена.

## 4. Чужой .DS_Store не попадает в commit переноса

Code: `harness/lib/workflow-move.cjs:493-499` · key lines: 495, 497

```js
            // The system files that stood there already are not the move's and stay out of its commit; one that was
            // tracked where it came from is, and is added by its own name.
            const notSystem = SYSTEM_FILES.map((name) => `:(exclude,icase,glob)**/${name}`)
            must(git(plan.target, ["add", "-f", "--", ...targetRels, ...notSystem]), "git add of the moved files")
            const system = state.copied.filter(isSystemFile)
            if (system.length > 0)
                must(gitIn(plan.target, ["--literal-pathspecs", "add", "-f", "--pathspec-from-file=-", "--pathspec-file-nul"], system.join("\0")), "git add of the moved files")
```

- Что делает: добавляет папки переноса целиком, кроме служебных файлов; те, что были в git и приехали с переносом, добавляет по именам.
- Почему здесь: `git add -f` берёт и игнорируемое. Пока папка на другой стороне всегда была новой, лишнего в ней не было.
- Без него: `.DS_Store` оказывается в commit-е, и откат после обрыва отказывает: «changes files the move did not».
- Требование: [Что делаем](../issues/380-перенос-full-silent-оставляет-ignored-файлы.md#что-делаем)
- Риски и пробелы test-ов: поведение exclude pathspec проверено на git 2.50.1; другие версии проверит CI.

## 5. Откат после обрыва: .DS_Store не правка, а новый файл на месте уехавшего — правка

Code: `harness/lib/workflow-move.cjs:774-780` · key lines: 774, 778

```js
        const entries = changesOf(plan.source)
        const changed = entries.filter((e) => !(from.at === "before" && (e.xy === "D " || e.xy === " D") && listed.has(e.file))).map((e) => e.file)
        // What stands at the place of a file the move removed, a system file too: the rollback would write over it, and
        // git status does not name it when git ignores the path.
        const removed = from.at === "committed" ? files : entries.filter((e) => e.xy === "D " && listed.has(e.file)).map((e) => e.file)
        const foreign = [...new Set([...changed, ...removed.map((f) => atPlaceOf(plan.source, f)).filter((f) => f !== null)])]
        if (foreign.length > 0) problems.push(`${plan.source} has changes since ${named} (${shown(foreign)}): commit, move or remove them by hand, then move again`)
```

- Что делает: `changesOf` — это `git status` без новых служебных файлов. Потом для каждого файла, который перенос убрал, смотрит на диск: что-то стоит на его месте — отказ с именем, служебный файл тоже.
- Почему здесь: ticket требует, чтобы откат и marker работали, если в папке лежал такой файл. Диск спрашивается потому, что об игнорируемом пути `git status` молчит.
- Без него: Finder открыл папку после обрыва, и следующий перенос отказывает до ручной уборки. Без проверки диска откат терял заново написанный Ticket в игнорируемом `.scratch/`.
- Требование: [Что делаем](../issues/380-перенос-full-silent-оставляет-ignored-файлы.md#что-делаем)
- Риски и пробелы test-ов: обрыв между `git rm` и commit-ом в test-е собран руками. Файл, записанный между этой проверкой и откатом, не виден.

## 6. Что сознательно не меняли

Игнорируемые файлы перенос не берёт сам: решение Ticket-а — отказ, а не догадка, нужны ли они человеку. Служебный файл, который есть в git, не пишется
поверх такого же на другой стороне: откат удалил бы чужой файл. Формат marker-а и порядок отката прежние.

## 7. Как проверено

- `node scripts/vitest-electron.mjs test/contract/profile-move.test.ts --repeats 9` — exit 0; без исправления 10 из первых 21 test-а красные.
- `bash harness/bin/tests/profile-set-move.test.sh`, `bash harness/bin/tests/profile-set-move-recover.test.sh` — exit 0.
- `pnpm lint`, `pnpm typecheck` — exit 0. 20 mutant-ов в первой версии и 20 после review, все красные. gate fast не запускался: полный run делает CI.

## Проверить себя

### 1. Почему перенос отказывает, а не берёт игнорируемые файлы сам?
Ответ: он двигает только то, что есть в git, а нужны ли остальные, решает человек: `git add -f` или убрать. Молча оставить их нельзя, там их никто не прочитает.
Строки: `harness/lib/workflow-move.cjs:372-394`

### 2. Когда `.DS_Store` всё-таки останавливает перенос?
Ответ: когда он в git и едет, а на новом месте уже лежит такой же. Запись поверх потеряла бы тот файл, а откат его удалил бы.
Строки: `harness/lib/workflow-move.cjs:372-394`

### 3. После обрыва человек заново написал Ticket в игнорируемом `.scratch/`. Почему `git status` мало?
Ответ: об игнорируемом файле status молчит, и откат записал бы старый текст поверх нового. Поэтому место каждого убранного файла проверяется на диске.
Строки: `harness/lib/workflow-move.cjs:774-780`

### 4. Почему одного правила «место свободно» мало, и меняется ещё `git add`?
Ответ: в свободной папке теперь может лежать `.DS_Store`, а `git add -f` взял бы и его; commit с лишним файлом откат не признал бы своим.
Строки: `harness/lib/workflow-move.cjs:493-499`
