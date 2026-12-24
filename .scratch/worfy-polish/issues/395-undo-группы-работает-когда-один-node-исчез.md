# 395 — ⌘Z после «Tidy up» возвращает остальные Node-ы, когда один из них исчез

Type: task
Status: claimed 2026-12-24T17:40Z
Branch: worfy-polish/395
Blocked by: None — can start immediately
Source: чтение кода 2026-12-24, подтверждено красным test-ом (scan canvas, 4): worfy-orch/scans/canvas/scan-undo-group.test.ts

Кто: агент. Глубина review — `low`.

## Что происходит

«Tidy up» или перенос группы двигает много Node-ов одним шагом. Потом один из них исчезает из Layout (Browser, открытый Session, которую убрал автоархив или агент). ⌘Z называет
исчезнувший Node, main отказывает всей операции (`src/main/layout/store.ts:129`), `History.run` выбрасывает шаг и пишет только в консоль: прежние места всех остальных потеряны.

## Что делаем

- Undo и redo группы пропускают Node-ы, которых в Layout уже нет, остальные возвращают на место. Правило «Nodes never overlap» остаётся.
- Шаг, который main всё же отклонил, говорит об этом toast-ом с причиной.

## Готово, когда

- [ ] Test-ы на undo и redo без одного Node-а и на отказ с toast-ом, красные без исправления.
- [ ] Прежние test-ы Canvas зелёные, mutant-ы красные. `docs/features/canvas.md` говорит то же, что код.
- [ ] CI PR-а зелёный.

## Где в коде

- `src/renderer/canvas/history.ts`
- `docs/features/canvas.md`
