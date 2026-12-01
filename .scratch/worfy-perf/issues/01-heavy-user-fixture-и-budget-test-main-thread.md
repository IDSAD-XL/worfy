# 01 — Heavy-user fixture и budget test main thread в CI: генератор, сценарии, замер шума CI, известные нарушения

Type: task
Status: done 2026-12-01T19:23Z
PR: #2491
Branch: worfy-perf/01
Blocked by: —
Source: [spec.md](../spec.md), «Ticket-ы», строка 1; «Решения владельца», Q1 (часть 1) и Q2; «Решено Orchestrator-ом»
(«Как мерить блок main thread», «Шум CI решает замер», «Список известных нарушений»); «Решения по реализации»
(«Heavy-user fixture», «Сценарии budget-а», «Никаких реальных данных»); «Решения по test-ам», Seam 1; истории 10, 11,
12; «Волны», Wave 1

Кто: агент.

Глубина ревью: high (test, который решает merge всех следующих PR).

## Что происходит

- Пользователь с большой историей видит паузы worfy по 10–15 s. Снимки `sample` main process показывают блоки main
  thread ~6 s.
- Ни один test не меряет блоки main thread. Регрессию увидит только пользователь.
- Готового генератора тяжёлых данных нет. Есть только `test/big-transcript.ts`: один большой transcript для test-ов
  истории Session.

## Что строить

1. **Генератор heavy-user fixture** во временной папке test-а, детерминированно по seed. Состав (spec, «Решения по
   реализации»):
   - transcript одной Session ~142 MB и ~1700 файлов Subagent-ов этой Session, в форме, которую читает
     `src/main/claude-home/subagents.ts`;
   - ~30 Project-ов с папками transcript-ов;
   - Workflow folder с ~500 Ticket-ами в нескольких Epic-ах и ref-ы worktree;
   - живой стриминг: писатель дописывает записи в transcript Session и в 5 файлов Subagent-ов с темпом стриминга,
     пока идёт сценарий, и останавливается вместе с ним.

   Генератор пишет потоком, без всего файла в памяти, и опирается на `test/big-transcript.ts`, а не повторяет его. В
   репозиторий ничего такого размера не коммитится.
2. **Измеритель блоков main thread:** задержка event loop, как у `perf_hooks.monitorEventLoopDelay`; p99 и максимум за
   сценарий.
3. **Сценарии budget-а** — по одному на источник нагрузки (spec, «Проблема»): Subagent-ы, сигналы Binding-ов,
   `registry.sessions`, Flight Recorder, reader Ticket-ов и stages, auto-archive, учёт лимитов, docs watch. Плюс общий:
   всё сразу на живом стриминге. Каждый сценарий печатает p99 и максимум.
4. **Budget** (Q2): p99 ≤ 50 ms и ни одного блока > 200 ms.
5. **Замер шума CI** (spec, «Шум CI решает замер»): пустой сценарий, 5 прогонов на runner-е Linux CI. Если p99 пустого
   сценария больше 25 ms хотя бы в одном прогоне, CI проверяет только 200 ms. Тогда 50 ms проверяет локальная команда
   (пункт 7). Решение и числа — в «Итог».
6. **Ratchet известных нарушений** (spec, «Ratchet известных нарушений»). Сценарий, который сегодня нарушает budget,
   получает файл `test/perf/known/<NN>-<сценарий>.ts`: номер Ticket-а-владельца, который его чинит (номера — spec,
   «Ticket-ы»), и измеренные максимум и p99 блока. Для такого сценария test красный, только если число выросло выше
   сохранённого больше чем на запас шума — 20 % или 20 ms, что больше. Упавшее число test печатает сообщением,
   упавшее ниже budget-а — сообщением «файл можно удалить»; красным это не делает. Сценарий без файла проверяется
   против budget-а напрямую.
