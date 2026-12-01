# 01 — Heavy-user fixture и budget test main thread в CI: генератор, сценарии, замер шума CI, известные нарушения

Type: task
Status: claimed 2026-12-01T16:09Z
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
- [ ] Каждый сценарий из «Что строить», пункт 3, есть в budget test-е и печатает p99 и максимум блока main thread.
  - evidence: test-run pass · `pnpm test:perf` exit 0 · mac - · 0c4fba615c54ce7ccdef653b1fbb5478eec94fc0
- [ ] Budget test: сценарий без файла в `test/perf/known/` краснеет на блоке > 200 ms (и на p99 > 50 ms, если CI его
      проверяет); test измерителя на искусственном блоке 300 ms это показывает.
  - evidence: test-run pass · `pnpm test:perf` exit 0 · mac - · 0c4fba615c54ce7ccdef653b1fbb5478eec94fc0
- [ ] Ratchet: для сценария с файлом в `test/perf/known/` test красный, только если максимум или p99 выросли выше
      сохранённых больше чем на 20 % или 20 ms (что больше); упавшее число и число ниже budget-а дают сообщение, а не
      красный. Unit test-ы на все три случая.
  - evidence: test-run pass · `pnpm test -- test/contract/main-thread-budget.test.ts` exit 0 · mac - · 0c4fba615c54ce7ccdef653b1fbb5478eec94fc0
- [ ] Замер шума CI сделан (5 прогонов пустого сценария на runner-е Linux); решение «CI проверяет 50 ms и 200 ms» или
      «CI проверяет 200 ms, 50 ms — локально» и числа записаны в «Итог».
  - evidence: commit pass · worfy-perf/01: CI noise measure, Linux baseline and the round-1 Code story · - - · dc759d3e5bf5cce822219819681d0b4b31f84905
- [ ] Числа всех сценариев на сегодняшнем коде — в «Итог»: это baseline Epic-а. Список файлов `test/perf/known/` с
      номерами Ticket-ов — там же.
  - evidence: commit pass · worfy-perf/01: heavy-user fixture and the main-thread budget test · - - · 0c4fba615c54ce7ccdef653b1fbb5478eec94fc0
- [ ] Локальная команда из `package.json` проверяет полный budget (p99 ≤ 50 ms, ни одного блока > 200 ms) и завершается
      сама, без watch.
  - evidence: test-run pass · `pnpm test:perf` exit 0 · mac - · 0c4fba615c54ce7ccdef653b1fbb5478eec94fc0
- [ ] Test проверяет, что в репозиторий fixture-Project-а и в папку Claude test-а ничего не записано.
  - evidence: test-run pass · `pnpm test:perf` exit 0 · mac - · 0c4fba615c54ce7ccdef653b1fbb5478eec94fc0
- [ ] `pnpm lint`, `pnpm typecheck`, `pnpm test` — exit 0; `ci-ok` зелёный на head PR.
  - evidence: gate pass · `gate fast` exit 0 · mac - · 0c4fba615c54ce7ccdef653b1fbb5478eec94fc0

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
  `pnpm test:perf` краснел без изменения кода. Красный — рост больше 20 % или 20 ms (что больше). Падение больше чем
  на тот же запас — сообщение; сценарий в budget-е — сообщение «file … can be deleted». Упавший сценарий печатает
  `[perf] to record as known: {…}` — готовые числа для файла.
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
