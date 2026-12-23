# 317 — Очередь Autopilot-а: исчезнувший Epic не «done», отложенный done не останавливает очередь

Type: task
Status: open
Blocked by: 315
Source: чтение Schedules и Autopilot на main `f936f05b8` агентом Orchestrator-а, 2026-12-23; test на fake agent, который это показывает, красный

Кто: агент. Глубина review — `low`.

## Что происходит

`epicOutcome` (`src/shared/autopilot/epic-queue.ts`) решает, что делать с Epic-ом, когда его Wave-ы кончились:

1. Папку Epic-а в очереди переименовали или удалили, пока шёл другой. Ticket-ов у него нет, `left.length === 0`, и journal
   пишет `epic-finished … done` без единой Wave.
2. Все Ticket-ы Epic-а merged, а их отметка done ждёт в docs queue `land` (запись задержана или flush не удался).
   `doneInCheckout` её не видит, run останавливается с `no-ready-wave`, следующий Epic не начинается. `cycle.ts` и
   `waves.ts` считают такие Ticket-ы сделанными.

## Готово, когда

- [ ] Unit test: у Epic-а нет ни одного Ticket-а в модели — исход не `done`; человек видит причину, следующий Epic начинается или нет — решение в «Итоге».
- [ ] Unit test: Ticket-ы с отложенным done — следующий Epic начинается.
- [ ] Одно правило «сделан» на `cycle.ts`, `waves.ts` и `epic-queue.ts`, или в «Итоге» сказано, почему их два.
- [ ] Mutant-ы красные; `docs/features/autopilot.md` обновлена, английская и русская.
- [ ] CI PR-а зелёный.

## Где в коде

- `src/shared/autopilot/epic-queue.ts` — `epicOutcome`, `doneInCheckout`
- `src/shared/autopilot/cycle.ts`, `src/shared/workflow/waves.ts` — `donePending`
