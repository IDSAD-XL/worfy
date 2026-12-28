# Code story — worfy-polish 538: `land` закрывает только то, что попало в главную ветку; gate видит новые папки

Kind: pr · Epic: worfy-polish · Ticket: 538 · PR: - · Language: ru

## 1. Что было не так

`land` не смотрел, в какую ветку идёт PR. Stacked PR вливался в ветку соседнего PR-а, Ticket закрывался, а кода на главной ветке не было. Gate видел новую папку одной строкой, и сломанный файл в ней не проверялся. Из двух команд `ticket`, запущенных одновременно, одна теряла запись другой. Stop hook, который не мог записать счётчик, держал ход без конца.

- Требование: [Что делаем](../issues/538-land-закрывает-только-то-что-попало-в-главную-ветку.md#что-делаем)

## 2. PR закрывает Ticket, только если идёт в главную ветку

Code: `harness/bin/land:496-510` · key lines: 506

```js
function intoMain(st, v) {
    const base = v.baseRefName
    if (base === st.branch) return
    if (typeof base !== "string" || !base) throw unread(`gh does not name the base branch of #${v.number}`)
    if (v.state !== "MERGED") throw new Wait(`its base is ${base}, not ${st.branch}: merged now, its change would not be on ${st.branch} — merge ${base} first, then gh pr edit ${v.number} --base ${st.branch}`)
    const sha = v.mergeCommit && v.mergeCommit.oid
    const remote = st.remote || "origin"
    // Fetched here: over an old copy of the main branch a change that is there would read as lost.
    const fetched = run([GIT, []], ["fetch", "-q", remote, `+refs/heads/${st.branch}:refs/remotes/${remote}/${st.branch}`], st.repo)
    if (fetched.code !== 0) throw unread(`it is merged into ${base}, and whether its change is on ${st.branch} cannot be told: git fetch ${remote} ${st.branch} (exit ${fetched.code}): ${firstLine(fetched.err)}`)
    const { there, open } = broughtToMain(st, base, sha)
    if (there) return
    if (open) throw new Wait(`it is merged into ${base}, not into ${st.branch}: its ticket stays open until #${open} brings ${base} to ${st.branch}`)
    throw new Wait(`it is merged into ${base}, not into ${st.branch}: neither its commit ${short(sha || "unknown")} nor a merged PR of ${base} that holds it is on ${st.branch}, its ticket stays open — bring the change to ${st.branch} with a new PR; when it is there already, close the ticket by hand`, "red")
}
```

- Что делает: пропускает PR с базой, равной главной ветке. Открытый PR с другой базой ждёт. Влитый в другую ветку засчитывается, если его правка уже на главной; ждёт, если её ещё несёт открытый PR; иначе даёт red.
- Почему здесь: ticket требует этого для `bin/land` и для docs queue; одну функцию вызывают merge, PR с документами, очередь и `--check`.
- Без него: Ticket stacked PR-а становился бы done, а его кода на главной ветке не было бы.
- Требование: [Что делаем](../issues/538-land-закрывает-только-то-что-попало-в-главную-ветку.md#что-делаем)
- Риски и пробелы test-ов: настоящий `gh` не запускался, базу отвечает stub. Когда правка попала на главную ветку другим путём, например cherry-pick-ом, `land` её не узнаёт: текст советует закрыть Ticket руками.

## 3. База ещё раз, прямо перед merge

Code: `harness/bin/land:1351-1353` · key lines: 1352

```js
        // the base once more, right before the merge: verify asks gh many times, and --match-head-commit holds the head only
        intoMain(st, prView(st, n))
        const r = gh(st, ["pr", "merge", String(n), "--squash", "--match-head-commit", head])
