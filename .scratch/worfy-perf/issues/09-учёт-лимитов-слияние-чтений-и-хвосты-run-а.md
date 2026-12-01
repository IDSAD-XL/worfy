# 09 — Учёт лимитов: слияние чтений и хвосты transcript-ов живого Run-а в worker

Type: task
Status: open
Blocked by: 04 — плюс вне Epic-а worfy-polish 193 (PR #2482 — epic-status его не проверяет: Orchestrator сверяет перед claim)
Source: [spec.md](../spec.md), «Ticket-ы», строка 9; «Решения владельца», Q1 («сюда же»: слияние чтений учёта лимитов и
хвосты transcript-ов живого Run-а); «Решения по реализации» («Модули» → worker и main); «Решения по test-ам», «Данные не
меняются»; истории 6, 17; «Волны», Wave 3

Кто: агент.

Глубина ревью: high (main process и worker).

## Что происходит

Строки — на `3526fb7cc`; после merge PR #2482 сверить заново.

- Renderer читает учёт лимитов (`ledger.read`) каждые 120 s (`src/renderer/canvas/badges/limits-share.ts:27`) и ещё
  на каждое изменение costUsd, то есть после каждого turn-а каждой Session (`src/renderer/session/SessionView.tsx:166`,
  `src/renderer/canvas/nodes/OrchestratorNode.tsx:114`).
- `refreshLimits` держит одно чтение в полёте на Project только для бейджа лимитов. Work track и Flight Recorder
  (`src/renderer/work-track/store.ts`, `src/renderer/flight-recorder/store.ts`) читают тот же канал сами; в main чтения
  одного Project-а и периода идут внахлёст.
- `worfy-polish` 193 переносит построение учёта в worker. Не чинит он: слияние чтений; transcript-ы живого Run-а,
  которые перечитываются на каждом чтении (`src/main/usage/service.ts`, около строк 391, 442, 477); сигналы Binding-ов
  на каждое чтение (около строки 320); двойную копию записей Run-а в worker на чтение.

## Что строить

1. **Одно чтение в полёте на Project и период** в main. Второй вызов, пока первое идёт, получает тот же результат.
2. **Не чаще одного обновления в 20 s от изменений costUsd** (Q1). Таймер 120 s и явное действие пользователя (открыть
   учёт) идут как раньше. Предел — внутри `refreshLimits`; вызывающие места не меняются.
3. **Хвосты transcript-ов живого Run-а** держит worker индекса transcript-ов: он дочитывает только новые строки по
   событию файла, и считает по ним в worker, а не в main.
4. **Сигналы Binding-ов** берутся из worker-а Ticket-а 04, а не читаются на каждое чтение учёта.
5. **Записи Run-а** уходят в worker один раз на чтение, а не два.
6. **Тот же учёт.** На одной fixture новый путь даёт те же числа учёта (доли, ответы, turn-ы, Work track), что старый.
7. **Budget на heavy-user fixture** (Q2): сценарий «учёт лимитов» budget test-а Ticket-а 01, с живым Run-ом —
   p99 блока main thread ≤ 50 ms и ни одного блока > 200 ms (в CI — порог из «Итог» Ticket-а 01). Его файл в
   `test/perf/known/` удалён.

## Где в коде

- `src/main/usage/service.ts` — чтения учёта.
- `src/main/usage/transcript-index/worker.ts`, `src/main/usage/transcript-index/protocol.ts`,
  `src/main/usage/transcript-index/client.ts` — хвосты живого Run-а в worker.
- `src/main/ipc/ledger.ts` — канал `ledger.read`.
- `src/renderer/canvas/badges/limits-share.ts` — `refreshLimits`, предел 20 s.
- `test/contract/usage-service.test.ts`, `test/unit/limits-share.test.tsx`, `test/unit/usage-ledger.test.ts` —
  test-ы.
- `test/perf/known/` — удалить файл сценария учёта лимитов.
- `docs/features/limits-ledger.md` — как часто обновляется учёт.
- Read only: `src/renderer/session/SessionView.tsx`, `src/renderer/canvas/nodes/OrchestratorNode.tsx`,
  `src/renderer/work-track/store.ts`, `src/main/flight-recorder/transcripts.ts`, `test/perf/heavy-user.ts`.

## Test-ы

- Contract test: 5 одновременных `ledger.read` одного Project-а и периода — одно построение учёта.
- Unit test на test-часах: 10 изменений costUsd за 20 s — одно чтение; таймер 120 s идёт как раньше.
- Contract test: строка, дописанная в transcript живого Run-а, видна в учёте без перечитывания всего файла.
- Contract test «тот же учёт» на одной fixture.
- Budget test Ticket-а 01: сценарий «учёт лимитов».

## Готово, когда

- [ ] Contract test: одновременные `ledger.read` одного Project-а и периода дают одно построение учёта и один ответ
      всем.
- [ ] Unit test: изменения costUsd вызывают не больше одного чтения в 20 s; таймер 120 s и явное открытие учёта
      работают как раньше.
- [ ] Contract test: transcript живого Run-а дочитывается по новым строкам в worker; main не читает его целиком на
      каждом чтении.
- [ ] Contract test: на одной fixture новый путь даёт те же числа учёта и Work track, что старый.
- [ ] Сценарий «учёт лимитов» budget test-а на heavy-user fixture с живым Run-ом: p99 ≤ 50 ms и ни одного блока
      дольше 200 ms; его файл в `test/perf/known/` удалён; числа до и после — в «Итог».
- [ ] `pnpm lint`, `pnpm typecheck`, `pnpm test` — exit 0; `ci-ok` зелёный на head PR.
