# Code story — worfy-polish 433: Harness: guard останавливает `checkout -f`, `claim` не трогает примеры, gate не отвечает green без test-ов

Kind: pr · Epic: worfy-polish · Ticket: 433 · PR: - · Language: ru

## 1. Что было не так

Четыре места Harness-а отвечали «всё в порядке», когда это было не так: guard пропускал `git checkout -f main`, `ticket claim` писал branch в пример внутри текста, а gate говорил green, не запустив test-ы пакета или взяв старый ответ из cache.

- Требование: [Что происходит и что делаем](../issues/433-harness-guard-force-claim-and-false-green.md#что-происходит-и-что-делаем)

## 2. Смена branch с force получает отказ

Code: `harness/hooks/guard.mjs:333-335` · key lines: 333, 334

```js
    const options = args.includes("--") ? args.slice(0, args.indexOf("--")) : args
    if ((sub === "checkout" || sub === "switch") && options.some((a) => /^(--force|--discard-changes|-[dlmq]*f.*)$/.test(a)))
        return "`git " + sub + "` with force throws away uncommitted edits. Without the force option git keeps them, or stops and names the files in the way."
```

- Что делает: отказывает `git checkout` и `git switch` с `-f`, `--force` или `--discard-changes`, в том числе в склейке `-qf`. Слова после `--` — имена файлов, их не смотрит.
- Почему здесь: `destroysWork` уже останавливает `git reset --hard` и `git checkout .`; ticket называет эту функцию.
- Без него: незакоммиченные правки агента пропадают без предупреждения.
- Требование: [Что происходит и что делаем](../issues/433-harness-guard-force-claim-and-false-green.md#что-происходит-и-что-делаем)
- Риски и пробелы test-ов: сокращения длинных опций (`--forc`) не распознаются; `git checkout -f -- <файл>` тоже получает отказ, хотя трогает один файл.

## 3. Claim пишет ту строку, которую читает

Code: `harness/bin/ticket:857-865` · key lines: 858, 864

```js
function lastLineAt(line, lines, code, end = lines.length) {
    return lines.reduce((found, l, i) => (i < end && !code[i] && line.test(l) ? i : found), -1)
}
// The line that claim writes is the one the readers take: `Branch:` as branchOf finds it, `Repo:` in the header
// only. An example in a code block, or a `Repo:` line of a later section, is text of the ticket and stays.
function headerLineAt(key) {
    const s = shape(lines)
    return key === "Branch" ? lastLineAt(BRANCH_LINE, lines, s.code) : lastLineAt(REPO_LINE, lines, s.code, s.end)
}
```

- Что делает: ищет последнюю подходящую строку вне code block. `Branch:` — во всём файле, как её показывает `epic-status`; `Repo:` — только в header.
- Почему здесь: ticket требует, чтобы чтение и запись видели одну и ту же строку; `branchOf` теперь вызывает ту же `lastLineAt`.
- Без него: claim менял пример в тексте, header оставался без `Branch:`, и вторая Session брала тот же ticket с exit 0.
- Требование: [Что происходит и что делаем](../issues/433-harness-guard-force-claim-and-false-green.md#что-происходит-и-что-делаем)
- Риски и пробелы test-ов: строка `Branch:` в обычном тексте раздела, вне code block, по-прежнему считается настоящей: так её читает `epic-status`.

## 4. Запись, которую gate не понял, — не green

Code: `harness/hooks/gate-resolve.mjs:191-200` · key lines: 193, 199, 200

```js
        const g = entry.replace(/^(!?)(?:\.\/)+(?=.)/, "$1").replace(/(?<=.)\/+$/, "")
        if (g.startsWith("!")) {
            if (/[?{[(]/.test(g)) notRead(file, JSON.stringify(entry))
            without.push(excludes(g.slice(1)))
            continue
        }
        const star = /^(?:(.*)\/)?\*$/.exec(g)
        const literal = star ? (star[1] ?? "") : g
        if (!star && hasPackage(g)) dirs.add(g)
        else if (/[*?{[(]/.test(literal)) notRead(file, JSON.stringify(entry))
```

- Что делает: принимает папку, `apps/*` и исключения с `!`. На другой записи останавливается с кодом 5, и gate отвечает «not verified» с этой записью в причине.
- Почему здесь: пакет выпадал именно при чтении списка; ticket называет `workspaceGlobs()`.
- Без него: пакет молча выпадал из проверки, а gate говорил green по остальным.
- Требование: [Что происходит и что делаем](../issues/433-harness-guard-force-claim-and-false-green.md#что-происходит-и-что-делаем)
- Риски и пробелы test-ов: репозиторий с `packages/**` теперь не получит green, пока запись не станет простой. YAML читается своим кодом, а не библиотекой: редкая форма даст «not verified». Исключение с `!` действует, где бы оно ни стояло в списке; порядок таких записей в `workspaces` из `package.json` gate не учитывает.

## 5. Cache учитывает файлы вне пакетов

Code: `harness/hooks/gate.mjs:1206-1208` · key lines: 1207, 1208

```js
        const own = treeFingerprint(repo, fpscope.length ? fpscope : [wsdir])
        if (outside && around === undefined) around = treeFingerprint(repo, outside)
        const fp = !outside ? own : own && around ? sha1(`${own}\n${around}`) : null
```

- Что делает: к fingerprint-у пакета добавляет второй, по файлам вне всех пакетов. Он один на весь запуск и считается один раз.
- Почему здесь: ticket требует не отвечать из cache для дерева, которое отличается от проверенного. Список путей готовит `gate-resolve.mjs`: всё, кроме папок пакетов, `*.md` и `.scratch/`.
- Без него: правка `tsconfig.base.json` ломала test пакета, а gate отвечал прежним green.
- Требование: [Что происходит и что делаем](../issues/433-harness-guard-force-claim-and-false-green.md#что-происходит-и-что-делаем)
- Риски и пробелы test-ов: правка другого пакета без объявленной зависимости cache не сбрасывает; картинки и HTML в `docs/` сбрасывают. Пакет вне репозитория (`../shared`) в список путей не входит: git отказал бы на нём, и cache пропал бы у всех; правки в таком пакете gate не видит, как и раньше.

## 6. Что сознательно не меняли

Полных glob-ов и YAML-библиотеки в hook-е нет: у него нет зависимостей. Корневые script-ы и `bin/verify` работают как раньше.

- Требование: [Что происходит и что делаем](../issues/433-harness-guard-force-claim-and-false-green.md#что-происходит-и-что-делаем)

## 7. Как проверено

- `bash harness/hooks/tests/gate-scope.test.sh`, `gate-verdict.test.sh`, `guard-silent.test.sh`, `bash harness/bin/tests/ticket-header.test.sh`: exit 0; на базовом commit-е новые случаи каждого пункта красные.
- 40 shell test-ов Harness-а (gate, guard, stop, ticket, epic-status, verify и другие): exit 0. После правок по review повторены 14 из них (`gate-*`, `verify`, `plugin-neutral`): exit 0.
- `pnpm typecheck`: exit 0; `pnpm lint`: exit 0. 41 mutant красный.

- Требование: [Готово, когда](../issues/433-harness-guard-force-claim-and-false-green.md#готово-когда)

## Проверить себя

### 1. Почему `git switch -cfix/x` проходит, а `git switch -qf main` нет?
Ответ: перед `f` в склейке допустимы только опции без значения; после `-c` идёт имя branch-а.
Строки: `harness/hooks/guard.mjs:334`

### 2. Что ответит gate на запись `packages/**`?
Ответ: «not verified» с кодом 3 и этой записью в причине: молча пропущенный пакет стоял бы под green.
Строки: `harness/hooks/gate-resolve.mjs:199-200`

### 3. Почему правка `README.md` в корне оставляет пакет в cache, а правка `tsconfig.base.json` нет?
Ответ: оба лежат вне пакетов, но документы исключены из списка путей: script-ы пакетов их почти не читают.
Строки: `harness/hooks/gate-resolve.mjs:269-274`