```

- Что делает: снова спрашивает у GitHub базу PR-а и только потом вызывает `gh pr merge`.
- Почему здесь: ticket требует случай, когда базу сменили между чтением и merge; `--match-head-commit` держит только head.
- Без него: смена базы за время проверок увела бы merge в другую ветку.
- Требование: [Что делаем](../issues/538-land-закрывает-только-то-что-попало-в-главную-ветку.md#что-делаем)
- Риски и пробелы test-ов: между этим чтением и самим merge остаётся короткий промежуток. Его ловит чтение после merge: Ticket тогда не закрывается.

## 4. Squash не прячет влитый stack

Code: `harness/bin/land:515-534` · key lines: 528

```js
function broughtToMain(st, base, sha, seen = new Set()) {
    if (!SHA.test(sha || "")) return {}
    const main = `refs/remotes/${st.remote || "origin"}/${st.branch}`
    if (base === st.branch || (inHistory(st, sha, main) && !revertedIn(st, main, sha))) return { there: true }
    if (seen.has(`${base} ${sha}`)) return {}
    seen.add(`${base} ${sha}`)
    const prs = ghJson(st, ["pr", "list", "--head", base, "--state", "all", "--limit", "100", "--json", "number,state,headRefOid,baseRefName,mergeCommit"], `the PRs of ${base}`)
    let open = null
    for (const p of Array.isArray(prs) ? prs : []) {
        if (p.state === "OPEN") open = open || p.number
        if (p.state !== "MERGED") continue
        if (!haveCommit(st, p.headRefOid, p.number)) throw unread(`the head ${short(p.headRefOid)} of #${p.number}, a merged PR of ${base}, cannot be fetched`)
        const merged = p.mergeCommit && p.mergeCommit.oid
        if (!holdsChange(st, p.headRefOid, sha) || !broughtFiles(st, p, merged, sha)) continue
        const next = broughtToMain(st, p.baseRefName, merged, seen)
        if (next.there) return next
        open = open || next.open
    }
    return { open }
}
```

- Что делает: ищет влитый PR ветки `base`, чей head держит этот commit, и для него задаёт тот же вопрос выше по stack-у. Открытый PR запоминает, чтобы назвать его.
- Почему здесь: ticket требует, чтобы Ticket закрывало только то, что на главной ветке. Review показал обратный случай: правка там, а `land` отвечает red.
- Без него: после squash commit PR-а никогда не попадает в историю главной ветки, и его Ticket остался бы открытым навсегда.
- Требование: [Что делаем](../issues/538-land-закрывает-только-то-что-попало-в-главную-ветку.md#что-делаем)
- Риски и пробелы test-ов: список PR-ов ветки ограничен 100. Rebase узнаётся по неизменной правке: если при нём решали конфликт в этих строках, ответ будет red.

## 5. Отменённая правка не засчитывается

Code: `harness/bin/land:555-576` · key lines: 569

```js
function revertedIn(st, head, sha) {
    const keys = (c) => {
        needCommit(st, c)
        const id = readChange(st, ["patch-id", "--stable"], readChange(st, ["diff-tree", "-p", c])).split(" ")[0]
        return id ? [c, id] : [c]
    }
    const inside = new Set(keys(sha))
    const outside = new Set()
    let reverted = false
    const log = readChange(st, ["log", "--no-show-signature", "--reverse", "--topo-order", "--fixed-strings", "--grep=This reverts commit ", "--format=%H%n%B%x00", `${sha}..${head}`])
    for (const entry of log.split("\0")) {
        const commit = entry.trim().slice(0, 40)
        for (const [, named] of entry.matchAll(/This reverts commit ([0-9a-f]{40})/g)) {
            const of = keys(named)
            if (of.some((k) => inside.has(k))) reverted = true
            else if (of.some((k) => outside.has(k))) reverted = false
            else continue
            for (const k of keys(commit)) (reverted ? outside : inside).add(k)
        }
    }
    return reverted
}
```

- Что делает: идёт по revert-ам между commit-ом PR-а и head-ом, от старых к новым. Revert правки убирает её, revert этого revert-а возвращает. Commit узнаётся по id или по patch id.
- Почему здесь: второе review показало, что commit отменённого PR-а остаётся в истории ветки, и `land` закрывал его Ticket. Patch id нужен, потому что после rebase сообщение называет старый id.
- Без него: Ticket становился бы done, а на главной ветке не было бы ни одного файла его PR-а.
- Требование: [Что делаем](../issues/538-land-закрывает-только-то-что-попало-в-главную-ветку.md#что-делаем)
- Риски и пробелы test-ов: правку, вырезанную без слов `This reverts commit`, ловит соседняя проверка: PR должен принести хотя бы один её файл. Частично вырезанная правка засчитывается. Commit, который называет revert, не найден — ответ unverified.

## 6. То же в merge набора PR-ов

Code: `harness/bin/wave-gate:738-748` · key lines: 742

```js
            // gh merges a PR into its own base: one that goes into another branch would leave the main branch without its
            // code. Asked for each PR right before its merge, for a base may change at any time.
            const { base, error } = await baseOf(repo, n)
            const reason = error ?? (base === st.branch ? null : `#${n} goes into ${base}, not into ${st.branch}: point it at ${st.branch} (gh pr edit ${n} --base ${st.branch})`)
            if (reason && !st.merge.merged.length) {
                // the main branch is as it was checked: nothing to stop for, the same set may still merge
                summary(st)
                say(`nothing is merged: ${reason}. Run merge again on the same state file`)
                return 3
            }
            if (reason) return stop(n, reason)
