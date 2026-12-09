# 08: Входы в Sequence — ход в OpenedSession, Run history и Work track

Type: task
Status: claimed 2026-12-09T08:24Z
Blocked by: 05
Source: [spec.md](../spec.md), «Ticket-ы», 8; «Решение», 7; «Решения по реализации» («`OpenedSession`»); «Решения по
test-ам», e2e; история 4; «Риски» («Ручная волна без Run history»); «Волны», Wave 4

Кто: агент. Глубина ревью — `medium`.

## Что происходит

- `OpenedSession` — Node, Project и Session, без хода (`src/renderer/session/navigation.ts`).
- Run history внутрь хода не заходит: вкладка Links детальной панели (`src/renderer/flight-recorder/DetailPanel.tsx`,
  `Links`) открывает transcript с конца.
- Work track: Span panel хода Session или Subagent-а (`src/renderer/work-track/SpanPanel.tsx`) кнопки в Sequence не
  имеет.
- У волны, запущенной вручную, Run history нет: её входы — Session view и Work track.

## Что строить

1. `OpenedSession` получает ход: время начала или id сообщения; Session view открывает Sequence на этом ходе и
   прокручивает к разделу.
2. Run history, вкладка Links: Sequence открывается на ходе выбранного хода Orchestrator-а или агента и прокручивается к
   его разделу.
3. Work track, Span panel хода Session или Subagent-а: кнопка «Open in Sequence».
4. «Back» из Sequence возвращает туда, откуда открыли, как у других входов в Session view.

## Где в коде

- `src/renderer/session/navigation.ts` — `OpenedSession`, ход
- `src/renderer/flight-recorder/DetailPanel.tsx`, `src/renderer/flight-recorder/open.ts` — вход из Links
- `src/renderer/work-track/SpanPanel.tsx` — «Open in Sequence»
- `src/renderer/session/SessionView.tsx` — открыть Sequence на ходе
- `test/unit/flight-recorder-detail.test.tsx`, `test/unit/work-track-panel.test.tsx`, `test/unit/view-return.test.tsx`
- `test/e2e/flight-recorder-detail.spec.ts` — Run history → Links → Sequence на нужном разделе

## Test-ы

- Component: Links открывает Sequence с ходом и разделом; Span panel — «Open in Sequence»; «Back» возвращает назад.
- e2e на fake agent: Run history → Links → Sequence на нужном разделе.

## Готово, когда

- [ ] Component test-ы входов зелёные.
- [ ] e2e Run history → Links → Sequence зелёный в `ci-ok`.
- [ ] `pnpm lint`, `pnpm typecheck`, `pnpm test` — exit 0; `ci-ok` зелёный на head PR.
- [ ] (вручную) Сделай: в Stable worfy в Run history выбери ход Orchestrator-а и открой его из Links → Должно быть:
      Sequence на этом ходе, прокручен к разделу.
  - needs: mac stable
