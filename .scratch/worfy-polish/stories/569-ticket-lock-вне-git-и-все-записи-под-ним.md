# Code story — worfy-polish 569: Замок Ticket-а не попадает в git, и все записи идут под ним

Kind: pr · Epic: worfy-polish · Ticket: 569 · PR: - · Language: ru

## 1. Что было не так

Команда `ticket`, прерванная Ctrl+C, оставляла папку `.lock` рядом с Ticket-ом, и `git add .scratch` брал её в commit. Правка Ticket-а в окне worfy и отметка пункта после слов владельца lock не брали, поэтому могли стереть строку, которую в это время писал `ticket`. Gate советовал `GATE_SCOPE=all` run-у, у которого он уже задан. Зелёный `fast` снимал red от `full` на том же commit-е. Stop hook давал на Windows команду, которую PowerShell не понимает. После compaction при `parallel: single` implementer читал про чужой Ticket.

- Требование: [Что делаем](../issues/569-ticket-lock-вне-git-и-все-записи-под-ним.md#что-делаем)

## 2. Lock лежит в Harness home

Code: `harness/lib/ticket-lock.cjs:47-84` · key lines: 62

```js
function takeTicketLock(file, { home = harnessHome(), waitMs = 30_000 } = {}) {
    const target = fs.realpathSync.native(file)
    const beside = `${target}.lock`
    const until = Date.now() + waitMs
    const held = []
    const release = () => {
        while (held.length) held.pop().release()
    }
    const take = (lock) => {
        const taken = takeWriteLock(lock, { waitMs: Math.max(0, until - Date.now()), ...RULE })
        if (taken) held.push(taken)
        return taken !== null
    }
    try {
        const folder = path.resolve(home, "ticket-locks")
        const own = path.join(folder, `${createHash("sha256").update(target).digest("hex").slice(0, 32)}.lock`)
        if (writable(folder)) {
            if (take(own) && (!fs.existsSync(beside) || take(beside))) return { release }
        } else {
            // `own` can only be read. It is looked at again once `beside` is held: a writer that took it in between may
            // have found `beside` and wait for it, so that is given back; one that comes later finds `beside`.
            for (;;) {
                while (lockIsHeld(own, RULE)) {
                    if (Date.now() >= until) return null
                    pause(100)
                }
                if (!take(beside)) return null
                if (!lockIsHeld(own, RULE)) return { release }
                release()
            }
        }
    } catch (e) {
        release()
        throw e
    }
    release()
    return null
}
```

- Что делает: берёт lock с именем из hash-а настоящего пути файла в `ticket-locks/` папки Harness home. Если рядом с Ticket-ом есть lock прежней копии Harness, ждёт и его и держит оба.
- Почему здесь: ticket требует lock вне папки Ticket-ов. Workflow folder может не быть git-репозиторием, поэтому папка `.git` не подходит.
- Без него: прерванная команда оставляла бы `.lock/owner` там, где его берёт `git add`.
- Требование: [Что делаем](../issues/569-ticket-lock-вне-git-и-все-записи-под-ним.md#что-делаем)
- Риски и пробелы test-ов: прежняя копия Harness нового места не видит: ждёт только новая. Когда Harness home закрыт для записи, lock берётся рядом с Ticket-ом, как раньше, а lock другого процесса в Harness home только читается, и его ждут.

## 3. Правка в окне worfy ждёт `ticket`

Code: `src/main/workflow/ticket-lock.ts:18-33` · key lines: 23

```ts
export async function withTicketLock<T>(file: string, job: () => Promise<T>, harnessDir: string = bundledHarnessDir()): Promise<T> {
  const { takeTicketLock } = createRequire(import.meta.url)(join(harnessDir, 'lib', 'ticket-lock.cjs')) as TicketLock
  const home = currentHarness().harnessHome
  const until = Date.now() + WAIT_MS
  let lock = takeTicketLock(file, { home, waitMs: 0 })
  while (lock === null) {
    if (Date.now() >= until) throw new Error(`${file}: another command is writing this Ticket; nothing was written, try again`)
    await new Promise((resolve) => setTimeout(resolve, PAUSE_MS))
    lock = takeTicketLock(file, { home, waitMs: 0 })
  }
  try {
    return await job()
  } finally {
    lock.release()
  }
}
```

- Что делает: загружает тот же lock из Harness внутри приложения, пробует взять его каждые 50 ms до 10 секунд и держит, пока идёт правка или Undo.
- Почему здесь: ticket требует, чтобы правка из worfy брала тот же lock; второй реализации протокола в приложении нет.
- Без него: worfy записал бы файл между чтением и записью `ticket`, и `ticket` стёр бы правку человека.
- Требование: [Что делаем](../issues/569-ticket-lock-вне-git-и-все-записи-под-ним.md#что-делаем)
- Риски и пробелы test-ов: агент, который правит файл руками, lock не берёт. Отказ по истечении 10 секунд test-ом не проверен.

## 4. Отметка пункта владельца идёт под lock-ом

Code: `harness/skills/owner-check/record.cjs:118-129` · key lines: 119

```js
    // Under the lock `ticket` writes under, given back before closeWhole runs `ticket done`.
    const lock = takeTicketLock(file)
    if (!lock) stop(`another writer has held ${e} ${n} for more than 30 s: item ${k} is not ticked; run the block again`)
    const text = fs.readFileSync(file, "utf8")
    const now = parseDoneSection(text, opts).find((x) => x.index === k)
    if (!now.checked) {
        const lines = text.split("\n")
        lines[now.line - 1] = lines[now.line - 1].replace(/^(\s*(?:[-*+]|\d+[.)])\s+)\[ \]/, (m, lead) => `${lead}[x]`)
        fs.writeFileSync(file, lines.join("\n"))
        console.log(`[x] ${e} ${n} item ${k}`)
    }
    lock.release()
```

- Что делает: берёт lock до чтения Ticket-а и отдаёт его до `ticket done`, который берёт его сам.
- Почему здесь: ticket называет `record.cjs`; строку Evidence этот script пишет через `ticket`, а отметку `[x]` ставит сам.
- Без него: строка, записанная другой командой между чтением и записью, пропала бы.
- Требование: [Что делаем](../issues/569-ticket-lock-вне-git-и-все-записи-под-ним.md#что-делаем)
- Риски и пробелы test-ов: новый Ticket на доработку создаётся без lock-а: это новый файл.

## 5. `ticket migrate` не пишет поверх новой строки

Code: `harness/bin/ticket:1230-1243` · key lines: 1241

```js
    // Each file under its lock, read again: an Evidence line or an edit in worfy may have come since the first reading.
    const left = []
    for (const c of changes) {
        let lock
        try {
            lock = takeTicketLock(c.target)
        } catch (e) {
            left.push(`${rel(c.target)}: ${e.message}`)
            continue
        }
        if (!lock) left.push(HELD(c.target))
        else if (readTicket(c.target).lines.join("\n") !== c.before.join("\n")) left.push(`${rel(c.target)}: changed since migrate read it`)
        else writeTicket(c.target, { ...c.doc, lines: c.after })
        lock?.release()
```

- Что делает: берёт lock каждого файла, читает файл ещё раз и пропускает его, если он изменился или lock не взять; тогда команда заканчивается с exit code 1.
- Почему здесь: заголовок Ticket-а требует, чтобы все записи шли под lock-ом, а `ticket evidence` пишет и в файлы со старой шапкой.
- Без него: `migrate` вернул бы файл к тому, каким прочитал его в начале.
- Требование: [Что делаем](../issues/569-ticket-lock-вне-git-и-все-записи-под-ним.md#что-делаем)
- Риски и пробелы test-ов: если изменился один файл, остальные уже записаны; повтор команды их пропустит.

## 6. Red от `full` ждёт `full`

Code: `harness/hooks/gate-paths.mjs:100-102` · key lines: 102

```js
// Whether a red marker is of a `full` on the commit `head`. Only another `full` clears such a red, or a green run on
// another commit: `fast` does not run what `full` failed on.
export const isRedFull = (marker, head) => marker?.profile === "full" && marker.head === head
```

- Что делает: говорит, что red оставил `full` на этом commit-е. Такой red снимает только зелёный `full` или зелёный run на другом commit-е.
- Почему здесь: ticket требует этого для того же head-а; поэтому marker теперь называет профиль и commit.
- Без него: зелёный `fast` прятал бы упавшие проверки, которых он не запускает.
- Требование: [Что делаем](../issues/569-ticket-lock-вне-git-и-все-записи-под-ним.md#что-делаем)
- Риски и пробелы test-ов: правка без commit-а не меняет head, поэтому после неё `fast` red не снимет. Marker прежнего gate без профиля снимается как раньше.

## 7. Gate не советует то, что уже сделано

Code: `harness/hooks/gate.mjs:1128-1137` · key lines: 1132

```js
    const redOfFull = () => PROFILE !== "full" && isRedFull(readRedMarker(redMarker), head)
    const nothingRan = (reason) => {
        writeVerdict("none", 0, reason)
        if (fs.existsSync(redMarker)) {
            const ways = [redOfFull() && "the profile full", !scopeWhy && "GATE_SCOPE=all"].filter(Boolean).join(" and ")
            say(`[gate] warning: this worktree is still red from an earlier run, and only a run that checks something clears it${ways ? `: run the gate with ${ways}` : `; this run took every package and found no script of the profile ${PROFILE}`}`)
        }
        say("[gate] nothing ran (" + PROFILE + "): " + reason + ". This is not green.")
        return 0
    }
```

- Что делает: называет `GATE_SCOPE=all`, только если run сузил scope, и профиль `full`, если red оставил он. Когда run и так взял все пакеты, говорит, что script-ов этого профиля нет.
- Почему здесь: ticket называет эту строку gate.
- Без него: агент повторял бы ту же команду без конца.
- Требование: [Что делаем](../issues/569-ticket-lock-вне-git-и-все-записи-под-ним.md#что-делаем)
- Риски и пробелы test-ов: нет.

## 8. Команда для PowerShell

Code: `harness/hooks/stop.mjs:326-335` · key lines: 332

```js
export function gateCommand(gate, profile, platform = process.platform) {
    const program = `node "${platform === "win32" ? gate.replaceAll("\\", "/") : gate}" ${profile}`
    const bash = `\`${program} </dev/null; echo "EXIT=$?"\``
    const wide = "put `GATE_SCOPE=all` before `node`"
    if (platform !== "win32") return { run: bash, wide }
    return {
        run: `\`$null | ${program}; "EXIT=$LASTEXITCODE"\` in PowerShell (in Git Bash ${bash})`,
        wide: `put \`$env:GATE_SCOPE = "all"; \` before it in PowerShell (in Git Bash ${wide})`,
    }
}
```

- Что делает: на Windows даёт две команды, для PowerShell и для Git Bash, на других системах одну.
- Почему здесь: ticket требует команду для PowerShell; Git Bash назван тоже, потому что у агента на Windows бывает любой из двух.
- Без него: знак `<` в PowerShell даёт ошибку, и агент не запускал бы gate.
- Требование: [Что делаем](../issues/569-ticket-lock-вне-git-и-все-записи-под-ним.md#что-делаем)
- Риски и пробелы test-ов: сама команда в настоящем PowerShell не запускалась: test сверяет текст.

## 9. После compaction implementer слышит свой Ticket

Code: `harness/hooks/after-compact.mjs:334-343` · key lines: 337

```js
async function singleTicket(cwd, ticket, branch) {
    try {
        const { file, id } = await ticketFile(cwd, ticket)
        return `This project has one checkout for the Orchestrator and its one implementer (parallel: single). It is on ${branch}, the branch of ticket ${id}: ${file}. If you implement a ticket here, it is that one, not another ticket the brief below names: read its file and \`git status\` before the next step.\n\n`
    } catch (e) {
        if (!(e instanceof Quiet)) throw e
        process.stderr.write(`after-compact: ${e.message}\n`)
        return ""
    }
}
```

- Что делает: при `parallel: single` на ветке Ticket-а ставит перед сводкой Epic-а строку с этим Ticket-ом и его файлом.
- Почему здесь: ticket требует верный Ticket. Hook не знает, кто перед ним, Orchestrator или implementer, поэтому строка обращена к тому, кто делает Ticket.
- Без него: implementer получал бы только сводку Epic-а, иногда другого.
- Требование: [Что делаем](../issues/569-ticket-lock-вне-git-и-все-записи-под-ним.md#что-делаем)
- Риски и пробелы test-ов: Orchestrator на той же ветке тоже видит эту строку.

## 10. Что сознательно не меняли

Ожидание и съём чужого lock-а в `write-lock.cjs` прежние. `show`, `mark`, `-n` и `ticket evidence` без записи lock не берут. Команда gate для `full` прежняя: Stop hook только отсылает за порядком запуска к правилам Project-а, потому что сам их не знает.

- Требование: [Что делаем](../issues/569-ticket-lock-вне-git-и-все-записи-под-ним.md#что-делаем)

## 11. Как проверено

`ticket-lock`, `owner-check`, `stop-gate-cycle`, `gate-verdict`, `session-hooks` и ещё около 60 файлов shell test-ов Harness (`land.test.sh` и `land-stage.test.sh` оставлены CI); `test/contract/epic-edit.test.ts` и 41 файл рядом; проверка типов и eslint — exit code 0. Каждое новое правило ломалось отдельным mutant-ом, и test становился красным.

- Требование: [Что делаем](../issues/569-ticket-lock-вне-git-и-все-записи-под-ним.md#что-делаем)

## Проверить себя

### 1. Команду `ticket` прервали через Ctrl+C посреди записи. Где останется lock и кто его уберёт?
Ответ: В Harness home, поэтому `git add` его не увидит. Следующая запись в тот же Ticket заметит, что процесса нет, и заберёт lock сразу.
Строки: `harness/lib/ticket-lock.cjs:55-64`

### 2. Почему worfy не ждёт lock так же, как `ticket`, одним вызовом на 30 секунд?
Ответ: Этот вызов останавливает поток. В `ticket` ждать больше нечему, а в main процессе worfy встали бы все окна.
Строки: `src/main/workflow/ticket-lock.ts:23-27`

### 3. `full` упал, человек исправил код без commit-а, `fast` зелёный. Почему worktree всё ещё red?
Ответ: Commit прежний, а `fast` не запускает всего, что запускает `full`. Нужен зелёный `full` или commit и зелёный run на нём.
Строки: `harness/hooks/gate-paths.mjs:102-102`
