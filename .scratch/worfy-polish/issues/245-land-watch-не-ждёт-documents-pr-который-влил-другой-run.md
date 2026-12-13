# 245 — `land --watch` не ждёт documents PR, который влил другой run

Type: task
Status: claimed 2026-12-13T06:17Z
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

1. В начале каждого прохода главного цикла `flushed` снова пустой: ждать и считать verdict можно только по flush-у
   этого прохода. Последний проход всегда доходит до шага документов (нет code PR, ждущего CI, или это последний
   проход), поэтому итоговые строки и verdict — по свежему состоянию очереди.
2. Test в `harness/bin/tests/land-docs-hold.test.sh`: flush открывает #900, он ждёт CI; во время poll-а другой run
   вливает #900 и опустошает очередь; следующий проход заканчивает run.

## Готово, когда

- [ ] Новый test красный до правки и зелёный после: run `land --watch` заканчивается, как только ничего не ждёт, даже
  когда documents PR влил другой run (один poll, `LAND=green`, exit 0, а не poll за poll-ом до `LAND_WATCH_S`).
  - evidence: test-run pass · `bash harness/bin/tests/land-docs-hold.test.sh` exit 0 (passed 36; before the fix failed 1, watch gone: exit 3, LAND=unverified after polls until LAND_WATCH_S) · mac - · 5c5ec6c05595d0417a3784509e96fdef6b3ae44e
- [ ] Ни один существующий test не изменён; все shell test-ы `land` и vitest-файлы, которые читают `bin/land`,
  зелёные.
  - evidence: test-run pass · `bash harness/bin/tests/land.test.sh`, `land-check`, `land-docs-queue`, `land-epic-story`, `land-stage`, `land-story` exit 0; `node scripts/vitest-electron.mjs test/unit/gate-state.test.ts test/unit/dev-speed.test.ts test/contract/ci-workflow.test.ts test/contract/harness-evals-run.test.ts` exit 0; only an added case in land-docs-hold.test.sh · mac - · 5c5ec6c05595d0417a3784509e96fdef6b3ae44e
- [ ] `pnpm lint`, `pnpm typecheck` — exit 0.
  - evidence: test-run pass · `pnpm lint` exit 0, `pnpm typecheck` exit 0 · mac - · 5c5ec6c05595d0417a3784509e96fdef6b3ae44e
- [ ] Windows job `harness-scripts` в CI зелёный (правка скрипта Harness — платформенный PR).
- [ ] `ci-ok` зелёный на head PR.

## Тесты

- `harness/bin/tests/land-docs-hold.test.sh`, случай «watch gone»: gate state мира — `$GHD`, поэтому файлы
  `$GHD/on-sleep/` stub-а `sleep` на первом poll-е подменяют очередь (пустая) и PR 900 (`MERGED`) — так выглядит
  работа другого run-а. head #900 «сдвигается» после первого просмотра (`moved-900`), поэтому flush ждёт CI без
  повторов `mergeable`, и первый `sleep` — это poll. `LAND_POLL_S=1`, `LAND_WATCH_S=8`: без правки run кончается по
  пределу. Проверки: exit 0, `LAND=green`, ровно один poll (`sleep.log`, строка `waiting 1 s for CI` в логе), #900 не
  вливается этим run-ом, в выводе нет `waits`.
- Остальные: `land.test.sh`, `land-check.test.sh`, `land-docs-queue.test.sh`, `land-epic-story.test.sh`,
  `land-stage.test.sh`, `land-story.test.sh`; vitest `test/unit/gate-state.test.ts`, `test/unit/dev-speed.test.ts`,
  `test/contract/ci-workflow.test.ts`, `test/contract/harness-evals-run.test.ts`.

## Где в коде

- `harness/bin/land` — `main`, главный цикл `--watch`, `flushed`, `flushCi`
- `harness/bin/tests/land-docs-hold.test.sh`

## Итог

- Правка — одна строка в `harness/bin/land`: в начале каждого прохода главного цикла `flushed = { lines: [], results:
  [] }`. Ожидание следующего poll-а (`flushCi`) и verdict после цикла теперь считаются только по flush-у этого прохода.
  Второй путь из брифа — `flushCi` только по этому проходу, а `flushed` прежний — не выбран: verdict после цикла тоже
  читает `flushed.results`, и run кончался бы с `LAND=unverified`, exit 3, хотя ничего не ждёт (mutant M2 красный).
- Test — случай «watch gone» в `harness/bin/tests/land-docs-hold.test.sh`: gate state мира — `$GHD`, и stub `sleep` на
  первом poll-е подменяет очередь (пустая) и PR 900 (`MERGED`). До правки: exit 3, `LAND=unverified`, poll за poll-ом до
  `LAND_WATCH_S=8` (`passed 35, failed 1`); после: один poll, `LAND=green`, exit 0 (`passed 36, failed 0`).
- Mutant-ы: без сброса — красный; `flushCi` только по этому проходу — красный; сброс только строк, `results` прежние —
  красный.
- Цикл `land --docs-flush --watch` (`flushOne`) не тронут: он присваивает `res` на каждом проходе, и та же ошибка там
  невозможна.
- Цена решения: если flush влил documents PR на раннем проходе, а run ждал дальше из-за documents PR в самом
  state-файле (от `--docs now`), строки этого flush-а в итог не попадут; verdict не меняется. Test-ом не покрыто.
- Gate fast не запускался (бриф: на этом Mac он зависает); проверено test-файлами `land` и vitest-файлами, которые
  читают `bin/land`, плюс `pnpm lint` и `pnpm typecheck`.
