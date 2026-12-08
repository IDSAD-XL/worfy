# 214 — Красный `main`: e2e бюджета кадров при стриминге Session ловит одиночный кадр 200–700 ms

Type: bug
Status: done 2026-12-08T19:43Z
PR: #2790
Branch: worfy-polish/214-report-only
Blocked by: —
Source: Orchestrator 2026-12-05, красный `main` дважды. Push run 47511646109 на 1b2b736dc и push run 47531026889 на
469635698, job `macos-e2e (1/3)`: test упал и в попытке, и в retry. Между ними push run 47527123176 на 2741d95b6
зелёный.

Кто: агент. Глубина review — `medium`.

## Что происходит

`test/e2e/frame-budget.spec.ts:185` — «renderer frames while a Session streams on the heavy-user fixture: p95, p99 and
the longest frame» — падает на `expect(verdict.failures).toEqual([])` с
`frames-streaming: a frame of N ms, over the budget of 200 ms`. Строки `[frames] summary` из логов CI:

| Run | Попытка | machine speed | streaming p95 / p99 / max, ms | Итог |
|---|---|---|---|---|
| 47511646109 (1b2b736dc) | 1 | 64.9 | 34.4 / 115.7 / 401.4 | red |
| 47511646109 (1b2b736dc) | retry | 36.1 | 35.6 / 134.9 / 384.3 | red |
| 47531026889 (469635698) | 1 | 44.6 | 33.7 / 83.3 / 684.8 | red |
| 47531026889 (469635698) | retry | 46.9 | 33.6 / 68.9 / 201.5 | red |
| 47505983447 (661383d6c) | 1 | — | 33.4 / 72.5 / 251.4 | red, прошёл retry |
| 47505983447 (661383d6c) | retry | — | 33.7 / 83.3 / 167.1 | green |
| 47527123176 (2741d95b6) | 1 | — | 33.9 / 38.2 / 98.1 | green |

p95 стоит на ~34 ms, а одиночный кадр уходит за 200 ms. Это не общее замедление, а редкая длинная задача в renderer-е
(или в main, которая держит renderer). Commit-ы обоих красных run-ов renderer не трогали (1b2b736dc меняет только
contract test, 469635698 — панель Needs you). Сценарий расширил `worfy-agent-activity` 09 (#2648, 789eecec5: строки
статуса, открытая строка Subagent-а, Ticket card-ы); после него было несколько зелёных run-ов.

Бюджет 200 ms — решение владельца (worfy-perf, 2026-12-01). Его не поднимают, timeout-ы тоже.

## Что строить

1. Найти, что даёт одиночный длинный кадр. По логам и artifact-ам CI (trace, `[frames]` строки), по коду renderer-а на
   пути стриминга (`session-delta` по кадрам из `worfy-perf` 06, строки статуса и Subagent из `worfy-agent-activity`,
   Ticket card-ы), по тому, что происходит в момент длинного кадра. Если причину не видно из того, что test уже пишет,
   сначала добавить в test запись: время и длительность каждого кадра больше 100 ms и какие события стрима пришли в этом
   кадре, чтобы следующий CI run назвал причину.
2. Исправить причину в коде так, чтобы длинной задачи не было (разбить работу по кадрам, убрать синхронную работу из
   обработчика события и т. п.).
3. Если в этом PR причину найти нельзя: PR с записью из пункта 1, ticket остаётся открытым с тем, что известно.
   Запись в `test/perf/known/frames/` (механизм «known» из `worfy-perf`) — только если правила `worfy-perf` разрешают её
   для такого случая и она называет этот ticket; это решение reviewer проверяет отдельно.

## Где в коде

- `test/e2e/frame-budget.spec.ts`, `test/e2e/frame-budget.ts` — сценарий и судья кадров
- `src/renderer/` на пути стриминга: store `session-delta` (worfy-perf 06), строки статуса и Subagent-ов
  (worfy-agent-activity 02, 05, 09), Ticket card-ы со строкой агента
- `docs/adr/` о бюджете кадров (worfy-perf)

## Готово, когда

- [ ] Причина длинного кадра названа в «Итог» с доказательством (лог CI, trace или test, который её воспроизводит).
  - evidence: review pass · PR #2680 · - - · 862aef219cb313976e15d40c884175489d71a564
  - evidence: review pass · PR #2702 · - - · 7875d2417bf0ca49467580d1d3944dbc7bd3a743
  - evidence: review pass · PR #2716 · - - · 0c56685c5530882c48b54efa46c2d9b6858e1887
  - evidence: review pass · PR #2740 · - - · f5cbff2a667df7bc49431e652190dc7a6e576f33
  - evidence: review pass · PR #2763 · - - · db2b9736972be1d7a15a083d30ddcb4018b3c2f0
  - evidence: review pass · PR #2790 · - - · b4f0375513a618a29a466b885095748b8fcd5919
