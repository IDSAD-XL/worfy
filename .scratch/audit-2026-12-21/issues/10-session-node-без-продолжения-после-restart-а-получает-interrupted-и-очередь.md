# 10 — Session Node, которую не удалось продолжить после restart-а, получает «Interrupted by restart» и сохраняет очередь

Type: task
Status: claimed 2026-12-22T02:21Z
Branch: audit-2026-12-21-10
Blocked by: —
Source: [spec.md](../spec.md), раздел «Session-ы и restart», находки session-3, session-4

Кто: агент. Глубина review — `medium`. Важность: MED (session-3), LOW (session-4).

## Что происходит

- `src/main/agent/continuity.ts:782-786` — `await this.deps.node(project.id, record.nodeId, sessionId)` без `try`.
  `NodeSessions.started` (`src/main/agent/node-sessions.ts:392`) бросает «did not start». Цикл (`continuity.ts:587-591`)
  ловит это как `'skipped'` и пишет только в log: ни `deps.interrupted`, ни chip, очередь и сообщение restart-а пропадают.
- `docs/features/sessions.md:57-58`: Session Node, которая не продолжилась, показывает chip **Interrupted by restart** с
  причиной и **Continue**.
- `continuity.ts:694` — запись с `vendorSessionId === null` уходит в `done('skipped', …)` до `queueEntries(record.queue)`:
  продолжать нечего, но очередь тоже пропадает (`sessions.md:39`: «The queue comes back as it was»).

## Что делаем

1. Вызов `deps.node` в `try`; в `catch` — та же ветка, что «not continued» (`:758-775`): `interrupted(project.id,
   nodeId, { reason, sessionId, delivery })` и chip, очередь остаётся на hold.
2. Для записи без `vendorSessionId`: Session Node получает отметку Interrupted с её очередью на hold; Orchestrator —
   `waitingOf(record)`, как у прочих не продолженных.

## Готово, когда

- [ ] Contract test: `node()` бросает при продолжении — Session Node с chip «Interrupted by restart», причина в
      tooltip, очередь и сообщение restart-а на hold. До исправления — отметки нет (записано в PR).
- [ ] Unit test: запись без `vendorSessionId` с очередью из двух сообщений — очередь возвращена на hold.
- [ ] gate fast зелёный.

## Тесты

- `test/contract/continuity.test.ts` — пункт 1 (extend).
- `test/unit/continuity-rules.test.ts` — пункт 2 (extend).

## Где в коде

- `src/main/agent/continuity.ts` — продолжение Session Node, ветка «not continued», запись без `vendorSessionId`
- `test/contract/continuity.test.ts`, `test/unit/continuity-rules.test.ts` — test-ы
