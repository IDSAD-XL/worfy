# 214 — Красный `main`: e2e бюджета кадров при стриминге Session ловит одиночный кадр 200–700 ms

Type: bug
Status: claimed 2026-12-06T12:29Z
PR: #2716
Branch: worfy-polish/214-profile
Blocked by: —
Source: Orchestrator 2026-12-05, красный `main` дважды. Push run 47511646109 на 1b2b736dc и push run 47531026889 на
469635698, job `macos-e2e (1/3)`: test упал и в попытке, и в retry. Между ними push run 47527123176 на 2741d95b6
зелёный.

Кто: агент. Глубина review — `medium`.

## Что происходит

`test/e2e/frame-budget.spec.ts:185` — «renderer frames while a Session streams on the heavy-user fixture: p95, p99 and
the longest frame» — падает на `expect(verdict.failures).toEqual([])` с
`frames-streaming: a frame of N ms, over the budget of 200 ms`. Строки `[frames] summary` из логов CI:

| Run | Попытка | machine speed | streaming p95 / p99 / max, ms | Итог |
|---|---|---|---|---|
| 47511646109 (1b2b736dc) | 1 | 64.9 | 34.4 / 115.7 / 401.4 | red |
| 47511646109 (1b2b736dc) | retry | 36.1 | 35.6 / 134.9 / 384.3 | red |
| 47531026889 (469635698) | 1 | 44.6 | 33.7 / 83.3 / 684.8 | red |
| 47531026889 (469635698) | retry | 46.9 | 33.6 / 68.9 / 201.5 | red |
| 47505983447 (661383d6c) | 1 | — | 33.4 / 72.5 / 251.4 | red, прошёл retry |
| 47505983447 (661383d6c) | retry | — | 33.7 / 83.3 / 167.1 | green |
| 47527123176 (2741d95b6) | 1 | — | 33.9 / 38.2 / 98.1 | green |

p95 стоит на ~34 ms, а одиночный кадр уходит за 200 ms. Это не общее замедление, а редкая длинная задача в renderer-е
(или в main, которая держит renderer). Commit-ы обоих красных run-ов renderer не трогали (1b2b736dc меняет только
contract test, 469635698 — панель Needs you). Сценарий расширил `worfy-agent-activity` 09 (#2648, 789eecec5: строки
статуса, открытая строка Subagent-а, Ticket card-ы); после него было несколько зелёных run-ов.

Бюджет 200 ms — решение владельца (worfy-perf, 2026-12-01). Его не поднимают, timeout-ы тоже.

## Что строить

1. Найти, что даёт одиночный длинный кадр. По логам и artifact-ам CI (trace, `[frames]` строки), по коду renderer-а на
   пути стриминга (`session-delta` по кадрам из `worfy-perf` 06, строки статуса и Subagent из `worfy-agent-activity`,
   Ticket card-ы), по тому, что происходит в момент длинного кадра. Если причину не видно из того, что test уже пишет,
   сначала добавить в test запись: время и длительность каждого кадра больше 100 ms и какие события стрима пришли в этом
   кадре, чтобы следующий CI run назвал причину.
2. Исправить причину в коде так, чтобы длинной задачи не было (разбить работу по кадрам, убрать синхронную работу из
   обработчика события и т. п.).
3. Если в этом PR причину найти нельзя: PR с записью из пункта 1, ticket остаётся открытым с тем, что известно.
   Запись в `test/perf/known/frames/` (механизм «known» из `worfy-perf`) — только если правила `worfy-perf` разрешают её
   для такого случая и она называет этот ticket; это решение reviewer проверяет отдельно.

## Где в коде

- `test/e2e/frame-budget.spec.ts`, `test/e2e/frame-budget.ts` — сценарий и судья кадров
- `src/renderer/` на пути стриминга: store `session-delta` (worfy-perf 06), строки статуса и Subagent-ов
  (worfy-agent-activity 02, 05, 09), Ticket card-ы со строкой агента
- `docs/adr/` о бюджете кадров (worfy-perf)

## Готово, когда

- [ ] Причина длинного кадра названа в «Итог» с доказательством (лог CI, trace или test, который её воспроизводит).
  - evidence: review pass · PR #2680 · - - · 862aef219cb313976e15d40c884175489d71a564
  - evidence: review pass · PR #2702 · - - · 7875d2417bf0ca49467580d1d3944dbc7bd3a743
  - evidence: review pass · PR #2716 · - - · 0c56685c5530882c48b54efa46c2d9b6858e1887
