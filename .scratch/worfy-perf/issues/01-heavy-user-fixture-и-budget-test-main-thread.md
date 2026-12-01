# 01 — Heavy-user fixture и budget test main thread в CI: генератор, сценарии, замер шума CI, известные нарушения

Type: task
Status: open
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
- [ ] Каждый сценарий из «Что строить», пункт 3, есть в budget test-е и печатает p99 и максимум блока main thread.
- [ ] Budget test: сценарий без файла в `test/perf/known/` краснеет на блоке > 200 ms (и на p99 > 50 ms, если CI его
      проверяет); test измерителя на искусственном блоке 300 ms это показывает.
- [ ] Ratchet: для сценария с файлом в `test/perf/known/` test красный, только если максимум или p99 выросли выше
      сохранённых больше чем на 20 % или 20 ms (что больше); упавшее число и число ниже budget-а дают сообщение, а не
      красный. Unit test-ы на все три случая.
- [ ] Замер шума CI сделан (5 прогонов пустого сценария на runner-е Linux); решение «CI проверяет 50 ms и 200 ms» или
      «CI проверяет 200 ms, 50 ms — локально» и числа записаны в «Итог».
- [ ] Числа всех сценариев на сегодняшнем коде — в «Итог»: это baseline Epic-а. Список файлов `test/perf/known/` с
      номерами Ticket-ов — там же.
- [ ] Локальная команда из `package.json` проверяет полный budget (p99 ≤ 50 ms, ни одного блока > 200 ms) и завершается
      сама, без watch.
- [ ] Test проверяет, что в репозиторий fixture-Project-а и в папку Claude test-а ничего не записано.
- [ ] `pnpm lint`, `pnpm typecheck`, `pnpm test` — exit 0; `ci-ok` зелёный на head PR.
