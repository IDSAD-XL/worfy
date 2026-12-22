# 287 — Autopilot: сбой при продолжении оборванного Run-а оставляет Resume и Discard

Type: task
Status: open
Blocked by: None — can start immediately
Source: отчёт исполнителя audit-2026-12-21/26 (PR #3254), находки вне diff-а, 2026-12-22

Кто: агент. Глубина review — `medium`. Начинать после merge PR #3254: тот же код.

## Что происходит

- `src/main/autopilot/run.ts`, `continueCutOff`: если при старте приложения `continueRun` не отказал, а бросил ошибку
  (например, из чтения отметок), Run не попадает в `cutOffs`. До следующего запуска worfy кнопок Resume и Discard нет, а
  проект уже отмечен прочитанным. Journal цел.
- Там же, `begin()` → `startChecks()` → `refuse()`: продолженный Run ждал занятый Orchestrator, а Epic за это время пошёл
  в другом месте. Run заканчивается `run-stopped` `start-refused`, и продолжить его уже нельзя, хотя отказ временный.

Обе находки взяты из чтения кода и test-ом не воспроизведены: начать с test-а.

## Готово, когда

- [ ] Test: `continueRun` бросает при старте приложения — состояние `cutOff` с текстом ошибки, Resume и Discard работают.
- [ ] Test: отказ после ожидания занятого Orchestrator-а оставляет Run оборванным, и Resume проходит, когда Epic
      свободен; или в «Итог» названо, почему это не сделано.
- [ ] `docs/features/autopilot-faults.md` описывает оба случая.
- [ ] CI PR-а зелёный.

## Где в коде

- `src/main/autopilot/run.ts` — `continueCutOff`, `continueRun`, `leaveCutOff`, `begin`
- `test/contract/autopilot-faults-restart.test.ts`