- [ ] Исправление в коде; unit или component test на исправленное место, красный до правки.
  - evidence: review pass · PR #2680 · - - · 862aef219cb313976e15d40c884175489d71a564
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/unit/session-node-views.test.tsx` exit 0 (3 tests; 2 red before the fix in src/renderer/session/node-sessions.ts) · mac - · 13aa5113e5a6aac283196694ab13e863ec40e317
  - evidence: test-run fail · frame-budget stays red: end-of-turn frames untouched by this PR · mac - · d42697124cc9887dd52d0c1416094cc7b82d70dd
  - evidence: review pass · PR #2702 · - - · 7875d2417bf0ca49467580d1d3944dbc7bd3a743
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/unit/ticket-agent-line-layout.test.tsx` exit 0 (5 tests; 4 red before the fix in src/renderer/canvas/sources/epics.ts; the end of a turn lays out one Epic, not the frame budget) · mac - · 84397dcf21180a730fbf53dfde1ed241c817de63
  - evidence: review pass · PR #2716 · - - · 0c56685c5530882c48b54efa46c2d9b6858e1887
- [ ] Бюджет 200 ms и timeout-ы test-а не изменены.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/unit/frame-budget.test.ts` exit 0 (33 tests; judgeFrames still red past 200 ms, the diff leaves FRAME_BUDGET and test.setTimeout alone) · mac - · 2e01b6524
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/unit/frame-budget.test.ts` exit 0 (36 tests; judgeFrames still red past 200 ms, the diff leaves FRAME_BUDGET and test.setTimeout alone) · mac - · 58237c7af
  - evidence: review pass · PR #2680 · - - · 862aef219cb313976e15d40c884175489d71a564
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/unit/frame-budget.test.ts` exit 0 (41 tests; FRAME_BUDGET, judgeFrames and test.setTimeout unchanged by the diff) · mac - · e8741465c872cfcd6d5c0615dbcca20330b01f55
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/unit/frame-budget.test.ts` exit 0 (41 tests; FRAME_BUDGET, judgeFrames and test.setTimeout unchanged by the diff) · mac - · 13aa5113e5a6aac283196694ab13e863ec40e317
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/unit/session-node-views.test.tsx test/unit/frame-budget.test.ts` exit 0 (45 tests; FRAME_BUDGET, judgeFrames and test.setTimeout unchanged by the diff) · mac - · 548185d2912d64222b0c189e67fafa462b510c60
  - evidence: review pass · PR #2702 · - - · 7875d2417bf0ca49467580d1d3944dbc7bd3a743
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/unit/frame-budget.test.ts test/unit/ticket-agent-line-layout.test.tsx` exit 0 (52 tests; FRAME_BUDGET, judgeFrames and test.setTimeout unchanged by the diff) · mac - · 84397dcf21180a730fbf53dfde1ed241c817de63
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/unit/frame-budget.test.ts test/unit/ticket-agent-line-layout.test.tsx` exit 0 (53 tests; the profile only on a retry; FRAME_BUDGET, judgeFrames and test.setTimeout unchanged by the diff) · mac - · c311e35ca89690fa6c30d36ade7c0bcd99f8da68
  - evidence: review pass · PR #2716 · - - · 0c56685c5530882c48b54efa46c2d9b6858e1887
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/unit/frame-budget.test.ts` exit 0 (49 tests; React renders and effects named in the slow frame line; FRAME_BUDGET, judgeFrames and test.setTimeout unchanged by the diff) · mac - · 73509bffb26f19ac8e46376edf227dd50ec02172
- [ ] `pnpm lint`, `pnpm typecheck`, `pnpm test` — exit 0; `ci-ok` зелёный на head PR.
  - evidence: ci-check pass · https://github.com/IDSAD-XL/worfy/actions/runs/47537989955/job/145732627560 · ci - · 862aef219cb313976e15d40c884175489d71a564
  - evidence: gate pass · `gate fast` exit 0 · mac - · e8741465c872cfcd6d5c0615dbcca20330b01f55
  - evidence: ci-check pass · https://github.com/IDSAD-XL/worfy/actions/runs/47579246802/job/145863558513 · ci - · 7875d2417bf0ca49467580d1d3944dbc7bd3a743
  - evidence: test-run pass · `pnpm lint` exit 0, `pnpm typecheck` exit 0, 26 test files of the touched modules exit 0 (673 tests) · mac - · 84397dcf21180a730fbf53dfde1ed241c817de63
  - evidence: ci-check pass · https://github.com/IDSAD-XL/worfy/actions/runs/47586232406/job/145884958744 · ci - · 0c56685c5530882c48b54efa46c2d9b6858e1887
  - evidence: gate pass · `gate fast` exit 0 · mac - · 73509bffb26f19ac8e46376edf227dd50ec02172

