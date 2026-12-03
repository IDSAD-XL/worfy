# Code story — worfy-polish 188: PR без кода не требует Code story

Kind: pr · Epic: worfy-polish · Ticket: 188 · PR: - · Language: ru

## 1. Что было не так

`land` требовал Code story у каждого PR-а с epic и ticket. У PR-а, который меняет только `.scratch/` и `evals-history/`,
рассказывать о коде нечего, и story дописывали ради одного `land`.

- Требование: [Что происходит](../issues/188-pr-без-кода-не-требует-code-story.md#что-происходит)

## 2. Папки берутся из Profile-а

Code: `harness/bin/land:1008-1014` · key lines: 1009, 1011

```js
function exemptFolders(st) {
    const v = field(profileOf(st), "code_stories", "exempt_paths")
    if (v === undefined || v === null) return []
    if (Array.isArray(v) && v.every((x) => typeof x === "string" && /[^/]\/$/.test(x))) return v
    log(`code_stories.exempt_paths is ${JSON.stringify(v)}, not a list of folders ("<folder>/"): no path is exempt`)
    return []
}
```

- Что делает: читает `code_stories.exempt_paths`. Нет поля — исключений нет. Список принят, только если каждый его элемент —
  строка `<папка>/`; иначе пустой список и строка в log.
- Почему здесь: ticket требует, чтобы список путей не был зашит в код `land`.
- Без него: пустая строка в списке совпала бы с любым путём, а `.scratch` без `/` — с `.scratch-tools/`.
- Требование: [Что строить, пункт 2](../issues/188-pr-без-кода-не-требует-code-story.md#что-строить)
- Риски и пробелы test-ов: `bin/profile` поле не проверяет; проверяют `land` и `bin/profile-set`.

## 3. Когда story не нужна

Code: `harness/bin/land:1019-1033` · key lines: 1022, 1024, 1025, 1031

```js
function storyExempt(st, pr, head) {
    try {
        const folders = exemptFolders(st)
        const base = git(["merge-base", head, `refs/remotes/${st.remote || "origin"}/${st.branch}`], st.repo)
        const entries = changedEntries(st, base, head)
        const inside = (p) => !/\\|(^|\/)\.{1,2}(\/|$)/.test(p) && folders.some((f) => p.startsWith(f))
        if (!entries.length || !entries.every((e) => e.plain && inside(e.path))) return false
        log(`#${pr.number}: no Code story needed: the PR changes only ${listed(folders)}`)
        return true
    } catch (e) {
        if (!(e instanceof Wait)) throw e
        log(`#${pr.number}: exempt from the Code story? ${e.message} — the story is required`)
        return false
    }
}
```

- Что делает: берёт изменения от точки ответвления и пропускает PR, только если их хотя бы одно и каждое — обычный файл в
  одной из папок. Не прочитан Profile или diff — story требуется.
- Почему здесь: ticket называет `storyGreen` и изменённые пути от точки ответвления, как для `docs_only`.
- Без него: `land` ждёт story у PR-а без кода, как раньше.
- Требование: [Что строить, пункт 1](../issues/188-pr-без-кода-не-требует-code-story.md#что-строить)
- Риски и пробелы test-ов: перенос и удаление файла внутри папок тоже требуют story — так безопаснее, но строже, чем слова
  ticket-а.

## 4. Обычный файл

Code: `harness/bin/land:1136-1137` · key lines: 1136

```js
        const plain = /^(100644|100755|000000)$/.test(modes[1]) && /^100(644|755)$/.test(modes[2])
        out.push({ path: parts[i + 1], symlink: was("120000"), gitlink: was("160000"), plain })
