# 245 — `land --watch` не ждёт documents PR, который влил другой run

Type: task
Status: done 2026-12-13T07:09Z
PR: #2984
Branch: worfy-polish/245
Blocked by: —
Source: Orchestrator 2026-12-13, land #2928 завис после merge.

Кто: агент. Глубина review — `medium`.

## Что происходит

- В главном цикле run-а `land <state.json> --watch` (`harness/bin/land:2153-2188` на `origin/main`, commit
  `1d8ef591b`) переменная `flushed` объявлена один раз до цикла (`:2156`) и получает новое значение только на проходе,
  где `watch && (flushDue(qf) || docsPrOpen(qf))` (`:2175`). Из неё считается `flushCi` (`:2184`) — ждать ли ещё один
  poll — и verdict run-а в конце (`:2217`).
- Если documents PR очереди документов (docs queue — общая очередь Evidence-строк и отметок `done` вливших PR,
  `<gate state>/docs-queue-<key>.json`) влил ДРУГОЙ run `land`, на следующих проходах flush не нужен (очередь пуста,
  открытого documents PR нет), `flushed` хранит старое `{status: "waits", kind: "ci"}`, `flushCi` остаётся `true`, и run
  пишет «waiting 300 s for CI» до предела `LAND_WATCH_S` (6600 s), хотя его code PR давно влит и ничего не ждёт. Даже
  на последнем проходе verdict из старого результата — `LAND=unverified`, exit 3.
- Настоящий случай: land PR #2928 влил его в 05:36 UTC, потом с 05:47 до 06:02+ ждал CI documents PR, который другой
  land влил около 05:40; run пришлось убить.
- Цикл `land --docs-flush --watch` (`flushOne`, `:1947-1958`) так не ломается: он присваивает `res = await
  flushDocs(qf)` на каждом проходе, и `ci` считается только из результата этого прохода.

## Что делаем

1. Проход без flush-а сохраняет результат последнего flush-а, кроме ожидания CI самого documents PR: этот PR уже не
   открыт в очереди, его влил или закрыл другой run. Held-записи, red и merge-и того flush-а остаются в verdict и в
   выводе (review r1).
2. Test-ы в `harness/bin/tests/land-docs-hold.test.sh`: flush открывает #900, он ждёт CI; во время poll-а другой run
   вливает #900 и опустошает очередь; следующий проход заканчивает run. Плюс два случая r1: red и merge первого прохода
   доживают до verdict-а, когда второй проход ничего не flush-ит.

## Готово, когда

- [ ] Новый test красный до правки и зелёный после: run `land --watch` заканчивается, как только ничего не ждёт, даже
  когда documents PR влил другой run (один poll, `LAND=green`, exit 0, а не poll за poll-ом до `LAND_WATCH_S`).
  - evidence: test-run pass · `bash harness/bin/tests/land-docs-hold.test.sh` exit 0 (passed 36; before the fix failed 1, watch gone: exit 3, LAND=unverified after polls until LAND_WATCH_S) · mac - · 5c5ec6c05595d0417a3784509e96fdef6b3ae44e
  - evidence: test-run pass · `bash harness/bin/tests/land-docs-hold.test.sh` exit 0 (passed 38; rework r1: watch kept and watch red failed on the r0 head, exit 0 instead of 2) · mac - · 3a67ac22fb98275f8b05593de658eae906261ca0
  - evidence: review pass · PR #2984 · - - · 09d65b6dab41bd61cd05761ed21104a664ad9b6a
- [ ] Ни один существующий test не изменён; все shell test-ы `land` и vitest-файлы, которые читают `bin/land`,
  зелёные.
  - evidence: test-run pass · `bash harness/bin/tests/land.test.sh`, `land-check`, `land-docs-queue`, `land-epic-story`, `land-stage`, `land-story` exit 0; `node scripts/vitest-electron.mjs test/unit/gate-state.test.ts test/unit/dev-speed.test.ts test/contract/ci-workflow.test.ts test/contract/harness-evals-run.test.ts` exit 0; only an added case in land-docs-hold.test.sh · mac - · 5c5ec6c05595d0417a3784509e96fdef6b3ae44e
  - evidence: test-run pass · `bash harness/bin/tests/land.test.sh`, `land-check`, `land-docs-queue`, `land-epic-story`, `land-stage`, `land-story` exit 0; `node scripts/vitest-electron.mjs test/contract/ci-workflow.test.ts` exit 0; only added cases in land-docs-hold.test.sh · mac - · 3a67ac22fb98275f8b05593de658eae906261ca0
  - evidence: review pass · PR #2984 · - - · 09d65b6dab41bd61cd05761ed21104a664ad9b6a
- [ ] `pnpm lint`, `pnpm typecheck` — exit 0.
  - evidence: test-run pass · `pnpm lint` exit 0, `pnpm typecheck` exit 0 · mac - · 5c5ec6c05595d0417a3784509e96fdef6b3ae44e
  - evidence: test-run pass · `pnpm lint` exit 0, `pnpm typecheck` exit 0 · mac - · 3a67ac22fb98275f8b05593de658eae906261ca0
  - evidence: review pass · PR #2984 · - - · 09d65b6dab41bd61cd05761ed21104a664ad9b6a
- [ ] Windows job `harness-scripts` в CI зелёный (правка скрипта Harness — платформенный PR).
  - evidence: review pass · PR #2984 · - - · 09d65b6dab41bd61cd05761ed21104a664ad9b6a
