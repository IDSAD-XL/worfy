# Code story — worfy-polish 386: Поиск qmd нового Project не читает документы прежнего Project с тем же именем

Kind: pr · Epic: worfy-polish · Ticket: 386 · PR: - · Language: ru

## 1. Что было не так

Копия `~/.cache/qmd/<имя>-<ветка>` остаётся после удаления Project-а. `qmd-collections` проверял только, есть ли в ней `.git`, и новый Project с тем же
именем, но из другого репозитория, получал в поиске чужие ADR и Tickets. Удаление о копии молчало.

- Требование: [Что происходит](../issues/386-поиск-qmd-нового-project-не-читает-документы-прежнего-с-тем-же-именем.md#что-происходит)

## 2. Один репозиторий или два

Code: `harness/lib/qmd-copy.cjs:117-121` · key lines: 120, 121

```js
function sameRepository(one, other) {
    if (one === other) return true
    const [a, b] = [identity(one), identity(other)]
    if (a.path !== b.path || (a.service === "file") !== (b.service === "file")) return false
    return sameServer(a, b) || ((a.service === "ssh" || b.service === "ssh") && sameServer(behindSsh(a), behindSsh(b)))
```

- Что делает: сравнивает два URL по хосту и пути. Папка на диске и адрес в сети — всегда разные. Путь равен, а хосты разные — настоящий хост называет `ssh -G`, без сети.
- Почему здесь: ticket требует, чтобы https и ssh, `.git` и имя пользователя в URL не делали репозиторий другим.
- Без него: копия клонировалась бы заново при каждой смене записи, а с `qmd.mirror.path` был бы ложный отказ.
- Требование: [Что делаем](../issues/386-поиск-qmd-нового-project-не-читает-документы-прежнего-с-тем-же-именем.md#что-делаем)
- Риски и пробелы test-ов: разные пользователи одного ssh-сервера считаются одним репозиторием (отдельный ticket). В test-ах ssh подставной, настоящий `~/.ssh/config` не читается.

## 3. Когда копию не трогают

Code: `harness/lib/qmd-copy.cjs:283-288` · key lines: 283, 285, 288

```js
    if (found.unknown) return connected ? null : { error: text(`${found.unknown} has no origin to clone the copy from`) }
    const what = found.theirs === null ? `${copy} is missing` : `${copy} is a copy of ${found.theirs}, and the repository of ${name} is ${found.ours}`
    if (named) return found.theirs === null ? null : { error: text(`${what}: qmd.mirror.path names this folder, so it is left as it is; name another folder there, or take the key out of the profile`) }
    try {
        const readers = otherReaders(name, copy, collections)
        if (readers.length > 0) return { error: text(`${what}; ${readers.join(" and ")} read${readers.length > 1 ? "" : "s"} the folder too, so it is left as it is; name another folder for ${name} in qmd.mirror.path of its profile`) }
```

- Что делает: копия остаётся как есть, если origin репозитория Project-а неизвестен, её папку назвал человек или её читает кто-то ещё. Не удалось узнать, кто читает, — тоже отказ.
- Почему здесь: ticket запрещает заменять папку из `qmd.mirror.path`; проверка общего места для обоих script-ов — одна функция.
- Без него: два Project-а с одной копией по очереди подменяли бы её друг у друга, а новый Project мог бы начать с чужих документов.
- Требование: [Что делаем](../issues/386-поиск-qmd-нового-project-не-читает-документы-прежнего-с-тем-же-именем.md#что-делаем)
- Риски и пробелы test-ов: `index.yml` разбирается по строкам, в том виде, в каком его пишет qmd; другой вид — отказ, а не догадка.

## 4. Прежняя копия отодвигается, а не удаляется

Code: `harness/lib/qmd-copy.cjs:242-255` · key lines: 242, 247, 250, 252

```js
        const clone = git([...auth, "clone", "-q", "--depth", "1", "--branch", branch, "--", url, fresh])
        if (clone.status !== 0) throw new Error(`cloning ${url} (${branch}) failed: ${(clone.stderr || "").trim() || (clone.error ? clone.error.message : `exit ${clone.status}`)}`)
        if (fs.existsSync(copy)) {
            const name = `${beforeOf(copy)}${new Date().toISOString().replace(/[-:]|\.\d+/g, "")}`
            for (let n = 1; before === null; n++) if (!fs.existsSync(n === 1 ? name : `${name}-${n}`)) before = n === 1 ? name : `${name}-${n}`
            fs.renameSync(copy, before)
        }
        try {
            fs.renameSync(fresh, copy)
        } catch (error) {
            if (before !== null) fs.renameSync(before, copy)
            throw error
        }
        return before
```

- Что делает: клонирует в папку рядом, переименовывает прежнюю копию в `<copy>.before-<UTC>` и ставит clone на её место; второй rename не удался — прежняя возвращается.
- Почему здесь: ticket просит ставить новую копию только после удачного clone; прежнюю не удалять решил Orchestrator в раунде 1.
- Без него: сеть пропала — и у Project-а не осталось бы никакой копии; с удалением пропали бы и файлы, которые человек оставил в папке.
- Требование: [Что делаем](../issues/386-поиск-qmd-нового-project-не-читает-документы-прежнего-с-тем-же-именем.md#что-делаем)
- Риски и пробелы test-ов: сбой второго rename и kill между двумя rename подставлены; после kill следующий запуск клонирует заново. Папки `.before-…` никто не убирает сам.

## 5. Замок того же обновления

Code: `harness/bin/qmd-sync-main:118-133` · key lines: 119, 120, 133

```js
const withLock = (work) => {
    if (q.lockHeldForUs()) return work()
    if (!q.takeLock())
        throw new Error(
            q.abandoned(q.lockDir())
                ? `${q.lockDir()} was left by a process that is gone: run qmd-collections ${NAME}, which takes it over`
                : `an index update holds ${q.lockDir()}, run this again after it`,
        )
    try {
        q.writeLockPid(process.pid)
        return work()
    } finally {
        q.dropLock()
    }
}
const own = ownCopy({ ...facts, name: NAME, copy: COPY, named: facts.named || Boolean(process.env.QMD_SYNC_COPY), connected: true, auth: personal, withLock })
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

Code: `harness/bin/project-connect:466-467` · key lines: 467

```js
        const { copy } = copyOf({ ...stored, name })
        if (fs.existsSync(path.join(copy, ".git")) && otherReaders(name, copy, collections).length === 0) removed.leftover.push(copy)
```

- Что делает: кладёт путь копии в `leftover`, если её больше никто не читает; узнать этого нельзя — не называет.
- Почему здесь: ticket просит назвать копию рядом с остальным оставленным; `leftover` worfy уже показывает в уведомлении.
- Без него: человек не узнал бы о копии с документами удалённого Project-а.
- Требование: [Что делаем](../issues/386-поиск-qmd-нового-project-не-читает-документы-прежнего-с-тем-же-именем.md#что-делаем)
- Риски и пробелы test-ов: копию другой ветки, оставшуюся от прежнего `worktree.base`, ответ не называет.

## 8. Как проверено

- `test/contract/harness-qmd-copy.test.ts` (65 test-ов) и `test/contract/projects-remove.test.ts` с `--repeats 9`: exit 0.
- `harness/bin/tests/`: `qmd-collections`, `qmd`, `project-connect`, `harness-home`: exit 0. `pnpm lint`, `pnpm typecheck`: exit 0.
- Раунд 1: 35 mutant-ов, все красные; для одного (путь на двух строках в `index.yml`) пришлось добавить test.
- gate fast не запускался: полный run делает CI. Windows, настоящий qmd, настоящий GitHub и настоящий `~/.ssh/config` не проверялись.

## Проверить себя

### 1. Почему копия из `qmd.mirror.path` с чужим origin не заменяется, а копия по умолчанию заменяется?
Ответ: папку в `qmd.mirror.path` выбрал человек, в ней могут быть его файлы. Копию по умолчанию сделал Harness, и её можно клонировать снова, а прежняя остаётся рядом под другим именем.
Строки: `harness/lib/qmd-copy.cjs:283-288`

### 2. Clone не удался. Что лежит на месте копии?
Ответ: прежняя копия: её переносят только после удачного clone, а причина уходит в ошибку.
Строки: `harness/lib/qmd-copy.cjs:242-255`

### 3. Откуда `qmd-sync-main` знает, что замок занят ради него, а не против него?
Ответ: тот, кто запустил `qmd update`, передал свой pid в переменной, и он совпадает с pid в замке.
Строки: `harness/bin/qmd-sync-main:118-133`
