# Code story — audit-2026-12-21 27: `preflight` находит имя репозитория в пути Windows; `profile --rules` без `rules.md` описан

Kind: pr · Epic: audit-2026-12-21 · Ticket: 27 · PR: - · Language: ru

## 1. Что было не так

`preflight` брал имя репозитория как последнюю часть `repo_root` по `/`. На Windows `profile` печатает этот путь с обратными слэшами,
поэтому именем становился весь путь, `layout.repos.<name>.default_branch` не находился, и базовая ветка молча бралась из `origin/HEAD`.
Кроме того, header `profile` не говорил, что `--rules` без `rules.md` — не ошибка.

- Требование: [Что происходит](../issues/27-preflight-имя-репозитория-на-windows-profile-rules-без-файла.md#что-происходит)

## 2. Имя — последняя часть по обоим слэшам

Code: `harness/bin/preflight:436-440` · key lines: 440

```js
        // No worktree.base (a project of several repositories, not all on main) — the default branch
        // of this repository from layout.repos; none — empty, and git is asked for origin/HEAD.
        // profile prints repo_root with backslashes on Windows.
        const repo = g(p, "_resolved", "repo_root")
        const db = repo ? g(p, "layout", "repos", repo.split(/[\\/]/).pop(), "default_branch") : null
```

- Что делает: режет `repo_root` по `/` и по `\`, берёт последнюю часть и ищет по ней базовую ветку в `layout.repos`.
- Почему здесь: место названо в Ticket-е; это единственная правка поведения.
- Без него: на Windows базой стала бы ветка `origin/HEAD` или `origin/main`, а не названная в Profile-е.
- Требование: [Что делаем, п. 1](../issues/27-preflight-имя-репозитория-на-windows-profile-rules-без-файла.md#что-делаем)
- Риски и пробелы test-ов: папка на macOS или Linux с `\` в самом имени теперь режется по нему; такого случая test не держит.

## 3. Test с путём Windows на любой системе

Code: `harness/bin/tests/preflight.test.sh:157-165` · key lines: 160, 162

```bash
# The root as profile prints it on Windows, with backslashes: the repository's name is still its last part, so
# layout.repos gives the base. A stand-in profile prints that root; git runs in the repository on disk.
git -C "$T/m/bare" update-ref refs/remotes/origin/dev HEAD
printf '%s\n' 'console.log(JSON.stringify({ worktree: { base: null }, layout: { repos: { worfy: { default_branch: "dev" } } }, _resolved: { repo_root: "C:\\work\\worfy", mode: "full" } }))' \
    >"$T/win-profile.cjs"
out="$(cd "$T/m/bare" && PREFLIGHT_PROFILE_BIN="$T/win-profile.cjs" CLAUDE_GATE_CONFIG="$T/m.json" CLAUDE_SESSION_ID= node "$PF" --no-fetch 2>&1)"; rc=$?
[ "$rc" -eq 0 ] && [ "$(printf '%s\n' "$out" | tail -1)" = GO ] && [[ "$out" == *"origin/dev: "* ]] \
    && ok "repo_root C:\\work\\worfy, layout.repos.worfy.default_branch dev -> base origin/dev, GO" \
    || bad "Windows repo_root: exit $rc, out: ${out:0:500}"
```

- Что делает: вместо `profile` запускает stub, который печатает `repo_root` вида `C:\work\worfy`, и ждёт базу `origin/dev` и GO.
- Почему здесь: test-файл и место названы Ticket-ом; stub подставляется готовой переменной `PREFLIGHT_PROFILE_BIN`.
- Без него: возврат к `split("/")` прошёл бы незамеченным на Mac и Linux.
- Требование: [Готово, когда](../issues/27-preflight-имя-репозитория-на-windows-profile-rules-без-файла.md#готово-когда)
- Риски и пробелы test-ов: сам `profile` здесь не работает, форму его пути на Windows этот test не проверяет.

## 4. Header profile называет правило

Code: `harness/bin/profile:14-16` · key lines: 16

```js
// Exit codes: 0 — found; 2 — usage error; 3 — the directory is outside the registered
// projects or the project has no profile; 4 — no such field (--field); 1 — broken config,
// resolver or profile.json. A missing rules.md is no error: the file is optional, so --rules exits 0.
```

- Что делает: рядом с exit 4 для `--field` говорит, что отсутствие `rules.md` — не ошибка и `--rules` выходит с кодом 0.
- Почему здесь: header назван в Ticket-е.
- Без него: читатель header-а ждал бы ненулевой код по аналогии с `--field`.
- Требование: [Что делаем, п. 2](../issues/27-preflight-имя-репозитория-на-windows-profile-rules-без-файла.md#что-делаем)
- Риски и пробелы test-ов: поведение держит новый случай в `profile.test.sh`; сам текст header-а test не сверяет.

## 5. Что сознательно не меняли

Поведение `profile --rules` прежнее: exit 0, пустой stdout, строка в stderr. `harness/profiles/README.md` не тронут: он вне «Где в коде».

## 6. Как проверено

`bash harness/bin/tests/preflight.test.sh` — до правки exit 1 на новом случае, после exit 0. `bash harness/bin/tests/profile.test.sh` — exit 0;
с mutant-ом, где `--rules` без файла выходит с кодом 4, — exit 1. `pnpm lint` — exit 0.

## Проверить себя

1. Почему ошибка в имени не давала сообщения, а только другую базовую ветку?
   - Ответ: ненайденная запись `layout.repos` читается как «ветка не названа», и `preflight` спрашивает `origin/HEAD`, затем берёт `origin/main`.
   - Строки: `harness/bin/preflight:440`, `harness/bin/preflight:457`
2. Почему отсутствие `rules.md` — exit 0, а отсутствие поля — exit 4?
   - Ответ: файл `rules.md` необязателен, а поле назвал тот, кто спросил.
   - Строки: `harness/bin/profile:15`, `harness/bin/profile:16`