- [ ] `ci-ok` зелёный на head PR.
  - evidence: ci-check pass · https://github.com/IDSAD-XL/worfy/actions/runs/49078599734/job/150972085862 · ci - · 09d65b6dab41bd61cd05761ed21104a664ad9b6a

## Тесты

- `harness/bin/tests/land-docs-hold.test.sh`, случай «watch gone»: gate state мира — `$GHD`, поэтому файлы
  `$GHD/on-sleep/` stub-а `sleep` на первом poll-е подменяют очередь (пустая) и PR 900 (`MERGED`) — так выглядит
  работа другого run-а. head #900 «сдвигается» после первого просмотра (`moved-900`), поэтому flush ждёт CI без
  повторов `mergeable`, и первый `sleep` — это poll. `LAND_POLL_S=1`, `LAND_WATCH_S=8`: без правки run кончается по
  пределу. Проверки: exit 0, `LAND=green`, ровно один poll (`sleep.log`, строка `waiting 1 s for CI` в логе), #900 не
  вливается этим run-ом, в выводе нет `waits`.
- Случай «watch kept» (r1): b.json держит documents PR #900 от прошлого run-а с `--docs now`, он ждёт CI (run в работе
  до poll-а, `runs-done-on-sleep`); в очереди #1 (90 мин, находка privacy check в extra file) и #3. Проход 1: flush
  держит #1 (red) и вливает #901 для #3; проход 2: #900 вливается, flush-а нет. Проверки: exit 2, `LAND=red`, строки
  held, `#901 merged`, `docs queue: flushed #3; pending 1 (1 held)`.
- Случай «watch red» (r1): так же #900, flush #1 падает на documents check (red, ничего не pushed), во время poll-а
  другой run опустошает очередь. Проверки: exit 2, `LAND=red`, строка `documents land-docs/… waits: … exited 1`.
- Остальные: `land.test.sh`, `land-check.test.sh`, `land-docs-queue.test.sh`, `land-epic-story.test.sh`,
  `land-stage.test.sh`, `land-story.test.sh`; vitest `test/unit/gate-state.test.ts`, `test/unit/dev-speed.test.ts`,
  `test/contract/ci-workflow.test.ts`, `test/contract/harness-evals-run.test.ts`.

## Где в коде

- `harness/bin/land` — `main`, главный цикл `--watch`, `flushed`, `flushCi`; `flushDocs` (`prWait`, r1)
- `harness/bin/tests/land-docs-hold.test.sh`

## Итог

- Правка в `harness/bin/land` (после review r1). `flushDocs` возвращает ещё `prWait`: строку и результат ожидания
  самого documents PR, когда он ждёт. В главном цикле проход, который не делал flush (`flushedNow` ложно), сохраняет
  `flushed` прошлого flush-а, но выбрасывает из него `prWait` вида `ci`. Проход с flush-ем, как и раньше, заменяет
  `flushed` целиком. Так ожидание CI documents PR, который влил другой run, больше не держит run poll за poll-ом до
  `LAND_WATCH_S` и не делает verdict `unverified`. Held-записи, red и merge-и раннего прохода остаются в verdict и в
  выводе.
- Test «watch gone» в `harness/bin/tests/land-docs-hold.test.sh`: gate state мира — `$GHD`, и stub `sleep` на первом
  poll-е подменяет очередь (пустая) и PR 900 (`MERGED`). До правки: exit 3, `LAND=unverified`, poll за poll-ом до
  `LAND_WATCH_S=8`; после: один poll, `LAND=green`, exit 0.
- Rework r1. Review нашло: сброс `flushed` в начале каждого прохода (решение r0) превращал red run в green. Пример:
  state-файл держит documents PR от `--docs now`, который ждёт CI, а flush держит запись очереди с red. На втором
  проходе flush-а нет, и `held`-строка с red пропадала: `LAND=green`, exit 0 вместо `LAND=red`, exit 2. Заодно
  пропадали строки `#N merged` и `docs queue: flushed …` раннего flush-а. Теперь эти результаты сохраняются, и verdict
  red, как до тикета. Новые случаи «watch kept» (held red + merge #901 первого прохода) и «watch red» (red documents
  check, очередь опустошил другой run) красные на голове r0 (exit 0 вместо 2) и зелёные после: `passed 38, failed 0`.
- Mutant-ы r1: сброс в начале каждого прохода (голова r0) — красные «watch kept» и «watch red»; без выбрасывания
  `prWait` — красный «watch gone» (exit 3); выбрасывать `prWait` любого вида, а не только `ci` — красный «watch red»;
  выбрасывать и на проходе с flush-ем — красные «watch held» и «watch gone».
- Чего правка не трогает. Ожидание вида `ci` у held-записи или у `docs queue waits: …` (ошибка самого flush-а)
  сохраняется, как и до тикета. Если такое бывает, run по-прежнему ждёт до `LAND_WATCH_S`; test-а на это нет.
  Ожидание вида red у documents PR, который влил другой run, тоже сохраняется: verdict red, а не green.
- Цикл `land --docs-flush --watch` (`flushOne`) не тронут: он присваивает `res` на каждом проходе, и та же ошибка там
  невозможна.
- Gate fast не запускался (бриф: на этом Mac он зависает); проверено test-файлами `land` и vitest-файлами, которые
  читают `bin/land`, плюс `pnpm lint` и `pnpm typecheck`.
