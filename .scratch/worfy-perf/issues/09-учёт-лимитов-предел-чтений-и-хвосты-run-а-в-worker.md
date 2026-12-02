# 09 — Учёт лимитов: не больше одного чтения в 20 s от изменений costUsd, хвосты живого Run-а считаются в worker

Type: task
Status: done 2026-12-02T08:35Z
PR: #2508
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
- Добавлено в этом PR: `src/main/usage/run-reads.ts` (новый), `src/main/usage/ledger-view.ts`,
  `src/main/usage/transcript-index/index.ts`, `src/main/usage/transcript-index/store.ts`,
  `src/main/flight-recorder/tail-lines.ts` (новый, `TailLines` вынесен), `src/main/flight-recorder/service.ts`,
  `src/main/flight-recorder/transcripts.ts`, `src/main/work-track/transcripts.ts`;
  `test/contract/ledger-live-run.test.ts`, `test/contract/ledger-before-09.ts`, `test/contract/index-worker-bundle.ts`,
  `test/contract/unwatched-index-worker.ts` (новые), `test/contract/main-thread-budget.test.ts`,
  `test/contract/transcript-index.test.ts`, `test/contract/transcript-index-worker.test.ts`,
  `test/contract/flight-recorder-transcripts.test.ts`, `test/unit/orchestrator-node.test.tsx`;
  `test/contract/ledger-app-signals.test.ts`, `test/contract/flight-recorder-default-history.test.ts` (новые);
  `docs/features/transcripts-and-usage.md`, `docs/features/flight-recorder.md`, `docs/adr/0116-*.md` (`## Amendments`).
- Read only: `src/renderer/session/SessionView.tsx`, `src/renderer/canvas/nodes/OrchestratorNode.tsx`,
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
  - evidence: test-run pass · `pnpm test test/unit/limits-share.test.tsx test/unit/orchestrator-node.test.tsx` exit 0 · mac - · 98020b34b
  - evidence: test-run pass · `pnpm test test/unit/limits-share.test.tsx test/unit/orchestrator-node.test.tsx` exit 0 · mac - · 2fcd805d2
  - evidence: review pass · PR #2508 · - - · 949fd682989adb6574e3363f99dc090bd9eeb42a
- [ ] Contract test: хвосты transcript-ов живого Run-а разбираются в worker; main получает готовые записи и не
      разбирает строк transcript-ов Run-а.
  - evidence: test-run pass · `pnpm test test/contract/ledger-live-run.test.ts` exit 0 · mac - · 98020b34b
  - evidence: test-run pass · `pnpm test test/contract/ledger-live-run.test.ts` exit 0 · mac - · 2fcd805d2
  - evidence: review pass · PR #2508 · - - · 949fd682989adb6574e3363f99dc090bd9eeb42a
- [ ] Contract test: чтение учёта берёт сигналы Binding-ов у worker-а Ticket-а 04 и не открывает transcript-ы Session
      ради них.
  - evidence: test-run pass · `pnpm test test/contract/ledger-live-run.test.ts` exit 0 · mac - · 98020b34b
  - evidence: test-run pass · `pnpm test test/contract/ledger-live-run.test.ts` exit 0 · mac - · 2fcd805d2
  - evidence: review pass · PR #2508 · - - · 949fd682989adb6574e3363f99dc090bd9eeb42a
- [ ] Записи Run-а уходят в worker один раз на чтение; если после #2482 копия и так одна — «Итог» это говорит с
      file:line.
  - evidence: test-run pass · `pnpm test test/contract/ledger-live-run.test.ts` exit 0 · mac - · 98020b34b
  - evidence: test-run pass · `pnpm test test/contract/ledger-live-run.test.ts` exit 0 · mac - · 2fcd805d2
  - evidence: review pass · PR #2508 · - - · 949fd682989adb6574e3363f99dc090bd9eeb42a
- [ ] Contract test: на одной fixture новый путь даёт те же числа учёта и Work track, что старый.
  - evidence: test-run pass · `pnpm test test/contract/ledger-live-run.test.ts` exit 0 · mac - · 98020b34b
  - evidence: test-run pass · `pnpm test test/contract/ledger-live-run.test.ts` exit 0 · mac - · 2fcd805d2
  - evidence: review pass · PR #2508 · - - · 949fd682989adb6574e3363f99dc090bd9eeb42a
