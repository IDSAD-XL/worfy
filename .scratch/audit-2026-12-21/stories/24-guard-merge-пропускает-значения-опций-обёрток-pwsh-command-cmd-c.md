# Code story — audit-2026-12-21 24: Guard: merge guard пропускает значения опций обёрток и читает `pwsh -Command` и `cmd /c`

Kind: pr · Epic: audit-2026-12-21 · Ticket: 24 · PR: - · Language: ru

## 1. Что было не так

Merge guard — раздел hook-а, который пускает `gh pr merge` только через `land`. Чтобы увидеть команду за обёрткой, он
снимал `env`, `timeout`, `xargs` и их флаги, но значение флага принимал за программу: `env -u X gh pr merge 1 --admin`
читалось как запуск `X` и проходило. Скрипт для PowerShell искался флагом со строчной `c`, которой в `-Command` нет, а
`cmd` вообще не считался shell-ом.

- Требование: [Что происходит](../issues/24-guard-merge-пропускает-значения-опций-обёрток-pwsh-command-cmd-c.md#что-происходит)

## 2. Значение опции снимается вместе с ней

Code: `harness/hooks/guard.mjs:382-395` · key lines: 383, 394

```js
        // --replace, --max-lines and --eof take theirs after `=` only
        xargs: /^(-[0oprtx]*[IJLnPsdEaRS]|--(max-args|max-procs|max-chars|delimiter|arg-file))$/,
        timeout: /^(-s|-k|--signal|--kill-after)$/,
        stdbuf: /^-[ioe]$/,
        caffeinate: /^-[tw]$/,
    }
    let w = [...words]
    while (w.length && /^[A-Za-z_][A-Za-z0-9_]*=/.test(w[0])) w = w.slice(1)
    while (w.length && runs.test(programName(w[0]))) {
        const valued = VALUED[programName(w[0])] ?? /^$/
        w = w.slice(1)
        while (w.length && (/^-/.test(w[0]) || /^[A-Za-z_][A-Za-z0-9_]*=/.test(w[0]) || /^\d+(\.\d+)?[smhd]?$/.test(w[0])))
            w = w.slice(valued.test(w[0]) ? 2 : 1)
    }
```

- Что делает: `pastRunners` снимает обёртку, её флаги и, если флаг есть в таблице `VALUED`, следующее слово.
- Почему здесь: Ticket велит взять эту функцию вместо `pastWrappers`; вторая удалена, её вызывали `osSettingsOf`,
  `runsStdin`, `runsDownload` и `runOf`.
- Без него: `X`, `KILL` или `{}` считаются программой, и merge за ними не виден.
- Требование: [Что делаем](../issues/24-guard-merge-пропускает-значения-опций-обёрток-pwsh-command-cmd-c.md#что-делаем)
- Риски и пробелы test-ов: `--replace`, `--max-lines` и `--eof` убраны из таблицы, потому что `xargs` берёт их значение только
  через `=`; иначе `xargs --replace gh pr merge {} --admin` начал бы проходить. `env -S "…"` не читается.

## 3. Скрипт `cmd`

Code: `harness/hooks/guard.mjs:1970-1975` · key lines: 1971, 1974

```js
    if (prog === "cmd") {
        const c = w.findIndex((a) => /^\/\/?[ck]$/i.test(a))
        const rest = c === -1 ? [] : w.slice(c + 1).map((a) => a.replace(/\\/g, "/"))
        if (rest.length < 2) return rest[0] ?? null
        return rest.map((a) => (/^[&|]+$/.test(a) ? a : `'${a.replace(/'/g, "'\\''")}'`)).join(" ")
    }
```

- Что делает: берёт всё после `/c`, `/k` или `//c`. Одно слово — это сам скрипт; несколько слов — одна команда, где каждое
  слово сохраняет кавычки.
- Почему здесь: Ticket называет скриптом остаток строки. `//c` нужен потому, что Git Bash переписывает одиночный слэш.
- Без него: `cmd /c gh pr merge 1 --admin` проходит; а без кавычек вокруг слов
  `cmd /c git commit -m "never run cd x && gh pr merge 1 --admin"` получал бы ложный отказ.