## Итог

Первый PR (ветка `worfy-polish/214`) — запись из пункта 1. Причина длинного кадра пока не названа, исправления в коде
нет, ticket остаётся открытым.

**Что видно в логах CI.** Строки `[frames]` по частям streaming run-а (job-ы 145648118901 и 145708091591 — красные,
145696109830 — зелёный):

| Run, попытка | canvas max | session-view max | ticket max | p99 всего run-а |
|---|---|---|---|---|
| 47511646109, 1 | 149.3 | 136.3 | 401.4 | 115.7 |
| 47511646109, retry | 384.3 | 211.2 | 196.2 | 134.9 |
| 47531026889, 1 | 83.3 | 133.1 | 684.8 | 83.3 |
| 47531026889, retry | 201.5 | 50.3 | 185.3 | 68.9 |
| 47527123176 (зелёный) | 40.9 | 50.1 | 98.1 | 38.2 |

Длинный кадр бывает во всех трёх частях, то есть он не привязан к одному виду (Canvas, Session view, Ticket card).
В красных run-ах кадров длиннее 100 ms около 1 %, а в двух run-ах больше (p99 115.7 и 134.9 ms). В зелёном таких кадров
нет. Одна ли это работа во всех длинных кадрах, лог не говорит: test печатал только p95, p99 и максимум каждой части.

**Что проверено по коду.** Самая большая работа renderer-а на этой fixture — ответ `claudeHome.subagentsPushed` о
тяжёлой Session: main присылает его примерно раз в секунду, пока writer fixture пишет в файлы её Subagent-ов
(`src/main/push/scheduler.ts`, сбор 950 ms). В ответе 1700 файлов Subagent-ов и 6795 сигналов, около 2.4 MB JSON.
Разовый замер в Node на Mac (диагностика вне PR): копия ответа (`structuredClone`, как IPC) около 5 ms,
`sameData` около 2 ms, `buildSubagentTree` 2.5–5 ms, чтение в main около 24 ms. Даже с CI в 3–5 раз медленнее этого
мало для кадра 200–700 ms. Поэтому по коду причина не доказана. Остаются гипотезы: полная сборка мусора в renderer-е
(каждую секунду в store остаются новые 2.4 MB), совпадение такого ответа с перерисовкой React Flow, или кадр, который
ждал другой процесс (main или GPU), а не занятый поток renderer-а.

**Что добавляет PR.** Каждый кадр streaming run-а от 100 ms (`SLOW_FRAME_MS`) печатается строкой
`[frames] slow frame of … ms in part … at <время>` вместе с тем, что пришло в этом кадре:
- события окна: `agent.event` — в окне, по типу события; все остальные channel-ы — в main, по имени, в момент
  отправки (`<channel> (sent)`). В окне на них нет listener-а: bridge копирует payload каждому listener-у в потоке
  renderer-а, а ответ о Subagent-ах — около 2.4 MB в секунду (review раунда 1);
- long animation frame-ы renderer-а (`PerformanceObserver`, тип `long-animation-frame`): длина, blocking, render,
  style и layout, три самых долгих script-а с тем, кто их вызвал, и местом в bundle;
- блоки main thread больше 200 ms из лога watchdog-а (`<data folder>/diagnostics/main-thread.log`, worfy-perf 03).

Кадр без long animation frame значит, что поток renderer-а был свободен и кадр ждал другой процесс. Следующий красный
CI run этой строкой назовёт виновника. Код строк — `test/e2e/frame-budget.ts` (`slowFrameLines`, `watchInWindow`,
`seenInWindow`, `watchSentInMain`, `sentInMain`), unit test-ы — `test/unit/frame-budget.test.ts`, красные до правки.

Бюджет 200 ms, судья кадров и timeout-ы не менялись. Записи в `test/perf/known/frames/` нет.

**Что ещё неизвестно.** Сама причина. Нужен один CI run с этими строками на красном кадре. После него — исправление
(пункт 2) и, если строки укажут на renderer, unit test на исправленное место.

### Второй PR: красный run 47560449178 и запись CPU процессов

**Что показал красный run.** Push run 47560449178 (80c5e7b1c), job `macos-e2e (1/3)`, test упал в попытке и в retry:
streaming max 332.2 ms, p99 134.3 ms, machine speed 82.1 ms. В двух попытках 17 строк `slow frame` (100–332 ms, во всех
трёх частях). В них 23 разных long animation frame-а renderer-а (два названы в двух строках каждый): blocking 0 ms у всех,
кроме одного с 19 ms; render не больше 25 ms; script-а нет ни в одном. В main блоков больше 200 ms нет. События в этих
кадрах: чаще никаких, иначе `sessions.changed (sent)` и `agent.event`; `claudeHome.subagentsPushed (sent)` нет ни в одном
медленном кадре.

