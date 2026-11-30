# 08: Блок «Where the Limits went» в Run history

Type: task
Status: done 2026-11-30T15:00Z
PR: #2439
Branch: worfy-limits-ledger/08
Blocked by: 07
Source: [spec.md](../spec.md), «Ticket-ы», 08; «Решение», «Где это видно», 1; «Экран»; «Решения по реализации» («Run
history и Work track»); «Решения по test-ам», Seam 3; «Риски» («Оценку примут за факт»); «Волны», Wave 4

Кто: агент. Глубина ревью — `medium`.

## Что происходит

- Run history показывает сводку времени «Where the time went» (`src/renderer/flight-recorder/SummaryStrip.tsx:32`,
  место в `RunHistoryView.tsx:231`) и прогноз с фактом доли Run-а «Forecast 18–31% · actual 24%»
  (`docs/features/run-planning.md:185-188`). Чем занята доля Run-а, экран не говорит.
- worfy-harness-guarantees Ticket 10 добавляет в тот же `RunHistoryView.tsx` блок Guard; этот Epic идёт после него.

## Что строить

- `src/renderer/flight-recorder/LimitsBlock.tsx` под `SummaryStrip`: заголовок «Where the Limits went», вкладки Tickets,
  Roles, Rounds, Models, Cache losses.
- Итог: «≈22% of the week by tokens · actual 24% (journal)»; строка «Not counted (journal − estimate)» с tooltip-ом:
  other Machines, claude.ai, Live summary, Terminal AI.
- Без оценки — token-ы и «not enough data yet» с причиной (например, «the week is at 2%»).
- Вкладка Roles: подсказка про Eco mode — только текст со ссылкой на Modes (решение владельца 2026-11-28, Q6 (а)).
- Вкладка Rounds: строка Ticket-а с доработкой ведёт к его попыткам `#2`, `#3` на timeline.
- Доллары — только в tooltip-е строки, «API-equivalent» (решение владельца 2026-11-28, Q2 (а)). Тексты UI — английские (ADR-0074).

## Где в коде

- `src/renderer/flight-recorder/LimitsBlock.tsx` (новый, имя — предложение)
- `src/renderer/flight-recorder/RunHistoryView.tsx` — место под `SummaryStrip`
- `src/renderer/flight-recorder/store.ts` — запрос канала учёта для Run-а
- `src/renderer/flight-recorder/flight-recorder.css`
- `test/unit/flight-recorder-view.test.tsx`, `test/e2e/flight-recorder.spec.ts`

## Test-ы

- Unit test вида: блок с вкладками и итогом с фактом журнала; «Not counted»; без оценки — token-ы и «not enough data
  yet»; подсказка Eco mode во вкладке Roles.
- e2e: fixture-транскрипты, `limits.json` и журнал Run-а — блок виден под сводкой, итог и вкладки на месте.
- Сначала падающий test: красный до блока, это пишется в «Итог».
- Без моделей и без сети.

## Готово, когда

- [ ] Run history показывает «Where the Limits went» с вкладками Tickets, Roles, Rounds, Models, Cache losses.
  - evidence: test-run pass · `pnpm test test/unit/flight-recorder-view.test.tsx` exit 0 · mac - · 9fc9880d1314de768aa6118fb3beea92a3a69d4a
  - evidence: test-run pass · `pnpm test test/unit/flight-recorder-view.test.tsx` exit 0 · mac - · db413bbcd
  - evidence: review pass · PR #2439 · - - · 9ed53c8f6c13575f47fc0cb3e057e64ae8d930c2
- [ ] Итог с фактом журнала и «Not counted»; без оценки — token-ы и «not enough data yet».
  - evidence: test-run pass · `pnpm test test/unit/flight-recorder-view.test.tsx` exit 0 · mac - · 9fc9880d1314de768aa6118fb3beea92a3a69d4a
  - evidence: test-run pass · `pnpm test test/unit/flight-recorder-view.test.tsx` exit 0 · mac - · db413bbcd
  - evidence: review pass · PR #2439 · - - · 9ed53c8f6c13575f47fc0cb3e057e64ae8d930c2