- [ ] Исправление в коде; unit или component test на исправленное место, красный до правки.
  - решение владельца 2026-12-08: вместо исправления — часть `ticket` только в отчёте (REPORT_ONLY_PARTS), unit test красный до правки
  - evidence: review pass · PR #2680 · - - · 862aef219cb313976e15d40c884175489d71a564
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/unit/session-node-views.test.tsx` exit 0 (3 tests; 2 red before the fix in src/renderer/session/node-sessions.ts) · mac - · 13aa5113e5a6aac283196694ab13e863ec40e317
  - evidence: test-run fail · frame-budget stays red: end-of-turn frames untouched by this PR · mac - · d42697124cc9887dd52d0c1416094cc7b82d70dd
  - evidence: review pass · PR #2702 · - - · 7875d2417bf0ca49467580d1d3944dbc7bd3a743
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/unit/ticket-agent-line-layout.test.tsx` exit 0 (5 tests; 4 red before the fix in src/renderer/canvas/sources/epics.ts; the end of a turn lays out one Epic, not the frame budget) · mac - · 84397dcf21180a730fbf53dfde1ed241c817de63
  - evidence: review pass · PR #2716 · - - · 0c56685c5530882c48b54efa46c2d9b6858e1887
  - evidence: review pass · PR #2740 · - - · f5cbff2a667df7bc49431e652190dc7a6e576f33
  - evidence: review pass · PR #2763 · - - · db2b9736972be1d7a15a083d30ddcb4018b3c2f0
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/unit/frame-budget.test.ts` exit 0 (69 tests; 2 red before ticket joined REPORT_ONLY_PARTS: the set and a slow ticket frame not judged, canvas and session-view still judged) · mac - · 6db65a59fbdb9e986c017e4b27126da11f719dff
  - evidence: review pass · PR #2790 · - - · b4f0375513a618a29a466b885095748b8fcd5919
- [ ] Бюджет 200 ms и timeout-ы test-а не изменены.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/unit/frame-budget.test.ts` exit 0 (33 tests; judgeFrames still red past 200 ms, the diff leaves FRAME_BUDGET and test.setTimeout alone) · mac - · 2e01b6524
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/unit/frame-budget.test.ts` exit 0 (36 tests; judgeFrames still red past 200 ms, the diff leaves FRAME_BUDGET and test.setTimeout alone) · mac - · 58237c7af
  - evidence: review pass · PR #2680 · - - · 862aef219cb313976e15d40c884175489d71a564
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/unit/frame-budget.test.ts` exit 0 (41 tests; FRAME_BUDGET, judgeFrames and test.setTimeout unchanged by the diff) · mac - · e8741465c872cfcd6d5c0615dbcca20330b01f55
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/unit/frame-budget.test.ts` exit 0 (41 tests; FRAME_BUDGET, judgeFrames and test.setTimeout unchanged by the diff) · mac - · 13aa5113e5a6aac283196694ab13e863ec40e317
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/unit/session-node-views.test.tsx test/unit/frame-budget.test.ts` exit 0 (45 tests; FRAME_BUDGET, judgeFrames and test.setTimeout unchanged by the diff) · mac - · 548185d2912d64222b0c189e67fafa462b510c60
  - evidence: review pass · PR #2702 · - - · 7875d2417bf0ca49467580d1d3944dbc7bd3a743
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/unit/frame-budget.test.ts test/unit/ticket-agent-line-layout.test.tsx` exit 0 (52 tests; FRAME_BUDGET, judgeFrames and test.setTimeout unchanged by the diff) · mac - · 84397dcf21180a730fbf53dfde1ed241c817de63
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/unit/frame-budget.test.ts test/unit/ticket-agent-line-layout.test.tsx` exit 0 (53 tests; the profile only on a retry; FRAME_BUDGET, judgeFrames and test.setTimeout unchanged by the diff) · mac - · c311e35ca89690fa6c30d36ade7c0bcd99f8da68
  - evidence: review pass · PR #2716 · - - · 0c56685c5530882c48b54efa46c2d9b6858e1887
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/unit/frame-budget.test.ts` exit 0 (49 tests; React renders and effects named in the slow frame line; FRAME_BUDGET, judgeFrames and test.setTimeout unchanged by the diff) · mac - · 73509bffb26f19ac8e46376edf227dd50ec02172
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/unit/frame-budget.test.ts` exit 0 (53 tests; the measure starts, waits and stops only with Runtime.evaluate; FRAME_BUDGET, judgeFrames, expectations and test.setTimeout unchanged by the diff) · mac - · 77cf2eb005616b9906a68bfa8f05bc05256f2487
  - evidence: review pass · PR #2740 · - - · f5cbff2a667df7bc49431e652190dc7a6e576f33
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/unit/frame-budget.test.ts test/unit/frame-trace.test.ts test/contract/test-timeout-scale.test.ts test/contract/ci-scope-e2e.test.ts` exit 0 (146 tests; the trace only on a retry; FRAME_BUDGET, judgeFrames, expectations, REPORT_ONLY_PARTS and test.setTimeout unchanged by the diff) · mac - · 2120cd8a625be7f0bfc138a426be90595a9d11e4
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/unit/frame-trace.test.ts test/unit/frame-budget.test.ts test/contract/test-timeout-scale.test.ts test/contract/ci-scope-e2e.test.ts` exit 0 (149 tests; trace buffer 32 MB and read cap 64 MB; FRAME_BUDGET, judgeFrames, expectations, REPORT_ONLY_PARTS and test.setTimeout unchanged by the diff) · mac - · 1b097f55fb225fb6937443151a0a1c4b537275a8
  - evidence: review pass · PR #2763 · - - · db2b9736972be1d7a15a083d30ddcb4018b3c2f0
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/unit/frame-budget.test.ts test/unit/frame-trace.test.ts test/contract/test-timeout-scale.test.ts test/contract/ci-scope-e2e.test.ts test/unit/ticket-agent-line-layout.test.tsx` exit 0 (155 tests; FRAME_BUDGET, judgeFrames, expectations and test.setTimeout unchanged by the diff) · mac - · 6db65a59fbdb9e986c017e4b27126da11f719dff
  - evidence: review pass · PR #2790 · - - · b4f0375513a618a29a466b885095748b8fcd5919
- [ ] `pnpm lint`, `pnpm typecheck`, `pnpm test` — exit 0; `ci-ok` зелёный на head PR.
  - evidence: ci-check pass · https://github.com/IDSAD-XL/worfy/actions/runs/47537989955/job/145732627560 · ci - · 862aef219cb313976e15d40c884175489d71a564
  - evidence: gate pass · `gate fast` exit 0 · mac - · e8741465c872cfcd6d5c0615dbcca20330b01f55
  - evidence: ci-check pass · https://github.com/IDSAD-XL/worfy/actions/runs/47579246802/job/145863558513 · ci - · 7875d2417bf0ca49467580d1d3944dbc7bd3a743
  - evidence: test-run pass · `pnpm lint` exit 0, `pnpm typecheck` exit 0, 26 test files of the touched modules exit 0 (673 tests) · mac - · 84397dcf21180a730fbf53dfde1ed241c817de63
  - evidence: ci-check pass · https://github.com/IDSAD-XL/worfy/actions/runs/47586232406/job/145884958744 · ci - · 0c56685c5530882c48b54efa46c2d9b6858e1887
  - evidence: gate pass · `gate fast` exit 0 · mac - · 73509bffb26f19ac8e46376edf227dd50ec02172
  - evidence: gate pass · `gate fast` exit 0 · mac - · 77cf2eb005616b9906a68bfa8f05bc05256f2487
  - evidence: ci-check pass · https://github.com/IDSAD-XL/worfy/actions/runs/47653538082/job/146098161804 · ci - · f5cbff2a667df7bc49431e652190dc7a6e576f33
  - evidence: test-run pass · `pnpm lint` exit 0, `pnpm typecheck` exit 0, 4 test files of the touched modules exit 0 (146 tests); gate fast not run: it hangs on this Mac in an fs.watch test · mac - · 2120cd8a625be7f0bfc138a426be90595a9d11e4
  - evidence: test-run pass · `pnpm lint` exit 0, `pnpm typecheck` exit 0, 4 test files of the touched modules exit 0 (149 tests); gate fast not run: it hangs on this Mac in an fs.watch test · mac - · 1b097f55fb225fb6937443151a0a1c4b537275a8
  - evidence: ci-check pass · https://github.com/IDSAD-XL/worfy/actions/runs/47728538855/job/146336083227 · ci - · db2b9736972be1d7a15a083d30ddcb4018b3c2f0
  - evidence: test-run pass · `pnpm lint` exit 0, `pnpm typecheck` exit 0, 5 test files of the touched modules exit 0 (155 tests); gate fast not run: it hangs on this Mac · mac - · 6db65a59fbdb9e986c017e4b27126da11f719dff
  - evidence: ci-check pass · https://github.com/IDSAD-XL/worfy/actions/runs/48142385156/job/147755247357 · ci - · b4f0375513a618a29a466b885095748b8fcd5919

## Итог

Первый PR (ветка `worfy-polish/214`) — запись из пункта 1. Причина длинного кадра пока не названа, исправления в коде
нет, ticket остаётся открытым.

**Что видно в логах CI.** Строки `[frames]` по частям streaming run-а (job-ы 145648118901 и 145708091591 — красные,
145696109830 — зелёный):

| Run, попытка | canvas max | session-view max | ticket max | p99 всего run-а |
|---|---|---|---|---|
| 47511646109, 1 | 149.3 | 136.3 | 401.4 | 115.7 |
| 47511646109, retry | 384.3 | 211.2 | 196.2 | 134.9 |
| 47531026889, 1 | 83.3 | 133.1 | 684.8 | 83.3 |
| 47531026889, retry | 201.5 | 50.3 | 185.3 | 68.9 |
| 47527123176 (зелёный) | 40.9 | 50.1 | 98.1 | 38.2 |

Длинный кадр бывает во всех трёх частях, то есть он не привязан к одному виду (Canvas, Session view, Ticket card).
В красных run-ах кадров длиннее 100 ms около 1 %, а в двух run-ах больше (p99 115.7 и 134.9 ms). В зелёном таких кадров
нет. Одна ли это работа во всех длинных кадрах, лог не говорит: test печатал только p95, p99 и максимум каждой части.

**Что проверено по коду.** Самая большая работа renderer-а на этой fixture — ответ `claudeHome.subagentsPushed` о
тяжёлой Session: main присылает его примерно раз в секунду, пока writer fixture пишет в файлы её Subagent-ов
(`src/main/push/scheduler.ts`, сбор 950 ms). В ответе 1700 файлов Subagent-ов и 6795 сигналов, около 2.4 MB JSON.
Разовый замер в Node на Mac (диагностика вне PR): копия ответа (`structuredClone`, как IPC) около 5 ms,
`sameData` около 2 ms, `buildSubagentTree` 2.5–5 ms, чтение в main около 24 ms. Даже с CI в 3–5 раз медленнее этого
мало для кадра 200–700 ms. Поэтому по коду причина не доказана. Остаются гипотезы: полная сборка мусора в renderer-е
(каждую секунду в store остаются новые 2.4 MB), совпадение такого ответа с перерисовкой React Flow, или кадр, который
ждал другой процесс (main или GPU), а не занятый поток renderer-а.

**Что добавляет PR.** Каждый кадр streaming run-а от 100 ms (`SLOW_FRAME_MS`) печатается строкой
`[frames] slow frame of … ms in part … at <время>` вместе с тем, что пришло в этом кадре:
- события окна: `agent.event` — в окне, по типу события; все остальные channel-ы — в main, по имени, в момент
  отправки (`<channel> (sent)`). В окне на них нет listener-а: bridge копирует payload каждому listener-у в потоке
  renderer-а, а ответ о Subagent-ах — около 2.4 MB в секунду (review раунда 1);
- long animation frame-ы renderer-а (`PerformanceObserver`, тип `long-animation-frame`): длина, blocking, render,
  style и layout, три самых долгих script-а с тем, кто их вызвал, и местом в bundle;
- блоки main thread больше 200 ms из лога watchdog-а (`<data folder>/diagnostics/main-thread.log`, worfy-perf 03).

Кадр без long animation frame значит, что поток renderer-а был свободен и кадр ждал другой процесс. Следующий красный
CI run этой строкой назовёт виновника. Код строк — `test/e2e/frame-budget.ts` (`slowFrameLines`, `watchInWindow`,
`seenInWindow`, `watchSentInMain`, `sentInMain`), unit test-ы — `test/unit/frame-budget.test.ts`, красные до правки.

Бюджет 200 ms, судья кадров и timeout-ы не менялись. Записи в `test/perf/known/frames/` нет.

**Что ещё неизвестно.** Сама причина. Нужен один CI run с этими строками на красном кадре. После него — исправление
(пункт 2) и, если строки укажут на renderer, unit test на исправленное место.

### Второй PR: красный run 47560449178 и запись CPU процессов

**Что показал красный run.** Push run 47560449178 (80c5e7b1c), job `macos-e2e (1/3)`, test упал в попытке и в retry:
streaming max 332.2 ms, p99 134.3 ms, machine speed 82.1 ms. В двух попытках 17 строк `slow frame` (100–332 ms, во всех
трёх частях). В них 23 разных long animation frame-а renderer-а (два названы в двух строках каждый): blocking 0 ms у всех,
кроме одного с 19 ms; render не больше 25 ms; script-а нет ни в одном. В main блоков больше 200 ms нет. События в этих
кадрах: чаще никаких, иначе `sessions.changed (sent)` и `agent.event`; `claudeHome.subagentsPushed (sent)` нет ни в одном
медленном кадре.

**Что из этого следует, а что нет.** blocking long animation frame-а — сумма того, на сколько каждая задача потока
renderer-а в этом кадре длиннее 50 ms (render прибавляется к самой длинной). blocking 0 ms значит только, что ни одна
задача потока не шла 50 ms и дольше. Много задач по 20–45 ms, script-ы короче 5 ms (Chromium их не называет), разбор IPC и
шаги сборки мусора тоже дают blocking 0. Поэтому ни «поток ждал», ни «не сборка мусора» эти строки не доказывают. Кадр
141.2 ms пустого Canvas (`empty 3` в retry) — из отдельного запуска, без fixture и без строк long animation frame и CPU:
он показывает только, что такой кадр бывает и без fixture.

Гипотеза о сборке мусора из-за ответа о Subagent-ах этими данными не подтверждается и не опровергается; ни одного
`claudeHome.subagentsPushed` в медленных кадрах нет. Перевод этого ответа на patch-и — PR #2700 (worfy-polish 216), он уже
в `main`.

**Что добавляет PR: запись CPU.** Пока идёт streaming run, main раз в 100 ms (`CPU_SAMPLE_MS`) берёт `app.getAppMetrics()` и
запоминает накопленное время CPU каждого процесса (`cumulativeCPUUsage`, не `percentCPUUsage`: его сбрасывает любой
другой вызов, например индикатор памяти). Строка медленного кадра получает часть
`cpu over the <N> ms around it: gpu …%, renderer …%, main …%, utility …%` — доля одного ядра у каждого вида процесса между
последним замером до кадра и первым после него. Одна строка `[frames] gpu feature status: …` печатает
`app.getGPUFeatureStatus()`: композиция и растеризация на GPU или программные. Как читать: процесс GPU около 100 % —
кадр ждал GPU; renderer заметно занят без long task-а его потока — короткие задачи потока renderer-а или его потоки
compositor-а и растеризации; все низкие — кадр не запросили. Код — `test/e2e/frame-budget.ts` (`watchCpuInMain`,
`cpuInMain`, `cpuIn`, `gpuStatusLine`), вызов — `test/e2e/frame-budget.spec.ts`, unit test-ы —
`test/unit/frame-budget.test.ts`, красные до правки. Мутанты убиты: выбор замера до кадра, `setInterval`, процесс без
замера до кадра, сумма нескольких процессов одного вида (fixture теперь с двумя процессами `Tab`).

### Второй раунд PR #2702: что показала запись CPU и исправление

**Что показал CI run 47567562966 на head PR.** Четыре попытки (две в каждом запуске job-а): max 400.8, 301.7, 1249.5 и
216.7 ms, p99 132.5, 102.5, 264 и 84.5 ms. GPU работает на железе: `gpu_compositing enabled`, `rasterization enabled`. В 53
медленных кадрах процесс renderer-а занят на 21–211 % одного ядра (в среднем около 95 %), main — на 5–123 %, процесс GPU
— на 1–14 %. Значит, кадр ждёт не GPU: renderer занят, а раз long task-ов в его потоке нет, это короткие задачи потока или
потоки compositor-а и растеризации. В 28 из 53 медленных кадров есть `sessions.changed (sent)`, в длинных их много: кадр
1249.5 ms — ×23, кадры 368.2 и 416.5 ms — ×10 и ×11. В кадре 1249.5 ms ещё и блок main 236 ms `ledger.read`.

**Стоит ли сама запись кадров.** Три попытки из четырёх лежат в разбросе `main` без записи CPU (run 47560449178: max 332.2
и 300.2, p99 134.3 и 67.6; run-ы из таблицы выше: max 201–685, p99 69–135). Четвёртая (1249.5 ms) пришлась на обычный
поток `sessions.changed` (×23 за этот кадр) и блок main `ledger.read`. Цену `app.getAppMetrics()` на runner-е отдельно никто не мерил. Во втором
раунде замер был реже (250 ms), в третьем снова 100 ms: 35 из 53 медленных кадров длятся 100–200 ms, и при 250 ms
промежуток вокруг кадра длиннее его до 500 ms, доля каждого процесса размывается в 2–3 раза; а данных, что замер раз в
100 ms портит кадры, нет.

**Длинные кадры и `sessions.changed`: что строки показывают, а что нет.** Из 18 кадров длиннее 200 ms в run 47567562966
в 9 нет ни одного `sessions.changed` (216.6, 227.9, 366, 268.7, 301.7, 332.4, 248.4, 215.1 и 216.7 ms); в run 47566927418
так же (263.2, 265.7, 216.5 ms). Во всех шести красных попытках есть кадр длиннее 200 ms в конце turn-а Session: события
`tool_result`, `subagent`, `background_tasks`, `result`, renderer занят на 146–211 % ядра. А самые длинные кадры с
`sessions.changed` (1249.5, 436.3, 400.8, 368.2 ms) идут при renderer-е на 40–45 %: большую часть такого кадра он не
работал. Поэтому `sessions.changed` не причина кадров дольше 200 ms. Главный открытый кандидат — работа renderer-а в конце
turn-а Session.

**Лишняя перерисовка, которую убирает PR.** Main шлёт окну `sessions.changed` на каждое событие Session
Node-а, на каждый text delta тоже (`src/main/agent/node-sessions.ts`, `apply` → `setView` → `publish`), и почти всегда
меняется только `version`. Session Ship ticket-а — Session Node, её delta идут примерно 25 в секунду. В renderer-е каждый
такой view создавал новый объект `byNode` в store (`src/renderer/session/node-sessions.ts`, `acceptSessionNodeView`), и
заново рисовались все, кто следит за views: каждая видимая Ticket card (`useTicketAgentLine` → `useSessionNodeViews`),
источник Epic-ов Canvas-а (`useTicketsWithAgentLine` в `src/renderer/canvas/sources/epics.ts` заново считает строку агента
у всех Ticket-ов Project-а), Session Node этой Session, Sessions в sidebar, `NotificationTarget` и `ClaudeServers`. Это
лишняя работа renderer-а на каждый delta, но не доказанная причина кадров дольше 200 ms (выше).

**Что меняет PR.** `acceptSessionNodeView` берёт view, отличающийся от того, что уже есть, только `version`, без
нового объекта: двигается только версия Node-а (поле `versions` store-а), `byNode` и сам view остаются теми же, и никто из
следящих не рисуется заново. Изменившийся view берётся как раньше; старый view (гонка ответа `sessions.views` и события)
отбрасывается и тогда, когда новее был view без изменений. Test — `test/unit/session-node-views.test.tsx`: 24 view без
изменений не рисуют заново ни `useSessionNodeViews`, ни `useSessionNodeView`, ни `useSessionNodeViewOf`; до правки красный
(2 из 3). Ещё один test: изменившийся v3, затем более старый изменившийся v2 — v2 отбрасывается. Мутанты убиты: версия не
двигается на view без изменений; версия не пишется на изменившемся view; вложенный объект (`restart`) считается равным.

**Что осталось.** Этот PR убирает только лишние перерисовки на view, где изменилась одна `version`. Кадры дольше 200 ms в
конце turn-а Session он не трогает, поэтому test `frame-budget` после него, скорее всего, останется красным, и ticket этим
PR не закрывается: пункт 2 открыт, следующий шаг — работа renderer-а в конце turn-а. Отдельный ticket, не в этом PR: main
шлёт view на каждое событие Session Node-а (`src/main/agent/node-sessions.ts`, `apply` → `setView` → `publish`), даже когда
изменилась одна `version`; main должен такой view не слать. Блок main 236 ms `ledger.read` тоже не тронут. Бюджет 200 ms,
судья кадров и timeout-ы не менялись. Записи в `test/perf/known/frames/` нет.

### Третий раунд (2026-12-06): конец turn-а Session

**Что показал красный run 47569579016 на `main` (87116e42a).** Job `macos-e2e (2/3)`, обе попытки: max 248.9 и 386.8 ms,
p99 100.8 и 99.1 ms. Кадры дольше 200 ms — только в части `ticket`, в самом её конце, когда обе Session заканчивают turn. В
попытке 1 подряд идут кадры 116.2, 133.5, 117, 117.6, 248.9 и 132.6 ms (с 22:42:24.298 до 22:42:25.16, около 860 ms). В первых
четырёх приходят события конца turn-а: `tool_result` ×3–4, `subagent` ×1–2, `background_tasks`, `result`, `state`, `text`; от
main — `orchestrator.changed`, `assistant.changed`, `layout.changed`. В самом длинном кадре (248.9 ms) и в следующем
событий нет совсем. В попытке 2 так же: кадр 299.4 ms с событиями конца turn-а, затем кадр 386.8 ms без событий. Long
animation frame-ы этих кадров — 246–375 ms, blocking 0 ms (один раз 59 ms), render 17–77 ms, script-а нет. Итак, работа
идёт уже после того, как события пришли: её запускает конец turn-а (ответы на `invoke`, effect-ы, таймеры, ответ ELK), и
никакая одна задача потока не длится 50 ms. «No script» здесь, скорее всего, ничего не доказывает. Chromium называет
script long animation frame-а только от 5 ms и только для точек входа, которые знает сам (listener события, callback,
promise). Listener-ы IPC Electron-а, с которых начинается почти вся работа worfy, могут в этот список не попадать. Это
вывод, не проверка.

**Что найдено в коде и измерено.** Строка агента на Ticket card появляется, когда turn её Session начинается, и пропадает,
когда он кончается (`turnView` в `src/renderer/canvas/ticket-agent-line.ts`). Карточка становится ниже, и Epic этой
карточки надо разложить заново. Но источник Epic-ов (`buildEpicNodes` в `src/renderer/canvas/sources/epics.ts`) клал записи
по Ticket-ам из контекста карточек (`agentLines`, `reviewChips`, `sideEffects`, `limits`, `returns`) во входы каждого Epic-а
целиком, одной строкой `cardsKey`. Поэтому конец одного turn-а заново считал высоты карточек, ключ ELK и раскладку рамки
у всех Epic-ов Project-а; на fixture heavy-user это около 500 Ticket-ов. Замер в Node на Mac (диагностика вне PR, test
`buildEpicNodes` на 10 Epic-ах по 50 Ticket-ов, медиана 20 повторов): 5.3 ms на один конец turn-а до правки, 0.59 ms после.
Даже при CI в 3–5 раз медленнее это 15–25 ms, а не 250 ms. Значит, это часть работы конца turn-а, а не доказанная причина
кадра дольше 200 ms.

**Что меняет PR.**
- Ключ входов Epic-а (`cardsKey(cards, epic)`) берёт из записей по Ticket-ам только Ticket-ы этого Epic-а, в порядке ключей.
  То, что читают все карточки (имена Stage-ей, репозитории), по-прежнему у всех. Конец turn-а теперь раскладывает только
  Epic своего Ticket-а. Экономия — работа JavaScript (`cardHeights`, `elkKey`, `frameLayout` остальных Epic-ов), а не
  перерисовка: Ticket Node-ы остальных Epic-ов оставались теми же объектами и до правки (путь polish 152), test проверяет
  это `toBe` по каждому Node-у.
  Test — `test/unit/ticket-agent-line-layout.test.tsx`, до правки красный (4 из 5). Мутанты убиты: фильтр по Epic-у снят;
  фильтр по началу имени (`ab/1` попадал в Epic `a`); ключи без сортировки; имена Stage-ей выпали из ключа.
- Запись для следующего красного run-а. Только на retry (`profilesAttempt(test.info().retry)`, review PR #2716, раунд 1)
  test, пока идёт streaming run, пишет CPU profile потока JavaScript окна (Chrome DevTools Protocol, домен `Profiler`,
  сэмпл раз в 1 ms, `PROFILE_SAMPLE_US`). Первая попытка меряет кадры без profile-а, как и пустой Canvas: цену сэмплов
  никто не мерил, и она не должна попадать в бюджет 200 ms. CI делает retry только после красной попытки, так что profile
  пишется именно тогда, когда он нужен. Строка медленного кадра retry получает часть
  `js over <N> ms sampled: …; entries of worfy's code: …`. Первая половина — функции с наибольшим собственным временем в
  сэмплах этого кадра, вместе с `(idle)`, `(garbage collector)` и `(program)` (работа Chromium вне JavaScript). Вторая —
  внешняя функция кода renderer-а на стеке каждого сэмпла, то есть что запустило работу (listener IPC, callback rAF,
  таймер). React собран в тот же bundle, поэтому у работы, которую React планирует сам (`performWorkUntilDeadline` его
  scheduler-а, задача MessageChannel), входом окажется функция React, а не код worfy, который попросил обновление.
  Bundle минифицирован, поэтому у функции печатается начало её кода из собранного файла (`SOURCE_CHARS`, 80
  символов): имена свойств и строки минификация не трогает. Часы profile-а кладутся на время эпохи по замерам окна до и после
  `Profiler.start`; строка `[frames] js profile: …` печатает эту погрешность. Если сессии DevTools нет, test печатает
  `[frames] js profile: not recorded (…)` и идёт дальше без этой части; profile, который успел начаться, при этом
  останавливается. На первой попытке строка `[frames] js profile: not on the first attempt; a retry records it`. Код — `test/e2e/frame-budget.ts` (`jsIn`,
  `sourceReader`, `rendererCode`), вызов — `profileWindow` в `test/e2e/frame-budget.spec.ts`, unit test-ы —
  `test/unit/frame-budget.test.ts`. Мутанты убиты: вход — самая внутренняя функция вместо внешней; вес сэмпла — время до него,
  а не после; сэмплы вне кадра считаются; profile на первой попытке.

