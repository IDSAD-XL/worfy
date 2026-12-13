# Code story — mutation-2026-12-13-r3 01: Guard отказывает `git clean -df` и `git stash pop`

Kind: pr · Epic: mutation-2026-12-13-r3 · Ticket: 01 · PR: - · Language: ru

## 1. Что было не так

Раздел 1 hook-а guard («Destroying uncommitted work») отказывает командам git, которые без следа уничтожают
незакоммиченную работу. Test-ы проверяли его почти только на `git reset --hard`. Mutation testing нашёл два выживших
mutant-а: если сузить regex флага force до `/^-f/`, `git clean -df` проходит; если убрать `first === "pop"`,
проходит `git stash pop`. Все test-ы при этом оставались зелёными.

- Требование: [Что происходит](../issues/01-guard-отказывает-git-clean-df-и-git-stash-pop.md#что-происходит)

## 2. Правила, которые охраняют test-ы

Code: `harness/hooks/guard.mjs:270-282` · key lines: 270, 275

```js
        if (sub === "clean" && args.some((a) => a === "--force" || /^-[a-zA-Z]*f/.test(a)))
            return "`git clean` with the force flag deletes untracked files irreversibly."

        if (sub === "stash") {
            const first = args[0]
            if (first === "pop" || first === "drop")
                return (
                    "The stash stack is shared with all worktrees: `" +
                    first +
                    "` may take someone else's entry."
                )
            const BARE = ["-u", "--include-untracked", "-k", "--keep-index", "-a", "--all", "save"]
            if (!first || BARE.includes(first))
```

- Что делает: строка 270 отказывает `git clean` с `--force` или с любой связкой коротких флагов, где есть `f`
  (`-f`, `-df`, `-xdf`); строка 275 отказывает `git stash pop` и `git stash drop`. Код не менялся: новые test-ы на
  нём зелёные.
- Почему здесь: Ticket называет эти строки местами выживших mutant-ов H3 и H4.
- Без него: агент удаляет неотслеживаемые файлы без возврата или забирает запись stash другой Session — стек stash
  общий для всех worktree-ов.
- Требование: [Что происходит](../issues/01-guard-отказывает-git-clean-df-и-git-stash-pop.md#что-происходит)
- Риски и пробелы test-ов: `git stash drop` и `git clean --force` по-прежнему без своего test-а; Ticket их не просит.

## 3. Два новых test-а

Code: `harness/hooks/tests/guard-silent.test.sh:326-329` · key lines: 328, 329

```bash
# Section 1 beyond `reset --hard`: a combined short-flag cluster with `f` deletes untracked files for good,
# and `stash pop` may take an entry another worktree pushed onto the shared stack.
expect "full: git clean -df (force inside a short-flag cluster) is refused" deny "$FR" 'git clean -df' 'force flag'
expect "full: git stash pop is refused (the stack is shared)" deny "$FR" 'git stash pop' "someone else's entry"
```

- Что делает: через helper `expect` подаёт guard-у каждую команду в проекте Full mode `$FR` и требует отказ с
  частью причины: «force flag» и «someone else's entry».
- Почему здесь: Ticket просит test-ы рядом с проверками раздела 1 (`git reset --hard`) этого файла. Флаг `-df`
  выбран потому, что `f` в нём не первый: mutant `/^-f/` его пропускает, а `-f` поймал бы и mutant.
- Без него: любое из двух сужений правила проходит незамеченным.
- Требование: [Готово, когда, п. 1](../issues/01-guard-отказывает-git-clean-df-и-git-stash-pop.md#готово-когда)
- Риски и пробелы test-ов: проверен только проект Full mode; раздел 1 работает до проверок Silent mode, и это уже
  держит test `silent: git reset --hard is refused by section 1 first`.

## 4. Как проверено

- Без mutant-а: `bash harness/hooks/tests/guard-silent.test.sh` — exit 0, 205 passed, 0 failed.
- Mutant H3 (`/^-[a-zA-Z]*f/` → `/^-f/`): та же команда — exit 1, красный только test `git clean -df`.
- Mutant H4 (убрано `first === "pop"`): та же команда — exit 1, красный только test `git stash pop`.
- `pnpm typecheck` — exit 0; `pnpm lint` — exit 0.

## Проверить себя

1. Почему test берёт `git clean -df`, а не `git clean -f`?
   Ответ: у `-f` буква `f` стоит сразу после дефиса, и суженный regex `/^-f/` его тоже ловит; только связка, где `f`
   не первая, отличает правильный regex от mutant-а.
   Строки: `harness/hooks/guard.mjs:270`, `harness/hooks/tests/guard-silent.test.sh:328`
2. Чем опасен `git stash pop` в этом проекте, если он просто возвращает отложенные правки?
   Ответ: стек stash общий для всех worktree-ов, и `pop` берёт верхнюю запись, которая может быть чужой Session.
   Строки: `harness/hooks/guard.mjs:275-279`

## 5. Что нашёл review и что осталось

> VERIFIED: mutation-2026-12-13-r3/01 — the new test kills the ticket's mutant
>
> Review depth: medium (batch review, lens correctness). H3 and H4 each red; 205 passed clean. Noted for ticket 06: the mutant `/^-[a-zA-Z]+f/` survives — `git clean -f` and `git clean -fd` have no test anywhere.
>
> Checked: the ticket's mutant applied to the source makes the new test red (exit 1); without it the file is green twice in a row (exit 0); the diff under test/ only adds; no sleeps or timing bounds; paths via join; «Итог» line numbers and counts match.
