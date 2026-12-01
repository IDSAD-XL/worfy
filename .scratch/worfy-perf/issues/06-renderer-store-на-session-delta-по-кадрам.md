# 06 — Renderer: store на каждую Session, delta стриминга по кадрам анимации, раскладка Subagent-ов только изменившейся Session

Type: task
Status: open
Blocked by: 02
Source: [spec.md](../spec.md), «Ticket-ы», строка 6; «Решения владельца», Q1 (часть 4) и Q2 (кадр ≤ 16 ms); «Решения по
реализации» («Модули» → renderer); «Решения по test-ам», Seam 2 и Seam 3; истории 3, 17; «Волны», Wave 3

Кто: агент.

Глубина ревью: high (store, через который идут все события агентов в renderer).

## Что происходит

- Каждое `agent.event`, и каждый `delta` стриминга тоже, заменяет весь объект `logs` и копирует массив событий до
  5000 (`src/renderer/session/store.ts:127`). Просыпаются все подписчики, и `CanvasFind` тоже
  (`src/renderer/find/CanvasFind.tsx`).
- `useSubagentTrees` подписан на все `logs` (`src/renderer/claude-home/subagents.ts:288`): на каждый кусок стриминга он
  строит деревья всех Session заново. `buildSubagentNodes` заново расставляет Node-ы всех Session, с `JSON.stringify`
  на каждый Node, и публикует прямоугольники плоскостей (`src/renderer/canvas/sources/subagents.ts:351`). Это главный
  источник рывков Canvas.
- Ни main (`src/main/broadcast.ts`), ни renderer не копят `agent.event`.
- E2e Ticket-а 02 меряет кадры при стриминге; его baseline — в «Итог» Ticket-а 02.

## Что строить

1. **Store на каждую Session.** Событие одной Session меняет только её запись; подписчик другой Session не
   просыпается. Подписчики берут свою Session по id.
2. **Delta стриминга копятся до кадра анимации:** все `delta` одного кадра применяются одним обновлением store-а.
   Остальные события (конец turn-а, ошибка, вопрос, разрешение) применяются сразу, в своём порядке относительно delta.
3. **Раскладка Subagent-ов — только изменившейся Session.** Деревья и Node-ы других Session берутся из прошлого расчёта
   без копий и без `JSON.stringify`.
4. **Порядок и полнота событий те же:** Transcript, вопросы, разрешения, Context meter, Quiet turn и Find показывают
   то же, что раньше.
5. **Budget** (Q2): e2e кадров Ticket-а 02 — кадр ≤ 16 ms при стриминге на heavy-user fixture (в CI — порог из
   «Итог» Ticket-а 02). Файл `test/perf/known/06-frames-streaming.ts` удалён.

## Где в коде

- `src/renderer/session/store.ts` — store событий Session.
- `src/renderer/session/SessionView.tsx`, `src/renderer/session/Transcript.tsx`, `src/renderer/session/QuestionCard.tsx`,
  `src/renderer/session/PermissionCard.tsx`, `src/renderer/session/McpChip.tsx`,
  `src/renderer/session/SessionStateChip.tsx`, `src/renderer/session/open-requests.ts`,
  `src/renderer/session/cache-lines.ts` — подписчики store-а.
- `src/renderer/session/composer/QuietTurn.tsx`, `src/renderer/session/composer/Pickers.tsx`,
  `src/renderer/session/composer/Queue.tsx`, `src/renderer/session/composer/ContextMeter.tsx` — подписчики store-а.
- `src/renderer/canvas/nodes/SessionNode.tsx`, `src/renderer/integrations/ClaudeServers.tsx`,
  `src/renderer/find/CanvasFind.tsx` — подписчики store-а вне папки Session.
- `src/renderer/claude-home/subagents.ts` — `useSubagentTrees`.
- `src/renderer/canvas/sources/subagents.ts` — `buildSubagentNodes`.
- `test/unit/subagent-trees.test.tsx`, `test/unit/subagent-nodes.test.tsx` — test-ы деревьев и Node-ов.
- `test/unit/session-store.test.ts` — test store-а (новый, если такого нет).
- `test/perf/known/06-frames-streaming.ts` — удалить.
- `docs/features/sessions.md` — если страница описывает, как события доходят до Session view.
- Read only: `test/e2e/frame-budget.spec.ts`, `src/main/broadcast.ts`, `src/renderer/canvas/nodes/OrchestratorNode.tsx`.

## Test-ы

- Unit test store-а: событие Session A не будит подписчика Session B; 50 delta за один кадр — одно обновление; конец
  turn-а после delta применяется после них.
- Unit test деревьев: delta Session A не пересчитывает дерево и Node-ы Session B (те же объекты).
- E2e кадров Ticket-а 02.

## Готово, когда

- [ ] Unit test: событие одной Session не будит подписчиков другой Session.
- [ ] Unit test: все `delta` одного кадра анимации применяются одним обновлением; событие конца turn-а, вопрос и
      разрешение идут сразу и после delta, пришедших раньше них.
- [ ] Unit test: delta Session A оставляет деревья и Node-ы Subagent-ов Session B теми же объектами, без пересчёта.
- [ ] Transcript, вопросы, разрешения, Context meter, Quiet turn и Find показывают то же, что раньше; их test-ы зелёные.
- [ ] E2e кадров Ticket-а 02 на heavy-user fixture: кадр ≤ 16 ms при стриминге (в CI — порог из «Итог» Ticket-а 02);
      файл `test/perf/known/06-frames-streaming.ts` удалён; числа до и после — в «Итог».
- [ ] (вручную) Сделай: в Stable worfy открой большой Project с несколькими Session-ами и деревьями Subagent-ов, запусти
      длинный ответ в одной Session и двигай Canvas, пока она стримит → Должно быть: Canvas двигается без рывков, текст
      ответа идёт плавно, деревья других Session не мигают.
  - needs: mac stable
- [ ] `pnpm lint`, `pnpm typecheck`, `pnpm test` — exit 0; `ci-ok` зелёный на head PR.
