# 10 — Session Node, которую не удалось продолжить после restart-а, получает «Interrupted by restart» и сохраняет очередь

Type: task
Status: done 2026-12-22T03:05Z
PR: #3235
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
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/contract/continuity.test.ts` exit 0 · mac - · a36ef0496e5ce9069e5104025502f8803ce5d9eb
  - evidence: review pass · PR #3226 · - - · 0ad8459fca5dee88d49b5618ac905ae427d260f5
- [ ] Unit test: запись без `vendorSessionId` с очередью из двух сообщений — очередь возвращена на hold.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/unit/continuity-rules.test.ts` exit 0 · mac - · a36ef0496e5ce9069e5104025502f8803ce5d9eb
  - evidence: review pass · PR #3226 · - - · 0ad8459fca5dee88d49b5618ac905ae427d260f5
- [ ] gate fast зелёный.

## Тесты

- `test/contract/continuity.test.ts` — пункт 1 (extend).
- `test/unit/continuity-rules.test.ts` — пункт 2 (extend).

## Где в коде

- `src/main/agent/continuity.ts` — продолжение Session Node, ветка «not continued», запись без `vendorSessionId`
- `test/contract/continuity.test.ts`, `test/unit/continuity-rules.test.ts` — test-ы

## Итог

- Пункт 1: `deps.node` в `try`. Отказ (Resume отклонён, процесс не стартовал, Session закрылась сразу) даёт chip
  «Interrupted by restart» с текстом ошибки; Continue отдаёт сообщение restart-а и очередь по одному разу. До правки
  исход был `skipped`, отметки не было. При снятии паузы отметку, как и раньше, ставит `resume()`.
- Очередь в пункте 1 хранится в отметке и возвращается такой, какой была: не стоявшая на hold идёт следом за сообщением
  restart-а, как у прочих не продолженных.
- Пункт 2: Session Node без `vendorSessionId` получает chip, Continue начинает новый разговор, очередь на hold, ничего
  не отправляется. Orchestrator получает очередь обратно на hold; на паузе Project-а, при претензии Run-а или когда он не
  открылся, очередь ждёт следующего случая и остаётся в `live-sessions.json`.
- Вне списка файлов: `src/main/agent/node-sessions.ts`, одна строка. `sessionId` в view не может быть пустым, поэтому у
  Node без session в нём стоит то же временное `starting-<node>`, что и при старте.
- Не закрыто: в Project panel кнопка Continue ищет Node по id session и такой Node не находит (`in-work-sources.ts`,
  `sessionNodeOf`): она показывает ошибку, данные не теряются, Continue на самом Node работает.
- Ветка — `audit-2026-12-21-10`: имя `audit-2026-12-21/10` git не создаёт, пока есть ветка `audit-2026-12-21`.
