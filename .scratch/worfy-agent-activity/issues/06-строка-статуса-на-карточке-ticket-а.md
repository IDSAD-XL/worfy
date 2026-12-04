# 06 — Строка статуса на карточке Ticket-а через Binding, в любом режиме: Autopilot run, ручная волна, Session, привязанная вручную

Type: task
Status: open
Blocked by: 03, 04
Source: [spec.md](../spec.md), «Ticket-ы», 6; «Решение», пункт 5; «Решения владельца», 2026-12-04, ответ на вопрос 1
(«статус всегда должен быть вне зависимости от того автопилот это или нет»); «Решено советником» («Карточка Ticket-а»);
«Решения по реализации» («Строка на карточке Ticket-а»); «Решения по test-ам», Seam 3 и Seam 4; истории 23, 24;
«Риски» («Binding может не появиться»); «Волны», Wave 3

Кто: агент. Глубина ревью — `medium`.

## Что происходит

- Карточка Ticket-а весь ход стоит на Implementing; что делает агент, на ней не видно.
- Binding связывает Session или Subagent с Ticket-ом (`docs/features/concepts.md`, Binding). Он выводится из признаков
  в работе агента или ставится человеком вручную. У Ticket-а их может быть несколько: реализация, review, rework.
- Высоту карточки считает `src/renderer/canvas/ticket-card.ts`.

## Что строить

1. Карточка Ticket-а показывает строку статуса агента, который работает над этим Ticket-ом сейчас. Агент берётся из
   Binding в любом режиме: Autopilot run, ручная волна, Session, привязанная вручную. Нового источника связи нет.
2. Строка — из модуля Ticket-а 02, та же, что у Session (Ticket 03) или Subagent-а (Ticket 04).
3. Работают двое — строка того, чей шаг новее, и «+1».
4. Работающего агента нет — строки нет, карточка выглядит как сейчас.
5. Высота карточки учитывает строку.

## Где в коде

- `src/renderer/canvas/nodes/TicketNode.tsx` — карточка Ticket-а
- `src/renderer/canvas/ticket-card.ts` — высота карточки
- `src/renderer/binding/store.ts` и `src/renderer/canvas/sources/workflow-bindings.ts` — Binding в renderer
- `src/main/claude-home/binding-signals.ts` — признаки, из которых выводится Binding
- `test/unit/ticket-card.test.tsx` — component test-ы карточки
- `test/fixtures/agent-scripts/` — сценарии fake agent для e2e

## Готово, когда

- [ ] Component test-ы карточки: один работающий агент — его строка; двое — строка того, чей шаг новее, и «+1»; ни
      одного — карточка как до Ticket-а.
- [ ] Test высоты: карточка со строкой не обрезает строку и не налезает на соседей.
- [ ] e2e на fake agent: в ручной волне, без Autopilot, карточка Ticket-а показывает строку его Session; Session,
      привязанная вручную, тоже даёт строку.
- [ ] `pnpm lint`, `pnpm typecheck`, `pnpm test` — exit 0; `ci-ok` зелёный на head PR.