```

- Что делает: перед каждым merge спрашивает базу PR-а. Пока ничего не влито, другая база или отсутствие ответа заканчивают команду без записи в состояние; позже останавливают набор.
- Почему здесь: ticket называет `wave-gate merge` рядом с `land`; функция `land` в другом файле и другом формате состояния.
- Без него: набор остановился бы только после merge, на расхождении дерева, когда PR уже влит не туда.
- Требование: [Что делаем](../issues/538-land-закрывает-только-то-что-попало-в-главную-ветку.md#что-делаем)
- Риски и пробелы test-ов: на каждый PR один лишний вызов `gh`.

## 7. Gate видит файлы новой папки

Code: `harness/hooks/gate.mjs:553-561` · key lines: 557

```js
function changedPaths() {
    const nul = (text) => (text ? text.split("\0") : [])
    const found = []
    // the worktree and the index: two status letters and a space, then the path
    for (const entry of nul(git(["status", "--porcelain", "--untracked-files=all", "--no-renames", "-z"]).stdout)) found.push(entry.slice(3))
    // everything the branch added on top of its base
    if (mb) for (const file of nul(git(["diff", "--name-only", "--no-renames", "-z", `${mb}...HEAD`, "--"]).stdout)) found.push(file)
    return [...new Set(found.filter(Boolean))].sort()
}
```

- Что делает: собирает изменённые пути и просит у git каждый новый файл, а не папку целиком.
- Почему здесь: ticket называет `--untracked-files=all`; из этого списка строится план проверок.
- Без него: новый package с ошибкой давал бы «nothing ran» или прошёл бы мимо проверок.
- Требование: [Что делаем](../issues/538-land-закрывает-только-то-что-попало-в-главную-ветку.md#что-делаем)
- Риски и пробелы test-ов: в большой папке без `.gitignore` список длинный. Поэтому предупреждение о длинных файлах смотрит только первые 100.

## 8. Две команды `ticket` пишут по очереди

Code: `harness/bin/ticket:620-629` · key lines: 624

```js
const writes = cmd === "evidence" ? evLine !== null : !["show", "mark"].includes(cmd)
if (writes && !dryRun) {
    let lock
    try {
        lock = takeWriteLock(`${target}.lock`, { waitMs: 30_000, deadOwner: true })
    } catch (e) {
        die(`could not write ${rel(target)}: ${e.message}; nothing written`)
    }
    if (!lock) die(`${rel(target)}: another ticket command has held it for more than 30 s (${rel(target)}.lock); nothing written, run the command again`)
}
```

- Что делает: берёт lock рядом с файлом Ticket-а до чтения и держит его до конца процесса. Чтение и `-n` lock не берут.
- Почему здесь: ticket требует lock вокруг чтения и записи; `lib/write-lock.cjs` уже делает это для Profile и снимает lock умершего процесса.
- Без него: вторая команда записала бы файл поверх строки первой, и Evidence-строка пропала бы молча.
- Требование: [Что делаем](../issues/538-land-закрывает-только-то-что-попало-в-главную-ветку.md#что-делаем)
- Риски и пробелы test-ов: правка файла редактором или самим worfy lock не берёт. `migrate` тоже: ему дано только своё имя временного файла.

## 9. Stop hook без счётчика не держит ход

Code: `harness/hooks/stop.mjs:277-283` · key lines: 282

```js
        if (!wrote(counter, `${count}\n`)) {
            // the next Stop would count from the start again, and the turn would never end
            if (payload?.stop_hook_active !== true)
                note(`The quality gate is red, and the turn is not held on it: the count of the blocks cannot be written (${counterDir}). Do not describe this work as verified — say plainly that the gate fails.`)
            if (notes) say(notes, codex)
            return 0
        }
