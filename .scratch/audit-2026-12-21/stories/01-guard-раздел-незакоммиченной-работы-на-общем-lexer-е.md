# Code story — audit-2026-12-21 01: Guard: раздел незакоммиченной работы читает команду общим lexer-ом, `git stash clear` под запретом

Kind: pr · Epic: audit-2026-12-21 · Ticket: 01 · PR: - · Language: ru

## 1. Что было не так

Guard — hook, который отказывает командам, стирающим незакоммиченную работу. Его раздел 1 резал команду regex-ом и
судил кусок, только если первое слово — `git`. Поэтому `(cd x && git reset --hard)`, `env A=1 git reset --hard`,
`git --no-pager reset --hard` и `bash -c "git reset --hard"` проходили, а текст в кавычках
(`git commit -m "x; git stash pop is refused"`) получал отказ. `git stash clear` не был под запретом.

- Требование: [Что происходит](../issues/01-guard-раздел-незакоммиченной-работы-на-общем-lexer-е.md#что-происходит)

## 2. Команду читает общий lexer

Code: `harness/hooks/guard.mjs:281-282` · key lines: 281

```js
const destroys = firstOf(cmd, destroysWork, false)
if (destroys) deny(destroys + HOWTO, "uncommitted-work")
```

- Что делает: `firstOf` (уже служит разделам 8 и 9) делит строку на простые команды общим `lex`, снимает ключевые слова
  shell-а и обёртки, заходит в `$( … )`, в скрипт `bash -c` и в слова `eval` и отдаёт каждую команду в `destroysWork`.
- Почему здесь: Ticket велит судить слова `lex(flattenHeredocs(cmd).flat)` с `pastKeywords`, `pastRunners` и рекурсией
  в `-c` и `eval`; `firstOf` делает ровно это, поэтому нового обхода нет.
- Без него: возвращаются обе ошибки — пропуск команды в скобках и отказ тексту в кавычках.
- Требование: [Что делаем, пункты 1, 2 и 5](../issues/01-guard-раздел-незакоммиченной-работы-на-общем-lexer-е.md#что-делаем)
- Риски и пробелы test-ов: скрипт в кавычках для другой программы больше не судится: `ssh host "cd x; git stash pop; ls"`
  раньше получал отказ, теперь проходит (`ssh host "cd x && git reset --hard"` проходил и раньше). `sudo git …`, имя программы в переменной и heredoc, поданный в shell, не читаются — как и
  раньше. Третий аргумент обязан быть `false`: с `true` `firstOf` читает константы раздела 2, которых ещё нет, и hook
  падает (mutant это показал: 75 красных).

## 3. Глобальные опции git

Code: `harness/hooks/guard.mjs:250-255` · key lines: 250, 253

```js
    if (programName(w[0] ?? "") !== "git") return null
    // git's own options before the subcommand, as gitPush skips them
    let i = 1
    while (i < w.length && w[i].startsWith("-")) i += /^(-C|-c|--git-dir|--work-tree|--namespace)$/.test(w[i]) ? 2 : 1
    const sub = w[i]
    const args = w.slice(i + 1)
```

- Что делает: пропускает опции до подкоманды; `-C`, `-c`, `--git-dir`, `--work-tree` и `--namespace` — вместе со значением.
- Почему здесь: Ticket велит пропускать их так же, как `gitPush`.
- Без него: подкомандой `git --no-pager reset --hard` считается `--no-pager`, и команда проходит.
- Требование: [Что делаем, пункт 1](../issues/01-guard-раздел-незакоммиченной-работы-на-общем-lexer-е.md#что-делаем)
- Риски и пробелы test-ов: опция git, которая берёт значение отдельным словом и не названа в списке, сдвинет подкоманду.

## 4. `git restore --staged` разрешён, корень репозитория — нет

Code: `harness/hooks/guard.mjs:259-262` · key lines: 260, 261

```js
    const has = (long, short) => args.some((a) => a === long || short.test(a))
    const indexOnly = sub === "restore" && has("--staged", /^-[pqW]*S/) && !has("--worktree", /^-[pqS]*W/)
    if ((sub === "checkout" || sub === "restore") && !indexOnly && args.some(WIPES_ALL))
        return "`git " + sub + "` over the whole tree wipes uncommitted edits without a trace. Work has already been lost this way."
```

- Что делает: `restore` со `--staged` (`-S`) и без `--worktree` (`-W`) не отказывается: он меняет только index. Для
  остальных форм `WIPES_ALL` теперь знает `:/` и `:/.` — корень репозитория из любой папки.
- Почему здесь: Ticket называет `WIPES_ALL` и эту проверку в «Где в коде».
- Без него: агент не может снять файлы со staging, а `git checkout -- :/` стирает всё дерево.
- Требование: [Что делаем, пункт 4](../issues/01-guard-раздел-незакоммиченной-работы-на-общем-lexer-е.md#что-делаем)
- Риски и пробелы test-ов: сокращённые длинные опции (`--stage`) не распознаются и дают отказ, как раньше.

## 5. Общий stack stash-ей

Code: `harness/hooks/guard.mjs:270-276` · key lines: 271, 274, 275

```js
        const first = args[0]
        if (["pop", "drop", "clear"].includes(first))
            return "The stash stack is shared with all worktrees: `" + first + "` may take someone else's entry."
        const BARE = ["-u", "--include-untracked", "-k", "--keep-index", "-a", "--all", "save"]
        const named = args.some((a) => /^(-[a-zA-Z]*m|--message(=|$))/.test(a))
        if (!first || BARE.includes(first) || (first === "push" && !named))
            return "A bare `git stash` puts an unnamed entry onto the stack shared by all worktrees."
```

- Что делает: `clear` под запретом вместе с `pop` и `drop`; `push` без сообщения — отказ, как голый `git stash`.
  Сообщение узнаётся в формах `-m`, `-um`, `--message x` и `--message=x`.
- Почему здесь: stack один на все worktree, а `clear` стирает его целиком.
- Без него: один `git stash clear` удаляет записи всех Session.
- Требование: [Что делаем, пункт 3](../issues/01-guard-раздел-незакоммиченной-работы-на-общем-lexer-е.md#что-делаем)
- Риски и пробелы test-ов: `git stash -q` и `git stash -- <path>` (тоже безымянные) проходят, а `git stash -u -m tag`
  получает отказ, хотя имя есть; так было до правки, Ticket этого не меняет.

## 6. Как проверено

- `bash harness/hooks/tests/guard-silent.test.sh` — exit 0, 289 passed; прежние ожидания не тронуты. На коде до правки
  exit 1: формы из Ticket-а проходили или получали ложный отказ.
- 285 команд из `guard-pipe-corpus.jsonl` и `guard-pipe-sample.jsonl`: guard до и после правки решает одинаково.
- 33 mutant-ов раздела — все красные, вместе с названными в review.

## Проверить себя

1. Почему `git commit -m "x; git stash pop is refused"` теперь проходит, а `echo "$(git reset --hard)"` получает отказ?
   - Ответ: lexer отдаёт текст в кавычках одним словом команды `git commit`; подстановку `$( … )` в двойных кавычках
     shell исполняет, поэтому `firstOf` читает её как команду.
   - Строки: `harness/hooks/guard.mjs:281-282`
2. Почему `git restore -sSTABLE .` остаётся под запретом, хотя в нём есть буква `S`?
   - Ответ: после `s` идёт её значение, дерево `STABLE`; regex кластера допускает до `S` только `p`, `q`, `W`,
     поэтому это не `--staged`.
   - Строки: `harness/hooks/guard.mjs:259-262`
