# 09: Live Work track — service шлёт обновления

Type: task
Status: done 2026-12-08T22:32Z
PR: #2806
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
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/contract/work-track-service.test.ts test/contract/work-track-github.test.ts test/contract/work-track-ticket-status.test.ts test/contract/work-track-transcripts.test.ts test/unit/link-access.test.ts` exit 0 · mac - · f19446a86ce787c712e352dcc960c4aa28a7c429
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/contract/work-track-service.test.ts test/contract/work-track-github.test.ts test/contract/work-track-ticket-status.test.ts test/contract/work-track-transcripts.test.ts test/unit/link-access.test.ts` exit 0 · mac - · cbb181351
  - evidence: review pass · PR #2806 · - - · 3cc9b51b42a3ff8ab6eb670efffc4d8da9e646e2
- [ ] `pnpm lint`, `pnpm typecheck`, `pnpm test` — exit 0; `ci-ok` зелёный на head PR.
  - evidence: ci-check pass · https://github.com/IDSAD-XL/worfy/actions/runs/48171829092/job/147866622152 · ci - · 3cc9b51b42a3ff8ab6eb670efffc4d8da9e646e2

## Итог

- Канал: `workTrack.watch` отвечает как `workTrack.read` без `wait` и для Day или Week, в которые входит «сейчас»,
  подписывает окно (`live: true`); `workTrack.unwatch` отписывает; push — событие `workTrack.changed` с тем же видом,
  что у `read` (`src/shared/ipc/work-track.ts`). Обработчики и сигналы приложения — `src/main/ipc/work-track.ts`: этого
  файла нет в «Где в коде», но без него у канала нет обработчика. Канал `project`/`read`, поэтому в список каналов
  `test/unit/link-access.test.ts` (тоже вне «Где в коде») добавлены `workTrack.watch` и `workTrack.unwatch`.
- Service (`src/main/work-track/service.ts`) следит за периодом, пока его держит хоть одно окно; одно слежение на
  все окна одного периода. Первый ответ — без медленных источников, они уходят push-ем, как только пришли. Дальше
  пересчёт только по сигналу: индекс transcript-ов (`onTranscriptChange`), строка journal-а Run-а этого Project-а
  (`onJournalLine`), минута GitHub. Пересчёт не чаще раза в 5 с (`LIVE_RECOMPUTE_MS`); push — только если изменились
  факты, Session-ы, gaps или `loading` (`now` и summary не в счёт).
- GitHub: таймер раз в минуту (`LIVE_GITHUB_MS` = `GITHUB_READ_INTERVAL_MS`); чаще gh не зовётся и при частых
  сигналах — reader держит ответ минуту.
- Ticket status из git: при изменении файла Ticket-а (сигнал — модель workflow, подписчик `fieldsOnly`) читается
  снова не раньше чем через минуту после прошлого чтения (`LIVE_TICKET_STATUS_MS`); пересчёт до этого берёт прежний.
- Month и прошлый период отвечают `live: false` и сигналы не слушают; `watch` другого периода, `unwatch` и уход окна
  (`ClientHolders` → `drop`) снимают слежение, последний ушедший останавливает сигналы и таймеры.
- Renderer не правился: подписку вида делает Ticket 10 (`WorkTrackView.tsx`, `store.ts` в его «Где в коде»). Пока вид
  читает данные как раньше; на странице `docs/features/work-track.md` так и написано, добавлен раздел «Following a
  period». Русский перевод страницы не правился: правило репозитория — в PR с поведением правится только английская
  страница.
- Contract test-ы — в `test/contract/work-track-service.test.ts` (fake timers, сигналы руками, gh — stand-in): 5 с,
  без изменений push-а нет, GitHub раз в минуту, Ticket status раз в минуту, Month и прошлый период, отписка, каналы
  через link. Mutant-ы: 5 с → 1 с, минута GitHub → 2 минуты, Month подписывается, Ticket status без минуты, push без
  сравнения — все красные.
- Второй круг (review PR #2806): gap, который тянется до «сейчас» (archived-потоки Codex, источник с ошибкой, git, который
  не запустился), кончается на `now` своего чтения; это больше не изменение (`workOf` в `service.ts`), иначе Week с
  потоком Codex получал push каждые 5 с от чужих transcript-ов. Day или Week, кончившийся под слежением, снимается с
  первого сигнала после конца. Test-ы на оба случая красные до правки; mutant-ы (без замены конца, без `now` медленных
  источников, без `now` Ticket status, без снятия Day) — красные.