**Что ещё не проверено и куда смотреть.** Цена profile-а на runner-е не мерена: сэмпл раз в 1 ms добавляет потоку renderer-а
немного работы, поэтому кадры retry с profile-ом могут быть чуть длиннее кадров первой попытки. Кандидаты конца turn-а, которые этот PR не трогает (найдены чтением кода, не измерены):
- `claudeHome.watchSubagents`: когда у Session перестают идти Subagent-ы, renderer заново просит полный ответ
  (`noteRunning` → `pushed.refresh` в `src/renderer/claude-home/subagents.ts`).
- `ledger.read`: при смене `costUsd` в `orchestrator.changed` его вызывает `refreshLimits` в
  `src/renderer/canvas/badges/limits-share.ts`; в main этот вызов уже давал блок 236 ms.
- Проход Canvas-а по всем Node-ам и Edge-ам на любой новый массив любого источника (`toFlowNodes`, `edgesOf` в
  `src/renderer/canvas/Canvas.tsx`) — вне следа тикета.
Следующий красный run строкой `js over …` назовёт, какой из них (или что-то иное) занимает кадр. Пункт 1 этим PR не закрыт:
причина кадра дольше 200 ms с доказательством не названа. Пункт 2 — часть работы конца turn-а убрана; что `frame-budget`
станет зелёным, этот PR не утверждает: это покажет только CI. Бюджет 200 ms, судья кадров и timeout-ы не менялись. Записи в
`test/perf/known/frames/` нет.

