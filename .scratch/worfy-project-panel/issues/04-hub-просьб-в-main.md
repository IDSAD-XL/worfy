# 04: Hub просьб в main — канал, Linked machine, сценарий бюджета main-потока

Type: task
Status: done 2026-12-04T21:05Z
PR: #2619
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
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/contract/asks-hub.test.ts` exit 0 · mac - · 1f7920182530bc83ba608cb899435d744322dcad
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/contract/asks-hub.test.ts` exit 0 (18 tests) · mac - · 156d379a35973b4fd0edf3f684abc381c7b9af11
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/contract/asks-hub.test.ts test/contract/autopilot-wiring.test.ts test/contract/autopilot-faults-restart.test.ts test/unit/autopilot-restart.test.ts` exit 0 (asks-hub 19 tests) · mac - · 729d218c863c91dca6b81e128a27d175fd9ef19f
  - evidence: review pass · PR #2619 · - - · 71ae0e43c537460077c8f0ec0056226ce09e12a3
- [ ] Contract test: окно Linked machine видит просьбы только Project-ов с доступом.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/contract/asks-hub.test.ts test/unit/link-access.test.ts` exit 0 · mac - · 1f7920182530bc83ba608cb899435d744322dcad
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/contract/asks-hub.test.ts test/unit/link-access.test.ts` exit 0 · mac - · 156d379a35973b4fd0edf3f684abc381c7b9af11
  - evidence: review pass · PR #2619 · - - · 71ae0e43c537460077c8f0ec0056226ce09e12a3
- [ ] Contract test: «Sent» и Dismiss переживают перезапуск hub-а и лежат в папке данных Project-а; в репозиторий
      Project-а ничего не записано.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/contract/asks-hub.test.ts` exit 0 · mac - · 1f7920182530bc83ba608cb899435d744322dcad
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/contract/asks-hub.test.ts` exit 0 · mac - · 156d379a35973b4fd0edf3f684abc381c7b9af11
  - evidence: review pass · PR #2619 · - - · 71ae0e43c537460077c8f0ec0056226ce09e12a3
- [ ] Сценарий бюджета ADR-0116 для hub-а: p99 не больше 50 мс, ни одной остановки дольше 200 мс.
  - evidence: test-run pass · `WORFY_PERF_BUDGET=full node scripts/vitest-electron.mjs test/contract/main-thread-budget.test.ts -t asks-hub` exit 0 (p99 1.5 ms, max 30.5 ms) · mac - · 1f7920182530bc83ba608cb899435d744322dcad
  - evidence: test-run pass · `WORFY_PERF_BUDGET=full node scripts/vitest-electron.mjs test/contract/main-thread-budget.test.ts -t asks-hub` exit 0 (real askSources over a real ScheduleStore; p99 2.5 ms, max 57.8 ms) · mac - · 156d379a35973b4fd0edf3f684abc381c7b9af11
  - evidence: test-run pass · `WORFY_PERF_BUDGET=full node scripts/vitest-electron.mjs test/contract/main-thread-budget.test.ts -t asks-hub` exit 0 (p99 3.6 ms, max 30.8 ms) · mac - · 729d218c863c91dca6b81e128a27d175fd9ef19f
  - evidence: review pass · PR #2619 · - - · 71ae0e43c537460077c8f0ec0056226ce09e12a3
- [ ] `pnpm lint`, `pnpm typecheck`, `pnpm test` — exit 0; `ci-ok` зелёный на head PR.
  - evidence: ci-check pass · https://github.com/IDSAD-XL/worfy/actions/runs/47415829896/job/145345023565 · ci - · 71ae0e43c537460077c8f0ec0056226ce09e12a3

## Итог

Новая папка `src/main/asks/`:

- `hub.ts` — `AsksHub` (`hub.ts:80`), один на worfy. Пока есть подписчик, держит список просьб каждого Project-а списка,
  собранный `asksOf` (Ticket 02) над снимком источников. Сам ничего не опрашивает: источники зовут `changed(projectId)`
  или `changed(null)` для всех (`AsksHubSources.listen`). Сборка Project-а — не чаще раза в `gapMs` (1 с): перемены за это
  время сливаются в одну сборку в конце секунды, перемена во время сборки — в одну после неё (`schedule`, `hub.ts:228`).
  Одинаковый список не отправляется и revision не меняет (`hub.ts:280`); новый получает revision больше прежнего и не
  меньше времени в мс, так что окно после перезапуска worfy тоже берёт больший. Первый список Project-а не рассылается:
  его отдаёт `list` (как первое состояние у hub-а живого состояния).
- `store.ts` — записи hub-а в `<папка данных Project-а>/asks.json`: ответы на Ticket-ы («Sent» — Ticket, его `Status:` и
  `Blocked reason:` в момент отправки, без слов владельца) и Run-ы с Dismiss. `markSent` (`hub.ts:142`) и `dismissRun`
  (`hub.ts:162`) пишут файл сразу; новый hub читает его при первой сборке. Через 24 часа без перемены Ticket-а hub сам
  собирает список ещё раз — «Not recorded yet».
- `sources.ts` — источники hub-а (`askSources`, `sources.ts:105`) над частями приложения (`AppAskParts`,
  `sources.ts:83`), без импортов приложения: SessionRegistry (открытые вопросы и разрешения, `error` с текстом события
  `state`), workflow model каждого Project-а через `followWorkflows`, группа Ready to check сервиса Acceptance, PR inbox,
  journal Autopilot-а (последний Run читается из файла один раз, потом ведётся по строкам) и состояние Autopilot-а (Run,
  прерванный перезапуском, и «unknown side effects»), Schedules и их история. Время открытого запроса и `error` Session-и —
  когда hub впервые их увидел (`sources.ts:144-160`): события запросов в main приходят без `at`, и сборка по
  постороннему поводу даёт тот же список. Schedules и история читаются один раз и держатся в памяти до события `changed`
  store-а (`sources.ts:178`, `:299`), так что сборка не читает файлов. Чтение, которое никто не слушает (`list` или
  `markSent` hub-а без окна), и остановка источников всё это забывают (`sources.ts:222`): событие, которое бы это
  сбросило, некому услышать.
- `app.ts` — части приложения (`appAskParts`, `app.ts:15`) и один hub (`appAsksHub`, `app.ts:37`).

Состояние Autopilot-а приходит hub-у через новый `src/main/autopilot/state-listeners.ts`: Autopilot приложения в своём
`onChange` (`src/main/ipc/autopilot.ts:274`) отдаёт туда каждое опубликованное состояние, hub слушает его
(`sources.ts:312`). Так Run, прерванный перезапуском, даёт просьбу Resume без строки journal-а. `src/main/ipc/autopilot.ts`
не из «Где в коде» — правка в две строки (импорт и вызов); отдельный модуль — чтобы hub не тянул `ipc/autopilot.ts` и не
создавал Autopilot. Contract test этой связи — в `test/contract/autopilot-wiring.test.ts` (тоже не из «Где в коде»: там
Autopilot приложения со stand-in-ами): Run, прерванный выходом из worfy, у Project-а на паузе остаётся прерванным при
старте без строки journal-а, и его состояние доходит до слушателя `onAutopilotState` с id Project-а.

Канал — `src/shared/ipc/asks.ts`: `asks.get` (`{ projectId }` → список) и `asks.changed`, оба `project` и `read`.
Обработчики — `src/main/ipc/asks.ts`: окно подписывается первым `asks.get` и получает `asks.changed` любого Project-а.
Linked machine не видит Project-ы `localOnly`: `asks.get` отвечает «No Project with id …», событий о них ей не шлют
(`ipc/asks.ts:34`, `:37`), даже если Project стал local-only после подписки.

Сценарий бюджета ADR-0116 — `asks-hub` в `test/contract/main-thread-budget.test.ts` (`asksHub`): настоящий `askSources`
над настоящим `ScheduleStore` (20 Schedule-ов в папке fixture), 30 Project-ов с Ticket-ами тяжёлой workflow model и
четырьмя Session-ами с вопросом, перемена одного Project-а каждые 10 мс и всех — каждые 300 мс, промежуток между
сборками в 10 раз короче, как у остальных сценариев. На Mac под нагрузкой eval-а: p99 2–2,5 мс, max 55,9–57,8 мс.
Ревью раунда 1 предложило на выбор настоящий store в сценарии или Schedules в памяти — сделано и то и другое.

Выбор, где Ticket молчит:

- Обработчики — новый файл `src/main/ipc/asks.ts`, не правка `src/main/ipc/index.ts`: `index.ts` сам находит модули
  `src/main/ipc/*.ts` (ADR-0006), и строку в него добавлять не нужно. Новый `project`-канал требует строки в списке
  `READ_CALLS` `test/unit/link-access.test.ts` — файл не из «Где в коде», правка в одну строку.
- Каналов записи у hub-а нет: «Sent» и Dismiss — методы hub-а в main. Их зовут Ticket 07 (ответ на Ticket уходит
  сообщением Orchestrator-у — `src/main/ipc/orchestrator.ts`) и Ticket 08 (Dismiss — `src/main/ipc/autopilot.ts`), там же
  и отказ при Read only.
- Подписка окна — на все Project-ы, не на один: sidebar Ticket-а 09 считает просьбы каждого Project-а. Список Project-а
  окно берёт `asks.get`.
- Название просьбы Session-а — её id: имя Node-а знает окно.
- Session, прерванная перезапуском, и Product Session, которая ждёт, здесь всегда `null`: их источники
  (`src/main/agent/continuity.ts`, `src/main/product/topic.ts`) — в «Где в коде» Ticket-а 08.
- Время просьбы «unknown side effects» — `null`: состояние Autopilot-а его не несёт.
- Строка journal-а любого вида зовёт сборку Project-а, как и каждое состояние Autopilot-а. Сборка всё равно не чаще
  раза в секунду.
- Dismiss хранит 20 последних Run-ов: просьбу даёт только последний Run Project-а.