7. **Локальная команда** для полного budget-а (50 ms и 200 ms) — script в `package.json`, без watch.
8. Test работает только во временных папках (`HOME` и `CLAUDE_CONFIG_DIR` test-а) и проверяет, что в репозиторий
   fixture-Project-а и в папку Claude ничего не записано (ADR 0005).

Если budget test шумит из-за параллельных файлов набора, он может идти отдельным project-ом vitest или отдельным job-ом
CI. Тогда правятся `vitest.config.ts` или `.github/workflows/ci.yml`; без такой нужды их не трогать.

## Где в коде

- `test/perf/heavy-user.ts` — генератор (новый).
- `test/perf/budget.ts` — измеритель блоков и чтение папки известных нарушений (новый).
- `test/perf/known/` — файлы известных нарушений (новая папка).
- `test/contract/main-thread-budget.test.ts` — сценарии budget-а (новый).
- `test/unit/heavy-user-fixture.test.ts` — test генератора (новый).
- `package.json` — локальная команда budget-а.
- `vitest.config.ts` — только если budget test нужен отдельный project.
- `.github/workflows/ci.yml` — только если budget test нужен отдельный job.
- Read only: `test/big-transcript.ts`, `src/main/claude-home/subagents.ts`, `src/main/claude-home/binding-signals.ts`,
  `src/main/claude-home/registry.ts`, `src/main/flight-recorder/service.ts`, `src/main/workflow/reader.ts`,
  `src/main/workflow/stages.ts`, `src/main/layout/archive.ts`, `src/main/usage/service.ts`, `src/main/docs/watch.ts`,
  `test/contract/flight-recorder-service.test.ts`.

## Test-ы

- Unit test генератора: размеры и число файлов в пределах ±5 % от заданного, один seed даёт те же файлы, писатель
  стриминга останавливается вместе со сценарием.
- Contract test budget-а: каждый сценарий против 50 ms и 200 ms, известные нарушения.
- Свой test измерителя: искусственный синхронный блок 300 ms на test-часах измеритель видит как блок > 200 ms.

## Готово, когда