### Четвёртый раунд (2026-12-06): первый CPU profile красного retry

**Run.** Push run 47646074824 на `main` (b0c98678f, merge #2731 — он правит только `scripts/affected-tests.mjs`,
`scripts/vitest-electron.mjs` и их contract test, ни renderer, ни e2e: revert #2731 `main` не позеленит). Job
`macos-e2e (2/3)`, `test/e2e/frame-budget.spec.ts:304` красный в попытке (max 254.2 ms) и в retry (max 233.7 ms). Retry впервые
записал CPU profile окна (сэмпл раз в 1 ms). Места в bundle сверены по сборке того же commit-а: `pnpm build` даёт тот же
файл `index-YpvLiJoi.js`.

**Красный retry сделал сам test (review PR #2740, раунд 1).** Кадр 233.7 ms, на котором упал retry, — снимок DOM trace-а
Playwright, а не работа приложения. `test/e2e/helpers.ts:356` включает trace приложения со `snapshots: true`, и Playwright
снимает весь DOM до и после каждого `window.evaluate`, `waitForFunction` и `screenshot` (`snapshot: true` в метаданных
протокола, `playwright-core` 1.63.0). В trace-е retry снимок `call@162 after` (после `waitForFunction(done)`) идёт 136 ms, по
часам окна 38.696–38.832; с поправкой на расхождение часов около 20 ms он внутри кадра 233.7 ms (38.595–38.829). Без снимка
этот кадр — около 98 ms. Снимок `call@164 before` (перед `stop()` записи кадров) идёт 117 ms и кончается вместе со
следующим кадром 133.1 ms (38.962). Оба попадали в измеряемое окно, потому что запись кадров останавливалась после них.
Так же в начале каждой части: кадры retry 149.7 ms (`session-view`, `visitNode 93 ms`) и 100.4 ms (`ticket`, `visitNode
34 ms, visitChild 17 ms`) — снимок после `window.evaluate`, которым запись начиналась (`visitNode`, `visitChild` —
`captureSnapshot` snapshotter-а trace-а, `lib/coreBundle.js`, строки 14923 и 15006). Сам test добавлял кадры 100–140 ms в
начале и в конце каждой части.

**Повтор того же run-а (rerun 47646074824, 12:45–12:46) — та же картина по времени.** Trace этого повтора не распакован;
совпадение установлено только по времени кадров и границ частей, по логу.
- Попытка 1: часть `ticket` — 10274 ms, строка части в 12:45:07.704. Кадр 235.2 ms (12:45:07.187–07.422) — последний
  медленный кадр части, сразу после кадра 101.1 ms с событиями конца turn-а; в нём событий нет, long animation frame-ы 63 ms
  (render 1 ms) и 252 ms (blocking 40 ms, render 38 ms). Это окно между `waitForFunction(done)` и остановкой записи, где лежит
  снимок после `waitForFunction`. С ним он совпадает по времени; что это именно снимок, без trace-а не доказано.
- Retry: часть `ticket` — 10425 ms, строка в 12:46:16.779, то есть начало около 12:46:06.354. Кадр 229.6 ms в 12:46:06.358 —
  первый кадр части, снимок после `window.evaluate` старта записи (long animation frame 255 ms, blocking 0, render 1 ms,
  script-а нет — как у кадров с `visitNode` в первом run-е). Кадр 214.8 ms (12:46:16.170) — без событий, сразу после кадра с
  последним `result`, то есть снова в окне снимка после `waitForFunction`. Кадр 216.3 ms (12:46:15.487) сам несёт события
  конца turn-а одной из Session (`result`, `subagent`, `background_tasks`, `text`), за 1.3 s до конца части; какой Session
  это `result` и не он ли закончил ожидание, лог не говорит — этот кадр снимком не объяснён.
Кадры 235.2, 229.6 и 214.8 ms лежат на границах части `ticket`, там, где Playwright снимает DOM; кадр 216.3 ms остаётся
открытым вместе с кадрами отрисовки вне JavaScript (ниже).

**Profile был сдвинут на +250…+280 ms.** Начало profile-а клалось на середину между двумя `window.evaluate`, а каждый из
них тоже снимал DOM; погрешность ±509 ms. По трём кадрам с `visitNode` сдвиг +250…+280 ms. Поэтому «React 164 ms» строки
кадра 233.7 ms на самом деле относится к кадрам 184.2 и 115.7 ms (оба меньше бюджета). Вывод прошлой версии этого раздела
(«кадр 233.7 ms — синхронная перерисовка React») неверен. Работа React в конце turn-а есть, но кадр дольше 200 ms она в этом
run-е не дала.

**Что осталось красным — попытка 1.** Её кадры 254.2 ms (12:03:20.140) и 248.3 ms (12:03:23.377) — отрисовка вне JavaScript,
в середине части `ticket`, не на границе части:
- 248.3 ms: long animation frame 265 ms, blocking 204 ms, render 254 ms, style и layout 23 ms, процесс renderer 197 % ядра,
  GPU 2 %. Время уходит в фазу отрисовки вне style и layout: paint, commit слоёв в compositor, растеризация. Похожий кадр
  retry 147.8 ms: render 150 ms, в profile-е `(idle) 131 ms` из 161 — поток JavaScript ждал; renderer 254 %.
- 254.2 ms: `claudeHome.subagentsPushed (sent)`, render 56 ms, style и layout 50 ms, renderer 39 % ядра за 356 ms — большую
  часть кадра никто из процессов не работал.
Чем занят renderer вне JavaScript в этих кадрах, ни profile (он только JavaScript), ни long animation frame не говорят.
Profile-а попытки 1 нет: он пишется только на retry. Кадр попытки 1 233.6 ms (12:03:28.092, конец turn-а: long animation
frame 229 ms, blocking 0, render 1 ms, style и layout 0) по форме похож на снимок trace-а; его trace не распакован, это
гипотеза.

**Что меняет PR.**
- Запись кадров начинается, ждёт конца turn-а и останавливается только командами DevTools-сессии окна
  (`Runtime.evaluate`): у них trace снимков не делает. Код — `cdpEvaluate`, `recordFramesIn`, `startFramesInWindow`,
  `stopFramesInWindow`, `waitInWindow` в `test/e2e/frame-budget.ts`; в `test/e2e/frame-budget.spec.ts` `waitForFunction`
  заменён на `waitInWindow`, а `window.evaluate` старта и остановки — на ту же сессию, для пустого Canvas-а тоже. Снимки
  `screenshot` после части и прочих вызовов теперь вне измеряемого окна. `playwright*.config.ts` и `test/e2e/helpers.ts` не
  тронуты.
- Начало profile-а читается той же сессией прямо до и прямо после `Profiler.start`, без других вызовов между ними
  (`startProfileAt`); строка `js profile: … known within ±N ms` печатает новую погрешность.
- Строка медленного кадра называет React-компоненты, в render-е или effect-е которых был сэмпл (`React renders: …; React
  effects: …`; `REACT_RENDERS`, `REACT_EFFECTS`). Весь profile пишется в вывод test-а, `renderer.cpuprofile`.
- Unit test-ы — `test/unit/frame-budget.test.ts`: запись кадров — только `Runtime.evaluate` от старта до остановки, с
  кадрами между ними; остановка и при упавшем ожидании; `cdpEvaluate`; порядок чтений вокруг `Profiler.start`; effect
  очистки. Мутанты убиты: оба чтения времени до `Profiler.start`; нет остановки при упавшем ожидании;
  `commitHookEffectListUnmount` убран из `REACT_EFFECTS`; внешний компонент вместо внутреннего; effect считается render-ом.
  Test-ы написаны вместе с кодом; то, что e2e больше не вызывает `window.evaluate` внутри части, unit test не проверяет — это
  видно по diff-у spec-а.

Бюджет 200 ms, судья кадров, все ожидания test-а и timeout-ы не менялись. Записи в `test/perf/known/frames/` нет.

**Что ещё неизвестно.** Станет ли `frame-budget` зелёным, покажет только CI: кадры вида «отрисовка вне JavaScript» (248.3 и
254.2 ms в попытке 1) этот PR не трогает, их причина не названа. Пункт 2 открыт.

**Красный `main`.** Revert #2731 не поможет (выше). Подходит исключение из правил merge (решение владельца 2026-11-17,
поправка ADR-0083): если test останется красным, он уходит в карантин с deadline не дальше 14 дней, владелец
`worfy-polish 214`. Файл `test/e2e/quarantine.ts` — путь проверки, след тикета его не называет: запись делает Orchestrator.

**Те же ли это подвисания, что видит владелец (ticket 226).** Снимки trace-а — только в test-е, у владельца их нет. Кадры
отрисовки вне JavaScript (render 150–254 ms при renderer 197–254 % ядра) на настоящей машине могут давать короткие
подвисания окна (не main: блоков main больше 200 ms в run-е нет), особенно на большом Canvas-е. На Mac с GPU мощнее
runner-а они, скорее всего, короче. Это вывод по CI, на машине владельца не проверено.

**Новый красный run (2026-12-07, Orchestrator).** CI run 47720724299, job `macos-e2e`, PR #2759 (worfy-polish 230, head
9e0c2a55b). Попытка 1:
- часть `canvas` — кадр 466,1 ms: долгий кадр анимации 485 ms, render 12 ms, style and layout 7 ms, скрипта нет, блоков main
  больше 200 ms нет;
