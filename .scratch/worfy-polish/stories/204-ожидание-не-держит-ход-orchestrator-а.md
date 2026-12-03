# Code story — worfy-polish 204: Ожидание CI не держит ход: долгая foreground-команда в главной Session отказывается

Kind: pr · Epic: worfy-polish · Ticket: 204 · PR: - · Language: ru

## 1. Что было не так

Skill-ы велели ждать CI и lock foreground-командой с `timeout` 600000 и повторять её. Пока команда идёт, ход главной Session
занят, и сообщение человека ждёт вместе с ним. Guard отказывал в таком ожидании только implementer-у.

- Требование: [Что происходит](../issues/204-ожидание-не-держит-ход-orchestrator-а.md#что-происходит)

## 2. Что считается ожиданием

Code: `harness/hooks/guard.mjs:771-779` · key lines: 773, 777, 778

```js
function foregroundWait(w, inLoop) {
    const prog = programName(w[0] ?? "")
    const watched = ghWatch(w)
    if (watched) return watched
    if (prog === "watch" && /(^|[\s;&|(/])gh\s/.test(w.slice(1).join(" "))) return "watch gh"
    const script = /^(node|nodejs|sh|bash|zsh|dash|ksh)$/.test(prog) ? programName(w.slice(1).find((a) => !a.startsWith("-")) ?? "") : prog
    if (script === "land" && w.some(WATCH_FLAG)) return "land --watch"
    return inLoop && prog === "sleep" && Number(payload.tool_input.timeout) > FOREGROUND_MS ? "a loop with sleep" : null
}
```

- Что делает: судит одну простую команду. Ожидание — `gh run watch`, `gh pr checks --watch`, `watch … gh …`, `land … --watch` (и
  через `node`, `bash`), а `sleep` — только внутри цикла и только когда `timeout` вызова больше 120000.
- Почему здесь: ticket называет `harness/hooks/guard.mjs`; рядом раздел 8, который отказывает implementer-у в опросе CI.
- Без него: foreground-ожидание главной Session проходит, как раньше.
- Требование: [Что строить, пункт 2](../issues/204-ожидание-не-держит-ход-orchestrator-а.md#что-строить)
- Риски и пробелы test-ов: читаются слова команды. Ожидание внутри script-файла (`bash wait.sh`) и предел, поднятый
  переменной `BASH_DEFAULT_TIMEOUT_MS`, guard не видит.

## 3. Кому и когда guard отказывает

Code: `harness/hooks/guard.mjs:784-787` · key lines: 784, 785, 786

```js
    payload.tool_input.run_in_background !== true &&
    process.env.CLAUDE_CODE_ENTRYPOINT !== "sdk-cli" &&
    !/^(1|true|yes|on)$/i.test(process.env.CLAUDE_CODE_DISABLE_BACKGROUND_TASKS ?? "") &&
    /watch|sleep/.test(cmd)
```

- Что делает: вместе с условиями строкой выше (Bash, не Subagent, не Codex) оставляет foreground-вызов главной Session Claude Code.
  Headless-run (`sdk-cli`) и Claude Code с выключенными фоновыми командами пропускаются. Последнее условие не даёт разбирать
  команду, в которой нет ни `watch`, ни `sleep`.
- Почему здесь: границы правила перечислены в ticket-е (только Claude Code, только главная Session, только Bash без фона).
- Без него: отказ получали бы Subagent-ы, Codex и run-ы, которым уведомление о конце команды не придёт.
- Требование: [Что строить, пункты 2 и 3](../issues/204-ожидание-не-держит-ход-orchestrator-а.md#что-строить)
- Риски и пробелы test-ов: `claude -p`, запущенный внутри другой Session, наследует её entrypoint и получает отказ; предел назван в
  `shortcut:` над правилом. Настоящий `claude -p` не запускался.

## 4. Общий обход команд разделов 8 и 9

Code: `harness/hooks/guard.mjs:706-729` · key lines: 713, 717, 723

```js
function firstOf(src, judge, wide, depth = 0, inLoopBefore = false) {
    const flat = flattenHeredocs(src).flat
    const aside = []
    const cmds = lex(flat, aside)
    let masked = ""
    for (const [from, to] of aside) {
        masked += flat.slice(masked.length, from)
        masked += (flat.startsWith("\\\n", from) ? " " : "_").repeat(to - from)
    }
    masked += flat.slice(masked.length)
    const spans = loopsOf(masked)
    if (wide) spans.push(...loopsOf(maskQuotes(flat)))
    for (const words of cmds) {
        const inLoop = inLoopBefore || spans.some(([a, b]) => words.at >= a && words.at < b)
        const found = judge(pastRunners(words), inLoop)
        if (found) return found
        if (depth < 3)
            for (const s of wide ? carried(words) : [...words.substs.map((text) => ({ text })), givenScript(words) ?? []].flat()) {
                const inner = firstOf(s.text, judge, wide, depth + 1, inLoop)
                if (inner) return inner
            }
    }
    return null
}
```

- Что делает: идёт по простым командам, как их видит lexer, и спрашивает `judge` раздела. Циклы ищутся в том же тексте, где
  комментарии, строки в кавычках, экранированные символы и подстановки забиты знаками той же длины по правилам самого lexer-а.
- Почему здесь: раньше это было тело `ciPoll` раздела 8; разделу 9 нужен тот же поиск циклов.
- Без него: апостроф в комментарии (блок lock-а в `epic-wave`) открывал строку в кавычках и прятал `until`.
- Требование: [Что строить, пункт 2](../issues/204-ожидание-не-держит-ход-orchestrator-а.md#что-строить)
- Риски и пробелы test-ов: раздел 8 (`wide`) читает всё, что читал main, и ещё новые циклы: строже main на 4 командах из 579, мягче — ни
  на одной. Раздел 9 читает подстановку только там, где её выполнит shell; script в слове для `ssh` или `docker` он не видит.

## 5. Что велит skill

Code: `harness/skills/ship-ticket/step-8-pr-and-ci.md:123-126` · key lines: 124, 126

```md
Wait for CI with one command in the background, not frequent polling: the Bash call has
`run_in_background: true` and `timeout: 7200000`, the turn ends, and the end of the command arrives as
a notification. In the foreground it would hold the turn, and the person's message with it: the guard
refuses it there. The command reached its limit, or the session died while it waited — start it again:
```

- Что делает: ожидание CI — один фоновый вызов; ход кончается, конец команды приходит уведомлением. Следующая строка говорит, что делать
  после предела или смерти Session.
- Почему здесь: ticket называет этот файл; те же слова стоят у блока `epic-wave`.
- Без него: skill велит то, в чём guard отказывает.
- Требование: [Что строить, пункт 1](../issues/204-ожидание-не-держит-ход-orchestrator-а.md#что-строить)
- Риски и пробелы test-ов: платный eval не запускался, только `--dry-run`.

## 6. Test на тексты skill-ов

Code: `harness/hooks/tests/guard-pipe.test.sh:689-697` · key lines: 689, 692, 694

```js
            if (!/watch|sleep/.test(part) || !isWait(part)) return
            waits++
            const before = parts[k - 1].trim().split("\n").slice(-12).join("\n")
            if (!before.includes("`run_in_background: true`")) foreground.push(`${file}: a block waits in the foreground: ${part.trim().split("\n")[0]}`)
            const limit = limitOf(parts[k - 1])
            if (/\bland"?\s[^\n]*--watch/.test(part) && !(limit < HOUR)) silent.push(`${file}: land --watch with no limit under an hour`)
            if ((limit ?? 1800000) < HOUR) return
            if (/gh run watch[^;\n]*\|/.test(part)) silent.push(`${file}: a pipe holds back the lines of gh run watch`)
            for (const [line] of part.matchAll(/^.*\n.*\bsleep \d{2}(?!\d).*$/gm)) if (!line.includes("echo ")) silent.push(`${file}: a loop prints nothing: ${line.trim()}`)
```

- Что делает: блок skill-а, который guard счёл бы foreground-ожиданием при `timeout` 600000, обязан стоять после слов
  `run_in_background: true`. Блок с пределом в час и больше обязан печатать, пока ждёт: Autopilot останавливает run на фоновой
  команде, которая молчит час. `land --watch` печатает только в конце, поэтому его предел обязан быть меньше часа.
- Почему здесь: ticket называет `guard-pipe.test.sh` и просит test на тексты; судит тот же guard, отдельного списка команд нет.
- Без него: новый блок с ожиданием вернул бы foreground незаметно.
- Требование: [Готово, когда](../issues/204-ожидание-не-держит-ход-orchestrator-а.md#готово-когда)
- Риски и пробелы test-ов: команда `gh pr checks … --watch` в `pr-fix` — для человека, она названа исключением.

## 7. Что сознательно не меняли

Subagent-ов, Codex и Monitor. Короткий `sleep` вне цикла и циклы без `sleep`. Долгие команды, которые ничего не ждут (`pnpm build`,
gate): пункт 2 ticket-а их не называет. Trail ticket-а не дописан, файлы вне его названы в «Итог».

## 8. Как проверено

- `bash harness/hooks/tests/guard-pipe.test.sh` — до правки exit 1, 40 failed; после — exit 0, 401 passed; с правками review — exit 0, 490 passed.
- Все 25 файлов `harness/hooks/tests/*.test.sh` и 26 файлов `harness/bin/tests/` — exit 0.
- `pnpm lint`, `pnpm typecheck`, `pnpm eval:harness -- --changed origin/main --dry-run` — exit 0.
- 16 мутантов первого раунда и 50 мутантов правок review — все красные, список в «Итог».

## Проверить себя

1. Почему цикл с `sleep` отказан не всегда, а `gh run watch` всегда?
   - Ответ: цикл при `timeout` до 120000 держит ход не дольше двух минут; `gh run watch` — всегда ожидание CI.
   - Строки: `harness/hooks/guard.mjs:778`
2. Почему `claude -p` пропускается, хотя новый Claude Code там ждёт фоновую команду?
   - Ответ: до версии 2.1.292 фоновую команду там останавливали через 5 секунд после результата, и ожидание терялось; сообщение
     человека там не ждёт.
   - Строки: `harness/hooks/guard.mjs:785`
3. Что было бы с блоком lock-а `epic-wave`, если комментарии не забивать?
   - Ответ: апостроф в комментарии спрятал бы цикл, и foreground-ожидание lock-а прошло бы.
   - Строки: `harness/hooks/guard.mjs:713`

## 9. Что нашёл review и что осталось

> VERIFIED
>
> PR #2575 (worfy-polish/204: a wait does not hold the turn of the main Session), head c878bcfb05ffbb937395f8370e4994787d615394. Two lenses, four rounds (the 4th narrow).
>
> Round 1 (cc1a2bb5d) rejected by both: section 8 let through what main refused (nested quotes hid commands), section 9 refused ordinary work with backquoted words, silent waits longer than Autopilot's 60 min, skills that still repeat a poll. Round 2 (dbd7d6fb4): correctness VERIFIED (40 own commands of an implementer and 46 of the main Session against main's guard: none laxer, no false refusal); tests REJECTED on `land --watch` waiting for the main lock silently. Round 3 (610b5c7f8): tests REJECTED on the deploy loop ending at `[]`. Round 4 (c878bcfb0): VERIFIED. guard.mjs is unchanged since dbd7d6fb4.
>
> Section 8 is at least as strict as main on 579 implementer commands (4 stricter). Correctness did not repeat rounds 3 and 4: they changed only skill texts, docs and the test.
>
> Low, not blocking: `gh run watch --help` and a `nohup … &` land are refused; `case … in a|done)`, a quoted land path in a variable and `ssh h 'gh run watch 5 | tail'` pass; a `claude -p` inside another Session inherits its entrypoint (shortcut in the code); the deploy command's output of a real project is not described by the profile but by the contract in profiles/README.md.
>
> Not verified here: the real claude -p, Codex, Windows by hand, a live Autopilot run.
>
> Review depth: medium — the ticket
> Review tokens: 445k subagent tokens as reported (cumulative)
