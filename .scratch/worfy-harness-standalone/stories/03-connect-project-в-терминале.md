# Code story — worfy-harness-standalone 03: `/worfy:connect-project` в терминале: факты сам, аккаунт GitHub; `profile-set` пишет `github.account`

Kind: pr · Epic: worfy-harness-standalone · Ticket: 03 · PR: - · Language: ru

## 1. Что было не так

В терминале skill `connect-project` просил человека самому запустить `project-connect --facts` и вставить вывод: черновик
собирался «Read, Glob and Grep only — never Bash». Про аккаунт GitHub skill не спрашивал и писал `github.account` как
`null`. `profile-set --field github.account` по коду уже работал, но test-а на это не было.

- Требование: [Что происходит](../issues/03-connect-project-в-терминале.md#что-происходит)

## 2. Терминал: сначала факты, потом аккаунт

Code: `harness/skills/connect-project/SKILL.md:122-132` · key lines: 122, 126, 127, 129, 131

```markdown
1. Facts, before reading anything else: `"${CLAUDE_PLUGIN_ROOT}/bin/project-connect" --facts <folder>; echo "EXIT=$?"`.
   Exit 0 prints the JSON of "You only read files"; exit 1 says why the folder is no project (no
   folder, or neither a git repository nor a folder above two or more) — tell the user and stop. Then read the files and
   make the draft.
2. GitHub account: `gh auth status; echo "EXIT=$?"` only reads — never `gh auth login`, `gh auth switch`, `gh auth logout` or `--show-token`:
   other sessions use the global account. Offer each `github.com` account that gh itself stores —
   logged in with `(keyring)`, or with the path of gh's config file — and "none". Leave out a login
   from `GH_TOKEN` or `GITHUB_TOKEN` and any other host: the plugin's session hook takes the token
   with `gh auth token -u <login>`, which knows only the stored `github.com` accounts.
   The login the user picks goes into the draft as `profile.github.account`; "none", no `gh` or no
   login — `null`, and say that agents then use whatever `gh` account is active.
```

- Что делает: в терминальной части skill сам запускает читающий `--facts` и сам читает `gh auth status`; предлагает
  только аккаунты `github.com`, которые хранит сам gh, и кладёт выбранный login в черновик как
  `profile.github.account`. Шаги «показать черновик», `--check`, явное «да» и запись идут после, как раньше.
- Почему здесь: Ticket называет `harness/skills/connect-project/SKILL.md` для запуска `--facts` и вопроса об аккаунте.
  Почему аккаунт берётся именно из `gh auth status` — так написано в Ticket-е; запрет `gh auth switch` — решение этого
  Ticket-а, записано в «Итог». Ограничение на хранимые аккаунты `github.com` — находка ревью, раунд 1: hook
  `harness/hooks/gh-token-env.mjs` берёт token через `gh auth token -u <login>`.
- Без него: человек копирует JSON руками, а Project подключается без аккаунта, и агенты открывают PR под тем аккаунтом
  `gh`, который случайно активен.
- Требование: [Что строить](../issues/03-connect-project-в-терминале.md#что-строить)
- Риски и пробелы test-ов: test проверяет текст и порядок шагов, а не поведение модели; реальный прогон skill-а в
  терминале — ручной, его здесь нет.

## 3. worfy по-прежнему без Bash

Code: `harness/skills/connect-project/SKILL.md:108-111` · key lines: 110

```markdown
## With `--draft-only` (worfy)

Return the draft as the structured output and stop. Run no Bash, not even `--facts`: the facts are
in the first message. Do not call `project-connect`, do not ask questions: worfy shows the draft in a form, the person edits it there, and worfy writes it. The
```

- Что делает: исключение для `--facts` действует только в терминале; draft Session worfy получает факты в первом
  сообщении и не запускает ничего.
- Почему здесь: правило «draft Session без Bash» — решение владельца 2026-10-09, на него ссылается комментарий
  `--facts` в `harness/bin/project-connect`; eval `connect-project-draft` требует ноль команд shell.
- Без него: модель могла бы прочитать новое исключение как разрешение и в draft Session worfy, где Bash нет.
- Требование: [Что строить](../issues/03-connect-project-в-терминале.md#что-строить)
- Риски и пробелы test-ов: eval `connect-project-draft` в этом PR не запускался (платный).

## 4. `--facts` не пишет ничего

Code: `harness/bin/tests/project-connect.test.sh:163-180` · key lines: 164, 172, 175, 177, 179

```bash
# Inside .git, before any `git status` of the test: git status itself may refresh the index.
[ "$(tree_state "$T/f-remote/.git")" = "$git_remote_before" ] && ok "--facts wrote nothing inside f-remote/.git" \
    || bad "--facts changed f-remote/.git: $(diff <(printf '%s\n' "$git_remote_before") <(tree_state "$T/f-remote/.git") | head -5)"
[ "$(tree_state "$T/f-plain/.git")" = "$git_plain_before" ] && ok "--facts wrote nothing inside f-plain/.git" \
    || bad "--facts changed f-plain/.git: $(diff <(printf '%s\n' "$git_plain_before") <(tree_state "$T/f-plain/.git") | head -5)"
[ "$(tree_state "$T/f-ws/api/.git")" = "$git_api_before" ] && ok "--facts wrote nothing inside f-ws/api/.git" \
    || bad "--facts changed f-ws/api/.git: $(diff <(printf '%s\n' "$git_api_before") <(tree_state "$T/f-ws/api/.git") | head -5)"
[ "$(tree_state "$T/f-ws/web/.git")" = "$git_web_before" ] && ok "--facts wrote nothing inside f-ws/web/.git" \
    || bad "--facts changed f-ws/web/.git: $(diff <(printf '%s\n' "$git_web_before") <(tree_state "$T/f-ws/web/.git") | head -5)"
for r in f-remote f-plain f-ws/api f-ws/web; do
    [ -z "$(git -C "$T/$r" status --porcelain --ignored --untracked-files=all)" ] && ok "--facts left $r clean" || bad "--facts changed $r"
done
[ "$(tree_state "$T/f-ws" -path ./api/.git -prune -o -path ./web/.git -prune -o)" = "$ws_before" ] \
    && ok "--facts wrote nothing in the folder above the repositories" || bad "--facts changed $T/f-ws"
[ "$(state)" = "$facts_hh_before" ] && ok "--facts wrote nothing in the Harness home (files, contents, HEAD)" \
    || bad "--facts changed the Harness home: $(diff <(printf '%s\n' "$facts_hh_before") <(state) | head -5)"
[ "$(home_files)" = "$facts_home_before" ] && ok "--facts wrote no file under HOME" \
    || bad "--facts changed HOME: $(diff <(printf '%s\n' "$facts_home_before") <(home_files) | head -5)"
```

- Что делает: все fixture-репозитории создаются до первого вызова `--facts`; `tree_state` снимает каждую папку и
  каждый файл с hash содержимого — в `.git` каждого репозитория, в папке над репозиториями и под HOME (вместе с `.git`
  Harness home), а `state` — Harness home с HEAD. Снимки сравниваются после всех вызовов и до первого `git status`
  test-а. Собственная правка test-а (`origin/HEAD` в `f-remote`) идёт между двумя снимками `f-remote/.git`.
- Почему здесь: Ticket называет `harness/bin/tests/project-connect.test.sh` для проверки «`--facts` только читает».
  Проверка внутри `.git` и содержимого HOME — находка ревью, раунд 1: `git status` не видит записи в `.git/config`.
- Без него: `--facts` теперь запускается до любого «да» человека; `git config` или ref внутри `.git`, запись в Harness
  home или HOME остались бы незамеченными.
- Требование: [Готово, когда](../issues/03-connect-project-в-терминале.md#готово-когда)
- Риски и пробелы test-ов: запись вне HOME и вне папок fixture (например, в системную временную папку) этот test не видит.

## 5. Порядок шагов в тексте skill-а

Code: `harness/bin/tests/project-connect.test.sh:356-359` · key lines: 356, 357

```bash
[ "$n_show" -gt 0 ] && [ "$n_check" -gt "$n_show" ] && [ "$n_yes" -gt "$n_check" ] && [ "$n_write" -gt "$n_yes" ] && [ "$n_status" -gt 0 ] && [ "$n_status" -lt "$n_show" ] \
    && [ "$n_facts" -gt 0 ] && [ "$n_facts" -lt "$n_status" ] \
    && ok "facts, then the account, then the draft shown and checked, and the write only after an explicit yes" \
    || bad "terminal order: facts $n_facts, account $n_status, show $n_show, check $n_check, yes $n_yes, write $n_write"
```

- Что делает: в терминальной части skill-а, собранной `skill-text.sh`, номера строк должны идти так: `--facts`,
  `gh auth status`, показ черновика, `--check`, «Only on an explicit yes», запись.
- Почему здесь: проверка текста skill-а `connect-project` уже жила в этом файле (правило `attribution`).
- Без него: правка skill-а могла бы поставить запись раньше «да» или вопрос об аккаунте после показа черновика.
- Требование: [Готово, когда](../issues/03-connect-project-в-терминале.md#готово-когда)
- Риски и пробелы test-ов: проверка опирается на точные фразы; перефразировка шага сделает test красным без ошибки в
  смысле.

## 6. `profile-set` пишет `github.account`

Code: `harness/bin/tests/profile-set.test.sh:918-925` · key lines: 918, 922

```bash
out="$(run "$SET" -C "$T/r/demo" --field github.account --expect "$gfp" --set '{"github.account":"demo-bot"}' 2>"$T/err")"
rc=$?
check "github.account demo-bot: exit 0" [ "$rc" -eq 0 ]
[ "$rc" -eq 0 ] || echo "     stderr: $(head -c 400 "$T/err")"
check "github.account demo-bot: written" [ "$(github_of "$PJ")" = '{"account":"demo-bot"}' ]
check "github.account demo-bot: bin/profile prints it" [ "$(run "$PROFILE" -C "$T/r/demo" --field github.account)" = demo-bot ]
check "github.account demo-bot: the other fields byte for byte" [ "$(without_github "$PJ")" = "$(cat "$T/pj-before-github")" ]
check "github.account demo-bot: one commit more" [ "$(commits)" -eq $((before_commits + 1)) ]
```

- Что делает: запись через `--field github.account` с fingerprint-ом, чтение через `bin/profile`, остальные поля байт в
  байт, один commit. Дальше в разделе — повторная запись `other-bot`, старый fingerprint (exit 5), отказ на нестроковые
  значения и `null`.
- Почему здесь: Ticket называет `harness/bin/tests/profile-set.test.sh` и «новый случай `github.account`».
- Без него: skill называет `profile-set --field github.account` способом сменить аккаунт, а путь не был проверен.
- Требование: [Готово, когда](../issues/03-connect-project-в-терминале.md#готово-когда)
- Риски и пробелы test-ов: пустая строка как login схемой не запрещена, и test её не трогает.

## 7. Что сознательно не меняли

- `harness/bin/profile-set` — код не менялся: поле уже писалось.
- `harness/bin/project-connect` — только комментарий к `--facts`; код уже только читал.
- `docs/features/skills-agents-and-hooks.md` — строка `connect-project` осталась верной; раздел про Harness без
  приложения — Ticket 09.

## 8. Как проверено

- До правки skill-а `bash harness/bin/tests/project-connect.test.sh` — exit 1, 9 красных проверок текста; после — exit 0.
- `bash harness/bin/tests/profile-set.test.sh` — exit 0 (новые проверки сразу зелёные: код уже был).
- `skills-allowed`, `skill-positional-tokens`, `review-depth`, `epic-wave-ship-ticket` (shell) — exit 0; четыре
  contract test-а connect и draft Session — exit 0; `pnpm typecheck`, `pnpm lint` — exit 0.
- Мутанты, все красные: `--facts` пишет файл в Harness home; `--facts` пишет файл под HOME; `github.account` в списке
  только для чтения `profile-set`; схема `github.account` без типа; шаг «да» убран; `gh auth switch` разрешён.
- Раунд 2 (после ревью), мутанты тоже красные: `repoFacts` пишет `git config` в репозиторий (4 проверки `.git`);
  `--facts` пишет `git config` в Harness home (содержимое HOME); строка «Then make it active: `gh auth switch`»;
  `github.account` с `--draft-only` — не `null`; предложение всех аккаунтов без ограничения на хранимые `github.com`.

## Проверить себя

1. Почему в части `--draft-only` написано «Run no Bash, not even `--facts`», если факты всё равно нужны?
   - Ответ: в worfy факты запускает само приложение и кладёт в первое сообщение; draft Session без Bash по решению
     владельца, исключение для `--facts` — только для терминала.
   - Строки: `harness/skills/connect-project/SKILL.md:110-111`
2. Почему вопрос об аккаунте стоит до показа черновика, а не после записи?
   - Ответ: аккаунт входит в черновик как `profile.github.account`, и человек видит его среди полей до `--check` и «да»;
     запись идёт одним вызовом `project-connect`.
   - Строки: `harness/skills/connect-project/SKILL.md:126-132`
3. Почему проверки `.git` стоят до цикла с `git status`, а не после?
   - Ответ: сам `git status` может обновить index внутри `.git`; снимок после него менялся бы не из-за `--facts`.
   - Строки: `harness/bin/tests/project-connect.test.sh:163-173`

## 9. Что нашёл review и что осталось

> VERIFIED
>
> Round 2 of worfy-harness-standalone 03 (`/worfy:connect-project` in the terminal), head a7a0206e8 (rebased on main), two lenses (correctness incl. leaked secrets, tests). The round-1 med is fixed: project-connect.test.sh now snapshots every file of each fixture repository's `.git` with a content hash after creating them and before the first `--facts` (:139), re-snapshots after the test's own `origin/HEAD` change (:152-154) and compares before the first `git status` (:172); the mutant `git config worfy.factsmutant 1` in `repoFacts` is red (4 FAIL); two runs on the head gave no false red. All five lows are done: the `gh auth login/switch/logout` and `--show-token` lines may stand only next to «never» (the added `gh auth switch` line is red); `github.account: null` with `--draft-only` is pinned (red); SKILL.md:33-34 names both read-only exceptions (`--facts`, `gh auth status`, terminal only); the account offer is limited to github.com accounts gh itself stores — an account kept in gh's config file also gets `GH_TOKEN` (gh-token-env.mjs:95-102 drops GH_TOKEN/GITHUB_TOKEN and checks only the exit code of `gh auth token -u <login>`, which reads the keyring, then hosts.yml); `home_files` compares contents (a write to an existing HOME file is red). No token is printed anywhere.
>
> Noted (low): project-connect.test.sh:363 filters line by line on the word «never», so a `gh auth switch` appended to the line that already says «never» passes; compare with the exact forbidding phrase.
>
> Mutants: tests 4/4 red; correctness — none new (text only).
>
> Commands (reviewers, head a7a0206e8): project-connect.test.sh exit 0 (244, twice). Implementer: profile-set.test.sh exit 0 (385), skills-allowed.test.sh exit 0, skill-positional-tokens.test.sh exit 0, pnpm lint exit 0, story-check exit 0, evidence-check --changed exit 0.
>
> Review depth: medium — ticket «Кто:» line
> Review tokens: 195789