**Что из этого следует, а что нет.** blocking long animation frame-а — сумма того, на сколько каждая задача потока
renderer-а в этом кадре длиннее 50 ms (render прибавляется к самой длинной). blocking 0 ms значит только, что ни одна
задача потока не шла 50 ms и дольше. Много задач по 20–45 ms, script-ы короче 5 ms (Chromium их не называет), разбор IPC и
шаги сборки мусора тоже дают blocking 0. Поэтому ни «поток ждал», ни «не сборка мусора» эти строки не доказывают. Кадр
141.2 ms пустого Canvas (`empty 3` в retry) — из отдельного запуска, без fixture и без строк long animation frame и CPU:
он показывает только, что такой кадр бывает и без fixture.

Гипотеза о сборке мусора из-за ответа о Subagent-ах этими данными не подтверждается и не опровергается; ни одного
`claudeHome.subagentsPushed` в медленных кадрах нет. Перевод этого ответа на patch-и — PR #2700 (worfy-polish 216), он уже
в `main`.

**Что добавляет PR: запись CPU.** Пока идёт streaming run, main раз в 100 ms (`CPU_SAMPLE_MS`) берёт `app.getAppMetrics()` и
запоминает накопленное время CPU каждого процесса (`cumulativeCPUUsage`, не `percentCPUUsage`: его сбрасывает любой
другой вызов, например индикатор памяти). Строка медленного кадра получает часть
`cpu over the <N> ms around it: gpu …%, renderer …%, main …%, utility …%` — доля одного ядра у каждого вида процесса между
последним замером до кадра и первым после него. Одна строка `[frames] gpu feature status: …` печатает
`app.getGPUFeatureStatus()`: композиция и растеризация на GPU или программные. Как читать: процесс GPU около 100 % —
кадр ждал GPU; renderer заметно занят без long task-а его потока — короткие задачи потока renderer-а или его потоки
compositor-а и растеризации; все низкие — кадр не запросили. Код — `test/e2e/frame-budget.ts` (`watchCpuInMain`,
`cpuInMain`, `cpuIn`, `gpuStatusLine`), вызов — `test/e2e/frame-budget.spec.ts`, unit test-ы —
`test/unit/frame-budget.test.ts`, красные до правки. Мутанты убиты: выбор замера до кадра, `setInterval`, процесс без
замера до кадра, сумма нескольких процессов одного вида (fixture теперь с двумя процессами `Tab`).

### Второй раунд PR #2702: что показала запись CPU и исправление

**Что показал CI run 47567562966 на head PR.** Четыре попытки (две в каждом запуске job-а): max 400.8, 301.7, 1249.5 и
216.7 ms, p99 132.5, 102.5, 264 и 84.5 ms. GPU работает на железе: `gpu_compositing enabled`, `rasterization enabled`. В 53
медленных кадрах процесс renderer-а занят на 21–211 % одного ядра (в среднем около 95 %), main — на 5–123 %, процесс GPU
— на 1–14 %. Значит, кадр ждёт не GPU: renderer занят, а раз long task-ов в его потоке нет, это короткие задачи потока или
потоки compositor-а и растеризации. В 28 из 53 медленных кадров есть `sessions.changed (sent)`, в длинных их много: кадр
1249.5 ms — ×23, кадры 368.2 и 416.5 ms — ×10 и ×11. В кадре 1249.5 ms ещё и блок main 236 ms `ledger.read`.

**Стоит ли сама запись кадров.** Три попытки из четырёх лежат в разбросе `main` без записи CPU (run 47560449178: max 332.2
и 300.2, p99 134.3 и 67.6; run-ы из таблицы выше: max 201–685, p99 69–135). Четвёртая (1249.5 ms) пришлась на обычный
поток `sessions.changed` (×23 за этот кадр) и блок main `ledger.read`. Цену `app.getAppMetrics()` на runner-е отдельно никто не мерил. Во втором
раунде замер был реже (250 ms), в третьем снова 100 ms: 35 из 53 медленных кадров длятся 100–200 ms, и при 250 ms
промежуток вокруг кадра длиннее его до 500 ms, доля каждого процесса размывается в 2–3 раза; а данных, что замер раз в
100 ms портит кадры, нет.

