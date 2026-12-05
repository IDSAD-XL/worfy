# Code story — worfy-harness-standalone 03: `/worfy:connect-project` в терминале: факты сам, аккаунт GitHub; `profile-set` пишет `github.account`

Kind: pr · Epic: worfy-harness-standalone · Ticket: 03 · PR: - · Language: ru

## 1. Что было не так

В терминале skill `connect-project` просил человека самому запустить `project-connect --facts` и вставить вывод: черновик
собирался «Read, Glob and Grep only — never Bash». Про аккаунт GitHub skill не спрашивал и писал `github.account` как
`null`. `profile-set --field github.account` по коду уже работал, но test-а на это не было.

- Требование: [Что происходит](../issues/03-connect-project-в-терминале.md#что-происходит)

## 2. Терминал: сначала факты, потом аккаунт

Code: `harness/skills/connect-project/SKILL.md:122-129` · key lines: 122, 126, 128

```markdown
1. Facts, before reading anything else: `"${CLAUDE_PLUGIN_ROOT}/bin/project-connect" --facts <folder>; echo "EXIT=$?"`.
   Exit 0 prints the JSON of "You only read files"; exit 1 says why the folder is no project (no
   folder, or neither a git repository nor a folder above two or more) — tell the user and stop. Then read the files and
   make the draft.
2. GitHub account: `gh auth status; echo "EXIT=$?"` only reads — never `gh auth login`, `gh auth switch`, `gh auth logout` or `--show-token`:
   other sessions use the global account. Offer each account it names as logged in, and "none".
   The login the user picks goes into the draft as `profile.github.account`; "none", no `gh` or no
   login — `null`, and say that agents then use whatever `gh` account is active.
```

- Что делает: в терминальной части skill сам запускает читающий `--facts` и сам читает `gh auth status`; выбранный
  login кладёт в черновик как `profile.github.account`. Шаги «показать черновик», `--check`, явное «да» и запись идут
  после, как раньше.
- Почему здесь: Ticket называет `harness/skills/connect-project/SKILL.md` для запуска `--facts` и вопроса об аккаунте.
  Почему аккаунт берётся именно из `gh auth status` — так написано в Ticket-е; запрет `gh auth switch` — решение этого
  Ticket-а, записано в «Итог».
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

Code: `harness/bin/tests/project-connect.test.sh:150-155` · key lines: 152, 154

```bash
[ "$(cd "$T/f-ws" && find . -path ./api/.git -prune -o -path ./web/.git -prune -o -print | sort)" = "$ws_before" ] \
    && ok "--facts wrote nothing in the folder above the repositories" || bad "--facts changed $T/f-ws"
[ "$(state)" = "$facts_hh_before" ] && ok "--facts wrote nothing in the Harness home (files, contents, HEAD)" \
    || bad "--facts changed the Harness home: $(diff <(printf '%s\n' "$facts_hh_before") <(state) | head -5)"
[ "$(home_files)" = "$facts_home_before" ] && ok "--facts wrote no file under HOME" \
    || bad "--facts changed HOME: $(diff <(printf '%s\n' "$facts_home_before") <(home_files) | head -5)"
```

- Что делает: снимок Harness home (файлы, их hash, HEAD), список файлов под HOME и папки над репозиториями берутся до
  всех вызовов `--facts` и сравниваются после. Чистота самих репозиториев проверялась и раньше.
- Почему здесь: Ticket называет `harness/bin/tests/project-connect.test.sh` для проверки «`--facts` только читает».
- Без него: `--facts` теперь запускается до любого «да» человека; запись в Harness home или HOME осталась бы незамеченной.
- Требование: [Готово, когда](../issues/03-connect-project-в-терминале.md#готово-когда)
- Риски и пробелы test-ов: запись вне HOME и вне папок fixture (например, в системную временную папку) этот test не видит.

## 5. Порядок шагов в тексте skill-а

Code: `harness/bin/tests/project-connect.test.sh:331-334` · key lines: 331, 332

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

## Проверить себя

1. Почему в части `--draft-only` написано «Run no Bash, not even `--facts`», если факты всё равно нужны?
   - Ответ: в worfy факты запускает само приложение и кладёт в первое сообщение; draft Session без Bash по решению
     владельца, исключение для `--facts` — только для терминала.
   - Строки: `harness/skills/connect-project/SKILL.md:110-111`
2. Почему вопрос об аккаунте стоит до показа черновика, а не после записи?
   - Ответ: аккаунт входит в черновик как `profile.github.account`, и человек видит его среди полей до `--check` и «да»;
     запись идёт одним вызовом `project-connect`.
   - Строки: `harness/skills/connect-project/SKILL.md:126-129`
3. Что увидит test, если `--facts` начнёт кэшировать ответ в `~/.cache`?
   - Ответ: список файлов под HOME изменится, и проверка «--facts wrote no file under HOME» станет красной.
   - Строки: `harness/bin/tests/project-connect.test.sh:154-155`
