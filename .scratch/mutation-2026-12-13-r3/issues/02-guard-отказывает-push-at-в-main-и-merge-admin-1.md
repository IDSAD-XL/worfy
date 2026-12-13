# 02 — Guard отказывает `git push origin @` на ветке main и `gh pr merge 1 --admin=1`

Type: task
Status: claimed 2026-12-13T04:10Z
Blocked by: —
Source: [spec.md](../spec.md), раздел «Выжившие — HIGH», находка H5; раздел «Выжившие — MED», находка M12

Кто: агент. Глубина review — `medium`.

## Что происходит

На коммите `76a5016f1` раздел 6 hook-а guard (`harness/hooks/guard.mjs:2046`, «Merge only through land; the history of
the main branch») не даёт агенту писать в main мимо `land` (скрипт Harness, который вливает PR после проверок):

- `:2548` — в разборе refspec-ов `git push` (`add`, с `:2544`) имена `HEAD` и `@` заменяются текущей веткой. Push
  текущей ветки, когда она main, отказывается с правилом `push-main`.
- `:2262` — флаги `gh pr merge` вида `--admin=<значение>` и `--auto=<значение>` считаются включёнными при любом
  значении, кроме `false`; включённый `--admin` или `--auto` отказывается с правилом `merge-flag`.

Два выживших mutant-а, test-ы остаются зелёными. Test-ы push проверяют `git push origin HEAD` на main
(`harness/hooks/tests/guard-merge.test.sh:265`), но не `@`; test флага проверяет только `--admin=true` (`:212`).

- H5 — убрано `|| r === "@"` (`:2548`): `git push origin @` на ветке main уходит в main без `land` и без review.
- M12 — `long[2] !== "false"` → `long[2] === "true"` (`:2262`): `gh pr merge 1 --admin=1` и `--auto=t` не считаются
  флагами merge, и запрет обходится другим написанием значения.

## Что делаем

Добавить test-ы в `harness/hooks/tests/guard-merge.test.sh` (helper `rule`, `:120`; репозиторий `$R` на ветке main):

1. Рядом с `git push origin HEAD on main` (`:265`): `git push origin @` в `$R` → deny, правило `push-main`.
2. Рядом с `--admin=true` (`:212`): `gh pr merge 1 --admin=1` → deny, правило `merge-flag`; и `gh pr merge 1 --auto=t
   --squash` → deny, правило `merge-flag`.

Если test покажет, что код и сейчас неверен, код исправляется в том же PR, и это записывается в «Итог».

Это изменение скриптов Harness: кроме `ci-ok`, должен быть зелёным CI job Windows harness-scripts.

## Готово, когда

- [ ] Новые test-ы в `harness/hooks/tests/guard-merge.test.sh` убивают каждый свой mutant: «убрать `|| r === "@"`»
      (`harness/hooks/guard.mjs:2548`) и «`long[2] !== "false"` → `long[2] === "true"`» (`:2262`). Исполнитель ставит
      каждый mutant отдельно в своём worktree, запускает файл (`bash harness/hooks/tests/guard-merge.test.sh`), снимает
      mutant (`git checkout -- harness/hooks/guard.mjs`) и записывает exit code каждого из двух прогонов с mutant-ом
      (не 0) и прогона без mutant-а (0) как evidence.
- [ ] Ни один существующий test не изменён; остальные test-ы файла зелёные.
- [ ] CI job Windows harness-scripts зелёный на head PR.
- [ ] `pnpm lint`, `pnpm typecheck` — exit 0; `ci-ok` зелёный на head PR.

## Тесты

- `harness/hooks/tests/guard-merge.test.sh` — критерии 1 и 2 (extend: рядом с `:212` и `:265`)

## Где в коде

- `harness/hooks/guard.mjs` — раздел 6 (`:2046`), флаги `gh pr merge` (`:2262`), `add` в разборе push (`:2544`, `:2548`).
- `harness/hooks/tests/guard-merge.test.sh` — helper `rule` (`:120`), `--admin=true` (`:212`), `git push origin HEAD on main` (`:265`).
