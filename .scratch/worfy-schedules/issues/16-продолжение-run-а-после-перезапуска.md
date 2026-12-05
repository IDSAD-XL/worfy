# 16: Продолжение scheduled run-а после перезапуска worfy (ADR-0108)

Type: task
Status: claimed 2026-12-05T20:34Z
Branch: worfy-schedules/16
Blocked by: 05, 08
Source: отступление Ticket-а 05 (PR #2591) от spec-а, раздел «Сбои и что видит пользователь», строка «Перезапуск worfy посреди
run-а»; Ticket 06, «Итог», пункт «Перезапуск (ADR-0108)» — «Зовёт Ticket 05»

Кто: агент. Глубина ревью — `high`.

## Что происходит

- Spec: при перезапуске worfy посреди run-а Session продолжается сама, если обрыв не дольше часа; иначе исход Interrupted.
  Предел 2 часа считается от первого старта.
- Ticket 06 дал `afterRestart(scheduleId, line, resume | null)`: с `resume` run заново открывает свою политику и продолжает
  Session unattended, с `judgePush` и `WORFY_SCHEDULED_RUN`.
- Планировщик Ticket-а 05 всегда зовёт его с `resume = null`: run после перезапуска кончается Interrupted с уведомлением.
  Причина: у Session run-а нет записи о её последнем событии, а проверки continuity.ts (не жив ли прежний процесс, не было
  ли неизвестных побочных эффектов) к ней не применены — `live-sessions.ts` не пишет записи о Session, которую ведёт run.
  В `src/main/schedules/scheduler.ts` это помечено `shortcut:`.

## Что строить

- Для Session run-а — своя запись о последнем событии (или запись `live-sessions.ts` с признаком run-а, которую continuity.ts
  не продолжает сам), чтобы планировщик знал длину обрыва.
- На старте main: обрыв не дольше часа, прежний процесс не жив, неизвестных побочных эффектов нет — `afterRestart` с
  `resume`; иначе Interrupted с уведомлением, как сейчас. Те же проверки, что у continuity.ts, без второй копии их правил.
- Предел 2 часа — от первого старта, не от продолжения. Второй run на ту же дату не стартует.
- Снять `shortcut:` в `scheduler.ts`.

## Где в коде

- `src/main/schedules/scheduler.ts`, `src/main/schedules/app.ts`, `src/main/schedules/run.ts`
- `src/main/live-sessions.ts`, `src/main/continuity.ts`
- `test/unit/schedule-scheduler.test.ts`, `test/unit/live-sessions.test.ts`, `test/unit/continuity.test.ts`
- `docs/features/projects.md`
- `.scratch/worfy-schedules/issues/16-продолжение-run-а-после-перезапуска.md`
- `.scratch/worfy-schedules/stories/16-продолжение-run-а-после-перезапуска.md`

## Готово, когда

- [ ] Обрыв до часа — Session run-а продолжается unattended, с политикой run-а; дольше часа, живой прежний процесс или
      неизвестные побочные эффекты — Interrupted с уведомлением; 2 часа — от первого старта. Test-ы, красные до правки.
- [ ] Session человека продолжается continuity.ts как раньше; Session run-а — никогда attended.
- [ ] `pnpm lint`, `pnpm typecheck`, `pnpm test` — exit 0; `ci-ok` зелёный на head PR.
