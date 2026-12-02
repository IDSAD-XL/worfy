# 09 — Учёт лимитов: не больше одного чтения в 20 s от изменений costUsd, хвосты живого Run-а считаются в worker

Type: task
Status: claimed 2026-12-02T06:48Z
Branch: worfy-perf/09
Blocked by: 04 — плюс вне Epic-а worfy-polish 193 (PR #2482 — epic-status его не проверяет: Orchestrator сверяет перед claim)
Source: [spec.md](../spec.md), «Проблема» (учёт лимитов); «Ticket-ы», строка 9; «Решения владельца», Q1 («сюда же»:
чтения учёта лимитов и хвосты transcript-ов живого Run-а); «Решения по реализации» («Модули» → worker и main);
«Решения по test-ам», «Данные не меняются»; возражение 1 критика
([critic](../../../docs/product/critic/worfy-perf-2026-12-01.md)); истории 6, 17; «Волны», Wave 3

Кто: агент.

Глубина ревью: high (main process и worker).

## Что происходит

Строки — на `c6f80d967` (`src/main/usage` не менялся с `3526fb7cc`). PR #2482 (`worfy-polish` 193) на 2026-12-01 не
влит; пункты «после #2482» ниже условны и сверяются по коду после его merge.

**Уже есть на `main`** (`worfy-polish` 192, PR #2477) — этот Ticket их не строит заново:

- одно чтение Project-а и scope в полёте: `pending` и `once()` (`src/main/usage/service.ts:246`, `:255`, `:265`) —
  второй такой же вызов ждёт первый и получает его ответ;
- хвосты transcript-ов живого Run-а: `TailLines` дочитывает файлы с места прошлого чтения
  (`service.ts:244`, `runTranscripts` `:551`); transcript-ы, которые только выросли, дочитываются с места остановки
  (`TranscriptCache.grow`, `service.ts:33-36`).

**Чего нет:**

- **Предела чтений от изменений costUsd.** Renderer читает учёт после каждого turn-а каждой Session
  (`src/renderer/session/SessionView.tsx:166`, `src/renderer/canvas/nodes/OrchestratorNode.tsx:114`). `refreshLimits`
  (`src/renderer/canvas/badges/limits-share.ts:197`) держит одно чтение в полёте, но вызов во время чтения ставит
  `again`, и новое чтение начинается сразу после конца прошлого (`:212`). При 5 Session, которые отвечают по очереди,
  учёт строится почти без перерыва.
- **Хвосты живого Run-а разбираются в main thread.** `TailLines` и `readRunTranscripts` работают в main; после #2482
  в worker идёт только чтение transcript-ов Project-а, а записи Run-а считаются в main.
- **Сигналы Binding-ов на каждое чтение.** `canvasBindings` читает сигналы каждой Session заново на каждое чтение
  учёта (`service.ts:117-122`).
- **После #2482:** записи Run-а копируются в worker дважды за одно чтение (карта нагрузки Orchestrator-а; сверить по
  коду после merge — если копии одна, пункт снимается).

## Что строить

1. **Не больше одного чтения в 20 s от изменений costUsd** (Q1). Предел — внутри `refreshLimits`; вызывающие места не
   меняются. Вызов во время чтения или в пределах 20 s после прошлого не начинает чтение сразу, а ставит одно чтение
   на конец 20 s. Таймер 120 s и явное действие пользователя (открыть учёт) идут как раньше, без предела. `once()` в
   main остаётся как есть.
2. **Хвосты живого Run-а считаются в worker** индекса transcript-ов (после #2482): worker держит курсоры файлов Run-а
   (как сейчас `TailLines` в main), дочитывает новые строки по событию файла и отдаёт main готовые записи. Main thread
   не разбирает строки transcript-ов Run-а.
3. **Записи Run-а уходят в worker один раз на чтение** — если после #2482 их копий две (пункт «Что происходит»).
4. **Сигналы Binding-ов** для учёта берутся из worker-а Ticket-а 04, а не читаются на каждое чтение.
5. **Тот же учёт.** На одной fixture новый путь даёт те же числа учёта (доли, ответы, turn-ы, Work track), что старый.
6. **Budget на heavy-user fixture** (Q2): сценарий «учёт лимитов» budget test-а Ticket-а 01, с живым Run-ом —
   p99 блока main thread ≤ 50 ms и ни одного блока дольше 200 ms (в CI — порог из «Итог» Ticket-а 01). Его файл в
   `test/perf/known/` удалён, когда сценарий в budget-е; до того — число в нём снижено до измеренного (ratchet, spec).

## Где в коде

- `src/main/usage/service.ts` — `canvasBindings`, `runTranscripts`.
- `src/main/usage/transcript-index/worker.ts`, `src/main/usage/transcript-index/protocol.ts`,
  `src/main/usage/transcript-index/client.ts` — хвосты живого Run-а в worker (файлы PR #2482).
- `src/main/ipc/ledger.ts` — канал `ledger.read`, если меняется ответ.
- `src/renderer/canvas/badges/limits-share.ts` — `refreshLimits`, предел 20 s.
- `test/contract/usage-service.test.ts`, `test/unit/limits-share.test.tsx`, `test/unit/usage-ledger.test.ts` —
  test-ы.
- `test/perf/known/` — файл сценария учёта лимитов.
- `docs/features/limits-ledger.md` — как часто обновляется учёт.
- Read only: `src/main/flight-recorder/service.ts` (`TailLines`), `src/main/flight-recorder/transcripts.ts`,
  `src/renderer/session/SessionView.tsx`, `src/renderer/canvas/nodes/OrchestratorNode.tsx`,
  `src/renderer/work-track/store.ts`, `test/contract/perf/heavy-user.ts`.

## Test-ы

- Unit test на test-часах: 10 вызовов `refreshLimits` от изменений costUsd за 20 s — одно чтение сразу и одно в конце
  20 s, не 10; таймер 120 s и явное открытие учёта идут без предела.
- Contract test: строка, дописанная в transcript живого Run-а, видна в учёте, и main thread не разбирает строк
  transcript-ов Run-а.
- Contract test: чтение учёта не читает сигналы Binding-ов из файлов, а берёт их у worker-а.
- Contract test «тот же учёт» на одной fixture.
- Budget test Ticket-а 01: сценарий «учёт лимитов».

## Готово, когда

- [ ] Unit test: изменения costUsd дают не больше одного чтения учёта в 20 s — вызов во время чтения или в пределах
      20 s не начинает новое чтение сразу после конца прошлого; таймер 120 s и явное открытие учёта работают как
      раньше.
- [ ] Contract test: хвосты transcript-ов живого Run-а разбираются в worker; main получает готовые записи и не
      разбирает строк transcript-ов Run-а.
- [ ] Contract test: чтение учёта берёт сигналы Binding-ов у worker-а Ticket-а 04 и не открывает transcript-ы Session
      ради них.
- [ ] Записи Run-а уходят в worker один раз на чтение; если после #2482 копия и так одна — «Итог» это говорит с
      file:line.
- [ ] Contract test: на одной fixture новый путь даёт те же числа учёта и Work track, что старый.
- [ ] Сценарий «учёт лимитов» budget test-а на heavy-user fixture с живым Run-ом: p99 ≤ 50 ms и ни одного блока
      дольше 200 ms; его файл в `test/perf/known/` удалён; числа до и после — в «Итог».
- [ ] `pnpm lint`, `pnpm typecheck`, `pnpm test` — exit 0; `ci-ok` зелёный на head PR.