- [ ] Сценарий «учёт лимитов» budget test-а на heavy-user fixture с живым Run-ом: p99 ≤ 50 ms и ни одного блока
      дольше 200 ms; его файл в `test/perf/known/` удалён; числа до и после — в «Итог».
  - evidence: test-run pass · `pnpm test:perf` exit 0 · mac - · 98020b34b
  - evidence: test-run pass · `pnpm test:perf` exit 0 · mac - · 2fcd805d2
  - evidence: review pass · PR #2508 · - - · 949fd682989adb6574e3363f99dc090bd9eeb42a
- [ ] `pnpm lint`, `pnpm typecheck`, `pnpm test` — exit 0; `ci-ok` зелёный на head PR.
  - evidence: ci-check pass · https://github.com/IDSAD-XL/worfy/actions/runs/46839708029/job/143325348331 · ci - · 949fd682989adb6574e3363f99dc090bd9eeb42a

## Итог

- **Предел 20 s.** `refreshLimits` (`src/renderer/canvas/badges/limits-share.ts:251`) не начинает чтение раньше
  `LIMITS_CHANGE_MS` после конца прошлого. Вызов во время чтения или раньше 20 s ставит одно чтение на конец 20 s.
  Первый подписчик и таймер 120 s читают через `readSnapshot` без предела; их чтение снимает отложенное. Неудачное
  чтение тоже держит предел. Детали chip-а, Run history и Work track читают напрямую, как раньше. При монтировании с
  уже известным costUsd теперь одно чтение, а не два подряд.
- **Хвосты Run-а в worker.** `RunReads` (`src/main/usage/run-reads.ts:41`) держит курсоры, строки и разбор файлов живого
  Run-а. Transcript (`.jsonl`), дочитанный до конца, открывается снова, только когда изменился его stamp (`tailOf`,
  `:103`); `.meta.json` каждого Subagent-а читается при каждом чтении (`tail-lines.ts:38`). Каждый Run читается своим
  вопросом `readRun` (`src/main/usage/service.ts:316`), поэтому первое чтение многих долгих Run-ов не упирается в deadline одного
  вопроса. Worker, который умер, уносит курсоры вместе со строками: следующее чтение начинает с начала файлов, строки не
  теряются и не удваиваются (test-ы «between two reads», «in the middle of a read»).
- **Отступление от текста пунктов 2 и 4.** После #2482 записи Run-а копировались в worker дважды за чтение:
  `origin/main:src/main/usage/service.ts:310` клал `runs[].usage` в вопрос, а `:320` и `:321` слали его дважды
  (`ledgerSessions`, `ledgerView`). Пункт не снят. Теперь записи Claude Run-а не копируются ни разу: вопрос называет Run
  (`source`, `service.ts:436`), а считает учёт там же, где записи лежат. Main получает готовый view, а не записи:
  отдавать записи в main значило бы один structured clone сюда и один обратно на каждое чтение. Факты Run-а на Codex
  (их main читает через history) уходят один раз (`withoutFacts`, `service.ts:188`).
- **Сигналы Binding-ов.** Они уже шли из worker-а Ticket-а 04, но путь transcript-а искал `registry.transcriptPath`:
  он открывал начало transcript-а каждой Session в main. Теперь путь называет `ledgerSessions` (`sessionFiles` в worker-е),
  и `src/main/ipc/ledger.ts:95` ничего не ищет. Session, чей `cwd` вне корня Project-а или неизвестен, без сигналов —
  учёт такие Session и раньше не считал.
- **Те же числа.** `test/contract/ledger-live-run.test.ts` сравнивает новый путь с копией старого
  (`ledger-before-09.ts`) в четырёх scope: Run растёт, полстроки, файл обрезан, файл заменён, вторая Wave, Run кончился;
  Work track — с чтением с начала файлов.