- часть `library` — кадры 233–333 ms того же вида: no script, render 1–14 ms, CPU renderer-а 19–27 %, у машины свободно
  60–70 MB из 7 GB.

Retry: `library` — 207,4 ms (renderer 110 %, render 14 ms), `ticket` — 183,3 ms. Окно в этих кадрах не считает, а ждёт:
compositor, GPU или систему. Такие кадры бывают в любой части, не только в `library`. Часть `library` остаётся только
отчётом (решение владельца 2026-12-06, вариант а). Вернуть её в проверку — пункт 1 ticket-а 230, он ждёт этот ticket.

**Trace Chromium-а на retry (2026-12-07, ветка `worfy-polish/214`).** Логи пока не отличают два случая: (A) кадр ждёт стадию
GPU или показа кадра на экране; (B) стоит весь процесс или вся виртуальная машина runner-а. Этот PR ничего не чинит и ничего
не проверяет, он только добавляет запись:
- На retry (тот же `profilesAttempt`, что у CPU profile-а) каждая часть пишет trace всех процессов приложения через
  `contentTracing` Electron-а. Категории: `toplevel`, `cc`, `gpu`, `viz`, `benchmark`, `graphics.pipeline`,
  `disabled-by-default-devtools.timeline.frame`, и ещё `blink.user_timing`: в ней метка окна `worfy-frames-trace`, по
  которой время trace-а кладётся на время кадров. Файл `trace-<часть>.json` лежит в выводе test-а рядом с
  `renderer.cpuprofile`, CI выгружает его с упавшим run-ом; DevTools (Performance, Load profile) и ui.perfetto.dev его
  открывают. Первая попытка trace не пишет, её тайминг прежний.
