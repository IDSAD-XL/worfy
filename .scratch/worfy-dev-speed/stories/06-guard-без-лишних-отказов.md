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

Code: `harness/hooks/guard.mjs:592-669` · key lines: 596, 601, 608, 613, 619, 629, 635, 637, 648, 651, 653, 664, 665

```js
// The check whose code a pipe loses, as { text, nested }, or null. `nested`: src is a script for a new shell (a shell's -c
// script, a quoted word for ssh), where no pipestatus spelling is trusted: that shell is not known to be the call's.
// `expanded`: src is a new shell's script written in double quotes with a `$?` in them, which the shell of the line
// replaces before that shell runs.
function pipeLoss(src, depth, pipefailBefore, nested = false, expanded = false) {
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
    const shown = (k) => ({ text: raw.slice(cmds[k].at, cmds[k].end).trim(), nested })
    for (let k = 0; k < cmds.length; k++) {
        const d = depths[cmds[k].at]
        let low = d
        for (let i = k ? cmds[k - 1].at : 0; i <= cmds[k].at; i++) low = Math.min(low, depths[i])
        levels.length = Math.min(levels.length, low + 1)
        while (levels.length < d + 1) levels.push(levels[levels.length - 1])
        pipefailAt[k] = levels[d]
        if (depth < 3)
            for (const s of carried([...cmds[k], ...cmds[k].redirects])) {
                const doubled = (maskQuotes(raw.slice(cmds[k].at, cmds[k].end), true).match(/"(?:[^"\\]|\\.)*"/g) ?? []).join(" ")
                const early = Boolean(s.shell) && /(?<!\\)\$(\?|\{\?\})/.test(doubled)
                const lost = pipeLoss(s.text, depth + 1, s.shell ? s.pipefail : levels[d], nested || Boolean(s.shell), expanded || early)
                if (lost) return lost
            }
        const change = pipefailChange(cmds[k])
        if (change) levels[d] = change > 0
    }
    // the code of the first stage of the pipeline that starts at command k, read by the command after the pipeline in the
    // spelling of the shell that runs the call; in a script for a new shell, in none
    // the text of a command as the shell reads a status in it: no comment, no single-quoted string, no `\$`
    const readable = (text) => {
        const comment = maskQuotes(text).search(/(^|\s)#/)
        return maskQuotes(comment === -1 ? text : text.slice(0, comment), true).replace(/\\\$/g, "  ")
    }
    // zsh's `time` resets pipestatus: in zsh a pipestatus read after a timed command counts for nothing (bash keeps it).
    // Any `time` word between the previous command and the end of this one counts (`time (…)`, `nice time …`).
    const timed = (k) => callShell() === "zsh" && /(^|[\s;&|(){}!])time(\s|$)/.test(maskQuotes(flat.slice(k ? cmds[k - 1].end : 0, cmds[k].end)))
    const readsFirstStage = (k) => {
        const code = nested || timed(k) ? null : stageCode()
        if (!code) return false
        let e = k
        while (e < cmds.length && pipesOn(joinAfter(flat, cmds, e))) e++
        if (e + 1 >= cmds.length || !/^[ \t;]*[;\n][\s;]*$/.test(joinAfter(flat, cmds, e))) return false
        return code.test(readable(flat.slice(cmds[e + 1].at, cmds[e + 1].end)))
    }
    for (let k = 0; k < cmds.length; k++) {
        const join = joinAfter(flat, cmds, k)
        if (!pipesOn(join)) continue
        const first = k === 0 || !pipesOn(joinAfter(flat, cmds, k - 1))
        if (first && !pipefailAt[k] && isCheck(cmds[k]) && !readsFirstStage(k)) return shown(k)
        // a check in a substitution of that stage (`cat <(pnpm test) | tail`, `echo "$(vitest run)" | head`) writes into
        // the pipe, and no code of the pipeline is its own
        if (first && !pipefailAt[k] && substitutedCheck([...cmds[k], ...cmds[k].redirects])) return shown(k)
        const before = join.slice(0, join.replace(/>\|/g, "  ").replace(/\|\|/g, "  ").indexOf("|"))
        const closes = (cmds[k].length === 1 && /^(\}|done|fi|esac)$/.test(cmds[k][0])) || before.includes(")")
        if (!closes) continue
        for (let j = 0; j < k; j++) {
            if (pipefailAt[j] || !isCheck(cmds[j])) continue
            const next = joinAfter(flat, cmds, j)
            const after = readable(flat.slice(cmds[j + 1].at, cmds[j + 1].end))
            // `$?` (not when the shell of the line expands it first: a double-quoted script), or the code in the spelling
            // of the shell of the call (the other spelling is empty there), not in a script for a new shell
            const readsCode =
                toFile(flat.slice(cmds[j].at, cmds[j].end)) &&
                /^[\s;]*$/.test(next) &&
                ((!expanded && /\$\?|\$\{\?\}/.test(after)) || (!nested && !timed(j) && (stageCode()?.test(after) ?? false)))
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
  Первая стадия, чей код следующая команда после `;` читает в написании shell-а вызова (раздел 5; не в комментарии, не
  в одинарных кавычках и не как `\$` — `readable`), проходит; в zsh — не после слова `time`, которое сбрасывает
  `pipestatus` (`timed`). `$?` группы в скрипте нового shell-а в двойных кавычках не засчитывается: его подставляет
  shell строки (`expanded`). Команда Monitor правилом pipe не судится: это наблюдение, а не запуск проверки. Группа в pipe целиком (`( … ) 2>&1 |`, `{ …; } |`,
  `done |`, `esac |`) считает piped каждую проверку до неё, кроме той, что пишет вывод в файл и чей `$?` читает
  следующая команда. Подстановка, скрипт `sh -c` и слова `eval` судятся как отдельные строки; проверка в подстановке
  первой стадии считается переданной в pipe (`substitutedCheck`, раздел 4).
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

## 3. Проверка — любое слово проверки, кроме текстовых утилит

Code: `harness/hooks/guard.mjs:443-468` · key lines: 447, 449, 450, 455, 457, 460, 467

```js
function textOnly(words) {
    const isText = (w) => {
        const prog = programName(w[0] ?? "")
        const args = w.slice(1)
        if (prog === "find") return !args.some((a) => /^-(exec|execdir|ok|okdir)$/.test(a))
        if (prog === "rg") return !args.some((a) => /^--pre(=|$)/.test(a))
        if (prog === "fd") return !args.some((a) => /^(-x|-X|--exec|--exec-batch)(=|$)/.test(a))
        if (prog === "sed") return !args.some((a) => /^s(.).*\1.*\1[gpiImM0-9]*e[gpiImM0-9]*$/.test(a) || /(^|[;\n])\s*\d*e\s/.test(a))
        if (prog === "git") {
            let i = 0
            while (i < args.length && args[i].startsWith("-")) i += /^(-C|-c|--git-dir|--work-tree|--namespace)$/.test(args[i]) ? 2 : 1
            if (args[i] === "grep") return !args.slice(i + 1).some((a) => /^(-O|--open-files-in-pager)/.test(a))
            return GIT_DATA.test(args[i] ?? "")
        }
        if (prog === "gh") return !/^(pr checks|(codespace|cs) ssh|(extension|extensions|ext) exec)$/.test(ghWords(w).slice(0, 2).join(" "))
        return TEXT_ONLY.test(prog) || READS_ONLY.test(prog)
    }
    return isText(pastRunners(words))
}
// Whether a simple command is a check: a check word anywhere in it (VERIFY, the program word included: `vue-tsc`,
// `pytest-3`, `python -m pytest`, `bash -c "pnpm test"`), unless it only reads or prints text.
function isCheck(words) {
    let w = [...words]
    while (w.length && /^[A-Za-z_][A-Za-z0-9_]*=/.test(w[0])) w = w.slice(1)
    return w.length > 0 && !textOnly(w) && VERIFY.test(w.join(" "))
}
```

- Что делает: правило fail-closed. Простая команда со словом проверки где угодно, включая слово программы (`VERIFY`:
  `vitest`, `eslint`, `tsc` и `vue-tsc`, `jest`, `pytest` и `pytest-3`; `pnpm`/`yarn`/`npm`/`bun`/`deno` с `lint`/`test`/
  `typecheck`/`check`/`build`; `gh pr checks`; gate; `*.test.sh`; `node --test`, `node --run` такого script-а), —
  проверка, чем бы её ни запускали (`python -m pytest`, `uv run`, `ssh host pnpm test`, `bash -c "pnpm test"`). Исключение
  одно: команда только читает или печатает текст (`textOnly`) — текстовая утилита (`TEXT_ONLY`, `READS_ONLY`) после
  присваиваний и обёрток, `git` с подкомандой из `GIT_DATA`, `gh` с чем угодно, кроме `pr checks`, `codespace ssh` и
  `extension exec`. Текстовая утилита, которая запускает команду (`find -exec`, `fd -x`, `rg --pre`, `e` у `sed`,
  `git grep -O`), — не исключение. Судится только
  первая стадия pipeline, как на main.
- Почему здесь: направление Orchestrator-а после четырёх раундов review PR #2414 одного класса — суждение «проверка ли
  это» по программам каждый раз пропускало новую форму (`python -m pytest`, `node -e`, `git bisect run`, `vue-tsc`,
  `node --run vitest`). Теперь пропуск надо назвать явно, а незнакомая программа со словом проверки — отказ.
- Без него: каждая незнакомая обёртка или длинное имя tool-а с проверкой в pipe проходит, а red run показывает exit
  code `tail`.
- Требование: [Что сделать, п. 1](../issues/06-guard-без-лишних-отказов.md#что-сделать)
- Риски и пробелы test-ов: незнакомая программа, которая только читает, со словом проверки в аргументе получает
  лишний отказ, как на main. Проверка не в первой стадии (`ls | xargs vitest | tail`), через переменную, файл script-а и
  heredoc в shell проходят — записано в шапке раздела. Свойство против main (`guard-pipe-corpus.jsonl`) держит то, что
  main отказывал: пропуск такой команды требует причины из закрытого списка.

## 4. Скрипт в кавычках и проверка в подстановке

Code: `harness/hooks/guard.mjs:469-522` · key lines: 499, 504, 506, 508, 511, 517, 520

```js
// The scripts a command carries: its `$( … )` and backquote substitutions, a shell's -c script, eval's words, and any
// word with a `|` and a space of a command that is no text utility — a quoted script given to ssh, docker, wsl, pwsh, cmd,
// nix-shell, flock or script is not told apart from data, so it is judged as a script. `shell` marks a new shell,
// which pipefail of this line does not reach, and `pipefail` its own -o pipefail.
function carried(words) {
    const out = []
    for (const word of words)
        for (let i = 0; i < word.length; i++) {
            if (word[i] === "$" && word[i + 1] === "(") {
                let depth = 1
                let j = i + 2
                while (j < word.length && depth) {
                    if (word[j] === "\\") j++
                    else if (word[j] === "(") depth++
                    else if (word[j] === ")") depth--
                    j++
                }
                out.push({ text: word.slice(i + 2, depth ? j : j - 1) })
                i = j - 1
            } else if (word[i] === "`") {
                const j = word.indexOf("`", i + 1)
                out.push({ text: word.slice(i + 1, j === -1 ? word.length : j) })
                i = j === -1 ? word.length : j
            }
        }
    const w = pastRunners(words)
    const prog = programName(w[0] ?? "")
    let script = -1
    if (/^(sh|bash|zsh|dash|ksh|mksh|ash)$/.test(prog)) {
        const c = w.findIndex((a, k) => k > 0 && /^-[A-Za-z]*c$/.test(a))
        const at = w[c + 1] === "--" ? c + 2 : c + 1
        if (c !== -1 && w[at] !== undefined) {
            const opts = w.slice(1, c)
            const pipefail = opts.some((a, k) => a === "pipefail" && /^-[A-Za-z]*o$/.test(opts[k - 1] ?? ""))
            out.push({ text: w[at], shell: true, pipefail })
            script = words.length - w.length + at
        }
    } else if (prog === "eval") out.push({ text: w.slice(1).join(" ") })
    // eval's words run in the shell of the call and are pushed above: no word of eval is a script for a new shell
    if (prog !== "eval" && !textOnly(words))
        words.forEach((word, k) => {
            const bare = word.replace(/\$\((?:[^()]|\([^()]*\))*\)|`[^`]*`/g, "")
            if (k !== script && bare.includes("|") && /\s/.test(bare)) out.push({ text: word, shell: true, pipefail: false })
        })
    return out
}
// Whether a substitution of the command runs a check whose output is not sent to a file. A script
// for a new shell needs no skip here: its text is a word of the stage, which isCheck already reads.
function substitutedCheck(words) {
    return carried(words).some((s) => {
        const f = flattenHeredocs(s.text).flat
        return lex(f).some((c) => c.length > 0 && isCheck(c) && !toFile(f.slice(c.at, c.end)))
    })
}
```

- Что делает: `carried` отдаёт скрипты команды — подстановки, скрипт `-c` shell-а (после `--` тоже), слова `eval` (они
  идут в shell-е вызова) и, у команды, которая не текстовая утилита и не `eval`, каждое слово с `|` и пробелом вне подстановок: скрипт в кавычках для
  `ssh`, `docker exec`/`run`, `wsl`, `pwsh`, `cmd`, `nix-shell`, `flock`, `script` от данных не отличить, и он судится как
  строка нового shell-а без `pipefail`. `pastRunners` (`guard.mjs:401`) снимает обёртки вместе со значениями их опций — у
  каждой обёртки свой список (`env -C w`, `xargs -I {}`, `timeout -k 5`, `caffeinate -t 60`, но не `caffeinate -d`) — и `--`. `substitutedCheck`: проверка в подстановке первой стадии или её
  redirect-а (`cat <(pnpm test) | tail`, `tee o.log < <(pnpm test) | tail`) — в pipe, если не пишет в файл.
- Почему здесь: review r5 PR #2414 — main отказывал этим формам, а guard раунда 5 их пропускал (high и med).
- Без него: `ssh pc 'cd repo && pnpm test 2>&1 | tail -40'` и `echo "$(pnpm test)" | tail` проходят, а red run
  показывает exit code `tail`.
- Требование: [Что сделать, п. 1](../issues/06-guard-без-лишних-отказов.md#что-сделать)
- Риски и пробелы test-ов: слово данных с `|` и пробелом у незнакомой программы получает лишний отказ, как на main.
  Текстовая утилита, которая сама запускает команду (`awk` с `system()`, `sed` с `e` после адреса, `git -c
  diff.external`, `GIT_EXTERNAL_DIFF`, `sort --compress-program`), проходит — записано в шапке раздела 2.

## 5. Код стадии — в написании shell-а вызова

Code: `harness/hooks/guard.mjs:365-395` · key lines: 372, 373, 374, 377, 380, 385, 394

```js
// The shell that runs a Bash call, which decides how the code of a pipeline's stage is spelled: zsh, bash, or null when
// it is unknown. Claude Code runs Git Bash on Windows; elsewhere it runs CLAUDE_CODE_SHELL when its name holds bash or
// zsh and it runs (a path to an executable file, or a bare name found as one in a PATH folder: Claude Code tries
// `<name> --version`, the guard looks the file up without running it), else SHELL.
// CLAUDE_GUARD_SHELL (tests only) names it instead.
function callShell() {
    const env = process.env
    const named = env.CLAUDE_GUARD_SHELL || (process.platform === "win32" ? "bash" : (codeShell(env.CLAUDE_CODE_SHELL) ?? env.SHELL ?? ""))
    const name = programName(named)
    return name === "zsh" || name === "bash" ? name : null
}
function codeShell(value) {
    if (!value || !/bash|zsh/.test(programName(value))) return null
    if (/[\\/]/.test(value)) return runnable(value)
    const dirs = (process.env.PATH ?? "").split(path.delimiter).filter(Boolean)
    return dirs.some((dir) => runnable(path.join(dir, value))) ? value : null
}
function runnable(file) {
    if (!file) return null
    try {
        fs.accessSync(file, fs.constants.X_OK)
        return fs.statSync(file).isFile() ? file : null
    } catch {
        return null
    }
}
// How the shell of the call reads the code of the first stage of the last pipeline (or of the last command), or null.
function stageCode() {
    const shell = callShell()
    return shell === "zsh" ? /\$\{?pipestatus\[1\]/ : shell === "bash" ? /\$\{PIPESTATUS\[0\]\}/ : null
}
```

- Что делает: `callShell` называет shell, который выполняет вызов Bash: на Windows — Git Bash, иначе
  `CLAUDE_CODE_SHELL`, если в имени есть `bash` или `zsh` и это исполняемый файл — по пути или голое имя в папке `PATH`
  (`codeShell`; Claude Code пробует `<имя> --version`, guard только ищет файл), иначе `SHELL`, по имени файла; `CLAUDE_GUARD_SHELL` (только test-ы) задаёт его сам. `stageCode`
  отдаёт написание кода первой стадии для этого shell-а: zsh — `${pipestatus[1]}`, bash — `${PIPESTATUS[0]}`, иначе
  ничего. `readsFirstStage` и правило группы принимают только его (правило группы — ещё `$?`); отказ называет нужное
  написание. В скрипте нового shell-а (`bash -c '…'`, `ssh pc '…'`; метка `nested` в `pipeLoss`) не принимается ни одно
  написание: его shell guard не знает, код там держат только `pipefail` и форма с файлом; отказ говорит это.
- Почему здесь: review r7 PR #2414 (high) — в zsh вызова `bash -c '…${pipestatus[1]}'` проходил, а bash печатал
  `EXIT=`; max review PR #2414 (high) — в zsh, где Bash tool работает на Mac, `${PIPESTATUS[0]}` пуст, и
  `pnpm lint 2>&1 | tail -40; echo "EXIT=${PIPESTATUS[0]}"` печатал `EXIT=` на красном lint; main такое отказывал.
- Без него: guard пропускает чтение кода, которое в этом shell-е пусто, а red run показывает пустой код или код `tail`.
- Требование: [Что сделать, п. 1](../issues/06-guard-без-лишних-отказов.md#что-сделать)
- Риски и пробелы test-ов: shell определяется по окружению hook-а, а не по самому вызову; если Claude Code запускает
  shell не из `CLAUDE_CODE_SHELL` или `SHELL`, guard читает не то написание. Ветку Windows проверяет только case
  `SHELL=/bin/zsh` на Windows CI job: на Mac mutant без неё выживает.

## 6. EnterWorktree от Subagent-а

Code: `harness/hooks/guard.mjs:169-182` · key lines: 169, 171, 172, 175, 178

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

## 7. Implementer не ждёт CI

Code: `harness/hooks/guard.mjs:682-719` · key lines: 687, 693, 694, 696, 699, 714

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
  команда Monitor. Раздел стоит перед отказом раздела 2: цикл опроса с `|` у implementer-а отказывается как
  `ci-poll-implementer`.
- Почему здесь: решение владельца 2 в spec — CI ждёт Orchestrator; ticket называет `agent_id` и id правила (п. 5, 7).
  `-R`, `--watch=`, `run list`, `! until` и Monitor — находки review раунда 1 PR #2414.
- Без него: запрет держится только текстом агента, а опрос CI стоил 38 h за месяц.
- Требование: [Что сделать, п. 5](../issues/06-guard-без-лишних-отказов.md#что-сделать)
- Риски и пробелы test-ов: цикл, который ждёт через файл script-а или через несколько вызовов, проходит; цикл над
  `gh api …/check-runs`, `gh api …/actions/runs` или `gh pr status` тоже (`POLLS` их не называет). Сбой разбора
  пропускает команду. Что Claude Code шлёт PreToolUse с `tool_name` Monitor, живым запуском не проверено: мой вызов
  Monitor дошёл до guard-а как `tool_name` Bash.

## 8. Шаблоны и блок isolation в common rules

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
- Риски и пробелы test-ов: стартовый контекст implementer-а — 14 988 из 15 000 token-ов `bin/start-context`. Чтобы
  уложиться, сокращены формулировки в других разделах `common.md` (список терминов, пример метафор, сигналы gate,
  «Unbounded output», список Scope); смысл правил тот же. Запас 12 token-ов — следующий текст для implementer-а упрётся в
  порог.

## 9. Что сознательно не меняли

Порог `bin/start-context` не поднят. ADR-0115 (матрица гарантий, строка 29) называет старый matcher — ADR правит
Orchestrator. Heredoc в shell (`bash <<EOF`) остаётся известным пределом. `carried` повторяет `substitutionsOf`, а список обёрток `pastRunners` — третья копия
(`RUNS_NEXT`, `TARGET_WRAPPERS`): объединение — отдельный ticket, по указанию Orchestrator-а. `rules-hooks.test.sh` не читает `HOOKS_DIR`.

## 10. Как проверено

`bash harness/hooks/tests/guard-pipe.test.sh` на hook-ах `origin/main` — exit 1; case-ы раунда 2 на guard-е раунда 1 —
exit 1 (36 FAIL из 165); case-ы раунда 3 на guard-е раунда 2 — exit 1 (21 FAIL); раунда 4 на guard-е раунда 3 — exit 1 (10 FAIL); раунда 5 на guard-е раунда 4 — exit 1 (32 FAIL, из них 16 —
свойство против main); раунда 6 на guard-е раунда 5 — exit 1 (26 FAIL, из них 19 — свойство против main); раунда 7 на guard-е раунда 6 —
exit 1 (28 FAIL, из них 8 — свойство против main); раунда 8 на guard-е раунда 7 — exit 1 (24 FAIL); раунда 9 на guard-е раунда 8 — exit 1 (4 FAIL);
раунда 10 на guard-е раунда 9 — exit 1 (11 FAIL); на ветке — exit 0 (337 ok). Выборка: каждая 35-я строка выгрузки 3502 отказов — 100 команд,
guard отказывает 6 (все — настоящая проверка в pipe), старый — 98. Mutant-ы: раунд 1 — 56, раунд 2 — 46, раунд 3 — 12, раунд 4 — 16, раунд 5 — 20, раунд 6 — 14 (13 красные, один эквивалентный — его строка удалена), раунд 7 — 17 (16 красные; ветку Windows
на Mac не отличить), раунд 8 — 11, раунд 9 — 4, раунд 10 — 6, все красные;
список — в «Итог» ticket-а. Все `harness/hooks/tests/*.test.sh`, `start-context`, `plugin-neutral`, `pnpm lint`,
`pnpm typecheck` — exit 0.

## Проверить себя

1. Почему `{ pnpm test; echo "EXIT=$?"; } | tail` отказ, а `{ pnpm test > o.log 2>&1; echo "EXIT=$?"; } | tail` — нет?
   - Ответ: в группе в pipe пропуск только проверке, чей вывод ушёл в файл и чей `$?` прочитан следующей командой
     после `;`; в первой команде вывод идёт в pipe.
   - Строки: `harness/hooks/guard.mjs:652-667`
2. Почему `(set -o pipefail); (pnpm test | tail)` отказ, а `{ set -o pipefail; }; pnpm test | tail` — нет?
   - Ответ: `pipefail` живёт в своём subshell-е: вложенный наследует его, выход из `( )` отбрасывает то, что subshell
     включил, а группа `{ }` — тот же shell.
   - Строки: `harness/hooks/guard.mjs:606-624`
3. Что происходит, если разбор раздела 2 бросает исключение?
   - Ответ: решает старое правило — проверка (`VERIFY`) до первого `|` строки, которая не начинается с текстовой утилиты.
   - Строки: `harness/hooks/guard.mjs:725-730`

## 11. Что нашёл review и что осталось

> VERIFIED
> Consider: none.
> Noted: `harness/hooks/guard.mjs:619` — `$?` or `${pipestatus[1]}` inside a double-quoted `eval` word is expanded by the call shell before `eval` runs (`eval "{ pnpm test > o.log 2>&1; echo EXIT=$?; } | tail"` prints `EXIT=0` on a red run; main refuses); the `early` flag is set only for new-shell scripts (low: an unusual form, the owner's «don't overdo security» rule). Fail-closed extra denies: `nice time`, `command time` and a group with `time` under zsh (main refuses them too). Evidence lines of the ticket name pre-rebase shas (same tree in `harness`).
> Dismissed: none.
> Second max review items fixed: `time` under zsh — all 29 forms refused (time -p, time ( … ), time { … }, true && time, ! time, |&, if … then time), external `\time` and `/usr/bin/time` keep the code and pass, bash PIPESTATUS after time counts; the code read masks comments, single quotes and `\$`; `$?` inside a double-quoted new-shell script (ssh pc "…", bash -c "…${?}…", nested) does not count; for a worfy:implementer the CI-poll rule runs first and logs `ci-poll-implementer` (checked by WORFY_GUARD_LOG), the main Session's same loop meets the pipe rule. No wrong deny of main-allowed plain forms in 27 probes. Tests (temp HOME): guard-pipe 337 ok, guard-verification 131, rules-hooks 388, guard-areas 250 — all EXIT=0; 6 of 6 mutants killed. ci-ok success on 75568371d.
> Review depth: medium — narrow round 10 after the second MAX-REVIEW REJECTED
> Review tokens: 91046

Code: `harness/hooks/guard.mjs:619-619` · key lines: 619

```mjs
                const early = Boolean(s.shell) && /(?<!\\)\$(\?|\{\?\})/.test(doubled)
```
