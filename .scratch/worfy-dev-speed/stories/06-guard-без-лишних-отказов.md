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

Code: `harness/hooks/guard.mjs:446-480` · key lines: 449, 460, 464, 465, 467, 473, 474, 475

```js
function pipeLoss(src, depth, pipefailBefore) {
    if (process.env.CLAUDE_GUARD_PIPE_THROW) throw new Error("a failure asked for by a test")
    const flat = flattenHeredocs(src).flat
    const cmds = lex(flat)
    const pipefailAt = []
    let pipefail = pipefailBefore
    const shown = (k) => flat.slice(cmds[k].at, cmds[k].end).trim()
    for (let k = 0; k < cmds.length; k++) {
        pipefailAt[k] = pipefail
        if (depth < 3)
            for (const s of carried(cmds[k])) {
                const lost = pipeLoss(s.text, depth + 1, s.shell ? s.pipefail : pipefail)
                if (lost) return lost
            }
        if (setsPipefail(cmds[k])) pipefail = true
    }
    for (let k = 0; k < cmds.length; k++) {
        const join = joinAfter(flat, cmds, k)
        if (!pipesOn(join)) continue
        if (!pipefailAt[k] && isCheck(cmds[k])) return shown(k)
        const before = join.slice(0, join.replace(/\|\|/g, "  ").indexOf("|"))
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

- Что делает: строка делится lexer-ом `lex` на простые команды вне кавычек и heredoc. Отказ — только проверке,
  которая сама стоит перед `|` и до которой `pipefail` не объявлен. Группа в pipe целиком (`( … ) |`, `{ …; } |`,
  `done |`) считает piped каждую проверку до неё, кроме той, что пишет вывод в файл и чей `$?` читает следующая команда
  после `;`. Подстановка `$( … )`, скрипт `sh -c` и слова `eval` судятся как отдельные строки; `pipefail` строки
  доходит до подстановки, но не до нового shell.
- Почему здесь: ticket называет раздел 2 и `lex` в своём следе (п. 1). Lexer теперь отдаёт и `end` — смещение
  оператора, который закрыл команду: по тексту между `end` и началом следующей команды видно, `|` это или `;`.
- Без него: guard снова отказывает командам с сохранённым exit code. Без правила группы `{ pnpm test; } | tail`
  прошёл бы, а старый guard его ловил.
- Требование: [Что сделать, п. 1](../issues/06-guard-без-лишних-отказов.md#что-сделать)
- Риски и пробелы test-ов: lexer лексический, как весь guard. Проверка через переменную (`$CHECK | tail`) или файл
  скрипта проходит. Правило группы не ищет начало группы и считает все проверки строки до неё — лишний отказ возможен,
  дыры нет. Сбой внутри раздела возвращает старое правило «до первого `|`» (`CLAUDE_GUARD_PIPE_THROW`, только test-ы).

## 3. Слово проверки в команде чтения

Code: `harness/hooks/guard.mjs:361-378` · key lines: 364, 365, 366, 367, 371

```js
function onlyReads(w) {
    const prog = programName(w[0] ?? "")
    const args = w.slice(1)
    if (/^(grep|egrep|fgrep|cat|ls|ps|pgrep|head|tail)$/.test(prog)) return true
    if (prog === "rg") return !args.some((a) => /^--pre(=|$)/.test(a))
    if (prog === "sed") return args.some((a) => /^-[A-Za-z]*n[A-Za-z]*$/.test(a))
    if (prog === "find") return !args.some((a) => /^-(exec|execdir|ok|okdir)$/.test(a))
    if (prog === "git") {
        let i = 0
        while (i < args.length && args[i].startsWith("-")) i += /^(-C|-c|--git-dir|--work-tree|--namespace)$/.test(args[i]) ? 2 : 1
        return args[i] === "grep" && !args.slice(i + 1).some((a) => /^(-O|--open-files-in-pager)/.test(a))
    }
    return false
}
const isCheck = (words) => {
    const w = pastRunners(words)
    return w.length > 0 && !onlyReads(w) && VERIFY.test(w.join(" "))
}
```

- Что делает: программа простой команды (после присваиваний и обёрток `env`, `timeout`, `xargs`…) из списка ticket-а
  не проверка, даже если в её аргументах стоит `vitest`. Исключены формы, которые запускают программу: `find -exec`,
  `rg --pre`, `git grep -O`; `sed` — только с `-n`.
- Почему здесь: список команд чтения — из ticket-а (п. 1). Почему `find -exec`, `rg --pre` и `git grep -O` не в
  пропуске — их запуск программы виден из документации этих команд; в ticket-е не записано.
- Без него: `sed -n 1,40p scripts/vitest-electron.mjs | grep argv` снова отказ (79 из 665 отказов выборки).
- Требование: [Что сделать, п. 1](../issues/06-guard-без-лишних-отказов.md#что-сделать)
- Риски и пробелы test-ов: `sed` с командой `e` и `-n` (GNU) запускает текст — известный предел, записан в шапке
  раздела.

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

Code: `harness/hooks/guard.mjs:523-551` · key lines: 524, 528, 529, 531, 540

```js
    for (const words of lex(flat)) {
        const inLoop = inLoopBefore || spans.some(([a, b]) => words.at >= a && words.at < b)
        const w = pastRunners(words)
        const gh = programName(w[0] ?? "") === "gh"
        const sub = `${w[1] ?? ""} ${w[2] ?? ""}`
        if (gh && (sub === "run watch" || (sub === "pr checks" && w.includes("--watch")))) return `gh ${sub}`
        if (programName(w[0] ?? "") === "watch" && /\bgh\s+(pr\s+(checks|view)|run\s+(view|watch))\b/.test(w.slice(1).join(" ")))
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
                "the orchestrator resumes you by message if CI goes red. One look stays allowed: a single `gh pr view --json mergeStateStatus` or `gh pr checks`.",
            "ci-poll-implementer"
        )
}
```

- Что делает: implementer-у (Subagent `worfy:implementer`, на Codex `worfy-implementer`) отказ на `gh run watch`,
  `gh pr checks --watch`, `watch … gh …` и цикл `while`/`until`/`for`/`repeat`, в условии или теле которого
  `gh pr checks`, `gh run view` или `gh pr view`. Цикл ищется по ключевым словам в позиции команды вне кавычек, до
  его `done`. Одиночный взгляд проходит; главная Session и reviewer не отказываются.
- Почему здесь: решение владельца 2 в spec — CI ждёт Orchestrator; ticket называет `agent_id` и id правила (п. 5, 7).
  `--watch` и `watch` добавлены, потому что это тот же опрос одной командой; в ticket-е они не названы.
- Без него: запрет держится только текстом агента, а опрос CI стоил 38 h за месяц.
- Требование: [Что сделать, п. 5](../issues/06-guard-без-лишних-отказов.md#что-сделать)
- Риски и пробелы test-ов: цикл, который ждёт через скрипт-файл или `sleep` с `gh` в другой команде вызова,
  проходит. Сбой разбора пропускает команду.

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
- Риски и пробелы test-ов: стартовый контекст implementer-а — 14 998 из 15 000 token-ов `bin/start-context`. Чтобы
  уложиться, сокращены формулировки в других разделах `common.md` (список терминов, пример метафор, сигналы gate); смысл
  правил тот же, но следующий ticket, который добавит текст, упрётся в порог.

## 7. Что сознательно не меняли

Порог `bin/start-context` не поднят. ADR-0115 (матрица гарантий) называет старый matcher — ADR правит Orchestrator.
`harness/README.md` тоже называет старый matcher: файл вне следа ticket-а.

## 8. Как проверено

`bash harness/hooks/tests/guard-pipe.test.sh` на hook-ах `origin/main` — exit 1, на ветке — exit 0. Выборка: каждая
35-я строка выгрузки 3502 отказов — 100 команд, guard отказывает 6 (все — настоящая проверка в pipe), старый — 98.
Mutant-ы каждого нового решения — в «Итог» ticket-а. `guard-merge`, `guard-areas`, `guard-verification`,
`guard-silent`, `rules-hooks`, `start-context` — exit 0.

## Проверить себя

1. Почему `{ pnpm test; echo "EXIT=$?"; } | tail` отказ, а `{ pnpm test > o.log 2>&1; echo "EXIT=$?"; } | tail` — нет?
   - Ответ: в группе в pipe пропуск только проверке, чей вывод ушёл в файл и чей `$?` прочитан следующей командой
     после `;`; в первой команде вывод идёт в pipe.
   - Строки: `harness/hooks/guard.mjs:469-476`
2. Почему `set -o pipefail; sh -c 'pnpm test | tail'` отказ?
   - Ответ: новый shell не наследует `pipefail` строки; скрипт `-c` судится со своим `pipefail` — опцией этого shell.
   - Строки: `harness/hooks/guard.mjs:455-459`
3. Что происходит, если разбор раздела 2 бросает исключение?
   - Ответ: решает старое правило — проверка до первого `|` строки, которая не начинается с текстовой утилиты.
   - Строки: `harness/hooks/guard.mjs:481-491`
