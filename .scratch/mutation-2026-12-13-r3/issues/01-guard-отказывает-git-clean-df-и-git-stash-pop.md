# 01 — Guard отказывает `git clean -df` и `git stash pop`

Type: task
Status: claimed 2026-12-13T04:00Z
Blocked by: —
Source: [spec.md](../spec.md), раздел «Выжившие — HIGH», находки H3 и H4

Кто: агент. Глубина review — `medium`.

## Что происходит

На коммите `76a5016f1` раздел 1 hook-а guard (`harness/hooks/guard.mjs:244`, «Destroying uncommitted work») отказывает
командам git, которые без следа уничтожают незакоммиченную работу; отказ пишется в log с правилом `uncommitted-work`:

- `:270` — `git clean` с флагом force: `--force` или короткие флаги, где есть `f` (`/^-[a-zA-Z]*f/`, то есть `-f`,
  `-df`, `-xdf`). Причина: «`git clean` with the force flag deletes untracked files irreversibly».
- `:275` — `git stash pop` и `git stash drop`: стек stash общий для всех worktree-ов, команда может взять чужую запись.

Два выживших mutant-а, test-ы остаются зелёными. Раздел 1 проверен почти только на `git reset --hard`
(`harness/hooks/tests/guard-silent.test.sh:323`, `:325`).

- H3 — `/^-[a-zA-Z]*f/` → `/^-f/` (`:270`): `git clean -df` проходит. Агент удаляет неотслеживаемые файлы (новые, ещё не
  добавленные в git), и их не вернуть.
- H4 — убрано `first === "pop"` (`:275`): `git stash pop` проходит. Session забирает запись stash другой Session, и та
  теряет отложенную работу.

## Что делаем

Добавить test-ы в `harness/hooks/tests/guard-silent.test.sh`, рядом с проверками раздела 1 (`:323`, проект Full mode
`$FR`; helper `expect`, `:60`):

1. `git clean -df` → deny, причина содержит «force flag».
2. `git stash pop` → deny, причина содержит «someone else's entry».

Если test покажет, что код и сейчас неверен, код исправляется в том же PR, и это записывается в «Итог».

Это изменение скриптов Harness: кроме `ci-ok`, должен быть зелёным CI job Windows harness-scripts.

## Готово, когда

- [ ] Новые test-ы в `harness/hooks/tests/guard-silent.test.sh` убивают каждый свой mutant: «`/^-[a-zA-Z]*f/` →
      `/^-f/`» (`harness/hooks/guard.mjs:270`) и «убрать `first === "pop"`» (`:275`). Исполнитель ставит каждый mutant
      отдельно в своём worktree, запускает файл (`bash harness/hooks/tests/guard-silent.test.sh`), снимает mutant
      (`git checkout -- harness/hooks/guard.mjs`) и записывает exit code каждого из двух прогонов с mutant-ом (не 0) и
      прогона без mutant-а (0) как evidence.
- [ ] Ни один существующий test не изменён; остальные test-ы файла зелёные.
- [ ] CI job Windows harness-scripts зелёный на head PR.
- [ ] `pnpm lint`, `pnpm typecheck` — exit 0; `ci-ok` зелёный на head PR.

## Тесты

- `harness/hooks/tests/guard-silent.test.sh` — критерии 1 и 2 (extend: рядом с проверками раздела 1, `:323`)

## Где в коде

- `harness/hooks/guard.mjs` — раздел 1 (`:244`), `git clean` (`:270`), `git stash pop`/`drop` (`:275`).
- `harness/hooks/tests/guard-silent.test.sh` — helper `expect` (`:60`), проверки раздела 1 (`:323`, `:325`).
