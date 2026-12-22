# 290 — Masking: остальные тексты Session, которые уходят на Linked machine как есть

Type: task
Status: claimed 2026-12-22T14:09Z
Branch: worfy-polish/290
Blocked by: 272
Source: отчёт PR #3263 (worfy-polish/272), находки вне diff-а, 2026-12-22

Кто: агент. Глубина review — `medium`.

## Что происходит

Ticket 272 маскирует Asks, уведомления и ошибку Session. Другими путями на Linked machine уходят те же значения:

- `src/main/ipc/assistant.ts` — `assistant.waiting`: «Asks: <вопрос>» и ошибки Session; скрыты только секреты известных
  форматов, таблица Session и список слов не применяются;
- `src/main/ipc/claude-home.ts` — имена живых Session терминала в `claudeHome.live`;
- `src/shared/ipc/autopilot.ts` — сообщение Autopilot-а и описание фоновых задач;
- `src/main/notify.ts` — уведомление о Ticket-е (`ticket-note`) уходит с `Blocked reason` как есть, а в Asks тот же текст
  замаскирован (review PR #3263);
- `runs.*`, причина ошибки в `schedules.history`, тексты ошибок, брошенных `sessions.start` и похожими вызовами.

Отдельно: ответ на карточку вопроса из окна этого компьютера (поле «Other», `src/main/agent/session.ts`) уходит агенту
без Masking, а `docs/features/masking.md` говорит, что каждый текст для агента проходит через одну точку.

## Готово, когда

- [ ] Test: каждый канал списка даёт Linked machine имя вместо значения, окну этого компьютера — значение.
- [ ] Test: ответ в поле «Other» доходит до агента замаскированным по правилам Session.
- [ ] Каналы, которые решено оставить как есть, названы в `docs/features/masking.md` с причиной; CI PR-а зелёный.

## Где в коде

- `src/main/agent/client-events.ts`, `src/main/ipc/assistant.ts`, `src/main/ipc/claude-home.ts`
- `src/main/agent/session.ts`
- `test/contract/linked-texts.test.ts`