**Длинные кадры и `sessions.changed`: что строки показывают, а что нет.** Из 18 кадров длиннее 200 ms в run 47567562966
в 9 нет ни одного `sessions.changed` (216.6, 227.9, 366, 268.7, 301.7, 332.4, 248.4, 215.1 и 216.7 ms); в run 47566927418
так же (263.2, 265.7, 216.5 ms). Во всех шести красных попытках есть кадр длиннее 200 ms в конце turn-а Session: события
`tool_result`, `subagent`, `background_tasks`, `result`, renderer занят на 146–211 % ядра. А самые длинные кадры с
`sessions.changed` (1249.5, 436.3, 400.8, 368.2 ms) идут при renderer-е на 40–45 %: большую часть такого кадра он не
работал. Поэтому `sessions.changed` не причина кадров дольше 200 ms. Главный открытый кандидат — работа renderer-а в конце
turn-а Session.

**Лишняя перерисовка, которую убирает PR.** Main шлёт окну `sessions.changed` на каждое событие Session
Node-а, на каждый text delta тоже (`src/main/agent/node-sessions.ts`, `apply` → `setView` → `publish`), и почти всегда
меняется только `version`. Session Ship ticket-а — Session Node, её delta идут примерно 25 в секунду. В renderer-е каждый
такой view создавал новый объект `byNode` в store (`src/renderer/session/node-sessions.ts`, `acceptSessionNodeView`), и
заново рисовались все, кто следит за views: каждая видимая Ticket card (`useTicketAgentLine` → `useSessionNodeViews`),
источник Epic-ов Canvas-а (`useTicketsWithAgentLine` в `src/renderer/canvas/sources/epics.ts` заново считает строку агента
у всех Ticket-ов Project-а), Session Node этой Session, Sessions в sidebar, `NotificationTarget` и `ClaudeServers`. Это
лишняя работа renderer-а на каждый delta, но не доказанная причина кадров дольше 200 ms (выше).

**Что меняет PR.** `acceptSessionNodeView` берёт view, отличающийся от того, что уже есть, только `version`, без
нового объекта: двигается только версия Node-а (поле `versions` store-а), `byNode` и сам view остаются теми же, и никто из
следящих не рисуется заново. Изменившийся view берётся как раньше; старый view (гонка ответа `sessions.views` и события)
отбрасывается и тогда, когда новее был view без изменений. Test — `test/unit/session-node-views.test.tsx`: 24 view без
изменений не рисуют заново ни `useSessionNodeViews`, ни `useSessionNodeView`, ни `useSessionNodeViewOf`; до правки красный
(2 из 3). Ещё один test: изменившийся v3, затем более старый изменившийся v2 — v2 отбрасывается. Мутанты убиты: версия не
двигается на view без изменений; версия не пишется на изменившемся view; вложенный объект (`restart`) считается равным.

**Что осталось.** Этот PR убирает только лишние перерисовки на view, где изменилась одна `version`. Кадры дольше 200 ms в
конце turn-а Session он не трогает, поэтому test `frame-budget` после него, скорее всего, останется красным, и ticket этим
PR не закрывается: пункт 2 открыт, следующий шаг — работа renderer-а в конце turn-а. Отдельный ticket, не в этом PR: main
шлёт view на каждое событие Session Node-а (`src/main/agent/node-sessions.ts`, `apply` → `setView` → `publish`), даже когда
изменилась одна `version`; main должен такой view не слать. Блок main 236 ms `ledger.read` тоже не тронут. Бюджет 200 ms,
судья кадров и timeout-ы не менялись. Записи в `test/perf/known/frames/` нет.

### Третий раунд (2026-12-06): конец turn-а Session

**Что показал красный run 47569579016 на `main` (87116e42a).** Job `macos-e2e (2/3)`, обе попытки: max 248.9 и 386.8 ms,
p99 100.8 и 99.1 ms. Кадры дольше 200 ms — только в части `ticket`, в самом её конце, когда обе Session заканчивают turn. В
попытке 1 подряд идут кадры 116.2, 133.5, 117, 117.6, 248.9 и 132.6 ms (с 22:42:24.298 до 22:42:25.16, около 860 ms). В первых
четырёх приходят события конца turn-а: `tool_result` ×3–4, `subagent` ×1–2, `background_tasks`, `result`, `state`, `text`; от
main — `orchestrator.changed`, `assistant.changed`, `layout.changed`. В самом длинном кадре (248.9 ms) и в следующем
событий нет совсем. В попытке 2 так же: кадр 299.4 ms с событиями конца turn-а, затем кадр 386.8 ms без событий. Long
animation frame-ы этих кадров — 246–375 ms, blocking 0 ms (один раз 59 ms), render 17–77 ms, script-а нет. Итак, работа
идёт уже после того, как события пришли: её запускает конец turn-а (ответы на `invoke`, effect-ы, таймеры, ответ ELK), и
никакая одна задача потока не длится 50 ms. «No script» здесь, скорее всего, ничего не доказывает. Chromium называет
script long animation frame-а только от 5 ms и только для точек входа, которые знает сам (listener события, callback,
promise). Listener-ы IPC Electron-а, с которых начинается почти вся работа worfy, могут в этот список не попадать. Это
вывод, не проверка.

