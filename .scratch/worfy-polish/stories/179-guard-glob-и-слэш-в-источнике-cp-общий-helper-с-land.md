# Code story — worfy-polish 179: guard: glob и `/` в конце источника `cp`/`mv`; общий helper папки Ticket-ов и base branch для guard и `land`

Kind: pr · Epic: worfy-polish · Ticket: 179 · PR: - · Language: ru

## 1. Что было не так

Guard проверял папку-источник `cp -r`, `mv` и `rsync` по её буквальному имени. Поэтому `cp -r tmpl/* .github/` и
`cp -R tmpl/ .github` проходили, хотя писали `.github/workflows`. Где папка Ticket-ов и какая base branch, guard и `land`
решали каждый сам, и правила разошлись.

- Требование: [Что происходит](../issues/179-guard-glob-и-слэш-в-источнике-cp-общий-helper-с-land.md#что-происходит)

## 2. Ещё одна цель у glob-а и у источника с `/`

Code: `harness/hooks/guard.mjs:1688-1698` · key lines: 1695, 1696, 1697

```js
                const contents = prog === "rsync" && /[\\/]$/.test(s)
                const name = path.basename(s.replace(/[\\/]+$/, ""))
                const lands = intoFolder && !contents && name ? `${base}/${name}` : dest
                // a source that is a file writes one file; a folder, or one that does not exist yet, may write a whole folder
                add(lands, recursive && !isFile(s), symlink)
                // what lands on the destination itself, or in it under a name the guard does not know; section 5 goes by
                // the source's own name alone, so a copy into the home folder (`cp -r x/* ~/`) is no write of its areas
                if (areas || !recursive || lands === dest) continue
                if (prog === "cp" && /[\\/]$/.test(s)) add(dest, true, false, "*/*")
                else if (/[*?[]/.test(name)) add(dest, true, false, name)
            }
```

- Что делает: к прежней цели (источник под своим именем) добавляет саму папку-цель с glob-ом того, что в неё попадёт. Без
  рекурсии и в разделе 5 ничего не добавляет.
- Почему здесь: ticket называет `shellTargets`. Прежняя цель осталась, потому что GNU `cp -R x/.claude/ .` пишет `.claude`.
- Без него: шесть команд ticket-а проходят.
- Требование: [Что строить, пункт 1](../issues/179-guard-glob-и-слэш-в-источнике-cp-общий-helper-с-land.md#что-строить)
- Риски и пробелы test-ов: источник в скобках без glob-а и glob того, что удаляют `rm` и `mv`, не раскрываются, а корень репозитория (`cp -R tmpl/ .`) не
  считается такой папкой; их ловит `land` при merge.

## 3. Какой glob отказывают

Code: `harness/hooks/guard.mjs:2026-2037` · key lines: 2031, 2033, 2035

```js
function globLands(file, name, list, opts) {
    const depth = (normalizePath(file, opts) ?? "").split("/").length
    const ends = (s) => [s.split(/[*?[{]/)[0].toLowerCase(), s.split(/[*?\]}]/).pop().toLowerCase()]
    const [head, tail] = ends(name)
    return list.some((glob) => {
        if (!isVerificationParent(file, [glob], opts)) return false
        const parts = glob.split("/")
        if (parts.slice(0, depth + 1).includes("**")) return false
        const [h, t] = ends(parts[depth])
        return (h.startsWith(head) || head.startsWith(h)) && (t.endsWith(tail) || tail.endsWith(t))
    })
}
```

- Что делает: спрашивает, может ли имя из glob-а стать следующим именем на пути к пути проверки. Сравнивает начало до первого
  wildcard-а и конец после последнего.
- Почему здесь: ticket требует, чтобы обычный glob файлов (`mv *.md .github/`) остался разрешён.
- Без него: `mv *.md .github/` и `mv *.md tools/` получали бы отказ, хотя `*.md` не может быть `workflows`.
- Требование: [Что строить, пункт 1](../issues/179-guard-glob-и-слэш-в-источнике-cp-общий-helper-с-land.md#что-строить)
- Риски и пробелы test-ов: середина имени не сравнивается, поэтому `w*x*s` считается похожим на `workflows`.

## 4. Где решается и что пропускает trail

Code: `harness/hooks/guard.mjs:2062-2065` · key lines: 2063

```js
        const hit = t.glob
            ? globLands(t.real, t.glob, list, opts)
            : touchesVerificationPath(t.real, list, { ...opts, symlink: t.symlink === true }) || (t.folder && isVerificationParent(t.real, list, opts))
        if (!hit) continue
```

- Что делает: новую цель судит только `globLands`, прежние цели — прежнее правило. Ниже trail сравнивается с
  `<папка>/<glob>`, а не с самой папкой.
- Почему здесь: раздел 4 — место правила о путях проверки; причина именно этого места отдельно не записана.
- Без него: Ticket, чей trail называет `tools/**`, получал бы отказ на `mv src/*.mjs tools/`.
- Требование: [Что строить, пункт 1](../issues/179-guard-glob-и-слэш-в-источнике-cp-общий-helper-с-land.md#что-строить)
- Риски и пробелы test-ов: текст отказа называет папку, а не файл в ней.

## 5. Одно правило для guard-а и `land`

Code: `harness/lib/tickets-place.cjs:23-46` · key lines: 30, 37, 44

```js
function ticketsPlace(profile, repo) {
    const resolved = profile?._resolved
    const root = profile?.tickets?.root
    const written = typeof root === "string" && root.trim() !== "" ? root : ".scratch"
    if (resolved?.mode !== "silent") {
        const abs = written.startsWith("~/") ? path.join(os.homedir(), written.slice(2)) : written
        const rel = (path.isAbsolute(abs) ? path.relative(repo, abs) : abs).split(path.sep).join("/").replace(/\/+$/, "")
        if (rel !== "" && rel !== "." && !rel.startsWith("..") && !path.isAbsolute(rel)) return { inside: rel, folder: null }
    }
    // the folder `bin/ticket root` prints
    const w = written.trim()
    const named = w === "~" || w.startsWith("~/") ? path.join(os.homedir(), w.slice(1)) : w
    const from = resolved?.mode === "silent" && typeof resolved.workflow_folder === "string" ? resolved.workflow_folder : repo
    return { inside: null, folder: path.resolve(from, named) }
}

/** The base branch of `profile`: {base, remote, branch}; remote and branch null when it cannot be told. */
function baseBranch(profile, originHead) {
    const named = profile?.worktree?.base
    const base = typeof named === "string" && named.trim() !== "" ? named : originHead()
    const cut = base.indexOf("/")
    if (cut < 1 || cut === base.length - 1) return { base, remote: null, branch: null }
    return { base, remote: base.slice(0, cut), branch: base.slice(cut + 1) }
}
```

- Что делает: папка Ticket-ов внутри репозитория или папка вне git; base branch — `<remote>/<branch>` или «нельзя сказать».
  Сам git не запускает: `originHead` даёт вызывающий со своим пределом времени.
- Почему здесь: ticket просит общий helper в `harness/lib/`.
- Без него: при `worktree.base` без `/` guard читал trail на локальной ветке, а `land` отказывал.
- Требование: [Что строить, пункт 3](../issues/179-guard-glob-и-слэш-в-источнике-cp-общий-helper-с-land.md#что-строить)
- Риски и пробелы test-ов: у guard-а сменился разбор редких `tickets.root` (`.`, `../x`, `~`) — он теперь как у `land`: `.` и `../x` — папка
  вне git, `~` в Full mode — имя внутри репозитория.

## 6. Что сознательно не меняли

Ни один ответ `land`. Раздел 5 guard-а (защищённые области). `mainBranches` раздела 6: ticket её не называет.

## 7. Как проверено

- `bash harness/hooks/tests/guard-verification.test.sh` — exit 0, 201 passed; с guard-ом base branch — exit 1, 25 failed.
- `bash harness/bin/tests/land-verification.test.sh` — exit 0, 86 passed; новые случаи зелёные и со старым `land`.
- 31 мутант, 30 красных; зелёный назван в «Итог» ticket-а.

## Проверить себя

1. Почему `mv *.md .github/` разрешён, а `mv tmpl/* .github/` — нет?
   - Ответ: у `*.md` конец `.md`, а у `workflows` и `actions` он другой; у `*` начало и конец пустые и подходят к любому имени.
   - Строки: `harness/hooks/guard.mjs:2035`
2. Почему `cp -r x/* ~/` не считается записью в защищённые области?
   - Ответ: раздел 5 зовёт `shellTargets` с `areas`, и новая цель там не добавляется.
   - Строки: `harness/hooks/guard.mjs:1695`

## 8. Что нашёл review и что осталось

> VERIFIED
>
> Head 040c39076. Round 1 (e65f6a3b0): both lenses REJECTED for med only: a sentence of the feature page was false for the repository root, and three mutants (depth of the target, braces in verification paths, the tickets folder `land` passes on) survived; the code itself had no high or med. Round 2 (040c39076, narrow): both VERIFIED; the six surviving mutants of round 1 are all red; in the hook only a comment changed.
>
> What it does: the guard counts a glob source of cp/mv and a cp source ending in `/` as a write of the target itself, so the six commands of the ticket are refused above a verification path; plain file globs pass. The Tickets folder and the base branch come from one helper, harness/lib/tickets-place.cjs, for the guard and for `land`; the answers of `land` stay as they were.
>
> Noted (low, no ticket): the new helper is not in `verification.paths` of the Profile (the owner's list); the removed side of mv/rm globs stays in the shortcut comment.
> Not verified: Windows and Git Bash by hand (the CI jobs cover it); the hook's time by measurement.
>
> Review depth: medium — the ticket's line
> Review tokens: 311k subagent tokens of round 2 as reported (cumulative)
