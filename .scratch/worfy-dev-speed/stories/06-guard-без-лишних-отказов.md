# Code story — worfy-dev-speed 06: guard без лишних отказов — exit code, worktree, glob; отказ опроса CI implementer-у

Kind: pr · Epic: worfy-dev-speed · Ticket: 06 · PR: - · Language: ru

## 1. Что было не так

Раздел 2 guard-а брал всё до первого `|` строки и искал там `pnpm test`, `vitest`, `eslint` или `gh pr checks`. Так
он отказывал командам, которые exit code уже сохранили (`… > log 2>&1; echo "EXIT=$?"; grep … log | tail`), командам с
`|` в кавычках и командам чтения со словом проверки в аргументе. Около 87 % из 3861 отказа за месяц — такие. Кроме
того, Subagent-ы тратили вызовы на `EnterWorktree`, которого Claude Code им не даёт, а implementer-ы часами опрашивали
CI.

- Требование: [Что сделать](../issues/06-guard-без-лишних-отказов.md#что-сделать)

## 2. Раздел 2 судит простые команды

Code: `harness/hooks/guard.mjs:572-630` · key lines: 579, 583, 589, 598, 615, 617, 626

```js
function pipeLoss(src, depth, pipefailBefore) {
    if (process.env.CLAUDE_GUARD_PIPE_THROW) throw new Error("a failure asked for by a test")
    // `<( … )` and `>( … )` are substitutions, as `$( … )`: their code is no stage of the pipe around them
    const raw = flattenHeredocs(src).flat
    const outside = maskQuotes(raw)
    const flat = raw.replace(/[<>](?=\()/g, (m, at) => (outside[at] === m ? "$" : m))
    // a command of redirections only (`2>&1` after a `)`) belongs to the group before it: the join spans it
    const cmds = lex(flat).filter((c) => c.length > 0)
    const depths = depthsOf(maskQuotes(flat))
    const pipefailAt = []
    // pipefail by nesting level: a level inherits the one above it, and leaving it drops what it set
    const levels = [pipefailBefore]
    const shown = (k) => flat.slice(cmds[k].at, cmds[k].end).trim()
    for (let k = 0; k < cmds.length; k++) {
        const d = depths[cmds[k].at]
        let low = d
        for (let i = k ? cmds[k - 1].at : 0; i <= cmds[k].at; i++) low = Math.min(low, depths[i])
        levels.length = Math.min(levels.length, low + 1)
        while (levels.length < d + 1) levels.push(levels[levels.length - 1])
        pipefailAt[k] = levels[d]
        if (depth < 3)
            for (const s of carried(cmds[k])) {
                const lost = pipeLoss(s.text, depth + 1, s.shell ? s.pipefail : levels[d])
                if (lost) return lost
            }
        const change = pipefailChange(cmds[k])
        if (change) levels[d] = change > 0
    }
    // the code of stage `stage` of the pipeline that starts at command k, read by the command after the pipeline
    const readsStage = (k, stage) => {
        let e = k
        while (e < cmds.length && pipesOn(joinAfter(flat, cmds, e))) e++
        if (e + 1 >= cmds.length || !/^[ \t;]*[;\n][\s;]*$/.test(joinAfter(flat, cmds, e))) return false
        // a comment (a `#` outside every quote) or a single-quoted string reads nothing
        const text = flat.slice(cmds[e + 1].at, cmds[e + 1].end)
        const comment = maskQuotes(text).search(/(^|\s)#/)
        const next = maskQuotes(comment === -1 ? text : text.slice(0, comment), true)
        return new RegExp(`\\$\\{?pipestatus\\[${stage + 1}\\]|\\$\\{PIPESTATUS\\[${stage}\\]\\}`).test(next)
    }
    for (let k = 0; k < cmds.length; k++) {
        const join = joinAfter(flat, cmds, k)
        if (!pipesOn(join)) continue
        const first = k === 0 || !pipesOn(joinAfter(flat, cmds, k - 1))
        if (!pipefailAt[k] && isCheck(cmds[k]) && !(first && readsStage(k, 0))) return shown(k)
        const before = join.slice(0, join.replace(/>\|/g, "  ").replace(/\|\|/g, "  ").indexOf("|"))
        const closes = (cmds[k].length === 1 && /^(\}|done|fi|esac)$/.test(cmds[k][0])) || before.includes(")")
        if (!closes) continue
        for (let j = 0; j < k; j++) {
            if (pipefailAt[j] || !isCheck(cmds[j])) continue
            const next = joinAfter(flat, cmds, j)
            const readsCode =
                toFile(flat.slice(cmds[j].at, cmds[j].end)) &&
                /^[\s;]*$/.test(next) &&
                /\$\?|\$\{\?\}|pipestatus|PIPESTATUS/.test(flat.slice(cmds[j + 1].at, cmds[j + 1].end))
            if (!readsCode) return shown(j)
        }
    }
    return null
}
```

- Что делает: строка делится lexer-ом `lex` на простые команды вне кавычек и heredoc; команда из одних redirect-ов
  (`2>&1` после `)`) не отдельная — join группы тянется через неё. Отказ — проверке, которая сама стоит перед `|` без
  `pipefail` в своём subshell-е: subshell (`( )`, `$( )`, `<( )`) наследует `pipefail` сверху и теряет свой при выходе;
  группа, `if`, цикл и тело функции — тот же shell. `set +o pipefail` выключает. `<( … )` судится как подстановка.
  Первая стадия, чей код следующая команда после `;` читает через `${pipestatus[1]}`/`${PIPESTATUS[0]}` (не в
  комментарии и не в одинарных кавычках), проходит. Группа в pipe целиком (`( … ) 2>&1 |`, `{ …; } |`,
  `done |`, `esac |`) считает piped каждую проверку до неё, кроме той, что пишет вывод в файл и чей `$?` читает
  следующая команда. Подстановка, скрипт `sh -c` и слова `eval` судятся как отдельные строки.
- Почему здесь: ticket называет раздел 2 и `lex` в своём следе (п. 1); redirect после `)`, уровни `pipefail` и
  `pipestatus` — находки review раунда 1 PR #2414; только subshell сбрасывает `pipefail`, и комментарий не читает код —
  раунда 2. Lexer отдаёт `end` — смещение оператора, который закрыл команду: по
  тексту между `end` и началом следующей команды видно, `|` это или `;`.
- Без него: `(cd x && pnpm test) 2>&1 | tail -20` проходит; `(set -o pipefail); pnpm test | tail` проходит; `pnpm test
  | tail; echo done # ${pipestatus[1]}` проходит; guard снова отказывает командам с сохранённым exit code.
