# 395 — ⌘Z после «Tidy up» возвращает остальные Node-ы, когда один из них исчез

Type: task
Status: done 2026-12-24T19:35Z
PR: #3405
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

- [x] Test-ы на undo и redo без одного Node-а и на отказ с toast-ом, красные без исправления.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/unit/history.test.ts --repeats 9` exit 0 · mac - · 6ce05c743c552f596080ca6b76561acec03822e8
- [x] Прежние test-ы Canvas зелёные, mutant-ы красные. `docs/features/canvas.md` говорит то же, что код.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs <180 test files of the Canvas and the Layout>` exit 0, 10 mutants red, `pnpm lint` exit 0 · mac - · 6ce05c743c552f596080ca6b76561acec03822e8
- [ ] CI PR-а зелёный.
  - evidence: review pass · PR #3398 · - - · 01de3a0eb60025b3ba79f22d7fb5edf55415cd35

## Где в коде

- `src/renderer/canvas/history.ts`
- `docs/features/canvas.md`

## Итог

- **Группа без исчезнувших Node-ов.** ⌘Z и ⇧⌘Z одного `moveMany` («Tidy up», «Arrange by Epic», перенос выделения) называют main только те Node-ы,
  которые есть в Layout; остальные возвращаются на место. main проверяет группу так же строго, `store.ts` не менялся.
- **Node исчез, пока main отвечал.** main отказывает всей группе и ничего не двигает. Тогда worfy читает Layout у самого main (а если его не прочитать,
  берёт копию окна), убирает исчезнувшие и отправляет ещё раз. Если все на месте, отказ был по другой причине, и повтора нет.
- **Не осталось ни одного Node-а.** Выбрано: сказать об этом. Шаг выбрасывается, main ничего не получает, toast «Undo did not finish: the Nodes it moved
  are no longer on the Canvas»; следующее ⌘Z берёт шаг ниже. Молчаливый переход отменил бы другой шаг без объяснения.
- **Отказ main виден.** Toast вида `error`: «Undo did not finish: <причина>» или «Redo did not finish: <причина>», один на Project. «Did not finish»,
  потому что у жеста из нескольких операций остальные части к этому времени уже отменены.
- **Node вернулся** (Restore из Trash), пока шаг в истории: шаг помнит всю группу, поэтому следующий ⇧⌘Z или ⌘Z двигает его вместе с остальными. Сам
  по себе вернувшийся Node стоит там, где его вернул Restore. То же верно для redo после undo, прошедшего без него.

Что стоит знать:

- Node, который удалил другой экран, по-прежнему выбрасывает весь шаг с toast-ом «Not undone: this Node was changed on another screen» (ADR-0053).
- Причина приходит словами main, в них бывает id Node-а, а не его название.

10 mutant-ов, все красные. gate fast не запускался: полный run делает CI.
