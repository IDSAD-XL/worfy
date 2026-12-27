# Code story — worfy-polish 505: Перенос Workflow folder: выход из worfy посреди git, открытая Product Session, Session в чужом worktree

Kind: pr · Epic: worfy-polish · Ticket: 505 · PR: - · Language: ru

## 1. Что было не так

Выход из worfy посреди переноса убивал git, а `profile-set` продолжал и откатывал по своим флагам. Флаг ставился только после удачного git, поэтому откат считал,
что удалять было нечего, стирал marker и говорил «rolled back», хотя половины файлов уже не было. Удаление шло по папкам, а копирование по списку: Ticket, который
кто-то закоммитил, пока отвечает `gh`, удалялся без копии. Ещё перенос не держал «Restart when idle», не замечал открытую Product Session и Session в git worktree вне корня.

- Требование: [Что происходит и что делаем](../issues/505-move-of-the-workflow-folder-cut-off-or-under-an-open-session.md#что-происходит-и-что-делаем)

## 2. Список файлов привязан к commit-у

Code: `harness/lib/workflow-move.cjs:612-614` · key lines: 613, 614

```js
        // The plan took its time (gh is asked over the network): a commit since may hold a file its list does not have.
        if (headOf(plan.source) !== plan.fromHead) throw new Error(`${plan.source} got a commit while the move was being checked: move again`)
        state.marker = writeMarker(plan, files)
```

- Что делает: `planMove` запоминает commit до того, как читает список файлов. Если ветка ушла дальше, перенос кончается до первой записи.
- Почему здесь: проверка открытых PR-ов идёт по сети и длится секунды: за это время agent или pull приносят новые Tickets.
- Без него: новый Ticket не попадает в список, а папка удаляется вместе с ним, и ответ говорит об успехе.
- Требование: [Что происходит и что делаем](../issues/505-move-of-the-workflow-folder-cut-off-or-under-an-open-session.md#что-происходит-и-что-делаем)
- Риски и пробелы test-ов: commit приходит, пока отвечает подставной `gh`, в обе стороны. В окно в доли секунды между проверкой и записью marker-а commit ещё может попасть; его ловит проверка перед `git rm`.

## 3. git получает файлы по именам

Code: `harness/lib/workflow-move.cjs:653-665` · key lines: 654, 658, 660, 665

```js
            // A file that came to these folders since would stay where nothing reads it.
            const came = changesOf(plan.source).filter((e) => plan.moves.some((m) => e.file === m.rel || e.file.startsWith(`${m.rel}/`)))
            if (came.length > 0) throw new Error(`${plan.source} got changes while its files were being moved (${shown(came.map((e) => e.file))})`)
            // On the disk before the first file goes: until then the files missing here are not the move's doing.
            const removing = { ...state.marker, removing: true }
            saveMarker(removing, plan.profileDir)
            state.marker = removing
            byName(plan.source, ["rm", "-q"], files, "git rm of the moved files")
            // git rm takes the files it can and exits 0: one it could not delete would stay behind, untracked.
            const stayed = files.filter((f) => atPlaceOf(plan.source, f) === f)
            if (stayed.length > 0) throw new Error(`git could not delete the moved files in ${plan.source} (${shown(stayed)}): the folder may not be written, or another program holds them`)
            still()
            byName(plan.source, [...commitArgs(plan.source), "commit", "-q", "--no-verify", "--only", "-m", text.from], files, `git commit in ${plan.source}`)
```

- Что делает: удаляет и коммитит только файлы списка. Новый файл в папках Workflow, правка или commit за время копирования отменяют перенос; ветка проверяется до `git rm` и после. Перед первым удалением marker на диске получает отметку `removing`.
- Почему здесь: ticket: ни один путь не стирает файл, который добавил кто-то другой. `git add` и commit на принимающей стороне идут по тому же списку.
- Без него: чужой файл удаляется или попадает в commit переноса. Без отметки откат после обрыва ещё на копировании возвращал бы Tickets, которые человек с тех пор переименовал или удалил.
- Требование: [Что происходит и что делаем](../issues/505-move-of-the-workflow-folder-cut-off-or-under-an-open-session.md#что-происходит-и-что-делаем)
- Риски и пробелы test-ов: проверены новый файл закоммиченный, добавленный в index и просто записанный, и commit прямо перед `git rm`. Commit после второй проверки уже ничего не теряет: файлы переноса удалены, а их копии сняты с того же commit-а.

## 4. Оборванная команда — не откат

Code: `harness/lib/workflow-move.cjs:691-708` · key lines: 695, 698, 704

```js
function undoMove(state, cut = false) {
    if (state.marker === null) return { problems: [], notes: [], interrupted: false, said: "nothing was moved" }
    const file = markerPath(state.profileDir)
    const left = (why) => ({ problems: [], notes: [], interrupted: true, said: `${why}the move was interrupted: its marker ${file} stays, and the next move first puts both sides back` })
    if (cut) return left("")
    let back
    try {
        back = putBack(state.marker, state.profileDir, { copied: state.copied, alive: state.alive })
    } catch (e) {
        if (e.interrupted) return left(`${e.message}; `)
        back = { problems: [e.message], notes: [] }
    }
    const { problems, notes, kept, differ } = back
    if (problems.length === 0) {
        const other = differ.length > 0 ? [`not as committed there: ${shown(differ)} — edited since, or cut off while git wrote it; git -C ${quoted(state.marker.source)} diff shows it`] : []
        return { problems, notes, interrupted: false, differ: other, said: ["the move was rolled back", ...other, ...(kept ? [kept] : []), ...notes].join("; ") }
    }
    return { problems, notes: [], interrupted: false, said: `the move could not be put back: ${problems.join("; ")}; its marker ${file} stays` }
```

- Что делает: если git умер от сигнала, ничего не трогает: marker остаётся, ответ говорит «interrupted». Иначе зовёт `putBack` и говорит «rolled back», только если проблем не осталось.
- Почему здесь: ticket называет этот файл и просит не откатывать оборванную команду в этом же процессе. Одна функция служит и свежей неудаче, и следующему переносу.
- Без него: откат по догадке стирает marker, и следующий перенос не знает, что чинить.
- Требование: [Что происходит и что делаем](../issues/505-move-of-the-workflow-folder-cut-off-or-under-an-open-session.md#что-происходит-и-что-делаем)
- Риски и пробелы test-ов: сигнал идёт настоящей группе процессов, git в test-ах — подставной script, который делает часть работы. На Windows групп процессов нет, эти test-ы там пропускаются.

## 5. Что пропало, решают git и диск

Code: `harness/lib/workflow-move.cjs:986-990` · key lines: 986, 988, 990

```js
    const lost = [...new Set([...unindexed, ...changesOf(source).filter((e) => listed.has(e.file) && e.xy.includes("D")).map((e) => e.file)])]
    // A file that stands at its place, written again or edited since, stays as it is: only its index entry comes back.
    const missing = lost.filter((f) => atPlaceOf(source, f) === null)
    const stands = (f) => atPlaceOf(source, f) === f && isFileOrLink(inSource(f))
    const inTheWay = lost.filter((f) => atPlaceOf(source, f) !== null && !stands(f)).map((f) => atPlaceOf(source, f))
```

- Что делает: собирает файлы переноса, которых нет в index или на диске. Место пустое — файл надо вернуть; стоит файл — вернётся только запись index, а его содержимое останется; стоит что-то другое — отказ с советом.
- Почему здесь: ticket просит решать по git и диску, а не по флагам. `git rm` может удалить часть и с обычным exit code 1.
- Без него: либо файлы не возвращаются, либо затирается правка человека.
- Когда не работает: marker говорит, что `git rm` не начинался. Тогда сторону, откуда уходили, откат не трогает совсем.
- Требование: [Что происходит и что делаем](../issues/505-move-of-the-workflow-folder-cut-off-or-under-an-open-session.md#что-происходит-и-что-делаем)
- Риски и пробелы test-ов: файл, который git успел записать не до конца, от правки человека не отличить: ответ называет его.

## 6. Commit человека не снимается

Code: `harness/lib/workflow-move.cjs:832-837` · key lines: 835, 837

```js
    const own = (known && branch === ref) || inPast()
    if (head !== null) {
        const [parents, subject] = must(git(root, [...quiet, "log", "-1", "--format=%P%n%s", head]), `git log in ${root}`).split("\n")
        if (subject === message && !parents.includes(" ") && isMoves(changedIn(root, head))) return { head, ours: true, top: parents === "" ? null : parents, own }
    }
    return { head, ours: false, top: head, own }
```

- Что делает: commit переноса снимается, только пока он последний и держит ровно файлы переноса с их содержимым. Всё, что лежит выше или изменено через amend, остаётся.
- Почему здесь: после обрыва человек продолжает работать, и его commit оказывается выше commit-а переноса или уносит удаление Tickets, которое git успел добавить в index.
- Без него: прежний ответ «put it back by hand, then delete the marker» не говорил, что делать, и следующий перенос отказывал всегда.
- Требование: [Что происходит и что делаем](../issues/505-move-of-the-workflow-folder-cut-off-or-under-an-open-session.md#что-происходит-и-что-делаем)
- Риски и пробелы test-ов: после такого отката файлы лежат незакоммиченными, ответ даёт точный `git commit` и повторяет его, пока он не сделан. Test-ы выполняют команду из ответа и переносят снова, в обе стороны.

## 7. Сторона, откуда уходили, цела раньше, чем удаляется копия

Code: `harness/lib/workflow-move.cjs:1054-1057` · key lines: 1054, 1056, 1057

```js
    if (missing.length > 0) must(gitIn(source, ["checkout-index", "-u", "-z", "--stdin"], missing.join("\0")), `restoring the files in ${source}: git checkout-index`)
    const back = new Set(indexedUnder(source, marker.rels))
    const absent = lost.filter((f) => !back.has(f) || atPlaceOf(source, f) !== f)
    if (absent.length > 0 || (begun && headOf(source) !== from.top)) return { problems: [`the files are not all back in ${source} (${shown(absent)}): what the move wrote in ${target} stays`], notes }
```

- Что делает: `git checkout-index` без `-f` пишет только туда, где файла нет. Потом каждый пропавший файл ищется в index и на диске; не хватает хоть одного — копии на другой стороне остаются.
- Почему здесь: ticket: ни один путь не перезаписывает файл, который изменил или добавил кто-то другой.
- Без него: git ответил «готово», файла нет, а копия, последняя целая, удалена.
- Требование: [Что происходит и что делаем](../issues/505-move-of-the-workflow-folder-cut-off-or-under-an-open-session.md#что-происходит-и-что-делаем)
- Риски и пробелы test-ов: проверены файл, появившийся между проверкой и записью, и git, который соврал, что записал.

## 8. Копия удаляется, только пока цел её оригинал

Code: `harness/lib/workflow-move.cjs:1081-1082` · key lines: 1081, 1082

```js
            if (!isUntouched(copy)) throw new Error("it is not what the move wrote, and stays")
            fs.rmSync(inTarget(copy), { force: true })
```

- Что делает: перед каждым удалением сравнивает копию с файлом, с которого она снята: по байтам, а при разнице — с тем, что записано в git.
- Почему здесь: это единственное место отката, где файл удаляется с диска.
- Без него: правка копии, сделанная во время отката, пропадает.
- Требование: [Что происходит и что делаем](../issues/505-move-of-the-workflow-folder-cut-off-or-under-an-open-session.md#что-происходит-и-что-делаем)
- Риски и пробелы test-ов: между сравнением и удалением остаётся доля миллисекунды; закрыть её файловая система не даёт.

## 9. Кто останавливает перенос в worfy

Code: `src/main/ipc/profile-edit.ts:471-475` · key lines: 474, 475

```ts
      const ofThis = (session: MoveSession): boolean => {
        const inFolders = folders.some((one) => within(session.cwd, one))
        // A Product Session writes for the Project it is of: one of a Project inside this one is not this one's.
        if (session.product === true) return projectOfFolder(listed, session.cwd) === undefined ? inFolders : ofProject(session.cwd)
        return inFolders || ofProject(session.cwd)
```

- Что делает: к Sessions внутри папок добавляет те, для которых `projectOfFolder` даёт этот Project. Product Session вложенного Project-а сюда не относится. Любая открытая Product Session этого Project-а отказывает переносу.
- Почему здесь: ticket называет этот файл. Папку Product Session получает при старте, на ходу её не сменить. Проверка идёт дважды: сразу и прямо перед запуском script-а.
- Без него: Product Session пишет темы в репозиторий, который в Silent mode должен оставаться чистым; занятая Session в другом worktree пишет в файлы во время переноса.
- Требование: [Что происходит и что делаем](../issues/505-move-of-the-workflow-folder-cut-off-or-under-an-open-session.md#что-происходит-и-что-делаем)
- Риски и пробелы test-ов: Product Session, открытая уже во время переноса, не останавливается: ответ просит открыть её заново.

## 10. Перенос — работа для «Restart when idle»

Code: `src/main/update/idle.ts:76-77` · key lines: 76

```ts
  if (scheduledRunsInFlight() > 0 || movesInFlight() > 0) return false
  return autopilot().every(inQuietWait)
```

- Что делает: пока идёт хоть один перенос, worfy не считается свободным. Тексты ожидания и отказа Roll back называют перенос.
- Почему здесь: ticket называет этот файл. Счётчик лежит в отдельном модуле, чтобы правило не загружало обработчики формы.
- Без него: «Restart when idle» закрывает worfy посреди переноса.
- Требование: [Что происходит и что делаем](../issues/505-move-of-the-workflow-folder-cut-off-or-under-an-open-session.md#что-происходит-и-что-делаем)
- Риски и пробелы test-ов: обычный Quit и «Restart now» переноса не ждут: marker остаётся, следующий перенос чинит.

## 11. Команда из ответа не трогает чужого

Code: `harness/lib/workflow-move.cjs:883-888` · key lines: 884, 885, 887

```js
function commandFor(root, args, files, list) {
    const command = ["git", "-C", quoted(root), "--literal-pathspecs", ...args.map(quoted)].join(" ")
    if (files.length <= 20) return `${command} -- ${files.map(quoted).join(" ")}`
    fs.writeFileSync(list, files.join("\0"))
    return `${command} --pathspec-from-file=${quoted(list)} --pathspec-file-nul`
}
```

- Что делает: собирает команду, которую человек скопирует: `git checkout`, `git add` или `git commit --only`. Файлы названы по именам, шаблоны выключены; больше 20 имён уходят в список рядом с marker-ом.
- Почему здесь: команду выполняют буквально. В `git checkout` попадают только файлы, которых на диске нет.
- Без него: `git checkout` по папкам стирал Ticket, написанный заново, а `git commit` забирал всё, что человек держал в index.
- Требование: [Что происходит и что делаем](../issues/505-move-of-the-workflow-folder-cut-off-or-under-an-open-session.md#что-происходит-и-что-делаем)
- Риски и пробелы test-ов: test-ы выполняют команду и смотрят на файлы, коротким и длинным списком, в обе стороны. Файл, который человек создаст между ответом и запуском `git checkout`, команда перезапишет.

## 12. Что сознательно не меняли

- Quit переноса не ждёт. Ожидание живёт в `src/main/quit-grace.ts`, рассчитано на вызовы Sessions и ограничено 60 секундами, а перенос может идти до 30 минут.
- `index.lock`, оставленный git после SIGKILL, worfy не удаляет: он может быть чужим. Ответ называет файл.
- Обычная idle Session без фоновой работы по-прежнему не останавливает перенос.

## 13. Как проверено

- `node scripts/vitest-electron.mjs test/contract/profile-move-cut.test.ts`: exit 0, 118 test-ов; на прежнем коде 24 из первых 26 красные.
- `bash harness/bin/tests/profile-set.test.sh`, `profile-set-move.test.sh`, `profile-set-move-recover.test.sh`: exit 0.
- Test-ы формы, IPC и restart-а, `pnpm typecheck`, eslint изменённых файлов: exit 0.

## Проверить себя

### 1. Почему флаг «файлы удалены» нельзя просто поставить до `git rm`?
Ответ: тогда откат возвращал бы файлы и там, где git ничего не удалил, и затёр бы правку человека. Поэтому возвращается только то, чего нет, и только на пустое место.
Строки: `harness/lib/workflow-move.cjs:987-988`

### 2. Почему сначала восстанавливается сторона, откуда файлы уходили, а копии удаляются потом?
Ответ: до этого копия может быть единственным целым экземпляром. Если восстановление не удалось, она остаётся.
Строки: `harness/lib/workflow-move.cjs:1056-1057`

### 3. Зачем ветка проверяется ещё раз после `git rm`?
Ответ: commit между проверкой и `git rm` мог принести новую версию Ticket-а, и git удалил бы её как обычный файл. Тогда перенос отменяется, а файл возвращается в версии этого commit-а.
Строки: `harness/lib/workflow-move.cjs:664-665`

### 4. Почему перенос отказывает даже при idle Product Session, хотя обычная idle Session ему не мешает?
Ответ: Product Session пишет только в папку, которую получила при старте, и после переноса писала бы на старое место.
Строки: `src/main/ipc/profile-edit.ts:480-481`
