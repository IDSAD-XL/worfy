# 199 — Гонка двух процессов в test-е keptRuns «says how long the failed script ran»

Type: task
Status: done 2026-12-02T22:10Z
PR: #2539
Blocked by: None — can start immediately
Review depth: low
Source: gate fast PR #2534, 2026-12-02 (Mac, load average около 29); test добавлен в `worfy-polish` 196 (#2519).

## Что происходит

- `test/contract/harness-evals-outcome.test.ts`, test «says how long the failed script ran, when it ended, which scripts
  ran beside it, the run folder and its last commands» один раз красный под нагрузкой. В сообщении
  `ran 41 ms, … beside no other script` вместо `beside 1 other script of keptRuns (the agent beside)`.
- Test ждёт, что `beside` идёт, когда записан отказ `broken`, но порядок двух процессов не задан: `broken` не ждёт
  начала `beside`, а `beside` кончается по `kill -0` процесса `broken`, а не по записи отказа.

## Что строить

- Установить настоящую причину и воспроизвести её детерминированно.
- Порядок задан, а не угадан: `beside` заведомо идёт, когда записан отказ `broken`, и всё равно кончается. Без повторов,
  без поднятия timeout-ов, без оставшихся процессов; bash 3.2 и bash из MSYS.
- Если причина в самом `keptRuns` — исправить там.

## Где в коде

- `test/contract/harness-evals-outcome.test.ts`

## Test-ы

- `node scripts/vitest-electron.mjs test/contract/harness-evals-outcome.test.ts`
- Мутант «агент `beside` начинается на 500 ms позже»: до правки красный, после неё зелёный.

## Готово, когда

- [ ] Причина названа в «Итоге» и воспроизведена детерминированно: красный test до правки, зелёный после
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/contract/harness-evals-outcome.test.ts` exit 0 · mac - · 7ac440ef240ce3d2edf89ebdd63a5123d0f7abc7
  - evidence: review pass · PR #2539 · - - · c96cc1cb273d04ff9b41d64b1b9ff1ca894fcf68
- [ ] Порядок `broken` и `beside` задан условием, а не временем; ни один timeout не поднят, повторов нет
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/contract/harness-evals-outcome.test.ts` exit 0 · mac - · 7ac440ef240ce3d2edf89ebdd63a5123d0f7abc7
  - evidence: commit pass · worfy-polish/199: the kept runs test orders its two scripts by files · - - · 7ac440ef240ce3d2edf89ebdd63a5123d0f7abc7
  - evidence: review pass · PR #2539 · - - · c96cc1cb273d04ff9b41d64b1b9ff1ca894fcf68
- [ ] `beside` и `broken` кончаются и тогда, когда отказ не записан: после упавшего test-а процессов не остаётся
  - evidence: commit pass · worfy-polish/199: the kept runs test orders its two scripts by files · - - · 7ac440ef240ce3d2edf89ebdd63a5123d0f7abc7
  - evidence: review pass · PR #2539 · - - · c96cc1cb273d04ff9b41d64b1b9ff1ca894fcf68
- [ ] `pnpm lint`, `pnpm typecheck` — exit 0; `ci-ok` зелёный на head PR
  - evidence: test-run pass · `pnpm lint` exit 0, `pnpm typecheck` exit 0 · mac - · 7ac440ef240ce3d2edf89ebdd63a5123d0f7abc7
  - evidence: ci-check pass · https://github.com/IDSAD-XL/worfy/actions/runs/46978767032/job/143825172864 · ci - · c96cc1cb273d04ff9b41d64b1b9ff1ca894fcf68

## Итог

**Причина — начало `beside`, а не его конец.** `broken` не ждал соседа. Под нагрузкой scaffold или запуск `beside`
отставал, `broken` успевал упасть раньше, чем `beside` попадал в `running`, и `keptRuns` верно писал «beside no other
script». Красный случай это и показывает: `broken` шёл 41 ms, а `beside` со своим `sleep 0.05` за это время кончиться не
мог. `keptRuns` записывает соседей правильно, причина в test-е.

Предположение «`beside` кончается раньше, чем Node обработает конец `broken`» на Mac не подтвердилось: `kill -0` процесса,
который кончился, но не снят с учёта Node, проходит (100 запусков, 0 отказов). На Windows оно не проверено, поэтому конец
`beside` тоже привязан к записи отказа.

**Что сделано.** `broken` падает, когда есть файл `started`, его пишет `beside`. `beside` кончается, когда нет файла
`hold`; его удаляет callback `recorded`, который `keptRuns` зовёт сразу после записи отказа. Без `hold` кончаются оба:
папка с ним удаляется после test-а, поэтому и упавший test не оставляет процессов. Часов и pid в условии нет.

Мутанты (test «says how long…»):

| Мутант | Test до правки | Test после правки |
| --- | --- | --- |
| агент `beside` начинается на 500 ms позже | красный: «ran 74 ms, … beside no other script» | зелёный |
| то же, и `broken` не ждёт `started` | — | красный: «ran 14 ms, … beside no other script» |
| соседи стёрты перед записью (`running.clear()`) | — | красный |
| `recorded` не вызван | — | красный (предел test-а), процессов с `hold` после него нет |
