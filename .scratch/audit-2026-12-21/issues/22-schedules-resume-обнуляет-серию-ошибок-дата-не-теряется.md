# 22 — Schedules: Resume обнуляет серию ошибок; дата запуска не теряется при выходе и ошибке

Type: task
Status: done 2026-12-22T04:39Z
PR: #3248
Branch: audit-2026-12-21-22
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
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/unit/schedule-scheduler.test.ts test/unit/schedule-store.test.ts --repeats 9` exit 0 · mac - · 4807a82f9f7d3b0f4d5b776111eb8c2387316b4a
  - evidence: review pass · PR #3233 · - - · fa1c0f942c29b69dd6bd1955cfc3b05ecf07b5f3
- [ ] Unit test: выход во время обработки даты — в истории Missed «worfy closed».
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/unit/schedule-scheduler.test.ts test/unit/schedule-store.test.ts --repeats 9` exit 0 · mac - · 4807a82f9f7d3b0f4d5b776111eb8c2387316b4a
  - evidence: review pass · PR #3233 · - - · fa1c0f942c29b69dd6bd1955cfc3b05ecf07b5f3
- [ ] Unit test: `history` бросает после выбора даты — дата не помечена обработанной или есть Missed.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/unit/schedule-scheduler.test.ts test/unit/schedule-store.test.ts --repeats 9` exit 0 · mac - · 4807a82f9f7d3b0f4d5b776111eb8c2387316b4a
  - evidence: review pass · PR #3233 · - - · fa1c0f942c29b69dd6bd1955cfc3b05ecf07b5f3
- [ ] gate fast зелёный.

## Тесты

- `test/unit/schedule-scheduler.test.ts` — пункты 1–3 (extend).

## Где в коде

- `src/main/schedules/scheduler.ts` — `failuresInRow`, `dealWith`, `QUITTING`
- `src/main/schedules/store.ts` — `resume`, поле `resumedAt`
- `test/unit/schedule-scheduler.test.ts` — test-ы
- `docs/features/schedules.md` — пауза после ошибок, если правило Resume нужно назвать

## Итог

- Пункт 1: Resume пишет `resumedAt` в запись Schedule-а; `failuresInRow` пропускает run-ы, которые закончились не позже
  него. Поле необязательное: файл прежней сборки читается, до первого Resume счёт прежний. Схема записи лежит в
  `src/shared/schedules/schedule.ts` — этого файла в «Где в коде» не было.
- Пункт 2: строку «Missed (1)», worfy closed, пишет `stop()`, а не `launch`: `stop()` зовёт `will-quit`, и до очереди
  даты процесс может не дожить. Строку получает дата, чей run ждёт очереди или ещё проверяется (строки в истории нет).
  Run now, удалённый и поставленный на паузу Schedule строки не получают, как и раньше.
- Пункт 3: `markHandled` идёт после чтения истории и записи Missed, но непосредственно перед постановкой в очередь, а не
  после неё: постановка упасть не может, а при ошибке `markHandled` после постановки дата получила бы второй run при
  повторе. При ошибке до отметки дата остаётся к исполнению, её повторяют через минуту (`RETRY_MS`); повтор не добавляет
  вторую строку Missed.
- Ветка — `audit-2026-12-21-22`: имя `audit-2026-12-21/22` git не создаёт, пока есть ветка `audit-2026-12-21`.
