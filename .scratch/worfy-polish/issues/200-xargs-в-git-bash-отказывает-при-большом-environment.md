# 200 — Команды «привести checkout к main» на Windows отказывают: xargs и большой environment

Type: bug
Status: done 2026-12-02T23:53Z
PR: #2544
Blocked by: None — can start immediately
Review depth: low
Source: CI PR #2537 и #2540, job `windows (2/3) / full-suite`, 2026-12-02 (jobs 143820676324 и 143827556196); код добавлен
в `worfy-polish` 198 (#2534).

## Что происходит

- Сообщение Product Session о сохранении даёт Orchestrator-у script, который приводит checkout к main. Список файлов он
  передаёт через `xargs -0 git … reset` (`src/main/product/save-signal.ts`, `checkoutSteps`).
- На Windows script идёт в Git Bash. Его `xargs` вычитает размер environment из предела 32000 bytes; если места не
  осталось, он не запускает ничего: «xargs: environment is too large for exec». Script отвечает «Not moved: git refused».
- В CI environment занимает список test-файлов shard-а (`TEST_FILES`), поэтому 14 test-ов красные на одних head-ах и
  зелёные на других (CI #2534 был зелёным). У пользователя то же случится при большом environment.

## Что строить

- Список файлов идёт в git без `xargs`: `git reset --pathspec-from-file=- --pathspec-file-nul`.

## Где в коде

- `src/main/product/save-signal.ts`
- `test/contract/product-save-signal.test.ts`

## Готово, когда

- [ ] Test: script работает с environment больше 32000 bytes; на Windows без правки он красный
  - evidence: review pass · PR #2544 · - - · cdbe5b582525a328ccbbb0d68cb8b7cad8687ed3
- [ ] `test/contract/product-save-signal.test.ts` и `product-watch.test.ts` зелёные; `pnpm lint`, `pnpm typecheck` — exit 0
  - evidence: review pass · PR #2544 · - - · cdbe5b582525a328ccbbb0d68cb8b7cad8687ed3
- [ ] `ci-ok` зелёный на head PR, включая все job-ы Windows
  - evidence: ci-check pass · https://github.com/IDSAD-XL/worfy/actions/runs/46985914943/job/143846989901 · ci - · cdbe5b582525a328ccbbb0d68cb8b7cad8687ed3

## Итог

`xargs` убран: `git reset` читает список из stdin (`--pathspec-from-file=-`, с git 2.25). Заодно список больше не делится
на несколько запусков `reset`. С git старше 2.25 script отказывает и возвращает index, как при любом отказе git.

Проверки:
- `node scripts/vitest-electron.mjs test/contract/product-save-signal.test.ts test/contract/product-watch.test.ts` —
  exit 0, 64 passed (mac).
- Красным без правки этот случай видел CI Windows (14 test-ов, два head-а). На mac и Linux предел больше, и новый test
  там зелёный и без правки.
- gate fast не запускался: Mac занят eval-ом, полный набор идёт в CI.