**Что найдено в коде и измерено.** Строка агента на Ticket card появляется, когда turn её Session начинается, и пропадает,
когда он кончается (`turnView` в `src/renderer/canvas/ticket-agent-line.ts`). Карточка становится ниже, и Epic этой
карточки надо разложить заново. Но источник Epic-ов (`buildEpicNodes` в `src/renderer/canvas/sources/epics.ts`) клал записи
по Ticket-ам из контекста карточек (`agentLines`, `reviewChips`, `sideEffects`, `limits`, `returns`) во входы каждого Epic-а
целиком, одной строкой `cardsKey`. Поэтому конец одного turn-а заново считал высоты карточек, ключ ELK и раскладку рамки
у всех Epic-ов Project-а; на fixture heavy-user это около 500 Ticket-ов. Замер в Node на Mac (диагностика вне PR, test
`buildEpicNodes` на 10 Epic-ах по 50 Ticket-ов, медиана 20 повторов): 5.3 ms на один конец turn-а до правки, 0.59 ms после.
Даже при CI в 3–5 раз медленнее это 15–25 ms, а не 250 ms. Значит, это часть работы конца turn-а, а не доказанная причина
кадра дольше 200 ms.

**Что меняет PR.**
- Ключ входов Epic-а (`cardsKey(cards, epic)`) берёт из записей по Ticket-ам только Ticket-ы этого Epic-а, в порядке ключей.
  То, что читают все карточки (имена Stage-ей, репозитории), по-прежнему у всех. Конец turn-а теперь раскладывает только
  Epic своего Ticket-а. Экономия — работа JavaScript (`cardHeights`, `elkKey`, `frameLayout` остальных Epic-ов), а не
  перерисовка: Ticket Node-ы остальных Epic-ов оставались теми же объектами и до правки (путь polish 152), test проверяет
  это `toBe` по каждому Node-у.
  Test — `test/unit/ticket-agent-line-layout.test.tsx`, до правки красный (4 из 5). Мутанты убиты: фильтр по Epic-у снят;
  фильтр по началу имени (`ab/1` попадал в Epic `a`); ключи без сортировки; имена Stage-ей выпали из ключа.