- [ ] `pnpm lint`, `pnpm typecheck`, `pnpm test` — exit 0; `ci-ok` зелёный на head PR.
  - evidence: gate pass · `gate fast` exit 0 · mac - · 9fc9880d1314de768aa6118fb3beea92a3a69d4a
  - evidence: gate pass · `gate fast` exit 0 · mac - · db413bbcd
  - evidence: ci-check pass · https://github.com/IDSAD-XL/worfy/actions/runs/46443403863/job/141937980146 · ci - · 9ed53c8f6c13575f47fc0cb3e057e64ae8d930c2

## Итог

- **Блок.** `src/renderer/flight-recorder/LimitsBlock.tsx` стоит сразу под сводкой «Where the time went»
  (`RunHistoryView.tsx`). Заголовок «Where the Limits went» называет долю окна, от которой посчитан `k`: «estimate from
  tokens at this window’s rate (week at 58%)». Итог: «≈22% of the week by tokens · actual 24% (journal)»; строка «Not
  counted (journal − estimate) ≈2%» с tooltip-ом «other Machines, claude.ai, Live summary, Terminal AI», со знаком,
  если оценка выше факта. Правила оценки и «Not counted» — service-а Ticket-а 07, блок их не меняет: Run Claude имеет
  оценку и пока идёт; у Run-а Codex нет доли и никогда нет «Not counted»; «Not counted» — только когда `notCounted` есть.
- **Без оценки** — token-ы и «not enough data yet» с причиной: «the week is at 2%» для `below-minimum`, иначе текст
  `why` калибровки; строки без доли.
- **Вкладки** Tickets, Roles, Rounds, Models, Cache losses (kit `Tabs`). Строка: доля (`k × вес`, через `shareOf`),
  token-ы, доля чтения из cache; доллары — только в tooltip-е строки, «$25.00 API-equivalent» (Q2 (а)). Roles —
  подсказка про Eco mode со ссылкой «Modes» (`openOrchestratorModes`, Q6 (а)). Rounds — под строками раундов Ticket-ы с
  доработкой и их попытки `#2`, `#3` из timeline; щелчок выделяет попытку (`revealSpan`). Cache losses — причины с
  потерями: число, переписанные token-ы, доля недели; доллары в tooltip-е.
- **Store.** `store.ts` читает `ledger.read` для Run-а, когда пришёл его timeline, и ещё раз, когда Run остановился на
  экране (тогда появляется `actual`); на каждый `runs.changed` живого Run-а учёт не пересчитывается. Ответ для
  другого Run-а или после ухода с экрана отбрасывается.
- **Test-ы.** Сначала падающий test: 12 новых случаев `test/unit/flight-recorder-view.test.tsx` были красными до
  блока (12 failed, 47 passed), после — 59 passed. e2e (`test/e2e/flight-recorder.spec.ts`): Run `demo-ledger` с
  транскриптом Session Wave-а, Session вне Run-а и `limits.json` (30 %) — блок под сводкой, итог «≈15% … actual 24%
  (journal)», «Not counted ≈9%», вкладки, подсказка Eco mode. e2e локально не запускался (правило владельца): вердикт —
  job-ы e2e в CI.
- **Документация.** `docs/features/flight-recorder.md`: раздел «Where the Limits went», модули и поток данных.
- **Не сделано.** В Tickets нет разбивки «first ≈3.0 · rework ≈2.1» из экрана spec-а: в ответе `ledger.read` нет
  среза Ticket × раунд, а правила канала этот Ticket не меняет.
- **Раунд 2 (REJECTED раунда 1).** Run Codex больше не несёт «$0.00 API-equivalent» ни в строке, ни в потере cache, ни в
  Ticket-е с доработкой; у него нет основы оценки «week at N%» и «not enough data yet» (`claudeRun`: оценка есть —
  Claude; калибровка без оценки — Codex; без калибровки — по строкам Vendor-а `codex`). Факт в итоге — как в шапке
  Run-а: «actual: unknown» при `counted` 0 и tooltip «Actual counts N of M Waves» (`actualNote` в `store.ts`, общий с
  шапкой). Доли округляются от целых миллионных (`sharePercent`). `openRun` не ждёт чтения учёта. Новые test-ы: Codex
  (tooltip-ы всех вкладок, заголовок), факт, округление, устаревший ответ того же Run-а, вызов `openOrchestratorModes`
  с Project-ом; каждый красный на своём мутанте. 64 test-а файла — exit 0.