- **Budget, сценарий `limits`** (`pnpm test:perf`, heavy-user fixture scale 1, живой Run, Mac). Старых чисел два, и они
  про разное. (а) 229,1 / 231,7 ms (p99 / max; CI — 204,3 / 311,9) — старый сценарий: без индекса, всё в main thread, своего
  живого Run-а не заводил; приложение после #2482 так не работало. (б) Старый сервис с тем же `WorkerIndex` и живым Run-ом — путь
  приложения до этого Ticket-а: 25,2 / 189,4 и 21,8 / 171,9 ms при load average 11 (у reviewer-а 21,8 / 169,2 при 8). Это
  в budget-е, то есть сценарий с одним живым Run-ом отличить старый путь от нового на этом Mac не может. Поэтому сценарий
  добавляет два законченных Run-а той же Session за то же время (они стоят за другие Run-ы недели): старый сервис с
  индексом тогда красный (105,6 / 277,6, повторно 116,5 / 233,7 ms — лучшее из трёх прогонов), новый зелёный: 1,6 / 2,6
  ms. С одним таким Run-ом старый — 25,4 / 286,5. Перекрытие Run-ов по времени искусственное. В all-at-once нагрузка
  прежняя, без них. `test/perf/known/09-limits.ts` удалён. Сценарий читает и scope живого Run-а: без `liveRun()` он
  красный.
- **Из review Ticket-а 01:** test держит `RECORDED_NOISE.checksP99`; у `SCENARIO_LIMIT_MS` комментарий называет второе
  место (`vitest.config.ts`); `budget.ts` и `vitest.config.ts` не менялись.
- **CPU worker-а** (измерено, та же fixture, 34 950 ответов, test разовый и в PR не входит): первое чтение — 2560 ms,
  CPU процесса 3849 ms, из них main thread 22 ms. Каждое следующее — 443–519 ms, CPU процесса 599–826 ms, main thread
  4–6 ms; event loop worker-а занят на 97–99 % всё время чтения. Доказуемая причина: каждое чтение считает весь учёт по
  всем ответам заново (`ledgerView` 279–322 ms, `readRun` 88–116 ms, `ledgerSessions` 60–74 ms) — работа растёт с числом
  ответов, а не с тем, что дописано. С пределом 20 s это 0,5–0,8 s CPU на 20 s, то есть 2,5–4 % ядра на один Project.
  Связь с ~100 % CPU в sample Stable не проверялась. Исправлений здесь нет.
- **Ревью PR #2508, раунд 1.** Законченный Run читался целиком дважды в чтении после остановки (`over` выбрасывал
  ответ `readRun`): теперь `over` выбрасывает только ответ живого Run-а. Версия Run-а стала растущим числом, и более
  поздний ответ служит более раннему вопросу: два scope живого Run-а сразу дают по одному проходу на чтение, а не по
  проходу на вопрос. Идущий проход с более поздним чтением не делится: он начался раньше и мог не увидеть строк, которые
  дописали между ними. Хвост живого Run-а с удалённым Journal-ом отпускается. Не сделано: закрытие Project-а сервис не
  видит, и ответы законченных Run-ов лежат в worker-е, пока он жив (раньше они так же лежали в main).
- **Что осталось.** Journal живого Run-а main по-прежнему читает целиком на каждое чтение. Файл
  `test/perf/known/05-all-at-once.ts` (Ticket 05) можно снизить: all-at-once 36,6 / 177,3 ms. ADR-0116 дополнен
  (`## Amendments`, раунд 2).
- **Проверки.** Сначала красные: `limits-share.test.tsx` — 5 failed, `ledger-live-run.test.ts` против старого кода — 2
  failed. После: `pnpm lint` exit 0, `pnpm typecheck` exit 0, unit и contract test-ы модулей (78 файлов, 1541 passed)
  exit 0, `pnpm test:perf` exit 0 (30 passed), gate fast exit 0 (`[gate] green (fast)`). Восемь мутантов раунда 1: шесть
  красных сразу, два после двух новых test-ов. Раунд 2: 18 мутантов, все красные (среди них старый сервис в сценарии
  `limits`); новые test-ы до правки — 5 красных. На `2fcd805d2`: gate fast exit 0 (`[gate] green (fast)`; первый запуск на
  `1f04e7564` — exit 2, home-path в новом test-е, исправлено), `pnpm lint`, `pnpm typecheck`, `pnpm test:perf`, story-check — exit 0.