- Запись для следующего красного run-а. Только на retry (`profilesAttempt(test.info().retry)`, review PR #2716, раунд 1)
  test, пока идёт streaming run, пишет CPU profile потока JavaScript окна (Chrome DevTools Protocol, домен `Profiler`,
  сэмпл раз в 1 ms, `PROFILE_SAMPLE_US`). Первая попытка меряет кадры без profile-а, как и пустой Canvas: цену сэмплов
  никто не мерил, и она не должна попадать в бюджет 200 ms. CI делает retry только после красной попытки, так что profile
  пишется именно тогда, когда он нужен. Строка медленного кадра retry получает часть
  `js over <N> ms sampled: …; entries of worfy's code: …`. Первая половина — функции с наибольшим собственным временем в
  сэмплах этого кадра, вместе с `(idle)`, `(garbage collector)` и `(program)` (работа Chromium вне JavaScript). Вторая —
  внешняя функция кода renderer-а на стеке каждого сэмпла, то есть что запустило работу (listener IPC, callback rAF,
  таймер). React собран в тот же bundle, поэтому у работы, которую React планирует сам (`performWorkUntilDeadline` его
  scheduler-а, задача MessageChannel), входом окажется функция React, а не код worfy, который попросил обновление.
  Bundle минифицирован, поэтому у функции печатается начало её кода из собранного файла (`SOURCE_CHARS`, 80
  символов): имена свойств и строки минификация не трогает. Часы profile-а кладутся на время эпохи по замерам окна до и после
  `Profiler.start`; строка `[frames] js profile: …` печатает эту погрешность. Если сессии DevTools нет, test печатает
  `[frames] js profile: not recorded (…)` и идёт дальше без этой части; profile, который успел начаться, при этом
  останавливается. На первой попытке строка `[frames] js profile: not on the first attempt; a retry records it`. Код — `test/e2e/frame-budget.ts` (`jsIn`,
  `sourceReader`, `rendererCode`), вызов — `profileWindow` в `test/e2e/frame-budget.spec.ts`, unit test-ы —
  `test/unit/frame-budget.test.ts`. Мутанты убиты: вход — самая внутренняя функция вместо внешней; вес сэмпла — время до него,
  а не после; сэмплы вне кадра считаются; profile на первой попытке.

**Что ещё не проверено и куда смотреть.** Цена profile-а на runner-е не мерена: сэмпл раз в 1 ms добавляет потоку renderer-а
немного работы, поэтому кадры retry с profile-ом могут быть чуть длиннее кадров первой попытки. Кандидаты конца turn-а, которые этот PR не трогает (найдены чтением кода, не измерены):
- `claudeHome.watchSubagents`: когда у Session перестают идти Subagent-ы, renderer заново просит полный ответ
  (`noteRunning` → `pushed.refresh` в `src/renderer/claude-home/subagents.ts`).
- `ledger.read`: при смене `costUsd` в `orchestrator.changed` его вызывает `refreshLimits` в
  `src/renderer/canvas/badges/limits-share.ts`; в main этот вызов уже давал блок 236 ms.
- Проход Canvas-а по всем Node-ам и Edge-ам на любой новый массив любого источника (`toFlowNodes`, `edgesOf` в
  `src/renderer/canvas/Canvas.tsx`) — вне следа тикета.
Следующий красный run строкой `js over …` назовёт, какой из них (или что-то иное) занимает кадр. Пункт 1 этим PR не закрыт:
причина кадра дольше 200 ms с доказательством не названа. Пункт 2 — часть работы конца turn-а убрана; что `frame-budget`
станет зелёным, этот PR не утверждает: это покажет только CI. Бюджет 200 ms, судья кадров и timeout-ы не менялись. Записи в
`test/perf/known/frames/` нет.

### Четвёртый раунд (2026-12-06): первый CPU profile красного retry

**Run.** Push run 47646074824 на `main` (b0c98678f, merge #2731 — он правит только `scripts/affected-tests.mjs`,
`scripts/vitest-electron.mjs` и их contract test, ни renderer, ни e2e: revert #2731 `main` не позеленит). Job
`macos-e2e (2/3)`, `test/e2e/frame-budget.spec.ts:304` красный в попытке (max 254.2 ms) и в retry (max 233.7 ms). Retry впервые
записал CPU profile окна (сэмпл раз в 1 ms). Места в bundle сверены по сборке того же commit-а: `pnpm build` даёт тот же
файл `index-YpvLiJoi.js`.

**Медленные кадры бывают трёх видов.**

1. **Конец turn-а: работа React, поток JavaScript занят весь кадр.** Кадр retry 233.7 ms (12:04:38.595, сразу после двух
   событий `result`): `js over 235 ms sampled: (program) 60 ms, commitHostUpdate 18 ms, (anonymous) «(item) => item.height(…»
   10 ms, removeEventListener 10 ms, keepOutKey 10 ms, other 128 ms`; `(idle)` в первой пятёрке нет, то есть поток почти не
   отдыхал. Вход 164 ms из 235 — `index-YpvLiJoi.js:10622:31`, это microtask, который ставит `scheduleImmediateRootScheduleTask`
   react-dom и который вызывает `processRootScheduleInMicrotask`: синхронная отрисовка. Так React рисует обновления из `useSyncExternalStore`, на котором стоят store-ы
   zustand и React Flow: без уступок потоку, одной задачей на каждое обновление. Long animation frame — blocking 11 ms, то
   есть задач много и каждая короче 50 ms. Следующий кадр 133.1 ms — то же (вход React 102 ms; `drag2.on` из d3-drag 11 ms,
   id маркеров рёбер React Flow 10 ms, `setState` zustand 9 ms, `buildSubagentTree` 8 ms). В попытке 1 в тот же момент
   кадр 233.6 ms: long animation frame 229 ms, blocking 0, render 1 ms, renderer 84 % ядра. Самые дорогие места по
   собственному времени — React (`commitHostUpdate` — правки DOM-свойств множества элементов), селекторы store-а React Flow
   на каждое его изменение (`keepOutKey` в `src/renderer/canvas/overlays/SelectionToolbar.tsx` обходит все Node-ы; id
   маркеров обходят все Edge-и), перепривязка d3-drag (Node-ы React Flow заново ставят свой drag), высоты Ticket card
   (`wrapHeight` в `src/renderer/canvas/ticket-card.ts`). Остальные 128 ms размазаны по функциям короче 10 ms каждая: это
   широкая перерисовка, а не одна тяжёлая функция. **Это код worfy.** Какие именно компоненты React рисует, строка не
   называет: вход у всей работы — microtask React-а, а пятёрка по собственному времени — функции React.
2. **Отрисовка кадра без JavaScript.** Retry 147.8 ms (12:04:33.997): long animation frame 163 ms, blocking 100 ms, render
   150 ms, style и layout 18 ms; в profile-е `(idle) 131 ms` из 161 — поток JavaScript ждал; процесс renderer занят на 254 %
   ядра, GPU 3 %. Попытка 1: 248.3 ms (render 254 ms, style и layout 23 ms, renderer 197 %). Время уходит в фазу отрисовки
   вне JavaScript и вне style и layout: paint, commit слоёв в compositor и растеризация на других потоках renderer-а.
   Отдельно — кадр попытки 1 254.2 ms (12:03:20.140, `claudeHome.subagentsPushed (sent)`): render 56 ms, renderer 39 % за
   356 ms, то есть большую часть кадра никто не работал. Этот вид profile причиной в коде не называет.
3. **Снимок DOM trace-а Playwright — работа самого test-а.** Retry 149.7 ms (начало части `session-view`): `visitNode 93 ms,
   (garbage collector) 15 ms, query 11 ms`, `entries of worfy's code: none`; 100.4 ms (начало части `ticket`): `visitNode 34 ms,
   visitChild 17 ms, query 15 ms, getAttribute 8 ms`. `visitNode` и `visitChild` — `captureSnapshot` из snapshotter-а trace-а
   Playwright (`playwright-core` 1.63.0, `lib/coreBundle.js`, строки 14923 и 15006): `test/e2e/helpers.ts:356` включает
   trace приложения со `snapshots: true`, а `window.evaluate`, `waitForFunction` и `screenshot` снимают весь DOM
   (`snapshot: true` в метаданных протокола). Такой кадр — первый в части, сразу после смены вида: `recordFrames` начинает
   запись своим `window.evaluate`. В этом run-е такие кадры до 152 ms, бюджет они не нарушили, но это шум измерения, а не
   приложение.

**Что меняет PR.** Только запись, исправления в коде приложения нет: profile не называет компонент, а чинить вслепую
(`keepOutKey`, 10 ms из 233.7) кадр под 200 ms не опустит.
- Строка медленного кадра получает `React renders: …; React effects: …` — компоненты, в render-е или effect-е которых был
  сэмпл, с тем, что они вызвали (`REACT_RENDERS`, `REACT_EFFECTS`, `jsIn` в `test/e2e/frame-budget.ts`). React вызывает
  компонент из `renderWithHooks`, а effect — из `commitHookEffectListMount`, и никогда из родительского компонента; bundle
  имена React-а и компонентов сохраняет. Так следующий красный retry назовёт, кто рисуется в конце turn-а.
- Весь profile пишется в вывод test-а, `renderer.cpuprofile` (CI кладёт его в artifact упавшего test-а); DevTools открывает
  его целиком. Строка `[frames] js profile: renderer.cpuprofile …` печатает время его начала.
- Unit test — `test/unit/frame-budget.test.ts` («names the React component…»). Мутанты убиты: внешний компонент вместо
  внутреннего; effect считается render-ом.

**Как поступить с красным `main`.** Revert #2731 test не исправит (выше), поэтому подходит исключение из правил merge
(решение владельца 2026-11-17, поправка ADR-0083): через 1 час test уходит в карантин с deadline, revert не делается.
Карантин — запись в `test/e2e/quarantine.ts` с владельцем `worfy-polish 214` и сроком не дальше 14 дней; это путь
проверки, след тикета его не называет, правку делает Orchestrator. Бюджет 200 ms, судья кадров и timeout-ы не менялись.
Записи в `test/perf/known/frames/` нет.

**Те же ли это подвисания, что видит владелец (ticket 226).** Вид 1 может давать короткие подвисания окна и на
настоящей машине: синхронная перерисовка React из store-ов zustand и React Flow не уступает поток, пока не закончит, и на
каждое событие конца turn-а идёт заново. На runner-е это около 165 ms работы на кадр; на Mac владельца, по замеру
machine speed (57–74 ms на runner-е), вероятно, в 2–4 раза меньше, но с большим числом Session и Ticket-ов работа растёт.
Подвисает при этом окно (поток renderer-а), а не main: блоков main больше 200 ms в этом run-е нет. Вид 2 (отрисовка вне
JavaScript) на машине с более сильным GPU и без runner-а, скорее всего, короче. Это вывод по профилю CI, на машине
владельца не проверено.
