# Code story — worfy-polish 289: Merge guard: ложный отказ pwsh -File, медленное длинное слово, env -u у соседних правил

Kind: pr · Epic: worfy-polish · Ticket: 289 · PR: - · Language: ru

## 1. Что было не так

Guard отказывал в двух безобидных формах, больше 15 секунд читал длинное слово без «/», а три соседних правила не видели
команду за `env -u X` или за `cmd /c` без кавычек.

- Требование: [Что делаем](../issues/289-guard-ы-мелкие-промахи-merge-guard-а.md#что-делаем)

## 2. Слова после `-File x.ps1` — аргументы script-а

Code: `harness/hooks/guard.mjs:1972-1975` · key lines: 1975

```js
        const c = w.findIndex((a) => short(a, "-command") || encoded(a))
        if (c === -1 || w[c + 1] === undefined) return null
        const f = w.findIndex((a) => short(a, "-file"))
        if (f !== -1 && f < c && !/^-./.test(w[f + 1])) return null
```

- Что делает: когда `-File` с именем файла стоит раньше `-Command`, script-а в самой командной строке нет.
- Почему здесь: `scriptOf` — место, где guard решает, что shell исполняет из командной строки; форма названа в Ticket-е.
- Без него: `pwsh -File x.ps1 -Command "…"` получает отказ, хотя эти слова уходят script-у.
- Требование: [Что делаем](../issues/289-guard-ы-мелкие-промахи-merge-guard-а.md#что-делаем)
- Риски и пробелы test-ов: сам файл guard не читает; `pwsh x.ps1 -Command "…"` без `-File` по-прежнему получает отказ.

## 3. Shell с файлом не исполняет stdin

Code: `harness/hooks/guard.mjs:1989-2006` · key lines: 1991, 1999, 2000, 2002, 2004

```js
function givesFile(w) {
    const prog = baseName(w[0]).toLowerCase()
    const isFile = (word) => word !== undefined && !/^-|^\/(dev|proc)\/|[$`]/.test(expandPath(word)) && word !== ""
    if (prog === "cmd") return false
    if (prog === "pwsh" || prog === "powershell") {
        const f = w.findIndex((a) => /^-f(i(le?)?)?$/i.test(a))
        return f !== -1 && isFile(w[f + 1])
    }
    let i = 1
    for (; i < w.length && /^[-+]./.test(w[i]); i++) {
        if (w[i] === "--") return isFile(w[i + 1])
        if (/^--(rcfile|init-file)$/.test(w[i])) i++
        else if (prog === "fish" || !/^(--(login|norc|noprofile|posix)|[-+][^-sRT]+)$/.test(w[i])) return false
        // each o of a cluster takes a word (`-eo pipefail`)
        else if (!w[i].startsWith("--")) i += (w[i].match(/o/gi) ?? []).length
    }
    return isFile(w[i])
}
```

- Что делает: отвечает, назван ли shell-у файл; `-`, `/dev/stdin`, `-s`, переменная и незнакомый option — не файл.
- Почему здесь: Ticket называет форму `curl … | bash script.sh -c x`; вопрос задаёт `runsStdin` из того же раздела.
- Без него: скачанное, переданное script-у как данные, считается запуском скачанного.
- Требование: [Что делаем](../issues/289-guard-ы-мелкие-промахи-merge-guard-а.md#что-делаем)
- Риски и пробелы test-ов: `curl … | bash "$F"` остаётся под отказом, даже если в `F` настоящий файл.

## 4. Последняя часть пути без регулярного выражения

Code: `harness/hooks/guard.mjs:171-174` · key lines: 173

```js
function lastPart(word) {
    const s = String(word)
    return s.slice(Math.max(s.lastIndexOf("/"), s.lastIndexOf("\\")) + 1)
}
```

- Что делает: режет слово по последнему «/» или «\» за один проход.
- Почему здесь: по имени программы судят все разделы; ещё в двух местах (`leadingWord`, `silentCheck`) то же исправлено на месте.
- Без него: на слове в 200 000 знаков выражение начинает заново с каждого знака.
- Требование: [Что делаем](../issues/289-guard-ы-мелкие-промахи-merge-guard-а.md#что-делаем)
- Риски и пробелы test-ов: test меряет время сверх запуска node и довольствуется одним быстрым замером из трёх.

## 5. Обёртки читаются одной функцией

Code: `harness/hooks/guard.mjs:2156-2168` · key lines: 2163, 2165

```js
function pastWrappers(words) {
    let w = [...words]
    for (let n = -1; n !== w.length; ) {
        n = w.length
        while (w.length && ASSIGNMENT.test(w[0])) w = w.slice(1)
        if (w.length && baseName(w[0]).toLowerCase() === "sudo") {
            w = w.slice(1)
            while (w.length && (/^-/.test(w[0]) || /^\d+(\.\d+)?[smhd]?$/.test(w[0]))) w = w.slice(1)
        }
        w = pastRunners(w)
    }
    return w
}
```

- Что делает: снимает присваивания, `sudo` и обёртки со значениями их option-ов.
- Почему здесь: Ticket просит читать обёртку той же функцией, что merge guard; это часть прежней `runOf` без шага «за node».
- Без него: `env -u X rm …` в защищённой области, `ticket mark` Subagent-а и `profile-set` проходили.
- Требование: [Что делаем](../issues/289-guard-ы-мелкие-промахи-merge-guard-а.md#что-делаем)
- Риски и пробелы test-ов: `sudo -u bob rm …` эта функция не читает; `sudo` отвергает отдельное правило.

## 6. `cmd /c` без кавычек

Code: `harness/hooks/guard.mjs:265-271` · key lines: 270

```js
    if (RUNS_QUOTED.test(prog)) {
        for (const word of w.slice(1)) {
            const found = /\s/.test(word) ? firstOf(word, destroysWork, false) : null
            if (found) return found
        }
        return prog === "cmd" ? firstOf(scriptOf(w) ?? "", destroysWork, false) : null
    }