- Требование: [Что сделать, п. 1](../issues/06-guard-без-лишних-отказов.md#что-сделать)
- Риски и пробелы test-ов: разбор лексический, как весь guard. Правило группы не ищет начало группы и считает все
  проверки строки до неё — лишний отказ возможен, дыры нет. `)` шаблона `case` закрывает уровень раньше; `pipefail`
  в теле невызванной функции считается. Сбой внутри
  раздела возвращает старое правило «до первого `|`» (`CLAUDE_GUARD_PIPE_THROW`, только test-ы).

## 3. Проверка по слову команды

Code: `harness/hooks/guard.mjs:392-462` · key lines: 400, 403, 409, 410, 417, 427, 431, 434, 449, 461

```js
function isCheck(words, depth = 0, strict = false) {
    let w = [...words]
    while (w.length && /^[A-Za-z_][A-Za-z0-9_]*=/.test(w[0])) w = w.slice(1)
    if (!w.length || depth > 4) return false
    const prog = programName(w[0])
    const args = w.slice(1)
    const nonOption = (from = 0) => args.findIndex((a, i) => i >= from && !a.startsWith("-"))
    // the check word among the arguments: the rule this section replaced, for a program whose own rule found no check
    const named = () => VERIFY.test(args.join(" "))
    // a wrapper: what it runs, past its options and numbers; the word after when the first is an option's value
    // (`env -u NAME pnpm test`, `xargs -I {} vitest {}`, `timeout -s KILL 300 pnpm test`)
    if (/^(env|command|builtin|nohup|time|exec|nice|xargs|timeout|stdbuf|caffeinate|sudo|watch)$/.test(prog)) {
        const rest = pastRunners(/^(sudo|watch)$/.test(prog) ? ["env", ...args] : w)
        const at = args.findIndex((a) => !a.startsWith("-") && !/^\d+(\.\d+)?[smhd]?$/.test(a))
        const valued = at > 0 && args[at - 1].startsWith("-") && rest[0] === args[at]
        return (rest.length > 0 && rest.length < w.length && isCheck(rest, depth + 1, valued)) || (valued && isCheck(args.slice(at + 1), depth + 1))
    }
    if (CHECK_TOOLS.test(prog) || /\.test\.sh$/.test(prog) || prog === "gate.sh") return true
    if (/^(pnpm|yarn|npm|bun)$/.test(prog)) return args.some((a) => !a.startsWith("-") && (CHECK_SCRIPTS.test(a) || CHECK_TOOLS.test(programName(a))))
    if (/^(npx|pnpx|bunx)$/.test(prog)) {
        const t = nonOption()
        return t !== -1 && isCheck(args.slice(t), depth + 1)
    }
    if (/^(node|nodejs|electron|deno)$/.test(prog)) {
        for (const a of args) {
            if (a === "--test") return true
            // `node --run <script>` runs a package.json script
            if (/^--run(=|$)/.test(a)) return CHECK_SCRIPTS.test(a === "--run" ? (args[args.indexOf(a) + 1] ?? "") : a.slice(6))
            if (/^(-e|-p|--eval|--print)$/.test(a)) return named()
            if (!a.startsWith("-")) return /(^|[\\/._-])(vitest|jest|eslint|tsc)([\\/._-]|$)/i.test(a) || programName(a) === "gate.mjs" || named()
        }
        return named()
    }
    if (/^(sh|bash|zsh|dash|ksh|mksh|ash)$/.test(prog)) {
        const c = args.findIndex((a) => /^-[A-Za-z]*c$/.test(a))
        if (c !== -1) return args[c + 1] !== undefined && scriptChecks(args[c + 1], depth)
        const s = nonOption()
        return s !== -1 && (/\.test\.sh$/.test(args[s]) || programName(args[s]) === "gate.sh" || named())
    }
    if (prog === "eval") return scriptChecks(args.join(" "), depth)
    if (prog === "gh") {
        const [a, b] = ghWords(w)
        return a === "pr" && b === "checks"
    }
    if (prog === "find") {
        const x = args.findIndex((a) => /^-(exec|execdir|ok|okdir)$/.test(a))
        return x !== -1 && isCheck(args.slice(x + 1), depth + 1)
    }
    if (prog === "rg") {
        const x = args.findIndex((a) => /^--pre(=|$)/.test(a))
        return x !== -1 && isCheck([args[x].startsWith("--pre=") ? args[x].slice(6) : (args[x + 1] ?? "")], depth + 1)
    }
    if (prog === "git") {
        let i = 0
        while (i < args.length && args[i].startsWith("-")) i += /^(-C|-c|--git-dir|--work-tree|--namespace)$/.test(args[i]) ? 2 : 1
        // a subcommand that only reads or records: its words are data; any other (`bisect run`, `rebase -x`,
        // `submodule foreach`) may run a check
        if (GIT_DATA.test(args[i] ?? "")) return false
        if (args[i] !== "grep") return named()
        const g = args.slice(i + 1)
        const x = g.findIndex((a) => /^(-O|--open-files-in-pager)/.test(a))
        if (x === -1) return false
        const v = g[x].replace(/^(-O|--open-files-in-pager=?)/, "")
        return isCheck([v || (g[x + 1] ?? "")], depth + 1)
    }
    // sed's `e` command or the `e` flag of s/// runs the text as a command
    if (prog === "sed") return args.some((a) => (/^s(.).*\1.*\1[gpiImM0-9]*e[gpiImM0-9]*$/.test(a) || /(^|[;\n])\s*\d*e\s/.test(a)) && VERIFY.test(a))
    // any other program may run a check (`python -m pytest`, `uv run`, `ssh host pnpm test`): a check word among its
    // words counts, as before this section, unless the program only reads or prints text
    return !strict && !TEXT_ONLY.test(prog) && !READS_ONLY.test(prog) && named()
}
```

- Что делает: проверка узнаётся по программе и её subcommand, а не по слову проверки где-то в аргументах. Проверка —
  `vitest`, `eslint`, `tsc`, `jest`, `pytest`; `pnpm`/`yarn`/`npm`/`bun` со script-ом `lint`/`test`/`typecheck`/`check`/
  `build`; `npx vitest` и подобные; `node`/`electron` со script-ом такого tool-а, gate (`gate.mjs`) или `--test`; shell с
  `*.test.sh` или `gate.sh`; скрипт `sh -c` и слова `eval` с проверкой, чей вывод не в файл; `gh pr checks`; и то, что
  её запускает: обёртки (`env`, `timeout`, `xargs`, `sudo`), `find -exec`, `rg --pre`, `git grep -O`, `e` у `sed`.
  Программа без своего правила и не текстовая утилита (`TEXT_ONLY`, `READS_ONLY`) — проверка, если среди её слов есть
  слово проверки: `python -m pytest`, `uv run pytest`, `corepack pnpm test`, `ssh host pnpm test`. Так же — `node`,
  `deno` и shell, чьё правило проверки не нашло (`bash ci.sh pnpm test`), и `git` с подкомандой не из `GIT_DATA`
  (`git bisect run pnpm test`). Слово после значения опции обёртки судится без этого правила (`strict`).
  Поэтому `echo "pnpm test" | tail`, `git log --grep="pnpm test" | head` и `jq '.scripts.test' package.json | head`
  проходят.
- Почему здесь: review раунда 1 PR #2414 — «judge a check by its command word»; список пропусков и gate/`*.test.sh`/
  `node --test` — из того же verdict-а. `sh -c` и `eval` как проверка — дыра, найденная mutation testing-ом раунда 2
  (`bash -c "pnpm test" | tail` проходил). Запасное правило для прочих программ — находка review раунда 2: без него 14
  форм запуска проверки (`python -m pytest | tail` и другие), которые guard main-а ловил, проходили; ветки `node`, shell и
  `git` — находка review раунда 3 (`git bisect run pnpm test | tail` проходил).
- Без него: каждая текстовая утилита со словом проверки в аргументе — снова отказ; `node harness/hooks/gate.mjs fast | grep
  green` проходит.
- Требование: [Что сделать, п. 1](../issues/06-guard-без-лишних-отказов.md#что-сделать)
- Риски и пробелы test-ов: незнакомая программа, которая только читает, со словом проверки в аргументе получает
  лишний отказ, как на main. Проверка через переменную (`$CHECK | tail`), файл script-а, heredoc в shell и опция обёртки со
  значением, которую guard не знает (`timeout -s KILL 300 pnpm test`), проходят — записано в шапке раздела.

## 4. EnterWorktree от Subagent-а

Code: `harness/hooks/guard.mjs:168-181` · key lines: 168, 170, 171, 174, 176

```js
if (tool === "EnterWorktree" && agentId !== "") {
    const dir = cwdOf()
    const own = /^(.*?[\\/]\.claude[\\/]worktrees[\\/][^\\/]+)/.exec(dir)
    if (own) deny(`You were launched in your own worktree ${own[1]} (isolation "worktree"); work there, by absolute paths, and do not call EnterWorktree.`, "enter-worktree")
    let root = false
    try {
        root = fs.statSync(path.join(dir, ".git")).isDirectory()
    } catch {}
    if (root)
        deny(
            `A subagent at the repository root cannot enter a worktree (${dir}); report it — the orchestrator launches you with isolation "worktree".`,
            "enter-worktree"
        )
}
```

- Что делает: Subagent (`agent_id`) в дереве под `.claude/worktrees/` получает «работай там» с путём дерева; в корне
  main checkout (папка `.git`) — «сообщи». Главная Session и прочие папки проходят. Matcher PreToolUse в `hooks.json`
  дополнен `EnterWorktree`.
- Почему здесь: ticket называет `hooks.json` и тексты отказов (п. 4).
- Без него: 539 ошибок `EnterWorktree` за месяц — каждая лишний ход Subagent-а.
- Требование: [Что сделать, п. 4](../issues/06-guard-без-лишних-отказов.md#что-сделать)
- Риски и пробелы test-ов: test подаёт hook-у вход сам; что Claude Code шлёт PreToolUse для `EnterWorktree` с
  `agent_id`, живым запуском не проверено.

## 5. Implementer не ждёт CI

Code: `harness/hooks/guard.mjs:663-700` · key lines: 668, 676, 677, 680, 697

```js
function ciPoll(src, depth, inLoopBefore) {
    const flat = flattenHeredocs(src).flat
    const spans = []
    const open = []
    for (const k of keywordsOf(maskQuotes(flat))) {
        if (/^(while|until|for|repeat)$/.test(k.word)) open.push(k.start)
        else if (k.word === "done" && open.length) spans.push([open.pop(), k.at])
    }
    for (const at of open) spans.push([at, flat.length])
    for (const words of lex(flat)) {
        const inLoop = inLoopBefore || spans.some(([a, b]) => words.at >= a && words.at < b)
        const w = pastRunners(words)
        const gh = programName(w[0] ?? "") === "gh"
        const sub = gh ? ghWords(w).slice(0, 2).join(" ") : ""
        if (gh && (sub === "run watch" || (sub === "pr checks" && w.some((a) => /^--watch(=|$)/.test(a))))) return `gh ${sub}`
        if (programName(w[0] ?? "") === "watch" && /\bgh\b.*\b(pr\s+(checks|view)|run\s+(view|watch|list))\b/.test(w.slice(1).join(" ")))
            return "watch gh"
        if (gh && inLoop && POLLS.test(sub)) return `a loop over gh ${sub}`
        if (depth < 3)
            for (const s of carried(words)) {
                const found = ciPoll(s.text, depth + 1, inLoop)
                if (found) return found
            }
    }
    return null
}
if (bash && subagent && ["worfy:implementer", "worfy-implementer"].includes(agentName)) {
    let poll = null
    try {
        poll = ciPoll(cmd, 0, false)
    } catch {}
    if (poll)
        deny(
            `This command waits for CI (${poll}). The orchestrator waits for CI (skill epic-wave). Finish at the open PR and report: ` +
                "the orchestrator resumes you by message if CI goes red. One look stays allowed: a single `gh pr view --json mergeStateStatus`.",
            "ci-poll-implementer"
        )
}
```

- Что делает: implementer-у (Subagent `worfy:implementer`, на Codex `worfy-implementer`) отказ на `gh run watch`,
  `gh pr checks --watch` (и `--watch=…`), `watch … gh …` и цикл `while`/`until`/`for`/`repeat`, в условии или теле
  которого `gh pr checks`, `gh pr view`, `gh run view` или `gh run list`. Флаги `gh` до subcommand (`-R`/`--repo`)
  пропускаются. Цикл начинается с начала своей команды (после `!`, `then`, `do`, `{`) и кончается своим `done`. Одиночный
  взгляд — только `gh pr view --json mergeStateStatus`; главная Session и reviewer не отказываются. Так же судится
  команда Monitor.
- Почему здесь: решение владельца 2 в spec — CI ждёт Orchestrator; ticket называет `agent_id` и id правила (п. 5, 7).
  `-R`, `--watch=`, `run list`, `! until` и Monitor — находки review раунда 1 PR #2414.
- Без него: запрет держится только текстом агента, а опрос CI стоил 38 h за месяц.
- Требование: [Что сделать, п. 5](../issues/06-guard-без-лишних-отказов.md#что-сделать)
- Риски и пробелы test-ов: цикл, который ждёт через файл script-а или через несколько вызовов, проходит. Сбой разбора
  пропускает команду. Что Claude Code шлёт PreToolUse с `tool_name` Monitor, живым запуском не проверено: мой вызов
  Monitor дошёл до guard-а как `tool_name` Bash.

## 6. Шаблоны и блок isolation в common rules

Code: `harness/hooks/rules/common.md:47-50` · key lines: 48, 49, 50

```md
- Never call lint, tests or CI clean without the exit code. Filtering long output is required; losing
  the exit code is not. A `PreToolUse` guard refuses a check piped without `pipefail` and accepts
  `set -o pipefail; <check> 2>&1 | tail -n 40; echo "EXIT=$?"` and
  `<check> > <f> 2>&1; echo "EXIT=$?"; tail -n 40 <f>`.
```

- Что делает: те же две формы, что и в тексте отказа; обе — case-ы test-а. Ниже, в «Shell commands without a
  confirmation», — строка про git в isolation и строка про glob в кавычках.
- Почему здесь: ticket называет раздел «Evidence before "green"» (п. 2, 3, 6).
- Без него: агент видит формы только после отказа.
- Требование: [Что сделать, п. 2](../issues/06-guard-без-лишних-отказов.md#что-сделать)
- Риски и пробелы test-ов: стартовый контекст implementer-а — 14 979 из 15 000 token-ов `bin/start-context`. Чтобы
  уложиться, сокращены формулировки в других разделах `common.md` (список терминов, пример метафор, сигналы gate,
  «Unbounded output», список Scope); смысл правил тот же. Запас 21 token — следующий текст для implementer-а упрётся в
  порог.

## 7. Что сознательно не меняли

Порог `bin/start-context` не поднят. ADR-0115 (матрица гарантий, строка 29) называет старый matcher — ADR правит
Orchestrator. Heredoc в shell (`bash <<EOF`) остаётся известным пределом. `rules-hooks.test.sh` не читает `HOOKS_DIR`.

## 8. Как проверено

`bash harness/hooks/tests/guard-pipe.test.sh` на hook-ах `origin/main` — exit 1; case-ы раунда 2 на guard-е раунда 1 —
exit 1 (36 FAIL из 165); case-ы раунда 3 на guard-е раунда 2 — exit 1 (21 FAIL); раунда 4 на guard-е раунда 3 — exit 1 (10 FAIL); на ветке —
exit 0 (222 ok). Выборка: каждая 35-я строка выгрузки 3502 отказов — 100 команд,
guard отказывает 6 (все — настоящая проверка в pipe), старый — 98. Mutant-ы: раунд 1 — 56, раунд 2 — 46, раунд 3 — 12, раунд 4 — 16, все красные;
список — в «Итог» ticket-а. Все `harness/hooks/tests/*.test.sh`, `start-context`, `plugin-neutral`, `pnpm lint`,
`pnpm typecheck` — exit 0.

## Проверить себя

1. Почему `{ pnpm test; echo "EXIT=$?"; } | tail` отказ, а `{ pnpm test > o.log 2>&1; echo "EXIT=$?"; } | tail` — нет?
   - Ответ: в группе в pipe пропуск только проверке, чей вывод ушёл в файл и чей `$?` прочитан следующей командой
     после `;`; в первой команде вывод идёт в pipe.
   - Строки: `harness/hooks/guard.mjs:614-626`
2. Почему `(set -o pipefail); (pnpm test | tail)` отказ, а `{ set -o pipefail; }; pnpm test | tail` — нет?
   - Ответ: `pipefail` живёт в своём subshell-е: вложенный наследует его, выход из `( )` отбрасывает то, что subshell
     включил, а группа `{ }` — тот же shell.
   - Строки: `harness/hooks/guard.mjs:583-598`
3. Что происходит, если разбор раздела 2 бросает исключение?
   - Ответ: решает старое правило — проверка (`VERIFY`) до первого `|` строки, которая не начинается с текстовой утилиты.
   - Строки: `harness/hooks/guard.mjs:635-641`
