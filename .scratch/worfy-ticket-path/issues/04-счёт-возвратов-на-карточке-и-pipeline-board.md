# 04 — Счёт возвратов: `↺N` на карточке Ticket-а и `Rework ×N` на Pipeline board

Type: task
Status: claimed 2026-12-04T22:50Z
Branch: worfy-ticket-path/04
Blocked by: 01, 03
Source: [spec.md](../spec.md), «Ticket-ы», 4; «Решение», пункт 2; «Решения по реализации» («Карточка»); «Решения по
test-ам», Seam 3; истории 1, 9, 15; «Волны», Wave 3; [записка для
Orchestrator-а](../../../docs/product/affectui/для-orchestrator-а-worfy-ticket-path.md), «Карточка, Ticket 4»

Кто: агент. Глубина ревью — `medium`.

## Что происходит

- Карточка показывает текущую Stage и флаг `↺` без счёта (`src/renderer/pipeline/Stepper.tsx`). В модели только
  `rework: boolean` (`src/shared/workflow/pipeline.ts`).
- Высоту карточки считает `src/renderer/canvas/ticket-card.ts`, функция `stepperHeight`: ширина флага `↺` без числа.
- Pipeline board показывает `Rework` без счёта (`src/renderer/pipeline/PipelineBoard.tsx`).

## Что строить

1. Флаг `↺` на карточке становится `↺N`, где N — число возвратов из пути (Ticket 01) по данным reader-а (Ticket 03).
2. На Pipeline board — `Rework ×N`.
3. `stepperHeight` учитывает ширину числа в `↺N`.
4. Пока reader не прочёл путь, карточка показывает `↺`, как сейчас.
5. Подпись для screen reader-а называет число возвратов словами.

## Где в коде

- `src/renderer/pipeline/Stepper.tsx` — флаг `↺`
- `src/renderer/canvas/ticket-card.ts` — `stepperHeight`, ширина флага
- `src/renderer/pipeline/PipelineBoard.tsx` — `Rework` на Pipeline board
- `src/shared/workflow/pipeline.ts` — `rework`
- `test/unit/ticket-card.test.tsx`, `test/unit/pipeline-board.test.tsx` — component test-ы

## Готово, когда

- [ ] Component test-ы: `↺N` на карточке с числом возвратов; `Rework ×N` на Pipeline board; до чтения пути — `↺`.
- [ ] Test высоты: карточка с `↺12` не обрезает флаг и не меняет высоту у Ticket-а без возвратов.
- [ ] axe без нарушений; число возвратов есть в подписи.
- [ ] `pnpm lint`, `pnpm typecheck`, `pnpm test` — exit 0; `ci-ok` зелёный на head PR.