```

- Что делает: если счётчик не записался, один раз говорит агенту, что gate красный, и отпускает ход.
- Почему здесь: ticket требует не держать ход без счётчика: предел числа блокировок живёт только в нём.
- Без него: каждый Stop считал бы с начала, и ход не кончился бы никогда.
- Требование: [Что делаем](../issues/538-land-закрывает-только-то-что-попало-в-главную-ветку.md#что-делаем)
- Риски и пробелы test-ов: агент может закончить с красным gate; об этом сказано в сообщении. Полный диск заменён в test-е файлом на месте папки.

## 10. Preflight берёт base с его remote

Code: `harness/bin/preflight:556-563` · key lines: 557

```js
    // origin always, for its branches claim numbers (refSources), and the remote of the base when it is another one.
    for (const remote of new Set(["origin", BASE_REMOTE])) {
        const r = await withTimeout(FETCH_TIMEOUT, GIT, ["fetch", remote, "--prune", "--quiet"], { stdout: "ignore" })
        const of = remote === "origin" ? "" : ` of ${remote}`
        if (r.code === 124) block(`fetch${of} failed: timed out after ${FETCH_TIMEOUT} s${hint}`)
        else if (r.code !== 0) block(`fetch${of} failed: ${firstLine(chomp(r.stderr))}${hint}`)
        else if (GH_WARN && remote === "origin") warn(GH_WARN)
    }
```

- Что делает: делает fetch `origin` и того remote-а, который назван в `worktree.base`.
- Почему здесь: ticket требует fetch remote-а из base; `origin` остаётся, потому что его ветки занимают номера ADR и миграций.
- Без него: в fork-е preflight сравнивал бы работу со старым `upstream/main` и отвечал бы `GO`.
- Требование: [Что делаем](../issues/538-land-закрывает-только-то-что-попало-в-главную-ветку.md#что-делаем)
- Риски и пробелы test-ов: при двух remote-ах, которые не отвечают, ожидание удваивается.

## 11. Что сознательно не меняли

Red не снимается, когда правки выброшены: gate и Stop hook называют выход, `GATE_SCOPE=all`. Зелёный `fast` по-прежнему снимает red от `full`: нужно решение, что хранить в marker-е. Сводка `after-compact` при `parallel: single` осталась как есть: во входных данных hook-а нет признака Subagent-а.

- Требование: [Что делаем](../issues/538-land-закрывает-только-то-что-попало-в-главную-ветку.md#что-делаем)

## 12. Как проверено

Test-ы Harness на временных репозиториях со stub-ом вместо `gh`: все `land*.test.sh`, `wave-gate*.test.sh`, `preflight`, `ticket-lock`, `ticket-header`, `gate-scope`, `gate-file-size`, `stop-gate-cycle` — exit code 0. Каждое новое правило ломалось отдельным mutant-ом. `pnpm lint` и проверка типов — exit code 0.

- Требование: [Что делаем](../issues/538-land-закрывает-только-то-что-попало-в-главную-ветку.md#что-делаем)

## Проверить себя

### 1. Базу stacked PR-а меняют на другую ветку через секунду после того, как `land` её прочитал. Что будет?
Ответ: Её прочитают ещё раз прямо перед merge, и PR будет ждать. Если смена попала между этим чтением и merge, чтение после merge оставит Ticket открытым.
Строки: `harness/bin/land:1352-1352`

### 2. Почему lock берётся до чтения файла, а не перед записью?
Ответ: Обе команды прочитали бы одно и то же состояние, и вторая записала бы свою копию без строки первой.
Строки: `harness/bin/ticket:624-624`

### 3. Почему Stop hook отпускает ход при красном gate, если счётчик не записался?
Ответ: Предел блокировок живёт в счётчике. Без него ход держался бы бесконечно на том, что агент исправить не может.
Строки: `harness/hooks/stop.mjs:282-282`