```

- Что делает: отмечает файл, который добавлен или изменён и до и после остаётся обычным файлом.
- Почему здесь: рядом уже читаются symlink и submodule для путей проверки; второго чтения diff-а нет.
- Без него: удалённый файл, symlink или submodule в папке прошли бы без story.
- Требование: [Что строить, пункт 3](../issues/188-pr-без-кода-не-требует-code-story.md#что-строить)
- Риски и пробелы test-ов: вместе с этим diff читается с `--ignore-submodules=none`, и его видит проверка путей проверки:
  submodule с `ignore = all` теперь виден и ей.

## 5. Каждый путь в обход — отдельный PR в одном test-е

Code: `harness/bin/tests/land-story.test.sh:159-178` · key lines: 159, 174, 177

```bash
exempt_waits 2 "one file of code beside them"
exempt_waits 3 "a file moved from the code into a folder"
exempt_waits 4 "a file moved out of a folder"
exempt_waits 5 "a file deleted in a folder"
exempt_waits 6 "a symbolic link in a folder"
exempt_waits 7 "a symbolic link replaced by a file"
exempt_waits 8 "a folder that only starts with the same letters"
exempt_waits 9 "a file that only starts with the same letters"
exempt_waits 10 "a submodule in a folder"
exempt_waits 11 "a submodule git hides from diffs (ignore = all), moved to another commit"
exempt_waits 12 "a path that starts with a space"
exempt_waits 13 "a path with backslashes"
exempt_waits 14 "a path with .."
exempt_waits 15 "no change at all"
exempt_waits 16 "no fork point: the changed paths cannot be read"
exempt_waits 18 "code in the first commit, a note in the second"
exempt_waits 20 "a submodule replaced by a file"
exempt_waits 21 "a folder in other letter case"
grep -qx "#22 waits: the owner's mark: verification paths added to the trail of e 022" "$W/out" \
    && ok "story exempt: a verification path added to a trail still waits for the owner's mark" || bad "story exempt, a trail: $(grep '^#22 ' "$W/out")"
```

- Что делает: в одном запуске `land` 22 PR-а; влиты первый и 19-й (ветка ниже конца main), остальные ждут:
  почти все — story, 22-й — отметку владельца за путь проверки в trail.
- Почему здесь: ticket называет contract-test-ы `land`.
- Без него: исключение, которое пропускает код, осталось бы незамеченным.
- Требование: [Готово, когда](../issues/188-pr-без-кода-не-требует-code-story.md#готово-когда)
- Риски и пробелы test-ов: Windows проверит CI; имена с `..` и `\` делает `git mktree`, без индекса.

## 6. Что сознательно не меняли

Story, которая в PR есть, проверяется как раньше, даже если весь PR в этих папках. `docs_only` не тронут. Profile worfy не
файл репозитория: значение ставит Orchestrator.

## 7. Как проверено

- `bash harness/bin/tests/land-story.test.sh` — до правки exit 1, 4 failed; после — exit 0, 63 passed.
- `node scripts/vitest-electron.mjs` с `harness-scripts-1..4` (две части) и `harness-*.test.ts` — exit 0.

## Проверить себя

1. Почему перенос файла из `src/` в `.scratch/` требует story?
   - Ответ: diff читается без распознавания переносов, и старый путь — удалённый файл, он не обычный.
   - Строки: `harness/bin/land:1136`
2. Что будет, если Profile не прочитан?
   - Ответ: ошибка чтения ловится, в log пишется причина, и story требуется.
   - Строки: `harness/bin/land:1028-1031`

## 8. Что нашёл review и что осталось

> VERIFIED
>
> Head 9f633b4c9. Round 1 (61621f0b6): correctness VERIFIED with lows; tests REJECTED for one med: no test held the base the diff is taken from (the mutant `base = head~1` in storyExempt was green). Round 2 (9f633b4c9, narrow, the delta only: land-story.test.sh, one phrase of docs/features/projects.md in both languages, ticket and Code story; harness/bin/land unchanged): VERIFIED; 5 of 5 mutants that survived round 1 are red, land-story 63 passed.
>
> Noted (low, no ticket): the phrase "only in the folders" of the page is shorter than the rule (a deletion and a symlink there still need a story); the Russian page links to a translation without the exemption yet; `changedPaths`/`prDiff` of land read the diff without --ignore-submodules=none (before this PR).
> Not verified: Windows by hand (the CI jobs cover it); land against GitHub with the field set in the worfy Profile (the Profile value is set after the merge and the Stable update).
>
> Review depth: medium — the ticket's line
> Review tokens: 268k subagent tokens of the tests reviewer as reported (cumulative)
