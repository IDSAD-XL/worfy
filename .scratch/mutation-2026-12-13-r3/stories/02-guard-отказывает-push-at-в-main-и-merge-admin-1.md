# Code story — mutation-2026-12-13-r3 02: Guard отказывает `git push origin @` на ветке main и `gh pr merge 1 --admin=1`

Kind: pr · Epic: mutation-2026-12-13-r3 · Ticket: 02 · PR: - · Language: ru

## 1. Что было не так

Hook guard не даёт агенту писать в main мимо `land` (скрипт Harness, который вливает PR после проверок). Два его
правила держались кодом, но не test-ами. Mutation testing показал: если убрать `|| r === "@"` из разбора refspec-ов
`git push`, `git push origin @` на ветке main уходит в main, а test-ы зелёные. Если флаг `gh pr merge` вида
`--admin=<значение>` считать включённым только при `true`, `--admin=1` и `--auto=t` обходят запрет, и test-ы тоже
зелёные: test флага проверял только `--admin=true`.

- Требование: [Что происходит](../issues/02-guard-отказывает-push-at-в-main-и-merge-admin-1.md#что-происходит)

## 2. Значение флага: всё, кроме false, включает его

Code: `harness/hooks/guard.mjs:2259-2263` · key lines: 2262

```js
        const long = a.match(/^(--[a-z-]+)=([\s\S]*)$/)
        if (long) {
            if (long[1] === "--repo") repo = long[2]
            else if (long[2] !== "false") flags.add(long[1])
        } else if (PR_MERGE_VALUES.has(a)) {
```

- Что делает: флаг `gh pr merge` со значением через `=` попадает в набор включённых флагов при любом значении, кроме
  `false`; включённый `--admin` или `--auto` guard отказывает по правилу `merge-flag`. Код не менялся: новые test-ы на
  нём зелёные.
- Почему здесь: Ticket называет эту строку как место выжившего mutant-а M12.
- Без него: `gh pr merge 1 --admin=1` вливает PR мимо `land` и review.
- Требование: [Что происходит](../issues/02-guard-отказывает-push-at-в-main-и-merge-admin-1.md#что-происходит)
- Риски и пробелы test-ов: test-ы берут два написания, `1` и `t`; другие (`yes`, `TRUE`) не перечислены — их держит
  то же условие `!== "false"`.

## 3. Refspec `@` — это текущая ветка

Code: `harness/hooks/guard.mjs:2544-2550` · key lines: 2548

```js
    const add = (ref) => {
        const r = expand(ref)
            .replace(/^refs\/heads\//, "")
            .replace(/^heads\//, "")
        if (r === "HEAD" || r === "@") out.push(currentBranch())
        else if (r && !/[$`]/.test(r)) out.push(r)
    }
```

- Что делает: `HEAD` и `@` в refspec-е заменяются именем текущей ветки; если это main, push отказывается по правилу
  `push-main`. Код не менялся.
- Почему здесь: Ticket называет эту строку как место выжившего mutant-а H5.
- Без него: `@` считается веткой с именем `@`, и `git push origin @` на main проходит.
- Требование: [Что происходит](../issues/02-guard-отказывает-push-at-в-main-и-merge-admin-1.md#что-происходит)
- Риски и пробелы test-ов: новый test берёт только refspec из одного `@`; `@` с назначением (`@:feature`) не
  проверен. Почему guard знает именно эти два имени — not recorded.

## 4. Test-ы флагов рядом с `--admin=true`

Code: `harness/hooks/tests/guard-merge.test.sh:212-215` · key lines: 214, 215

```sh
rule "gh pr merge 1 --admin=true -> deny" merge-flag "$(bash_ 'gh pr merge 1 --admin=true')"
# any value but false turns the flag on: 1 and t are spellings of true, not a way around the refusal
rule "gh pr merge 1 --admin=1 -> deny" merge-flag "$(bash_ 'gh pr merge 1 --admin=1')" "--admin"
rule "gh pr merge 1 --auto=t --squash -> deny" merge-flag "$(bash_ 'gh pr merge 1 --auto=t --squash')" "--auto"
```

- Что делает: helper `rule` требует отказ, запись правила `merge-flag` в log guard-а и имя флага в причине отказа.
- Почему здесь: Ticket просит test-ы рядом с `--admin=true` и называет оба написания.
- Без него: mutant M12 выживает.
- Требование: [Готово, когда, п. 1](../issues/02-guard-отказывает-push-at-в-main-и-merge-admin-1.md#готово-когда)
- Риски и пробелы test-ов: нет.

## 5. Test push `@` рядом с push `HEAD`

Code: `harness/hooks/tests/guard-merge.test.sh:268-269` · key lines: 269

```sh
rule "git push origin HEAD on main -> deny" push-main "$(bash_ 'git push origin HEAD')"
rule "git push origin @ on main (@ is HEAD) -> deny" push-main "$(bash_ 'git push origin @')"
```

- Что делает: в репозитории `$R` на ветке main `git push origin @` должен быть отказан по правилу `push-main`.
- Почему здесь: Ticket просит test рядом с `git push origin HEAD on main`.
- Без него: mutant H5 выживает.
- Требование: [Готово, когда, п. 1](../issues/02-guard-отказывает-push-at-в-main-и-merge-admin-1.md#готово-когда)
- Риски и пробелы test-ов: нет.

## 6. Как проверено

- Mutant H5 (убрано `|| r === "@"`): `bash harness/hooks/tests/guard-merge.test.sh` — exit 1, красный только новый
  test `git push origin @ on main`.
- Mutant M12 (`long[2] === "true"`): та же команда — exit 1, красные оба новых test-а флагов.
- Без mutant-а: та же команда — exit 0, 291 test; `pnpm typecheck` — exit 0; `pnpm lint` — exit 0.

## Проверить себя

1. Почему `--admin=1` должен быть отказан, хотя значение не `true`?
   Ответ: guard считает флаг включённым при любом значении, кроме `false`; иначе другое написание значения обходило бы
   запрет.
   Строки: `harness/hooks/guard.mjs:2262`
2. Почему push `@` на ветке main отказывается, хотя в команде нет слова main?
   Ответ: `@` — короткое имя `HEAD`, guard заменяет его текущей веткой, и ею оказывается main.
   Строки: `harness/hooks/guard.mjs:2548`
