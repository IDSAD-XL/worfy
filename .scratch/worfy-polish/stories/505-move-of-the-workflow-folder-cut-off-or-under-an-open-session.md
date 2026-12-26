# Code story — worfy-polish 505: Перенос Workflow folder: выход из worfy посреди git, открытая Product Session, Session в чужом worktree

Kind: pr · Epic: worfy-polish · Ticket: 505 · PR: - · Language: ru

## 1. Что было не так

Выход из worfy посреди переноса убивал git, а `profile-set` продолжал и откатывал по своим флагам. Флаг ставился только после удачного git, поэтому откат считал,
что удалять было нечего, стирал marker и говорил «rolled back», хотя половины файлов уже не было. Ещё перенос не держал «Restart when idle», не замечал открытую
Product Session и Session в git worktree вне корня.

- Требование: [Что происходит и что делаем](../issues/505-move-of-the-workflow-folder-cut-off-or-under-an-open-session.md#что-происходит-и-что-делаем)

## 2. Оборванная команда — не откат

Code: `harness/lib/workflow-move.cjs:654-667` · key lines: 658, 661, 666

```js
function undoMove(state, cut = false) {
    if (state.marker === null) return { problems: [], interrupted: false, said: "nothing was moved" }
    const file = markerPath(state.profileDir)
    const left = (why) => ({ problems: [], interrupted: true, said: `${why}the move was interrupted: its marker ${file} stays, and the next move first puts both sides back` })
    if (cut) return left("")
    let problems
    try {
        problems = putBack(state.marker, state.profileDir, { copied: state.copied, strict: state.strict, alive: state.alive })
    } catch (e) {
        if (e.interrupted) return left(`${e.message}; `)
        problems = [e.message]
    }
    if (problems.length === 0) return { problems, interrupted: false, said: "the move was rolled back" }
    return { problems, interrupted: false, said: `the move could not be put back: ${problems.join("; ")}; its marker ${file} stays` }
```

- Что делает: если git умер от сигнала, ничего не трогает: marker остаётся, ответ говорит «interrupted». Иначе зовёт `putBack` и говорит «rolled back», только если проблем не осталось.
- Почему здесь: ticket называет этот файл и просит не откатывать оборванную команду в этом же процессе. Одна функция служит и свежей неудаче, и следующему переносу.
- Без него: откат по догадке стирает marker, и следующий перенос не знает, что чинить.
- Требование: [Что происходит и что делаем](../issues/505-move-of-the-workflow-folder-cut-off-or-under-an-open-session.md#что-происходит-и-что-делаем)
- Риски и пробелы test-ов: сигнал идёт настоящей группе процессов, git в test-ах — подставной script, который делает часть работы. На Windows групп процессов нет, эти test-ы там пропускаются.

## 3. Что пропало, решают git и диск

Code: `harness/lib/workflow-move.cjs:853-864` · key lines: 853, 860, 861, 864

```js
    const lost = new Set([...unindexed, ...sourceChanges.filter((e) => listed.has(e.file) && e.xy.includes("D")).map((e) => e.file)])
    // What stands at the place of a lost file, a system file too (git status does not name it when git ignores the
    // path): the file itself, not deleted or written again already, or somebody else's.
    const missing = []
    const foreign = strict ? sourceChanges.filter((e) => !(listed.has(e.file) && (e.xy === "??" || (from.at === "before" && (e.xy === "D " || e.xy === " D"))))).map((e) => e.file) : []
    for (const file of lost) {
        const there = atPlaceOf(source, file)
        if (there === null) missing.push(file)
        else if (there !== file || !(sameEntry(inTarget(targetName(moves, file)), inSource(file)) || isOriginal(file, inSource(file)))) foreign.push(there)
    }
    // Nothing of the move is gone from here: a commit or an edit of somebody else since is none of its business.
    const leaveSource = !strict && lost.size === 0
```

- Что делает: собирает файлы переноса, которых нет в index или на диске. Место пустое — файл надо вернуть; стоит тот же файл — хватит index; стоит чужое — это проблема, и ни одна сторона не трогается.
- Почему здесь: ticket просит решать по git и диску, а не по флагам. `git rm` может удалить часть и с обычным exit code 1.
- Без него: либо файлы не возвращаются, либо `git checkout` затирает правку человека.
- Требование: [Что происходит и что делаем](../issues/505-move-of-the-workflow-folder-cut-off-or-under-an-open-session.md#что-происходит-и-что-делаем)
- Риски и пробелы test-ов: проверены удаление части файлов, всех файлов без записи index и всех вместе с index.

## 4. Сторона, откуда уходили, цела раньше, чем удаляется копия

Code: `harness/lib/workflow-move.cjs:910-912` · key lines: 910, 912

```js
        if (missing.length > 0) must(gitIn(source, ["checkout-index", "-u", "-z", "--stdin"], missing.join("\0")), `restoring the files in ${source}: git checkout-index`)
        const back = new Set(indexedUnder(source, marker.rels))
        const absent = files.filter((f) => !back.has(f) || atPlaceOf(source, f) !== f)
```

- Что делает: `git checkout-index` без `-f` пишет только туда, где файла нет. Потом каждый файл ищется в index и на диске; не хватает хоть одного — копии на другой стороне остаются.
- Почему здесь: ticket: ни один путь не стирает и не перезаписывает файл, который изменил или добавил кто-то другой.
- Без него: git ответил «готово», файла нет, а копия, последняя целая, удалена.
- Требование: [Что происходит и что делаем](../issues/505-move-of-the-workflow-folder-cut-off-or-under-an-open-session.md#что-происходит-и-что-делаем)
- Риски и пробелы test-ов: test-ы: файл появился между проверкой и записью; git соврал, что записал.

## 5. Копия удаляется, только пока цел её оригинал

Code: `harness/lib/workflow-move.cjs:931-932` · key lines: 931, 932

```js
            if (!isUntouched(copy)) throw new Error("it is not what the move wrote, and stays")
            fs.rmSync(inTarget(copy), { force: true })
```

- Что делает: перед каждым удалением сравнивает копию с файлом, с которого она снята: по байтам, а при разнице — с тем, что записано в git.
- Почему здесь: это единственное место отката, где файл человека удаляется с диска.
- Без него: правка копии, сделанная во время отката, пропадает.
- Требование: [Что происходит и что делаем](../issues/505-move-of-the-workflow-folder-cut-off-or-under-an-open-session.md#что-происходит-и-что-делаем)
- Риски и пробелы test-ов: между сравнением и удалением остаётся доля миллисекунды; закрыть её файловая система не даёт.

## 6. Commit после начала переноса останавливает git rm

Code: `harness/lib/workflow-move.cjs:623-624` · key lines: 623, 624

```js
            if (headOf(plan.source) !== fromHead) throw new Error(`${plan.source} got a commit while its files were being moved`)
            must(git(plan.source, ["--literal-pathspecs", "rm", "-r", "-q", "--", ...rels]), "git rm of the moved files")
```

- Что делает: удаляет файлы, только если ветка стоит там, где была при копировании.
- Почему здесь: правку без commit-а `git rm` не удаляет сам, а правку с commit-ом считает обычным файлом.
- Без него: Ticket, изменённый и закоммиченный за время копирования, удаляется с диска, а на новом месте лежит старая версия.
- Требование: [Что происходит и что делаем](../issues/505-move-of-the-workflow-folder-cut-off-or-under-an-open-session.md#что-происходит-и-что-делаем)
- Риски и пробелы test-ов: commit между этой проверкой и `git rm` остаётся возможным; версия тогда лежит в истории git.

## 7. Кто останавливает перенос в worfy

Code: `src/main/ipc/profile-edit.ts:467-474` · key lines: 468, 471, 473

```ts
      const ofProject = (cwd: string): boolean => {
        const project = projectOfFolder(listed, cwd)
        return project !== undefined && realpathOrSelf(resolve(project.path)) === realpathOrSelf(checked)
      }
      const here = (await sessions()).filter((session) => folders.some((one) => within(session.cwd, one)) || ofProject(session.cwd))
      // Its folder was given to it at its start: it would go on writing where the files no longer are.
      if (here.some((session) => session.product === true)) {
        return { status: 'refused', reason: 'a Product Session of the Project is open, and it writes only to the folder it was started with: close it, then move the files' }
```

- Что делает: к Sessions внутри папок добавляет те, для которых `projectOfFolder` даёт этот Project. Любая открытая Product Session отказывает переносу.
- Почему здесь: ticket называет этот файл. Папку Product Session получает при старте, на ходу её не сменить.
- Без него: Product Session пишет темы в репозиторий, который в Silent mode должен оставаться чистым; занятая Session в другом worktree пишет в файлы во время переноса.
- Требование: [Что происходит и что делаем](../issues/505-move-of-the-workflow-folder-cut-off-or-under-an-open-session.md#что-происходит-и-что-делаем)
- Риски и пробелы test-ов: Session, запущенная уже во время переноса, не останавливается.

## 8. Перенос — работа для «Restart when idle»

Code: `src/main/update/idle.ts:76-77` · key lines: 76

```ts
  if (scheduledRunsInFlight() > 0 || movesInFlight() > 0) return false
  return autopilot().every(inQuietWait)
```

- Что делает: пока идёт хоть один перенос, worfy не считается свободным.
- Почему здесь: ticket называет этот файл. Счётчик лежит в отдельном модуле, чтобы правило не загружало обработчики формы.
- Без него: «Restart when idle» закрывает worfy посреди переноса.
- Требование: [Что происходит и что делаем](../issues/505-move-of-the-workflow-folder-cut-off-or-under-an-open-session.md#что-происходит-и-что-делаем)
- Риски и пробелы test-ов: обычный Quit и «Restart now» переноса не ждут: marker остаётся, следующий перенос чинит.

## 9. Что сознательно не меняли

- Quit переноса не ждёт. Ожидание живёт в `src/main/quit-grace.ts`, рассчитано на вызовы Sessions и ограничено 60 секундами, а перенос может идти до 30 минут.
- `index.lock`, оставленный git после SIGKILL, worfy не удаляет: он может быть чужим. Ответ называет файл.
- Обычная idle Session без фоновой работы по-прежнему не останавливает перенос.

## 10. Как проверено

- `node scripts/vitest-electron.mjs test/contract/profile-move-cut.test.ts`: exit 0, 33 test-а; на прежнем коде 24 из первых 26 красные.
- `bash harness/bin/tests/profile-set.test.sh`, `profile-set-move.test.sh`, `profile-set-move-recover.test.sh`: exit 0.
- Test-ы формы, IPC и restart-а, `pnpm typecheck`, eslint изменённых файлов: exit 0.

## Проверить себя

### 1. Почему флаг «файлы удалены» нельзя просто поставить до `git rm`?
Ответ: тогда откат возвращал бы файлы и там, где git ничего не удалил, и затёр бы правку человека. Поэтому возвращается только то, чего нет, и только на пустое место.
Строки: `harness/lib/workflow-move.cjs:860-861`

### 2. Почему сначала восстанавливается сторона, откуда файлы уходили, а копии удаляются потом?
Ответ: до этого копия может быть единственным целым экземпляром. Если восстановление не удалось, она остаётся.
Строки: `harness/lib/workflow-move.cjs:912-913`

### 3. Почему перенос отказывает даже при idle Product Session, хотя обычная idle Session ему не мешает?
Ответ: Product Session пишет только в папку, которую получила при старте, и после переноса писала бы на старое место.
Строки: `src/main/ipc/profile-edit.ts:472-474`
