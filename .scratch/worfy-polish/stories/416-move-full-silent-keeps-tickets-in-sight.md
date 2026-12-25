# Code story — worfy-polish 416: Перенос Full ↔ Silent: отставший checkout, commit вне main и несохранённые правки не прячут Tickets

Kind: pr · Epic: worfy-polish · Ticket: 416 · PR: - · Language: ru

## 1. Что было не так

Окно в Full mode показывает `origin/main`, а перенос берёт файлы checkout-а. Папка отстала от main, и после «Moved to Silent mode» Tickets возвращались в
старое состояние или пропадали. Обратный перенос делал commit, которого в main ещё нет, и список был пуст без объяснения. Правка обзора Epic-а без Save
после переноса не показывалась.

- Требование: [Что происходит](../issues/416-move-full-silent-keeps-tickets-in-sight.md#что-происходит)

## 2. Какой checkout отстал от main

Code: `harness/lib/workflow-move.cjs:270-289` · key lines: 276, 287, 288

```js
function behindMain(repo, profile, rels) {
    const main = mainBranch(repo, profile)
    if (main === null || rels.length === 0) return null
    const head = headOf(repo)
    const here = head === null ? new Map() : filesAt(repo, head, rels)
    const there = filesAt(repo, main.sha, rels)
    const differ = [...new Set([...there.keys(), ...here.keys()])].filter((f) => here.get(f) !== there.get(f))
    if (differ.length === 0 || head === null) return { main, files: differ }
    const common = git(repo, ["merge-base", "--all", head, main.sha])
    // Exit 1: no common commit.
    if (common.status !== 1) must(common, `git merge-base in ${repo}`)
    const bases = common.stdout.split("\n").filter(Boolean)
    if (bases.length === 0) return { main, files: differ }
    const atBases = bases.map((sha) => filesAt(repo, sha, rels))
    const ofMain = versionsIn(repo, `${head}..${main.sha}`, rels, true)
    const ofHead = versionsIn(repo, `${main.sha}..${head}`, rels, false)
    const has = (versions, file, blob) => versions.get(file)?.has(blob) ?? false
    const knows = (file, blob) => atBases.some((files) => files.get(file) === blob) || has(ofHead, file, blob)
    return { main, files: differ.filter((f) => has(ofMain, f, here.get(f)) || !knows(f, there.get(f))) }
}
```

- Что делает: сравнивает blob-ы файлов под путями workflow в HEAD и в main. Файл с разницей отстал, если версии main не было в прошлом этой ветки или если версия checkout-а — та, которую main уже имел и сменил.
- Почему здесь: ticket называет `planMove`, а он только читает, поэтому отказ приходит до marker-а, копий и commit-ов. Правило ticket-а (main отличается и от HEAD, и от merge-base) уточнено в двух местах: ветка, влитая squash-ем и продолженная, получала бы ложный отказ, а влитый Ticket, который main потом откатил, проходил бы.
- Без него: в Workflow folder уезжают старые версии, а новые остаются только в истории main.
- Требование: [Что делаем](../issues/416-move-full-silent-keeps-tickets-in-sight.md#что-делаем)
- Риски и пробелы test-ов: main берётся такой, какой её оставил последний fetch. Своё удаление файла в ветке отставанием не считается. Если ветка сама вернулась к версии, которую main уже сменил, перенос откажет, пока main не влит. Если main откатил squash ветки, pull оставит версию ветки: так сказано на странице Projects.

## 3. Один путь под двумя именами в git

Code: `harness/lib/workflow-move.cjs:471-478` · key lines: 471, 473

```js
        const twin = listFiles(source, `:(icase,literal)${pair.rel}`).find((f) => f !== pair.rel && !f.startsWith(`${pair.rel}/`))
        if (twin !== undefined)
            problems.push(`git lists files under ${pair.rel} and under ${twin.slice(0, pair.rel.length)} in ${sourceSide}, names that differ only in case: the move would leave the second ones behind. Bring them under one name in git, the one in the Profile`)
        const there = (file) => path.join(target, ...file.split("/"))
        // A system file takes no place, but the move does not write over one either: the rollback would delete it.
        const taken = isTaken(there(pair.to)) ? pair.to : files.map((f) => pair.to + f.slice(pair.rel.length)).find((f) => fs.existsSync(there(f)))
        if (taken !== undefined) problems.push(`${taken} is already in ${targetSide}: nothing is moved over it`)
        moves.push({ ...pair, files })
```

- Что делает: ищет в index-е тот же путь без учёта регистра и отказывает с обоими именами.
- Почему здесь: рядом стоит прежний отказ про другое имя в git; ticket просит такой же.
- Без него: файлы под `docs/ADR` остаются в репозитории, а перенос о них молчит.
- Требование: [Что делаем](../issues/416-move-full-silent-keeps-tickets-in-sight.md#что-делаем)
- Риски и пробелы test-ов: если под именем из Profile в git нет ничего, а диск различает регистр, перенос идёт, как и раньше.

## 4. Session с фоновой задачей и правки без Save

Code: `src/main/ipc/profile-edit.ts:456-470` · key lines: 463, 468

```ts
      const here = (await sessions()).filter((session) => folders.some((one) => within(session.cwd, one)))
      const working = here.filter((session) => AT_WORK.includes(session.state))
      if (working.length > 0) {
        return { status: 'refused', reason: `a Session of the Project is at work (${working.length === 1 ? 'one Session' : `${working.length} Sessions`}): let it finish or close it, then move the files` }
      }
      // Its turn ended, and what it left running (a background Subagent, a command) may still write files.
      const background = here.filter((session) => (session.backgroundTasks ?? 0) > 0)
      if (background.length > 0) {
        return { status: 'refused', reason: `${background.length === 1 ? 'a Session of the Project has' : `${background.length} Sessions of the Project have`} a background task running: let it finish or stop it, then move the files` }
      }
      if (to === 'silent') {
        const unsaved = await unsavedEdits(checked)
        if (unsaved.files.length > 0) return { status: 'refused', reason: unsavedReason(unsaved) }
      }
      const watchAgain = await holdWatches(checked)
```

- Что делает: после прежнего отказа для работающей Session отказывает, если у Session этого Project-а есть живые фоновые задачи, а на пути в Silent mode — если есть правки обзора, которых нет в main (раздел 5).
- Почему здесь: об этом знает только приложение; скрипт Harness-а ещё не запущен, и папки ещё наблюдаются.
- Без него: фоновый Subagent пишет в папку, из которой файлы уезжают, а набранный человеком текст пропадает из вида.
- Требование: [Что делаем](../issues/416-move-full-silent-keeps-tickets-in-sight.md#что-делаем)
- Риски и пробелы test-ов: правка, набранная во время самого переноса, не проверяется. Настоящая Session с фоновой задачей не запускалась, число задач в test-е подставное.

## 5. Какая правка обзора держит перенос

Code: `src/main/ipc/epic-edit.ts:253-276` · key lines: 254, 260, 273

```ts
  const main = mainBranchName(layout.mainBranch)
  const names = local ? [`refs/heads/${main}`, 'HEAD'] : ['HEAD']
  const refs = source.kind === 'ref' ? [source] : await commitsOf(layout.root, names)
  const gone = new Set<StoredEdit>()
  const lossy = new Set<StoredEdit>()
  for (const [index, ref] of refs.entries()) {
    const { mains, carried } = await againstMain(ref, edits, undefined)
    edits = edits.filter((edit) => !carried(edit))
    if (index > 0) continue
    for (const edit of edits) {
      const file = mains.get(edit.repoPath)
      if (file === undefined) gone.add(edit)
      else if (!file.utf8) lossy.add(edit)
    }
  }
  // Leaves every file as it is; worfy then reads the local main (main-ref.ts).
  const leave = 'git checkout --detach'
  const bring = layout.finish === 'local-green' ? `git branch ${main} origin/${main}` : 'git fetch origin'
  return {
    files: edits.map((edit) => ({ path: edit.repoPath, gone: gone.has(edit), ...(lossy.has(edit) ? { notUtf8: true as const } : {}) })),
    showWith: source.kind === 'ref' ? null : local ? leave : bring,
    offBranch: local,
  }
}
```

- Что делает: оставляет правки, которых main не имеет и не имел после версии, на которой они сделаны. Возвращает их файлы и команду, после которой обзор их покажет.
- Почему здесь: рядом Save, который по тому же правилу (`againstMain`) убирает влитые правки. Когда окно читает папку, main из `resolveSource` нет, поэтому правки сверяются с локальной main и с commit-ом папки.
- Без него: правка, влитая давно, держит перенос, а обзор её не показывает, и выйти из отказа нельзя.
- Требование: [Review](../issues/416-move-full-silent-keeps-tickets-in-sight.md#review)
- Риски и пробелы test-ов: `git fetch origin` не поможет, если у репозитория нет `origin`.

## 6. Commit переноса, которого ещё нет в main

Code: `src/main/ipc/profile-edit.ts:342-349` · key lines: 344, 345

```ts
async function moveNotInMain(root: string, layouts: Pick<LayoutCache, 'get'>): Promise<{ branch: string; main: string } | null> {
  const source = await resolveSource(root, await layouts.get(root), { details: false })
  if (source.kind === 'tree') return null
  const has = await runGit(root, ['merge-base', '--is-ancestor', 'HEAD', source.sha]).then(() => true, () => false)
  if (has) return null
  const branch = (await runGit(root, ['symbolic-ref', '--short', 'HEAD'])).trim()
  return { branch, main: source.ref.replace(/^refs\/(?:heads|remotes)\//u, '') }
}
```

- Что делает: после переноса спрашивает, откуда окно теперь читает Tickets, и содержит ли та ветка commit. Если нет, форма называет обе ветки.
- Почему здесь: `resolveSource` — тот же выбор main, что у окна, поэтому `local-green` на main ничего лишнего не говорит. Почему ответ считает приложение, а не Harness: так он есть и с прежней версией Harness.
- Без него: форма говорит об успехе, а список Tickets пуст.
- Требование: [Что делаем](../issues/416-move-full-silent-keeps-tickets-in-sight.md#что-делаем)
- Риски и пробелы test-ов: если git не ответил, форма молчит об этом, потому что файлы уже переехали.

## 7. Что сознательно не меняли

Перенос не делает fetch и ничего не push-ит, а правки в `epic-edits.json` не удаляет. `profile-set --move` из командной строки не знает о Session и о правках обзора.

## 8. Как проверено

- `node scripts/vitest-electron.mjs test/contract/profile-move.test.ts test/contract/profile-move-main.test.ts --repeats 9` по новым test-ам — exit 0; три test-а scan-а до исправления красные.
- `bash harness/bin/tests/profile-set-move.test.sh`, `bash harness/bin/tests/profile-set-move-recover.test.sh` — exit 0.
- Mutant-ы на новые условия красные, в том числе «только первый merge base» и «только последний». gate fast — exit 0.
- Команды из отказов (`git pull --no-rebase`, `git checkout --detach`, `git fetch origin`) test-ы берут из текста и выполняют; после них перенос проходит.
- Windows, настоящий Claude Code и e2e не проверялись.

## Проверить себя

### 1. Ветка Ticket-а влита squash-ем, и после этого в ней сделан ещё один commit того же файла. Почему перенос не отказывает?
Ответ: Версия main есть среди версий файла в этой ветке: ветка её уже имела и пошла дальше.
Строки: `harness/lib/workflow-move.cjs:287-288`

### 2. Main влил Ticket и откатил его, так что файл в main снова как в merge-base. Что останавливает перенос ветки с влитой версией?
Ответ: Версия checkout-а есть среди тех, которые main имел после merge-base и сменил.
Строки: `harness/lib/workflow-move.cjs:288-288`

### 3. Почему с `local-green` на main форма не говорит, что commit-а нет в main?
Ответ: Окно показывает саму папку, источник — рабочее дерево, и commit виден сразу.
Строки: `src/main/ipc/profile-edit.ts:343-344`
