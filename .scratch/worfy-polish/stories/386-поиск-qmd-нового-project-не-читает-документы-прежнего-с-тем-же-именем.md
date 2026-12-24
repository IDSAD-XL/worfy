# Code story — worfy-polish 386: Поиск qmd нового Project не читает документы прежнего Project с тем же именем

Kind: pr · Epic: worfy-polish · Ticket: 386 · PR: - · Language: ru

## 1. Что было не так

Копия `~/.cache/qmd/<имя>-<ветка>` остаётся после удаления Project-а. `qmd-collections` проверял только, есть ли в ней `.git`, и новый Project с тем же
именем, но из другого репозитория, получал в поиске чужие ADR и Tickets. Удаление о копии молчало.

- Требование: [Что происходит](../issues/386-поиск-qmd-нового-project-не-читает-документы-прежнего-с-тем-же-именем.md#что-происходит)

## 2. Один репозиторий или два

Code: `harness/lib/qmd-copy.cjs:90-94` · key lines: 93, 94

```js
function sameRepository(one, other) {
    if (one === other) return true
    const [a, b] = [identity(one), identity(other)]
    if ((a.service === "file") !== (b.service === "file")) return false
    return a.host === b.host && a.path === b.path && (a.service !== b.service || a.port === b.port)
```

- Что делает: сравнивает два URL по хосту и пути. Порт различает серверы только внутри одного протокола; папка на диске и адрес в сети — всегда разные.
- Почему здесь: ticket требует, чтобы https и ssh, `.git` и имя пользователя в URL не делали репозиторий другим.
- Без него: копия клонировалась бы заново при каждой смене записи, а с `qmd.mirror.path` был бы ложный отказ.
- Требование: [Что делаем](../issues/386-поиск-qmd-нового-project-не-читает-документы-прежнего-с-тем-же-именем.md#что-делаем)
- Риски и пробелы test-ов: имя хоста из `~/.ssh/config` не раскрывается: такая запись считается другим репозиторием.

## 3. Когда копию не трогают

Code: `harness/lib/qmd-copy.cjs:219-234` · key lines: 223, 228, 234

```js
    const found = foreignCopy(copy, matches)
    if (!found) return null
    const text = (s) => withoutUser(s).split(/\s*\r?\n\s*/).join(" ")
    const what = `${copy} is a copy of ${found.theirs}, and the repository of ${name} is ${found.ours}`
    if (named) return { error: text(`${what}: qmd.mirror.path names this folder, so it is left as it is; name another folder there, or take the key out of the profile`) }
    const profiles = []
    for (const each of registered) {
        if (profiles.some((one) => one.name === each.profile)) continue
        try {
            profiles.push({ name: each.profile, profile: JSON.parse(q.runScript(profileBin, ["-C", each.match, "--json"]).stdout) })
        } catch {
            // A broken profile names no copy and no collection.
        }
    }
    const readers = otherReaders(name, copy, profiles)
    if (readers.length > 0) return { error: text(`${what}; ${readers.join(" and ")} read${readers.length > 1 ? "" : "s"} the folder too, so it is left as it is; name another folder for ${name} in qmd.mirror.path of its profile`) }
```

- Что делает: копия другого репозитория остаётся как есть, если её папку назвал человек или её читает кто-то ещё; текст называет папку и оба origin.
- Почему здесь: ticket запрещает заменять папку из `qmd.mirror.path`; проверка общего места для обоих script-ов — одна функция.
- Без него: два Project-а с одной копией по очереди подменяли бы её друг у друга, а папка человека удалялась бы.
- Требование: [Что делаем](../issues/386-поиск-qmd-нового-project-не-читает-документы-прежнего-с-тем-же-именем.md#что-делаем)
- Риски и пробелы test-ов: Project, чей Profile не читается, здесь не виден; его коллекции в `index.yml` видны.

## 4. Замена только после удачного clone

Code: `harness/lib/qmd-copy.cjs:180-190` · key lines: 180, 182, 184

```js
        const clone = git([...auth, "clone", "-q", "--depth", "1", "--branch", branch, "--", url, fresh])
        if (clone.status !== 0) throw new Error(`cloning ${url} (${branch}) failed: ${(clone.stderr || "").trim() || (clone.error ? clone.error.message : `exit ${clone.status}`)}`)
        fs.renameSync(copy, old)
        try {
            fs.renameSync(fresh, copy)
        } catch (error) {
            fs.renameSync(old, copy)
            throw error
        }
    } catch (error) {
        if (!fs.existsSync(copy)) throw new Error(`${error.message}; the previous copy is in ${old}`, { cause: error })
```

- Что делает: клонирует в папку рядом, затем двумя rename ставит clone на место копии; второй rename не удался — прежняя копия возвращается.
- Почему здесь: ticket просит ставить новую копию только после удачного clone.
- Без него: сеть пропала — и у Project-а не осталось бы никакой копии.
- Требование: [Что делаем](../issues/386-поиск-qmd-нового-project-не-читает-документы-прежнего-с-тем-же-именем.md#что-делаем)
- Риски и пробелы test-ов: сбой самих rename не подставлялся. Процесс, убитый между двумя rename, оставит прежнюю копию в папке `.swap-…`.

## 5. Замок того же обновления

Code: `harness/bin/qmd-sync-main:128-138` · key lines: 129, 130, 138

```js
const withLock = (work) => {
    if (q.lockHeldForUs()) return work()
    if (!q.takeLock()) throw new Error(`an index update holds ${q.lockDir()}, run this again after it`)
    try {
        q.writeLockPid(process.pid)
        return work()
    } finally {
        q.dropLock()
    }
}
const own = ownCopy({ ...facts, name: NAME, copy: COPY, named: facts.named || Boolean(process.env.QMD_SYNC_COPY), auth: personal, profileBin: PROFILE_BIN, withLock })
```

- Что делает: внутри `qmd update` замок уже держит тот, кто его запустил, и `qmd-sync-main` узнаёт это по pid; запущенный сам по себе — берёт замок или отказывается.
- Почему здесь: `qmd-sync-main` в списке файлов ticket-а; замок `refresh.lock` — тот же, под которым обновление делает checkout копий.
- Без него: замена шла бы под идущим обновлением, либо внутри `qmd update` не случалась бы никогда.
- Требование: [Что делаем](../issues/386-поиск-qmd-нового-project-не-читает-документы-прежнего-с-тем-же-именем.md#что-делаем)
- Риски и пробелы test-ов: на Windows внутри `qmd update` замены нет, только причина и команда; эта ветка проверяется только в CI.

## 6. Поиск обновляется после замены

Code: `harness/bin/qmd-collections:450-452` · key lines: 450

```js
if (!indexChanged && !replaced) {
    say("index.yml already had these collections — nothing else to do")
    process.exit(0)
```

- Что делает: выход без `qmd update` остаётся только тогда, когда не изменились ни `index.yml`, ни копия.
- Почему здесь: `qmd-collections` в списке файлов ticket-а; коллекции прежнего Project-а могли остаться в `index.yml` (`--no-qmd` или qmd не установлен).
- Без него: копия новая, а поиск отвечает из прежнего индекса.
- Требование: [Готово, когда](../issues/386-поиск-qmd-нового-project-не-читает-документы-прежнего-с-тем-же-именем.md#готово-когда)
- Риски и пробелы test-ов: qmd в test-ах — замена, которая исполняет строки `update:` и записывает прочитанное.

## 7. Удаление называет копию

Code: `harness/bin/project-connect:467-468` · key lines: 468

```js
        const { copy } = copyOf({ ...stored, name })
        if (fs.existsSync(path.join(copy, ".git")) && otherReaders(name, copy, [{ name, profile: { qmd: { collections } } }, ...others]).length === 0) removed.leftover.push(copy)
```

- Что делает: кладёт путь копии в `leftover`, если её больше никто не читает.
- Почему здесь: ticket просит назвать копию рядом с остальным оставленным; `leftover` worfy уже показывает в уведомлении.
- Без него: человек не узнал бы о копии с документами удалённого Project-а.
- Требование: [Что делаем](../issues/386-поиск-qmd-нового-project-не-читает-документы-прежнего-с-тем-же-именем.md#что-делаем)
- Риски и пробелы test-ов: копию другой ветки, оставшуюся от прежнего `worktree.base`, ответ не называет.

## 8. Как проверено

- `test/contract/harness-qmd-copy.test.ts` (35 test-ов) и `test/contract/projects-remove.test.ts` с `--repeats 9`: exit 0.
- `harness/bin/tests/`: `qmd-collections`, `qmd`, `project-connect`, `harness-home`: exit 0. `pnpm lint`, `pnpm typecheck`: exit 0.
- 31 mutant: 30 красных, один показал лишнюю строку, и она убрана.
- gate fast не запускался: полный run делает CI. Windows, настоящий qmd и настоящий GitHub не проверялись.

## Проверить себя

### 1. Почему копия из `qmd.mirror.path` с чужим origin не заменяется, а копия по умолчанию заменяется?
Ответ: папку в `qmd.mirror.path` выбрал человек, в ней могут быть его файлы. Копию по умолчанию сделал Harness, и её можно клонировать снова.
Строки: `harness/lib/qmd-copy.cjs:219-234`

### 2. Clone не удался. Что лежит на месте копии?
Ответ: прежняя копия: её переносят только после удачного clone, а причина уходит в ошибку.
Строки: `harness/lib/qmd-copy.cjs:180-190`

### 3. Откуда `qmd-sync-main` знает, что замок занят ради него, а не против него?
Ответ: тот, кто запустил `qmd update`, передал свой pid в переменной, и он совпадает с pid в замке.
Строки: `harness/bin/qmd-sync-main:128-138`