- Требование: [Что делаем](../issues/24-guard-merge-пропускает-значения-опций-обёрток-pwsh-command-cmd-c.md#что-делаем)
- Риски и пробелы test-ов: экранирование `^` и слитное `/cgh` не читаются.

## 4. Скрипт PowerShell

Code: `harness/hooks/guard.mjs:1976-1983` · key lines: 1979, 1981

```js
    if (prog === "pwsh" || prog === "powershell") {
        const short = (a, name) => a.length > 1 && name.startsWith(a.toLowerCase())
        const encoded = (a) => short(a, "-encodedcommand") || /^-ec$/i.test(a)
        const c = w.findIndex((a) => short(a, "-command") || encoded(a))
        if (c === -1 || w[c + 1] === undefined) return null
        const text = encoded(w[c]) ? Buffer.from(w[c + 1], "base64").toString("utf16le") : w.slice(c + 1).join(" ")
        return text.replace(/\\/g, "/")
    }
```

- Что делает: находит `-Command` или `-EncodedCommand` в любом регистре и в сокращениях, второй декодирует из base64
  UTF-16LE; обратный слэш превращает в прямой, потому что в PowerShell он разделяет папки.
- Почему здесь: Ticket перечисляет эти опции; сокращения (`-enc`) PowerShell принимает сам.
- Без него: `pwsh -Command "gh pr merge 1 --admin"` проходит, а `cd .\repo` внутри скрипта теряет слэш, и guard ищет Project
  не в той папке.
- Требование: [Что делаем](../issues/24-guard-merge-пропускает-значения-опций-обёрток-pwsh-command-cmd-c.md#что-делаем)
- Риски и пробелы test-ов: `powershell "…"` без опции не читается, это записано в комментарии `shortcut:`.

## 5. `-c` только среди опций shell-а

Code: `harness/hooks/guard.mjs:1984-1988` · key lines: 1984, 1985

```js
    for (let i = 1; i < w.length && /^[-+]./.test(w[i]) && w[i] !== "--"; i++) {
        if (/^-[A-Za-z]*c[A-Za-z]*$/.test(w[i])) return w[i + 1] ?? null
        if (/^([-+][A-Za-z]*[oO]|--rcfile|--init-file)$/.test(w[i])) i++
    }
    return null
```

- Что делает: идёт по опциям shell-а до первого операнда или `--` и возвращает слово после `-c` или кластера с `c`.
- Почему здесь: эта же функция теперь отвечает и `osSettingsOf`, и `runsStdin`; прежний поиск по всем словам нашёл бы `-check` в
  `bash tools/x.sh -check sudo`, а test требует её пропускать.
- Без него: аргумент чужого скрипта читается как команда, и обычный запуск получает отказ.
- Требование: [Что делаем](../issues/24-guard-merge-пропускает-значения-опций-обёрток-pwsh-command-cmd-c.md#что-делаем)
- Риски и пробелы test-ов: из опций со значением известны `-o`, `-O`, `--rcfile`, `--init-file`; другая перед `-c` скроет скрипт.

## 6. Скрипт судится как команды

Code: `harness/hooks/guard.mjs:2199-2209` · key lines: 2200, 2206, 2207

```js
            // cmd's `cd /d <folder>` changes the drive too
            const given = /^\/d$/i.test(w[1] ?? "") && w[2] !== undefined ? w[2] : w[1]
            const to = given === undefined || given === "~" ? process.env.HOME || dir : expandPath(given)
            if (given !== "-") dir = path.resolve(dir, to)
            continue
        }
        if (depth < 4 && AREA_SHELLS.test(prog)) {
            const script = scriptOf(w)
            if (script !== null) mergeCalls(script, dir, vars, out, all, depth + 1, named)
            continue
        }
```

- Что делает: `mergeCalls` читает найденный скрипт уровнем ниже, с той же папкой; `cd /d <папка>` из `cmd` меняет её.
- Почему здесь: Ticket называет разбор `-c` у shell-ов; рекурсия была и раньше, изменился поиск скрипта.
- Без него: guard видит только запуск `cmd` или `pwsh`, а не merge внутри.
- Требование: [Что делаем](../issues/24-guard-merge-пропускает-значения-опций-обёрток-pwsh-command-cmd-c.md#что-делаем)
- Риски и пробелы test-ов: `Set-Location` не меняет папку для guard-а, читается только `cd`.

## 7. Что сознательно не меняли

Отказ раздела 1 (незакоммиченная работа) скрипту в кавычках для `ssh`, `docker`, `pwsh`, `cmd` и `wsl` остался как был.
`sudo` со значением опции — вне Ticket-а. `shellTargets` и `programOf` снимают обёртки своим кодом; они в Ticket-е не названы.

## 8. Как проверено

- `bash harness/hooks/tests/guard-merge.test.sh` — exit 0, 345 passed; на коде до правки exit 1, 24 failed.
- `bash harness/hooks/tests/guard-areas.test.sh` — exit 0, 278 passed; на коде до правки exit 1, 10 failed.
- `guard-pipe`, `guard-silent`, `guard-marks`, `guard-cache`, `hook-cost` — exit 0. Прежние ожидания не тронуты.
- 286 команд корпусов guard-pipe: решения guard-а до и после совпали.
- 21 mutant новых правил — все красные.
- Gate fast не запускался: полный набор гоняет CI.

## Проверить себя

1. Почему слова после `cmd /c` заново берутся в кавычки, а единственное слово — нет?
   - Ответ: единственное слово и есть скрипт, `&&` в нём исполняется. Среди нескольких слово с пробелами было текстом в
     кавычках, например сообщение commit-а, и его `&&` команд не разделяет.
   - Строки: `harness/hooks/guard.mjs:1973-1974`
2. Что сломалось бы, если оставить `--replace` в таблице опций со значением?
   - Ответ: `xargs --replace gh pr merge {} --admin` прочёлся бы как программа `pr`: слово `gh` сняли бы как значение.
   - Строки: `harness/hooks/guard.mjs:382-383`