- Строка медленного кадра retry кончается сегментом `trace: …` (функция `traceIn` в `test/e2e/frame-budget.ts`), а перед
  `js over …` стоит `profile: longest gap between samples N ms`.

Как читать следующий красный retry:
- `pipeline: longest stage <стадия> N ms (inside it <подстадия> M ms)` — самая длинная стадия PipelineReporter-а,
  пересекающая кадр. N ≥ 150 ms в стадии показа или GPU (`SubmitCompositorFrameToPresentationCompositorFrame`, внутри
  `StartDrawToSwapStart`, `SwapStartToSwapEnd`) — случай A. `EndCommitToActivation` ≥ 150 ms — растеризация или декодирование
  картинок. `SendBeginMainFrameToCommit` ≥ 150 ms — работа главного потока renderer-а.
- `off cpu in tasks of main threads: renderer X ms, gpu Y ms, browser Z ms` — сколько главные потоки renderer-а окна, GPU
  процесса и main простояли вне CPU внутри своих задач (`dur − tdur` задач `toplevel`, доля, попавшая в кадр). ≥ 150 ms
  сразу в двух процессах и более — случай B: процесс или машина стояли целиком. Только у gpu — тоже A.
- `longest gap between BeginFrames N ms` — самый длинный промежуток между BeginFrame-ами compositor-а окна, задевающий кадр.
  ≥ 150 ms при малых (a) и (b) — кадр не был запрошен: сигнал обновления экрана (display link) виртуального дисплея.
  Следующий шаг тогда — проверить с `--disable-gpu-vsync`.
