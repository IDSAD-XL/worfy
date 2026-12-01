# 13 — ADR о budget-е main thread и термины в глоссарии

Type: task
Status: done 2026-12-01T20:45Z
PR: #2497
Branch: worfy-perf/13
Blocked by: 01, 03
Source: [spec.md](../spec.md), «Ticket-ы», строка 13; «Решения владельца», Q2 и Q4; «Решено Orchestrator-ом» («Как
мерить блок main thread», «Шум CI решает замер», «Список известных нарушений», «Метка задачи watchdog-а»); «Решения
по реализации» («ADR»); истории 10, 13; «Волны», Wave 2

Кто: агент.

Глубина ревью: low (только документы).

## Что происходит

- Budget main thread есть в spec и в test-е Ticket-а 01, но не как правило worfy. Следующий Ticket другого Epic-а
  может снова читать файлы на каждый опрос, и узнает об этом только из красного budget test-а.
- В `CONTEXT.md` нет слов heavy-user fixture, budget main thread и блок main thread. Раздел «Tests» глоссария уже
  держит такие слова (Fault scenario, Recovery invariant).

## Что строить

1. **ADR** (номер даёт Orchestrator в брифе; правила — `rules-adr.md` Profile-а). Что решено:
   - budget main thread: p99 ≤ 50 ms и ни одного блока > 200 ms на heavy-user fixture; кадр renderer-а ≤ 16 ms при
     стриминге (Q2);
   - что проверяет CI, а что локальная команда, — по замерам шума Ticket-ов 01 и 02;
   - тяжёлое чтение transcript-ов — в worker индекса transcript-ов; обновления в renderer — push через общий
     scheduler, а не опрос на каждую Session (Q1);
   - ratchet известных нарушений `test/perf/known/`: файл хранит измеренное число, test красный только при росте
     выше него с запасом шума, кто снижает число и кто удаляет файл; что это не карантин;
   - watchdog: порог 200 ms, метки задач, log только на Machine (Q4).
2. **Термины в `CONTEXT.md`** (английские, с определением и `_Avoid_`, как соседние):
   - Heavy-user fixture — раздел «Tests»;
   - Main-thread budget — раздел «Tests»;
   - Main-thread block — раздел «App»: то, что считает Settings → Diagnostics.
3. Числа и решения берутся из «Итог» Ticket-ов 01 и 03, а не из spec, если замер их поменял.

## Где в коде

- `docs/adr/` — новый ADR, номер из брифа.
- `CONTEXT.md` — три термина.
- Read only: `.scratch/worfy-perf/issues/01-heavy-user-fixture-и-budget-test-main-thread.md`,
  `.scratch/worfy-perf/issues/03-watchdog-main-thread-и-settings-diagnostics.md`, `docs/adr/0005-worfy-own-state-inventory.md`.

## Test-ы

- `pnpm lint` (проверки документов) — exit 0.

## Готово, когда

- [ ] ADR с номером из брифа записывает budget main thread и кадра, пороги CI и локальной команды, worker и push как
      правило, ratchet известных нарушений и watchdog; вторая строка — «Дата: … Статус: принят.».
  - evidence: commit pass · worfy-perf/13: ADR-0116 on the main-thread budget, glossary terms, ratchet margin text · - - · 86fab2d41
  - evidence: review pass · PR #2497 · - - · 234f2157c64f8a22aa02c907541ccb3823fb1f41
- [ ] Числа ADR совпадают с «Итог» Ticket-ов 01 и 03.
  - evidence: commit pass · worfy-perf/13: ADR-0116 on the main-thread budget, glossary terms, ratchet margin text · - - · 86fab2d41
  - evidence: review pass · PR #2497 · - - · 234f2157c64f8a22aa02c907541ccb3823fb1f41
- [ ] В `CONTEXT.md` есть Heavy-user fixture и Main-thread budget (раздел «Tests») и Main-thread block (раздел «App»), с
      определением и `_Avoid_`.
  - evidence: commit pass · worfy-perf/13: ADR-0116 on the main-thread budget, glossary terms, ratchet margin text · - - · 86fab2d41
  - evidence: review pass · PR #2497 · - - · 234f2157c64f8a22aa02c907541ccb3823fb1f41
- [ ] `pnpm lint`, `pnpm typecheck`, `pnpm test` — exit 0; `ci-ok` зелёный на head PR.
  - evidence: test-run pass · `pnpm lint && pnpm typecheck && pnpm test` exit 0 · mac - · e9183bd0c
  - evidence: ci-check pass · https://github.com/IDSAD-XL/worfy/actions/runs/46733634958/job/142954592430 · ci - · 234f2157c64f8a22aa02c907541ccb3823fb1f41

## Итог

- **ADR-0116** — `docs/adr/0116-main-thread-budget.md`. Номер взят по preflight (наибольший на `origin/main` и в ветках
  `origin/*` — 0115); открытые PR (#2495, #2494, #2493, #2052) файлов в `docs/adr/` не меняют. ADR описывает правило,
  каким его влили Ticket-ы 01 и 03: budget 50 / 200 ms на эталонном runner-е (run 46697301979, скорость 14,5 ms);
  budget умножается на скорость машины в пределах 1–2; ratchet `test/perf/known/` с запасом 50 % или 25 ms; лучший из
  трёх прогонов только после красного; CI проверяет 50 ms и 200 ms по замеру шума; worker и push как правило; watchdog
  Ticket-а 03 (порог 200 ms, метки через `AsyncLocalStorage`, log 1 MiB × 4, Settings → Diagnostics). Числа сверены с
  `test/contract/perf/budget.ts`, `src/main/perf/watchdog.ts` и «Итог» Ticket-ов 01 и 03.
- **Кадр 16 ms** записан как правило (Q2, Q-a). Решение «что проверяет CI, а что локальная команда» для кадра — за
  замером Ticket-а 02, который ещё не влит; ADR говорит, что оно дописывается разделом `## Amendments`.
- **Запас ratchet-а.** Абзац «Ratchet известных нарушений» spec-а и пункт «Ratchet» в «Готово, когда» Ticket-а 01
  теперь говорят 50 % или 25 ms, со старым числом рядом: Orchestrator принял изменение 2026-12-01 после CI run
  46706889574 — на runner-е в 1,5 раза медленнее эталона 20 % / 20 ms давал красный без регрессии.
- **`CONTEXT.md`.** Heavy-user fixture и Main-thread budget — раздел «Tests»; Main-thread block — раздел «App». У каждого
  определение и `_Avoid_`.
- **Проверено:** `pnpm lint && pnpm typecheck && pnpm test` — exit 0 (1017 файлов test-ов прошли, 7 пропущены);
  `story-check` Code story — exit 0. Gate fast — exit 0, но с `[gate] nothing ran (fast)`: diff не трогает пакетов,
  которые gate проверяет; поэтому вердикт — `commands.verify` выше.
- **ADR-0005, Amendment 2026-12-01** (по слову Orchestrator-а в этом PR): `<WORFY_DATA_DIR>/diagnostics/main-thread.log`
  watchdog-а Ticket-а 03 (PR #2490) — в списке собственных файлов worfy, ротация 1 MiB × 4. В «Итог» Ticket-а 01 пункт
  «Цена» теперь говорит, что пункт «Ratchet» и spec обновил этот Ticket.