```

- Что делает: читает всю строку `cmd /c` как команду; слова в кавычках проверяются, как раньше.
- Почему здесь: раздел о потере правок смотрел за `cmd` только слова с пробелом.
- Без него: `cmd /c git reset --hard` проходит, а та же команда в кавычках — нет.
- Требование: [Что делаем](../issues/289-guard-ы-мелкие-промахи-merge-guard-а.md#что-делаем)
- Риски и пробелы test-ов: то же без кавычек за `pwsh -Command` не читается: Ticket его не называет.

## 7. Что сознательно не меняли

- Проверка следов workflow (`silentCheck`) читает обёртки по-своему и `env -u X git commit` не видит: Ticket её не называет.
- `pwsh -File x.ps1 -Command "cd x; git reset --hard"` всё ещё получает отказ раздела о потере правок.

## 8. Как проверено

- Шесть `harness/hooks/tests/guard-*.test.sh` (merge, areas, marks, silent, pipe, cache) — exit 0.
- Старый и новый guard на всех командах этих test-ов (2379 вызовов, 1421 разная команда): из отказа в пропуск перешли
  только формы пунктов 1 и 2. 56 обёрток перед шестью запрещёнными командами: ни одна не перешла.
- 25 mutant-ов, все красные. gate fast не запускался: полный run — CI.

## Проверить себя

### 1. Почему `curl … | bash -oe pipefail` остаётся под отказом?
Ответ: `pipefail` — значение option-а, а не файл; файла нет, и bash исполняет stdin.
Строки: `harness/hooks/guard.mjs:1989-2006`

### 2. Почему `pwsh -Command "…" -File x.ps1` читается как script?
Ответ: `-Command` забирает всё, что после него; `-File` меняет смысл, только когда стоит раньше.
Строки: `harness/hooks/guard.mjs:1972-1975`