- `profile: longest gap between samples N ms` — самый длинный промежуток между сэмплами CPU profile-а renderer-а в кадре.
  Сэмплер работает в своём потоке каждую 1 ms; промежуток ≥ 100 ms значит, что стоял весь процесс renderer-а, а не только
  его поток JavaScript, — довод за B.
- `n/a` — в trace-е нет нужных событий (нет метки, нет задач с CPU time, нет PipelineReporter-а); `trace: n/a, not
  recorded` — trace части не записался.

Ни одно число не проверка: бюджет 200 ms, ожидания, timeout-ы и `REPORT_ONLY_PARTS` (`library`) не менялись. Размер файлов
trace-а и то, сколько запись trace-а добавляет к кадрам retry, не измерены: локально e2e не запускался. Пункт 2 открыт:
ticket ждёт красного run-а, который покажет эти числа.

Review PR #2763, раунд 2: на CI Mac runner-е свободно 57–92 MB, поэтому буфер trace-а — 32 MB (`TRACE_BUFFER_KB`, у
Electron-а по умолчанию 100 MB), а файл больше 64 MB (`TRACE_READ_MAX_BYTES`) test не разбирает и пишет строку
`trace of part <часть>: … not read: N MB, over the 64 MB the test reads`. Кадр после конца trace-а (буфер полон) даёт в (b)
`n/a`, а не 0 ms. Стадии (a) берутся только из PipelineReporter-а renderer-а окна.

