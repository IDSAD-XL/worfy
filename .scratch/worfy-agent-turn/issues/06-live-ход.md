# 06: Live-ход — Sequence растёт по событиям, шаги background Subagent-ов

Type: task
Status: open
Blocked by: 05 (ещё worfy-agent-activity/05 — закрыт 2026-12-04 в PR #2624)
Source: [spec.md](../spec.md), «Ticket-ы», 6; «Решение», 4; «Решения по реализации» («Live-ход»); «Решения по
test-ам», e2e; истории 3, 6, 7; «Риски» («Объём», «Связь с `worfy-agent-activity`»); «Волны», Wave 4; критик,
возражение 1; просьба Product Session [для Orchestrator-а](../../../docs/product/affectui/для-orchestrator-а-worfy-agent-turn.md),
«Связи с другими Epic-ами»

Кто: агент. Глубина ревью — `medium`.

## Что происходит

- Шаги background Subagent-ов приходят в поток Session и после конца хода Claude Code (spike
  `worfy-agent-activity/01`, #2607); у Codex — notification-ы app-server-а с `threadId` Subagent-а.
- Store Session держит 5000 событий главного потока (`KEEP_EVENTS`, `src/renderer/session/store.ts:70`) и у каждого
  Subagent-а свой список `steps[id]` — последние 100 событий, не больше 20 списков (`worfy-agent-activity/05`).
  Самый большой ход замера — больше 11 000 событий с шагами Subagent-ов.
- Строка статуса — модуль `src/renderer/session/agent-status.ts` (`worfy-agent-activity/02`, #2603).
- Fake agent даёт каждому вызову свой ответ (`src/main/agent/fake-query.ts:490-494`): parallel-вызовов у него нет.

## Что строить

1. Открытый Sequence на идущем ходе растёт по событиям потока: новые вызовы, ответы, разделы, отчёты Subagent-ов.
2. Шаги background Subagent-ов — из списка шагов store Ticket-а `worfy-agent-activity/05`. Пока открыт Sequence, этот
   список держит все шаги текущего хода, с пределом и сворачиванием повторов; своего списка Ticket не строит.
3. Ожидание человека live: пунктир растёт, пока Session ждёт permission или ответа.
4. В конце хода — строка статуса из `agent-status.ts`.
5. Script fake agent-а умеет parallel-вызовы (несколько `tool_use` одного ответа, ответы вперемешку).

## Где в коде

- `src/renderer/session/store.ts` — список шагов Subagent-а на время открытого Sequence
- `src/renderer/session/agent-status.ts` — строка статуса, только вызов
- `src/renderer/agent-turn/` — live-обновление вида Ticket-а 05
- `src/main/agent/fake-query.ts`, `test/fixtures/agent-scripts/` — parallel-вызовы в script
- `test/unit/session-store.test.tsx`, `test/unit/subagent-steps.test.tsx`, `test/unit/agent-status.test.tsx`
- `test/unit/sequence-live.test.tsx` (новый)
- `test/e2e/session-view.spec.ts` — live-ход с background Subagent-ом и ожиданием permission

## Test-ы

- Unit: live-модель на потоке событий — вызов, ответ, отчёт Subagent-а после `result`, ожидание permission; список
  шагов держит все шаги хода, пока открыт Sequence, и отпускает до 100 после закрытия; предел и сворачивание повторов.
- e2e на fake agent: Session view → Sequence → live-ход с background Subagent-ом, parallel-вызовами и ожиданием
  permission.

## Готово, когда

- [ ] Unit test-ы live-хода и списка шагов зелёные; test-ы `worfy-agent-activity/05` (`subagent-steps`,
      `session-store`) зелёные.
- [ ] e2e live-хода с background Subagent-ом и ожиданием permission зелёный в `ci-ok`.
- [ ] `pnpm lint`, `pnpm typecheck`, `pnpm test` — exit 0; `ci-ok` зелёный на head PR.
- [ ] (вручную) Сделай: в Stable worfy запусти в Session задачу с background Subagent-ом и открой Sequence → Должно быть:
      шаги Subagent-а появляются по ходу, и после ответа агента тоже; в конце хода — строка статуса.
  - needs: mac stable
