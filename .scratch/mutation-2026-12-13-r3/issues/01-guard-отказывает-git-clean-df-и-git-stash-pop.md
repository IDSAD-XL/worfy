# 01 — Guard отказывает `git clean -df` и `git stash pop`

Type: task
Status: done 2026-12-13T07:25Z
PR: #2946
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
  - evidence: test-run pass · `bash harness/hooks/tests/guard-silent.test.sh` exit 0 without a mutant (205 passed); exit 1 with mutant H3 (/^-[a-zA-Z]*f/ -> /^-f/, guard.mjs:270, the git clean -df test fails); exit 1 with mutant H4 (first === "pop" removed, guard.mjs:275, the git stash pop test fails) · mac - · 61367bc1e6a9773c18828c39c1b0655c523051da
  - evidence: review pass · PR #2946 · - - · 4488bdbd48f2de2b0aa4e6fbd60e20a786834ccc
- [ ] Ни один существующий test не изменён; остальные test-ы файла зелёные.
  - evidence: test-run pass · `bash harness/hooks/tests/guard-silent.test.sh` exit 0, passed 205 failed 0; the diff only adds two expect lines and a comment · mac - · 61367bc1e6a9773c18828c39c1b0655c523051da
  - evidence: review pass · PR #2946 · - - · 4488bdbd48f2de2b0aa4e6fbd60e20a786834ccc
- [ ] CI job Windows harness-scripts зелёный на head PR.
  - evidence: review pass · PR #2946 · - - · 4488bdbd48f2de2b0aa4e6fbd60e20a786834ccc
- [ ] `pnpm lint`, `pnpm typecheck` — exit 0; `ci-ok` зелёный на head PR.
  - evidence: ci-check pass · https://github.com/IDSAD-XL/worfy/actions/runs/49065161559/job/150933577999 · ci - · 4488bdbd48f2de2b0aa4e6fbd60e20a786834ccc

## Тесты

- `harness/hooks/tests/guard-silent.test.sh` — критерии 1 и 2 (extend: рядом с проверками раздела 1, `:323`)

## Где в коде

- `harness/hooks/guard.mjs` — раздел 1 (`:244`), `git clean` (`:270`), `git stash pop`/`drop` (`:275`).
- `harness/hooks/tests/guard-silent.test.sh` — helper `expect` (`:60`), проверки раздела 1 (`:323`, `:325`).

## Итог

- Два новых test-а в `harness/hooks/tests/guard-silent.test.sh:328-329`, сразу после проверок `git reset --hard`,
  в проекте Full mode `$FR`: `git clean -df` → deny с причиной «force flag», `git stash pop` → deny с причиной
  «someone else's entry».
- Код верен и сейчас: правки в `harness/hooks/guard.mjs` нет. Существующие test-ы не тронуты; файл — 205 passed, 0 failed.
- Mutant H3 (`/^-[a-zA-Z]*f/` → `/^-f/`, `guard.mjs:270`) — exit 1, красный только test `git clean -df`. Mutant H4
  (убрано `first === "pop"`, `guard.mjs:275`) — exit 1, красный только test `git stash pop`. Без mutant-а — exit 0.
