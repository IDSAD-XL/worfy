# 09: Live Work track — service шлёт обновления

Type: task
Status: claimed 2026-12-08T21:35Z
Blocked by: —
Source: [spec.md](../spec.md), «Ticket-ы», 9; «Решение», 8; «Решено советником» («Live Work track»); «Решения по
реализации» («Work track»); «Решения по test-ам», Contract; решение владельца «Добавляем лайв режим в work track»;
история 5; «Волны», Wave 1

Кто: агент. Глубина ревью — `medium`.

## Что происходит

- Work track читает данные при открытии и при смене периода (`docs/features/work-track.md`, раздел о том, когда
  данные читаются): за работой не следит.
- Service Work track — `src/main/work-track/service.ts`; GitHub — `github.ts`, статус Ticket-а из git —
  `ticket-status.ts`, transcript-ы — `transcripts.ts`; канал — `src/shared/ipc/work-track.ts`.
- Индекс transcript-ов уже слышит изменения файлов и дочитывает только новое
  (`src/main/usage/transcript-index/watch.ts`).
- Так же live работает Run history (`src/main/flight-recorder/service.ts`; `docs/features/flight-recorder.md`).
- Журнал состояний (Ticket 02) — ещё один сигнал; этот Ticket его не ждёт: сигнал журнала подключает Ticket 10.

## Что строить

1. Подписка renderer-а на период Day или Week, в который входит «сейчас». Month не следит.
2. Push обновления по сигналу индекса transcript-ов и journal-ов Autopilot: пересчёт не чаще раза в 5 с, только когда
   что-то выросло.
3. GitHub — раз в минуту (его ответ и так кешируется на минуту).
4. Ticket status из git — при изменении файла Ticket-а, не чаще раза в минуту.
5. Отписка при закрытии вида и при смене периода на прошлый.

## Где в коде

- `src/main/work-track/service.ts`, `github.ts`, `ticket-status.ts`, `transcripts.ts` — live-обновления
- `src/shared/ipc/work-track.ts` — подписка и push
- `src/main/usage/transcript-index/watch.ts`, `src/main/usage/transcript-index/client.ts` — сигнал индекса, только вызов
- `src/main/flight-recorder/service.ts` — образец, только чтение
- `test/contract/work-track-service.test.ts`, `test/contract/work-track-github.test.ts`,
  `test/contract/work-track-ticket-status.test.ts`, `test/contract/work-track-transcripts.test.ts`

## Test-ы

- Contract: push не чаще раза в 5 с при частых сигналах; без изменений push-а нет; GitHub раз в минуту; Ticket status
  при изменении файла Ticket-а не чаще раза в минуту; Month и прошлый период не подписываются; отписка.

## Готово, когда

- [ ] Contract test-ы service Work track из «Test-ы» зелёные.
- [ ] `pnpm lint`, `pnpm typecheck`, `pnpm test` — exit 0; `ci-ok` зелёный на head PR.
