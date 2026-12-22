# 09 — Autopilot пишет `run-stopped`, когда Run не стартовал или его остановку не удалось записать

Type: task
Status: done 2026-12-22T04:39Z
PR: #3248
Branch: audit-2026-12-21-09
Blocked by: —
Source: [spec.md](../spec.md), раздел «Autopilot», находки autopilot-1, autopilot-4

Кто: агент. Глубина review — `medium`. Важность: MED (autopilot-1), LOW (autopilot-4).

## Что происходит

- `src/main/autopilot/run.ts:1430-1435` — `} catch (error) { await this.release(run, true); throw error }`. До этого
  `take()` (`:1466`) уже записал в Journal (журнал Run-а) `run-started`, а `release()` (`:4148`) в Journal не пишет.
- По правилу `src/shared/autopilot/checkpoint.ts:216-217` Journal без `run-stopped` — обрыв (`after: 'crash'`).
  Следующий старт Autopilot в пределах часа сам продолжает Run, который на деле не начинался.
  `docs/features/autopilot-faults.md:143`: Run оборван, «when it has no `run-stopped` at all, as after the app was
  killed» — не после отказа старта.
- `run.ts:4389-4392` — ошибка записи в Journal только пишется в log (`console.error`). Потерянный `run-stopped` читается
  как обрыв по тому же правилу.

## Что делаем

1. В этом `catch` — запись `run-stopped` с причиной отказа старта, когда `run.journal !== null` (образец — `refuse()`
   в `takeOrWait`, `:2373`, пишет `start-refused`).
2. Для `run-stopped` и `run-suspended` — один повтор записи; при второй неудаче `run.message` говорит человеку, что
   остановка не записана и следующий старт может продолжить Run.

## Готово, когда

- [ ] Contract test: `take()` записал `run-started`, затем старт бросает — в Journal есть `run-stopped`; следующий старт
      не продолжает Run сам. До исправления — продолжает (записано в PR).
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/contract/autopilot-faults-restart.test.ts test/contract/autopilot-journal.test.ts --repeats 9` exit 0 · mac - · 12f7123c95f2b027da37472f30c762a432d6f76a
  - evidence: review pass · PR #3229 · - - · fa1c0f942c29b69dd6bd1955cfc3b05ecf07b5f3
- [ ] Contract test: первая запись `run-stopped` бросает, вторая проходит — Journal цел; обе бросают — `run.message`
      показан.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/contract/autopilot-faults-restart.test.ts test/contract/autopilot-journal.test.ts --repeats 9` exit 0 · mac - · 12f7123c95f2b027da37472f30c762a432d6f76a
  - evidence: review pass · PR #3229 · - - · fa1c0f942c29b69dd6bd1955cfc3b05ecf07b5f3
- [ ] gate fast зелёный.

## Тесты

- `test/contract/autopilot-faults-restart.test.ts` — пункт 1 (extend).
- `test/contract/autopilot-journal.test.ts` — пункт 2 (extend).

## Где в коде

- `src/main/autopilot/run.ts` — `catch` после `take()`, `release`, запись в Journal
- `test/contract/autopilot-faults-restart.test.ts`, `test/contract/autopilot-journal.test.ts` — test-ы

## Итог

- Пункт 1: `catch` вокруг `take()` в `start()` пишет `run-stopped` с причиной `start-refused` и текстом ошибки
  (`startFailed` в `run.ts`), потом отпускает всё, что держал Run. До правки тот же test показывал, что после restart-а
  приложения Run продолжался сам (`status: running`).
- Запись идёт по очереди шагов Run-а. Если Session Orchestrator-а закрылась раньше, чем бросил старт, остаётся один
  `run-stopped` с той причиной; если позже — второго тоже нет.
- Ticket-ы, оставленные прошлым Run-ом, не теряются: следующий Run берёт их, хотя между ними был отказ старта.
- Пункт 2: `run-stopped` и `run-suspended` пишутся второй раз через заново открытый Journal: если первая запись оставила
  полстроки (диск полон), вторая ложится отдельной строкой. После второй неудачи сообщение Run-а говорит, что остановка
  не записана и следующий старт worfy может продолжить Run; при отказе старта то же дописано к его ошибке.
- Другие пути отказа проверены чтением: ожидание Orchestrator-а, Start now и продолжение после restart-а уже шли через
  `refuse()`; отказ проверок до `run-started` в Journal ничего не пишет.
- Не тронуто: Stop, пришедший, пока `start()` ещё идёт, Run не находит — в `runs` он попадает после `take()` — и старт
  продолжается. На той же строке в `map.md` стоит непроверенная находка autopilot-5.
- Ветка — `audit-2026-12-21-09`: имя `audit-2026-12-21/09` git не создаёт, пока есть ветка `audit-2026-12-21`.
