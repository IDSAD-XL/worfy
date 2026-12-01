# 13 — ADR о budget-е main thread и термины в глоссарии

Type: task
Status: claimed 2026-12-01T19:31Z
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
- [ ] Числа ADR совпадают с «Итог» Ticket-ов 01 и 03.
- [ ] В `CONTEXT.md` есть Heavy-user fixture и Main-thread budget (раздел «Tests») и Main-thread block (раздел «App»), с
      определением и `_Avoid_`.
- [ ] `pnpm lint`, `pnpm typecheck`, `pnpm test` — exit 0; `ci-ok` зелёный на head PR.
