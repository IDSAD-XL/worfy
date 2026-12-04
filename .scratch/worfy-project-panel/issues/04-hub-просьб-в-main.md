# 04: Hub просьб в main — канал, Linked machine, сценарий бюджета main-потока

Type: task
Status: claimed 2026-12-04T19:21Z
Branch: worfy-project-panel/04
Blocked by: 01, 02
Source: [spec.md](../spec.md), «Ticket-ы», 04; «Решение», 4; «Решения по реализации» («Модули» → hub просьб,
«Контракт просьбы», «Права», «Скорость»); «Решения по test-ам», Seam 2; решения владельца Q41, Q42; «Решено
советником» («Schedule»); истории 29, 30, 32, 41; «Волны», Wave 2

Кто: агент. Глубина ревью — `medium`.

## Что происходит

- Образец — hub живого состояния Project-ов: `src/main/claude-home/pulse.ts`, канал `src/main/ipc/project-pulse.ts`,
  contract test `test/contract/project-pulse.test.ts`.
- Бюджет main-потока ADR-0116: p99 не больше 50 мс, ни одной остановки дольше 200 мс; сценарии — в
  `test/contract/main-thread-budget.test.ts` с fixture `test/contract/perf/heavy-user.ts`.
- Item-ы `schedule` ядра внимания добавят Ticket-ы 05 и 06 Epic-а `worfy-schedules`; до них просьбы Schedule берутся из
  его списка (`src/main/schedules/store.ts`).

## Что строить

1. Hub просьб в main, один на worfy: держит список просьб на каждый Project (функции Ticket-а 02), слушает события
   источников — Session-ы (вопросы, разрешения, состояние), Ticket-ы, Acceptance, Pull requests, Autopilot и его
   journal, Schedules — и сам ничего не опрашивает. Сборка не чаще раза в секунду на Project; одинаковый ответ второй
   раз не отправляется; список несёт revision, окно берёт больший.
2. Канал к окну: чтение с правом Project-а — окно Linked machine видит только Project-ы с доступом.
3. Записи «Sent» ответа на Ticket и Dismiss остановленного Run-а — в папке данных Project-а (ADR-0005); в репозиторий
   ничего не пишется.
4. Свой сценарий бюджета ADR-0116 для hub-а.

## Где в коде

- `src/main/asks/` (новая папка; `hub.ts` — имя-предложение), `src/shared/ipc/asks.ts` (новый), `src/main/ipc/index.ts`
- `src/main/claude-home/pulse.ts`, `src/main/ipc/project-pulse.ts` — образец
- `src/main/ipc/linked.ts`, `src/main/link/ipc-adapter.ts` — доступ Linked machine
- `src/main/schedules/store.ts`, `src/main/autopilot/journal.ts`, `src/main/acceptance/service.ts`
- `test/contract/asks-hub.test.ts` (новый), `test/contract/project-pulse.test.ts` — образец
- `test/contract/main-thread-budget.test.ts`, `test/contract/perf/heavy-user.ts`, `test/contract/perf/budget.ts`
- `test/contract/main-ipc-wiring.test.ts`

## Готово, когда

- [ ] Contract test: событие источника меняет список у окна; одинаковый список второй раз не отправляется; сборка не
      чаще раза в секунду на Project.
- [ ] Contract test: окно Linked machine видит просьбы только Project-ов с доступом.
- [ ] Contract test: «Sent» и Dismiss переживают перезапуск hub-а и лежат в папке данных Project-а; в репозиторий
      Project-а ничего не записано.
- [ ] Сценарий бюджета ADR-0116 для hub-а: p99 не больше 50 мс, ни одной остановки дольше 200 мс.
- [ ] `pnpm lint`, `pnpm typecheck`, `pnpm test` — exit 0; `ci-ok` зелёный на head PR.
