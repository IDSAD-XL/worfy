# 14 — Сообщение, ждущее старта процесса, не пропадает при сбое resume и при выходе из worfy

Type: task
Status: open
Blocked by: —
Source: [spec.md](../spec.md), раздел «Session-ы и restart», находки session-2, session-1; masking-2 (не подтверждена, остался устаревший комментарий)

Кто: агент. Глубина review — `low`. Важность: LOW (обе понижены перекрёстной проверкой).

## Что происходит

- `src/main/agent/session.ts:1317` — `fail()` делает `run.waiting.length = 0`. До этого `deliver()` (`:1094-1098`)
  уже показал строку сообщения и положил его в `run.waiting`. Если resume не удался, сообщение видно в Session view,
  но агенту не ушло и в очередь не вернулось. `docs/features/sessions.md:194`: сбой держит очередь, ничего не уходит до
  «Send queued».
- `src/main/quit-grace.ts:412-414` — `live.stop(); await live.settled()` идёт до `registry?.haltAll(…)`.
  `src/main/agent/live-sessions.ts:300` пишет очередь только из событий `queue`, `run.waiting` туда не попадает: при
  выходе во время старта процесса сообщение теряется (`sessions.md:39`: «The queue comes back as it was»).
- `session.ts:565` — комментарий `maskingId` «null while a resumed one waits for `init`» устарел: у продолженной
  Session `sdkSessionId = resume` (`:362`), `maskingId()` не бывает null (находка masking-2 из-за него и возникла).

## Что делаем

1. `fail()` возвращает `run.waiting` в начало очереди, которая и так ставится на hold, вместо обнуления.
2. Снимок очереди Session включает `run.waiting` (в событии `queue` или отдельным полем), и `live-sessions.ts` пишет его
   в `queue.items`.
3. Комментарий у `maskingId` говорит, когда id на деле null (никогда для продолженной Session).

## Готово, когда

- [ ] Contract test: сообщение отправлено во время resume, resume падает — сообщение первым в очереди на hold.
      До исправления — пропадает (записано в PR).
- [ ] Unit test: выход из worfy, пока сообщение в `run.waiting`, — запись живых Session содержит его в `queue.items`.
- [ ] gate fast зелёный.

## Тесты

- `test/contract/agent-session.test.ts` — пункт 1 (extend).
- `test/unit/quit-grace.test.ts` — пункт 2 (extend).

## Где в коде

- `src/main/agent/session.ts` — `fail`, `deliver`, `run.waiting`, комментарий `maskingId`
- `src/main/quit-grace.ts` — порядок остановки при выходе
- `src/main/agent/live-sessions.ts` — запись очереди
- `test/contract/agent-session.test.ts`, `test/unit/quit-grace.test.ts` — test-ы
