# 22 — Schedules: Resume обнуляет серию ошибок; дата запуска не теряется при выходе и ошибке

Type: task
Status: open
Blocked by: —
Source: [spec.md](../spec.md), раздел «Schedules», находки schedules-1, schedules-2, schedules-3; [ADR-0118](../../../docs/adr/0118-schedules.md)

Кто: агент. Глубина review — `low`. Важность: LOW (schedules-1 понижена перекрёстной проверкой с MED; schedules-2 и
schedules-3 перечитаны).

## Что происходит

- `src/main/schedules/scheduler.ts:524` — `if (failuresInRow(this.deps.store.history(scheduleId)) < FAILURES_TO_PAUSE)
  return`. `failuresInRow` (`:176`) считает по всей истории, а Resume (`src/main/schedules/store.ts:227`) меняет только
  `paused` и `handledUntil`. После Resume три старых ошибки и одна новая снова ставят Schedule на паузу.
  `docs/features/schedules.md:229`: пауза — после трёх неудачных run-ов подряд.
- `scheduler.ts:472` — при выходе из worfy (`QUITTING`) дата, уже помеченная обработанной, не получает строки Missed.
- `scheduler.ts:427-430` — `markHandled` идёт до `stateOf` и `history`, которые могут бросить: дата помечена, а нет ни
  run-а, ни Missed. `schedules.md:239-240` обещает строку «Missed (N)» с причиной «worfy closed».

## Что делаем

1. Resume записывает `resumedAt`; `failuresInRow` не считает строки истории старше него.
2. При `QUITTING` — строка Missed с причиной «worfy closed».
3. `markHandled` — после постановки в очередь или записи Missed; при ошибке между ними — Missed.

## Готово, когда

- [ ] Unit test: три ошибки → пауза → Resume → одна ошибка — Schedule не на паузе; ещё две — на паузе.
- [ ] Unit test: выход во время обработки даты — в истории Missed «worfy closed».
- [ ] Unit test: `history` бросает после выбора даты — дата не помечена обработанной или есть Missed.
- [ ] gate fast зелёный.

## Тесты

- `test/unit/schedule-scheduler.test.ts` — пункты 1–3 (extend).

## Где в коде

- `src/main/schedules/scheduler.ts` — `failuresInRow`, `dealWith`, `QUITTING`
- `src/main/schedules/store.ts` — `resume`, поле `resumedAt`
- `test/unit/schedule-scheduler.test.ts` — test-ы
- `docs/features/schedules.md` — пауза после ошибок, если правило Resume нужно назвать