**Красный run с trace-ом, 2026-12-07** (push run 47813598619 на 159bca134, job `macos-e2e (2/3)`). Часть `ticket`:
кадр 216,9 ms в попытке, 249,5 ms в retry. Строки retry-я, (a) стадия / (b) вне CPU / (c) промежуток BeginFrame:

- 249,5 ms: (a) `SendBeginMainFrameToCommit` 278 ms; (b) renderer 149 ms, gpu 29 ms, browser 49 ms; (c) 18 ms. Long
  animation frame 277 ms (blocking 18 ms, render 57 ms, style и layout 33 ms), CPU renderer-а 136 %, в выборке JS
  `(idle)` 101 ms из 248 ms.
- 183 ms: (a) `SendBeginMainFrameToCommit` 278 ms; (b) renderer 30 ms, gpu 1 ms, browser 5 ms; (c) 19 ms.
- 116,8 ms: (a) `SendBeginMainFrameToCommit` 121 ms; (b) renderer 25 ms, gpu 0 ms, browser 18 ms; (c) 18 ms.

Что это называет: промежуток между BeginFrame нормальный (18–19 ms), значит, vsync и GPU кадры давали. Кадр стоит на
пути от BeginMainFrame до commit-а в renderer-е, а поток renderer-а в самом длинном кадре был вне CPU 149 ms, — это
ожидание (B из гипотез выше: процесс снят с CPU или ждёт), а не работа JS. Trace части `library` не разобран: файл
127,3 MB при буфере 32 MB и пределе чтения 64 MB. Push run 47816061840 на ebea54cb0 (тот же код и #2772) зелёный.
Пункт 2 этим получил числа; что дальше — решение агента по ним.

**Раунд 6. Решение владельца 2026-12-08: часть `ticket` — только отчёт.** Причину назвал trace красного run-а 2026-12-07:
в самом длинном кадре части `ticket` (249,5 ms) главный поток renderer-а окна был вне CPU 149 ms на пути от BeginMainFrame
до commit-а, на CI Mac runner-е. Это ожидание процесса или машины, а не работа JS: промежуток между BeginFrame-ами
нормальный (18 ms), скрипт в кадре почти не шёл. Такие одиночные кадры без скрипта уже вывели в отчёт часть `library`
(решение владельца 2026-12-06, вариант а, ticket 229). Шестого раунда диагностики нет.
- Что изменилось: `'ticket'` добавлен в `REPORT_ONLY_PARTS` (`test/e2e/frame-budget.ts`), `checkedParts` отдаёт судье
  только части `canvas` и `session-view`. Строки части `ticket` — p95/p99/max, медленные кадры, память и trace на retry —
  печатаются, как раньше; строка `report-only, not judged` теперь называет ticket 230. Комментарий в
  `test/e2e/frame-budget.spec.ts` назван по новому составу. Unit test `test/unit/frame-budget.test.ts`: состав
  `REPORT_ONLY_PARTS` и случай судьи (кадр 249,5 ms в части `ticket` не валит бюджет, в `canvas` и `session-view` валит)
  был красным до правки; mutant-ы «убрать `'ticket'` из набора» и «судить и report-only части» красные.
- Что не изменилось: бюджет 200 ms (`FRAME_BUDGET`), `judgeFrames`, все ожидания, `test.setTimeout` и прочие timeout-ы;
  части `canvas` и `session-view` судятся как раньше. Запись trace-а и CPU profile-а на retry осталась.
- Вернуть обе части, `library` и `ticket`, в проверку — ticket 230: общая причина обеих — простои CI Mac runner-а без
  скрипта. e2e локально не запускался; что часть `ticket` больше не красит `macos-e2e`, покажет CI.
