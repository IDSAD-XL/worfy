# 315 — Autopilot после перезапуска worfy помнит Stop и правки очереди

Type: task
Status: claimed 2026-12-23T01:50Z
Branch: worfy-polish/315
Blocked by: —
Source: чтение Schedules и Autopilot на main `f936f05b8` агентом Orchestrator-а, 2026-12-23; test на fake agent, который это показывает, красный

Кто: агент. Глубина review — `high`.

## Что происходит

worfy продолжает run Autopilot-а после quit, Update или crash (ADR-0108) по его journal. Три вещи при этом теряются:

1. **Stop забыт.** Человек нажал Stop autopilot во время Wave: в journal `run-stopping`, run ждёт конца хода. worfy закрылся
   раньше и снова запущен в пределах часа. `checkpoint` (`src/shared/autopilot/checkpoint.ts`) `run-stopping` не читает:
   пишется `run-suspended` → `run-continued`, и начинается новая Wave. Run, который остановили, работает дальше без человека.
2. **Правка очереди забыта.** «Remove from queue» и «Add to queue…» во время Wave ждут её конца в памяти (`run.edits`,
   `src/main/autopilot/run.ts`). После перезапуска удалённый Epic снова в очереди и будет запущен, добавленного нет.
   `docs/features/autopilot.md` называет такую потерю только при остановке run-а.
3. **Keep-awake.** Run ждёт сброса Limits через много часов. До перезапуска Mac в таком дальнем ожидании может спать
   (ADR-0097), после него — нет. По чтению: выключение Auto-continue такой run тоже не останавливает.

## Что делаем

1. Run с `run-stopping` без `run-stopped` после старта worfy не продолжается: пишется `run-stopped` (`user-stop`), и человек
   видит его как остановленный. Force stop, прерванный quit-ом, — так же, со своей причиной.
2. Правка очереди пишется в journal, когда её сделали, и переживает quit и crash. Прежняя версия worfy читает такой
   journal без ошибки.
3. Ожидание Limits восстанавливается тем же путём, каким началось.

## Готово, когда

- [ ] Contract test-ы: Stop, затем quit; Stop, затем crash (нет `run-suspended`); Force stop, затем crash. Новой Wave нет, в journal один `run-stopped` с верной причиной.
- [ ] Stop, после которого человек снова запустил тот же Epic, новый run не задевает.
- [ ] Contract test-ы: Remove и Add во время Wave, затем quit и crash; очередь та, которую человек видел. Правка, взятая назад до перезапуска, не возвращается.
- [ ] Contract test: дальнее ожидание Limits после перезапуска отпускает keep-awake; Auto-continue выключен — run ведёт себя, как без перезапуска.
- [ ] Journal прежней версии читается как раньше; `journal` в `docs/features/autopilot.md` и `docs/features/ru/autopilot.md` обновлён.
- [ ] Mutant-ы красные, по одному на каждую из трёх причин и на crash без `run-suspended`.
- [ ] CI PR-а зелёный.

## Где в коде

- `src/shared/autopilot/checkpoint.ts`, `src/shared/autopilot/journal.ts`
- `src/main/autopilot/run.ts` — `recordQuit`, `suspendEnd`, `applyEdits`, продолжение после старта, `LimitsWait`
- `src/shared/autopilot/cycle.ts`