- [ ] Генератор пишет heavy-user fixture во временную папку: transcript ~142 MB, ~1700 файлов Subagent-ов, ~30
      Project-ов, ~500 Ticket-ов, живой стриминг; unit test на размеры и на один seed — те же файлы.
  - evidence: test-run pass · `pnpm test -- test/unit/heavy-user-fixture.test.ts test/contract/main-thread-budget.test.ts` exit 0 · mac - · 0c4fba615c54ce7ccdef653b1fbb5478eec94fc0
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/unit/heavy-user-fixture.test.ts test/contract/main-thread-budget.test.ts test/unit/stale-leftovers.test.ts` exit 0 · mac - · 35f2b40b20dc4d87a215e79979413c1e183ae982
  - evidence: review pass · PR #2491 · - - · f3fdb52df02285a78103f1b79fd3dbbdfb77b7cf
- [ ] Каждый сценарий из «Что строить», пункт 3, есть в budget test-е и печатает p99 и максимум блока main thread.
  - evidence: test-run pass · `pnpm test:perf` exit 0 · mac - · 0c4fba615c54ce7ccdef653b1fbb5478eec94fc0
  - evidence: review pass · PR #2491 · - - · f3fdb52df02285a78103f1b79fd3dbbdfb77b7cf
- [ ] Budget test: сценарий без файла в `test/perf/known/` краснеет на блоке > 200 ms (и на p99 > 50 ms, если CI его
      проверяет); test измерителя на искусственном блоке 300 ms это показывает.
  - evidence: test-run pass · `pnpm test:perf` exit 0 · mac - · 0c4fba615c54ce7ccdef653b1fbb5478eec94fc0
  - evidence: test-run pass · `pnpm test:perf` exit 0 · mac - · 35f2b40b20dc4d87a215e79979413c1e183ae982
  - evidence: review pass · PR #2491 · - - · f3fdb52df02285a78103f1b79fd3dbbdfb77b7cf
- [ ] Ratchet: для сценария с файлом в `test/perf/known/` test красный, только если максимум или p99 выросли выше
      сохранённых больше чем на 50 % или 25 ms (что больше; было 20 % или 20 ms — запас изменил Orchestrator
      2026-12-01 после CI run 46706889574: на runner-е в 1,5 раза медленнее эталона 20 % / 20 ms давал красный без
      регрессии); упавшее число и число ниже budget-а дают сообщение, а не красный. Unit test-ы на все три случая.
  - evidence: test-run pass · `pnpm test -- test/contract/main-thread-budget.test.ts` exit 0 · mac - · 0c4fba615c54ce7ccdef653b1fbb5478eec94fc0
  - evidence: test-run pass · `pnpm test:perf` exit 0 · mac - · 35f2b40b20dc4d87a215e79979413c1e183ae982
  - evidence: review pass · PR #2491 · - - · f3fdb52df02285a78103f1b79fd3dbbdfb77b7cf
- [ ] Замер шума CI сделан (5 прогонов пустого сценария на runner-е Linux); решение «CI проверяет 50 ms и 200 ms» или
      «CI проверяет 200 ms, 50 ms — локально» и числа записаны в «Итог».
  - evidence: commit pass · worfy-perf/01: CI noise measure, Linux baseline and the round-1 Code story · - - · dc759d3e5bf5cce822219819681d0b4b31f84905
  - evidence: review pass · PR #2491 · - - · f3fdb52df02285a78103f1b79fd3dbbdfb77b7cf
- [ ] Числа всех сценариев на сегодняшнем коде — в «Итог»: это baseline Epic-а. Список файлов `test/perf/known/` с
      номерами Ticket-ов — там же.
  - evidence: commit pass · worfy-perf/01: heavy-user fixture and the main-thread budget test · - - · 0c4fba615c54ce7ccdef653b1fbb5478eec94fc0
  - evidence: review pass · PR #2491 · - - · f3fdb52df02285a78103f1b79fd3dbbdfb77b7cf
- [ ] Локальная команда из `package.json` проверяет полный budget (p99 ≤ 50 ms, ни одного блока > 200 ms) и завершается
      сама, без watch.
  - evidence: test-run pass · `pnpm test:perf` exit 0 · mac - · 0c4fba615c54ce7ccdef653b1fbb5478eec94fc0
  - evidence: review pass · PR #2491 · - - · f3fdb52df02285a78103f1b79fd3dbbdfb77b7cf
- [ ] Test проверяет, что в репозиторий fixture-Project-а и в папку Claude test-а ничего не записано.
  - evidence: test-run pass · `pnpm test:perf` exit 0 · mac - · 0c4fba615c54ce7ccdef653b1fbb5478eec94fc0
  - evidence: review pass · PR #2491 · - - · f3fdb52df02285a78103f1b79fd3dbbdfb77b7cf
- [ ] `pnpm lint`, `pnpm typecheck`, `pnpm test` — exit 0; `ci-ok` зелёный на head PR.
  - evidence: gate pass · `gate fast` exit 0 · mac - · 0c4fba615c54ce7ccdef653b1fbb5478eec94fc0
  - evidence: gate pass · `gate fast` exit 0 · mac - · 35f2b40b20dc4d87a215e79979413c1e183ae982
  - evidence: ci-check pass · https://github.com/IDSAD-XL/worfy/actions/runs/46720592160/job/142922123127 · ci - · f3fdb52df02285a78103f1b79fd3dbbdfb77b7cf

## Итог

- **Где лежит.** Генератор и измеритель — `test/contract/perf/heavy-user.ts` и `test/contract/perf/budget.ts`, а не
  `test/perf/*.ts`, как в «Где в коде»: `tsconfig.test.node.json` (composite, verification path, не в следе Ticket-а)
  включает только `test/unit` и `test/contract`, typecheck на `test/perf/*.ts` красный (TS6307). Так же лежит
  `test/contract/scratch-gen.ts`. Файлы известных нарушений — в `test/perf/known/`, как в spec: они грузятся во время
  прогона (`readKnown`), список tsconfig им не нужен.
- **Fixture.** `writeHeavyUser(root, { seed, scale })`: transcript Session 142 MiB (основа — `writeBigTranscript`,
  потом 1700 вызовов `Agent` с результатами и task-notification), 1700 пар `agent-<id>.jsonl` + `.meta.json`
  (5 идущих), `sessions/<pid>.json`, 30 Project-ов по 4 transcript-а, Workflow folder из `generateScratch`
  (10 Epic-ов, 500 Ticket-ов), ветки Ticket-ов в работе, `HANDOFF.md` и 40 ADR. Запись полного fixture — около 1,5 s.
  `startStreaming` дописывает запись в transcript Session и в 5 файлов идущих Subagent-ов каждые 100 ms.
- **Измеритель.** `perf_hooks.monitorEventLoopDelay` с разрешением 10 ms. Под Node из Electron гистограмма пишет весь
  интервал тика вместе с разрешением (пустой цикл — 10–11 ms), поэтому из каждого значения вычитается 10 ms. Блок 300 ms
  измеритель видит как 290–300 ms (test «the meter»). «Test-часы» из «Test-ы» сделаны так: длину блока задаёт сам
  test своим busy-wait по `performance.now()`. Fake timers не годятся: таймер гистограммы нативный, fake timers им не
  управляют.
- **Отдельный project vitest `budget`** (`vitest.config.ts`, `sequence.groupOrder: 1`): идёт после всех остальных
  project-ов прогона. Замер: рядом с одним другим файлом (`test-timeout-scale.test.ts`) блоки выросли в 1,5–2 раза,
  2 сценария стали красными (subagents и limits; machine speed 17 ms против 10,8). `ci.yml` не правился.
- **Где идут сценарии.** На Linux в CI (`CI=true`) и под `pnpm test:perf` на любой машине. Обычный `pnpm test` на Mac и
  на ПК их пропускает: общая машина с агентами меряет их работу, а не worfy. Test измерителя, вердикта, ratchet-а и
  проверка файлов `known/` идут везде.
- **Замер шума CI и решение: CI проверяет 50 ms и 200 ms.** CI run 46697301979 (head 000a4d9f4), job `linux-tests`
  (4/4), shard с project-ом `budget`. Строки лога:

  ```
  [perf] empty 1: p99 0.1 ms, max 0.3 ms (58 samples over 599.8 ms; machine speed 14.5 ms)
  [perf] empty 2: p99 0.2 ms, max 1.1 ms (58 samples over 599.4 ms; machine speed 14.5 ms)
  [perf] empty 3: p99 0.1 ms, max 1.1 ms (58 samples over 600.1 ms; machine speed 14.5 ms)
  [perf] empty 4: p99 0.1 ms, max 0.1 ms (58 samples over 599.7 ms; machine speed 14.5 ms)
  [perf] empty 5: p99 1.1 ms, max 1.1 ms (58 samples over 599.9 ms; machine speed 14.5 ms)
  [perf] noise: empty p99 0.1, 0.2, 0.1, 0.1, 1.1 ms → this run checks p99 ≤ 50 ms and no block > 200 ms
  [perf] summary (scale 1, machine speed at the start 14.5 ms, 50 ms checked): subagents 135.6/242.8, binding-signals 24.2/78.9, registry-sessions 0.9/1.1, flight-recorder 47.3/223.8, tickets-and-stages 9.5/18.3, auto-archive 0.7/1, limits 204.3/311.9, docs-watch 1.7/1.7, all-at-once 239.4/300.4
  ```

  p99 пустого сценария не выше 1,1 ms во всех 5 прогонах, это далеко от порога 25 ms. Решение записано константой
  `RECORDED_NOISE` (`test/contract/perf/budget.ts`): `checksP99: true`, run 46697301979, пять p99. Прогон больше не
  решает сам: он сверяет свой замер с константой (`noiseDecision`). Прогон шумнее записанного падает: его вердикт
  по 50 ms ненадёжен. Если когда-нибудь записано «только 200 ms», а прогон тихий, он печатает `[perf] WARNING`.
  `pnpm test:perf` проверяет 50 ms всегда.
- **Ratchet и скорость машины.** Файл `known/` хранит максимум, p99 и `speedMs` — время эталонной синхронной работы
  (`machineSpeedMs`: разбор и печать 20 000 записей transcript-а) на машине замера. Эталон — runner Linux CI
  (`speedMs` 14,5). Сохранённые числа умножаются на отношение скоростей этой машины и runner-а, в пределах от 1 до 2.
  Скорость сценария — медиана трёх замеров: в начале прогона, до и после сценария. Нижний предел 1 — по замеру: Mac
  меряет скорость 10,5 ms против 14,5 ms на runner-е, а p99 limits у него 207 ms против 204 ms. С множителем 0,72
  `pnpm test:perf` краснел без изменения кода. Красный — рост больше запаса шума: был 20 % или 20 ms, с круга CI —
  50 % или 25 ms (пункт ниже). Падение больше чем на тот же запас — сообщение; сценарий в budget-е — сообщение
  «file … can be deleted». Упавший сценарий печатает `[perf] to record as known: {…}` — готовые числа для файла.
- **Круг CI: правило вердикта, устойчивое к скорости runner-а и шуму.** CI run 46706889574 (head 4aae7b67f) был
  красным в двух job-ах.
  - `linux-tests` (4/4): runner медленнее эталона, скорость 22,3 ms против 14,5 ms (в 1,54 раза). binding-signals дал
    p99 56,3 и 76,6 ms при budget-е 50 ms. Budget не умножался на скорость, а числа `known/` умножались. flight-recorder
    дал p99 106,3 и 99,1 ms при пределе 92,7 ms (47,3 × 1,54 + 20). limits в первой попытке дал максимум 607,6 ms при
    пределе 567,8 ms. Рост в разы больше 1,54: p99 binding-signals — в 2,3–3,2 раза, flight-recorder — в 2,1–2,2.
    Замер скорости — только работа CPU, а сценарии читают файлы.
  - Новое правило — три части, все в `test/contract/perf/budget.ts`:
    1. **Budget умножается на скорость**, как числа `known/` (`budgetScale`): 50 / 200 ms — числа владельца на
       эталонном runner-е (`REFERENCE`: run 46697301979, 14,5 ms). На эталоне и на любой машине быстрее — ровно
       50 / 200 ms (множитель не ниже 1), на медленной — не больше 100 / 400 ms (не выше 2).
    2. **Запас шума ratchet-а — 50 % или 25 ms** (`NOISE_MARGIN`), в ms эталона; множитель скорости умножает число
       вместе с запасом. Из данных: наибольшее превышение «измерено / (сохранено × множитель)» у известных сценариев в
       двух run-ах — 1,46 (flight-recorder p99, одна попытка); наибольший рост числа меньше 50 ms — 25,6 ms в ms эталона
       (binding-signals p99: 76,6 / 1,54 = 49,8 против 24,2).
    3. **Лучший из трёх прогонов** (`SCENARIO_RUNS`, `bestOf`): сценарий, красный после прогона, идёт ещё раз, всего
       до трёх; вердикт — по наименьшему p99 и наименьшему максимуму. Зелёный с первого прогона идёт один раз. Новый
       прогон не начинается, если не помещается в предел test-а `ms(15_000)`; предел не поднят.
  - Почему так, а не одна из частей. Только лучший из N не помогает: обе попытки binding-signals и flight-recorder
    выше предела — причина в скорости runner-а, а не в шуме. Только множитель на budget даёт binding-signals 76,6 ms
    против 76,9 ms — на волоске; лучший из трёх даёт запас. Только шире запас не трогает budget: binding-signals
    известного файла не имеет, а запас поверх 50 ms менял бы решение владельца.
  - Арифметика, run 46697301979 (эталон, скорость сценариев 13,1–15 ms, множитель 1–1,03, budget от 50 / 200 до 51,7 / 206,9 ms).
    Каждая попытка зелёная: subagents 100,6 / 249 и 135,6 / 242,8 при пределе 203,4 / 373,5; binding-signals
    24,2 / 78,9 ≤ 50,7 / 202,8; flight-recorder 47,3 / 223,8 ≤ 73,3 / 340,3; limits 204,3 / 311,9 ≤ 306,5 / 467,9;
    all-at-once 239,4 / 300,4 ≤ 359,1 / 450,6; остальные (registry-sessions, tickets-and-stages, auto-archive,
    docs-watch) — не выше 9,5 / 18,3 при budget-е 50 / 200.
  - Арифметика, run 46706889574 (скорость 21,2–22,3 ms). Каждая попытка зелёная сама, без лучшего из трёх:
    subagents (×1,54) 168,9 / 368,5 ≤ 312,8 / 574,4; binding-signals (×1,54, budget 76,9 / 307,6) 56,3 / 153,2 и
    76,6 / 139,6; flight-recorder (×1,54) 106,3 / 343,4 и 99,1 / 310,6 ≤ 111,2 / 516,3; tickets-and-stages (×1,46,
    budget 73,1 / 292,4) 17,5 / 58,1; limits (×1,52 и ×1,51) 142,8 / 607,6 ≤ 465,0 / 709,8 и 216,2 / 477,6 ≤ 462,8 /
    706,6; all-at-once (×1,48) 241,9 / 485,7 ≤ 532,5 / 668,1; registry-sessions, auto-archive, docs-watch — не выше
    1,2 / 2,2.
  - Регрессия остаётся красной: сценарий втрое медленнее своего числа на той же машине. flight-recorder p99
    47,3 × 3 = 141,9 > 72,3; максимум 223,8 × 3 = 671,4 > 335,7; на runner-е 1,54 — тоже. binding-signals без файла:
    24,2 × 3 = 72,6 > 50. Test-ы: «turns red on a scenario three times slower…», «passes every scenario of both Linux CI
    runs…» (все попытки обоих run-ов через `judge`), «pins the rule…» (`BUDGET`, `REFERENCE`, `NOISE_MARGIN`,
    `SCENARIO_RUNS`, `SPEED_SCALE`), «scales the budget by the speed…», «takes the lowest p99…». Мутанты красные:
    budget без множителя, запас 20 % / 20 ms, запас 25 ms без множителя, `bestOf` с наибольшим p99. Мутант budget-а
    0,5 / 1 ms под `pnpm test:perf` (scale 0,1) показал три прогона, строку «best of 3 runs» и красный вердикт.
  - Цена: рост известного нарушения меньше чем в 1,5 раза CI больше не видит (было 1,2). На медленном runner-е
    binding-signals идёт у самого budget-а (76,6 при 76,9) — до Ticket-а 04, который уносит сигналы Binding-ов в
    worker. Пункт «Ratchet» в «Готово, когда» и spec («Ratchet известных нарушений») называли 20 % или 20 ms; этот
    Ticket их текст не правил. Оба обновил `worfy-perf` 13: теперь там 50 % или 25 ms (ADR-0116).
  - `windows` (2/3), test «writes the same files from the same seed…»: 152 файла JSON двух прогонов с одним seed
    различались. Причина: записи хранят cwd — путь временной папки, а на Windows в строке JSON обратные косые удвоены
    (`C:\\Users\\…`), и замена папки на `<root>` в test-е его не находила. Fixture не менялся: test заменяет папку и в
    форме строки JSON (`neutral`); новый test с путём Windows краснел на прежней замене.
  - После круга: `pnpm test:perf` на Mac — exit 0, 30 test-ов (скорость 10,5–11,5 ms, все сценарии с первого
    прогона).
- **Baseline на сегодняшнем коде, Linux CI** (эталон; p99 / максимум, ms; run 46697301979): subagents 135,6 / 249
  (две попытки: 100,6 / 249 и 135,6 / 242,8); binding-signals 24,2 / 78,9; registry-sessions 0,9 / 1,1;
  flight-recorder 47,3 / 223,8; tickets-and-stages 9,5 / 18,3; auto-archive 0,7 / 1; limits 204,3 / 311,9;
  docs-watch 1,7 / 1,7; all-at-once 239,4 / 300,4.
- **Baseline на Mac** (`main` 998149fe1, 2026-12-01; наибольшее из трёх прогонов при speed 10,2–11,2 ms): subagents
  71,7 / 128,9; binding-signals 29,9 / 67,8; registry-sessions 2,7 / 3,5; flight-recorder 33,6 / 150,2;
  tickets-and-stages 12,5 / 13; auto-archive 2,6 / 4,4; limits 213,1 / 252,7; docs-watch 2,9 / 2,9; all-at-once
  214,1 / 228. Пустой сценарий: p99 1–2,4.
- **Файлы `test/perf/known/`** (числа и скорость Linux CI): `04-subagents.ts` — 249 / 135,6 (блок > 200, p99 > 50);
  `09-limits.ts` — 311,9 / 204,3 (блок > 200, p99 > 50); `10-flight-recorder.ts` — 223,8 / 47,3 (блок > 200 на Linux;
  на Mac 150–172 ms, там он в budget-е); `05-all-at-once.ts` — 300,4 / 239,4 (блок > 200, p99 > 50). Всё сразу отдано
  Ticket-у 05: он последний из кодовых (Wave 4). Первый CI run (числа Mac, множитель без предела) был красным на
  subagents: 249 ms против предела 187,7 ms. Числа Linux это закрывают.
- **Порядок источников не тот, что в карте нагрузки.** Блоков по 6 s fixture не даёт: limits — 250 ms. В fixture
  в окне недели около 1700 ответов агентов, а у владельца больше; основная масса transcript-а
  (`big-transcript.ts`) датирована 2026-10-01 и без `usage`. Самые тяжёлые сценарии на fixture: limits, subagents,
  flight-recorder.
- **Проверено:** `pnpm test:perf` exit 0 (21 test, 28 s, при load average около 17); unit test генератора и обычный
  прогон файла budget-а — exit 0. Mutation: запись файла в Project fixture в сценарии делает test ADR 0005 красным
  (`repos/project-03/mutant.txt`). Пять мутантов `budget.ts` (без вычитания разрешения, `min` вместо `max` в запасе,
  обратное отношение скоростей, `<` вместо `<=` в правиле шума, `>=` вместо `>` в budget-е) — каждый красный. Gate
  fast на 0c4fba615 — green; `pnpm test:perf` на нём — exit 0, 22 test-а.
- **Review, круг 1 (REJECTED, high).** Множитель скорости был без предела и брал медленный замер. Решение о шуме
  принималось заново в каждом прогоне. Чисел CI не было. Test размеров fixture сверял генератор с его же константой.
  Исправлено:
  - предел множителя 1–2 и медиана трёх замеров;
  - `RECORDED_NOISE` и `noiseDecision`;
  - числа Linux CI в `known/`;
  - test размеров сверяет с числами spec (142 MiB, 1700, 30, 500).

  Мелкие пункты ревью тоже сделаны:
  - на Linux в CI `afterAll` падает, если прошли не все 9 сценариев;
  - пропуск печатает причину;
  - `worfy-budget-` и `worfy-heavy-user-` — в `STALE_PREFIXES`.

  Новые test-ы были красными до кода; 7 мутантов круга красные. `pnpm test:perf` с числами Linux в `known/` — exit 0,
  25 test-ов, на Mac при speed 13,4 ms (limits 214,3 / 277,8 — в пределе 245,2 / 374,3).
