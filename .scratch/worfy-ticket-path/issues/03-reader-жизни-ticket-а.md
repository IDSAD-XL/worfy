# 03 — Reader жизни Ticket-а: источники Flight Recorder и история `Status:`, кэш в памяти, опрос Ticket-ов в работе раз в 5 минут, бюджет вызовов

Type: task
Status: claimed 2026-12-04T20:42Z
Branch: worfy-ticket-path/03
Blocked by: 01
Source: [spec.md](../spec.md), «Ticket-ы», 3; «Решение», пункт 1; «Решения владельца», 2026-12-04, ответ на вопрос 1
(«Все да»); «Решено советником» («Чтение и квота GitHub»); «Решения по реализации» («Reader жизни Ticket-а»); «Решения
по test-ам», Seam 2; истории 5, 6, 12, 13, 14, 16; «Риски» (квота GitHub, main thread); «Волны», Wave 2; [записка для
Orchestrator-а](../../../docs/product/affectui/для-orchestrator-а-worfy-ticket-path.md), «Квота GitHub, Ticket 3»

Кто: агент. Глубина ревью — `medium`.

## Что происходит

- Источники пути у Flight Recorder: GitHub по ветке Ticket-а, marks file, reflog для Ticket-а без PR. Историю строки
  `Status:` из git читает Work track. Источников Work track мало: в них нет отметок, push-ей, approval и открытых PR.
- Полный путь одного Ticket-а стоит до 3 вызовов `gh` и 2 `git log`. Квота GitHub общая на всю работу worfy: PR inbox,
  CI, Flight Recorder.
- ADR-0092: шкала вычисляется при открытии, на диск ничего не пишется.

## Что строить

1. Reader жизни Ticket-а в main: GitHub по ветке Ticket-а (`<epic>/<NN>`), marks file, reflog, история строки
   `Status:`. Отдаёт события модели Ticket-а 01.
2. Кэш в памяти, пока worfy открыт; на диск ничего не пишется.
3. Ticket-ы в работе (не Queued и не Done) пересчитываются раз в 5 минут: до 30 вызовов `gh` за пересчёт, около 360 в
   час.
4. Путь Ticket-а в Done и любого другого не в работе читается по запросу (при открытии popover-а) и держится в кэше.
   Пока идёт чтение, отдаётся состояние «читается», а не пустой путь.
5. Сводка Epic-а (Ticket 06) читает через этот reader только по запросу.
6. Чтение и разбор асинхронны и не держат main thread дольше бюджета.
7. Linked machine получает путь так же, как основная машина.
8. Если reader упрётся в ADR-0092, Ticket называет это в «Итог»; Amendment оформляет Orchestrator по правилам ADR.

## Где в коде

- `src/main/flight-recorder/github.ts` — чтение GitHub у Flight Recorder
- `src/main/flight-recorder/local-verdicts.ts` — reflog и вердикты без PR
- `src/main/workflow/marks.ts` — marks file
- `src/main/work-track/ticket-status.ts` — история строки `Status:` в git
- `src/main/flight-recorder/service.ts` — сервис Flight Recorder в main
- `src/main/github/prs.ts` — вызовы `gh` для PR
- `test/contract/flight-recorder-github.test.ts` — образец contract test-а на чтение GitHub
- `test/contract/main-thread-budget.test.ts` — бюджет main thread (`test:perf`)
- новый reader и его contract test — новые файлы; PR называет их

## Готово, когда

- [ ] Contract test-ы на fake `gh` и git: число вызовов на Ticket (до 3 `gh` и 2 `git log`); кэш — второй запрос того
      же Ticket-а без вызовов; опрос только Ticket-ов в работе, раз в 5 минут; Ticket в Done — только по запросу.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/contract/ticket-path-reader.test.ts` exit 0 · mac - · 72ddb6246d4a241e9c02c604a64ac793b0f944db
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/contract/ticket-path-reader.test.ts test/contract/ticket-path-ipc.test.ts` exit 0 (review round 1) · mac - · 360a06a34d7ee5b284ee469e006604d784db0ea6
- [ ] Contract test считает вызовы `gh` за час на Epic-е с 10 Ticket-ами в работе: не больше 360.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/contract/ticket-path-reader.test.ts` exit 0 · mac - · 72ddb6246d4a241e9c02c604a64ac793b0f944db
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/contract/ticket-path-reader.test.ts` exit 0 (review round 1: one budget for every Project, 2 gh a Ticket) · mac - · 360a06a34d7ee5b284ee469e006604d784db0ea6
- [ ] Contract test: пока идёт чтение, reader отдаёт состояние «читается».
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/contract/ticket-path-reader.test.ts` exit 0 · mac - · 72ddb6246d4a241e9c02c604a64ac793b0f944db
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/contract/ticket-path-reader.test.ts test/contract/ticket-path-ipc.test.ts` exit 0 (review round 1) · mac - · 360a06a34d7ee5b284ee469e006604d784db0ea6
- [ ] Test: reader ничего не пишет ни в репозиторий проекта, ни в папку данных worfy (ADR-0005, ADR-0092).
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/contract/ticket-path-reader.test.ts` exit 0 · mac - · 72ddb6246d4a241e9c02c604a64ac793b0f944db
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/contract/ticket-path-reader.test.ts` exit 0 (review round 1, real git: Tickets root in and out of a repository) · mac - · 360a06a34d7ee5b284ee469e006604d784db0ea6
- [ ] `pnpm test:perf` — exit 0.
- [ ] `pnpm lint`, `pnpm typecheck`, `pnpm test` — exit 0; `ci-ok` зелёный на head PR.

## Итог

Новый модуль `src/main/flight-recorder/ticket-path-reader.ts`, класс `TicketPathReader`. Он читает события одного
Ticket-а и строит его путь моделью Ticket-а 01 (`ticketPath`, `ticket-path-reader.ts:366`):

- Источники. История строки `Status:` в git — только файл этого Ticket-а (`NN-*.md` или `NN.md`,
  `ticket-path-reader.ts:313`), через `readTicketStatusChanges`: 2 `git log` (`ticket-path-reader.ts:315`). GitHub по
  ветке Ticket-а через `GithubReader` Flight Recorder-а: PR-ы ветки и запуски CI ветки — не больше 2 вызовов `gh` на
  Ticket при любом числе PR-ов ветки (`GH_CALLS_PER_TICKET`, `ticket-path-reader.ts:42`). Запуски merge commit-а
  reader не читает (`mergeRuns: false`, `ticket-path-reader.ts:145`; параметр — `github.ts:53`, проверка —
  `github.ts:129`): они дают только факты работы CI на шкале и не меняют Stage. GitHub читается только у Project-а,
  чьи Ticket-ы кончаются PR-ом (не Silent mode, не `local-green`), как у сервиса Flight Recorder. Ticket без PR, над
  которым работали: marks file и reflog его ветки через `readLocalVerdicts` (`ticket-path-reader.ts:354`).
- История `Status:` читается там, где лежат Ticket-ы: в корне Ticket-ов Project-а (`projectLayouts().ticketsRoot`; в
  Silent mode это Workflow folder вне репозитория кода). Reader спрашивает
  `git rev-parse --show-toplevel --show-prefix` в этой папке (`ticket-path-reader.ts:309`) и читает историю в том
  репозитории, где она лежит, с её префиксом (`tickets.root` Profile-а тоже). Если папка не в git-репозитории, в
  `problems` уходит `NO_HISTORY` (`ticket-path-reader.ts:46`), а событием `Status:` становится текущая строка `Status:`
  workflow model (`modelStatus`, `ticket-path-reader.ts:99`). Та же строка добавляется, когда git её ещё не знает
  (claim не закоммичен).
- `src/main/work-track/ticket-status.ts` получил три необязательных параметра: `pathspec` (`ticket-status.ts:54`) —
  какие файлы Ticket-ов читать, `prefix` (`ticket-status.ts:56`) — где корень Ticket-ов в репозитории, и `lines`
  (`ticket-status.ts:58`, тип `GitLines`) — чем запускать git. Без них Work track читает как раньше.
- Кэш в памяти (`get`, `read`: `ticket-path-reader.ts:156`, `ticket-path-reader.ts:166`). Второй запрос того же
  Ticket-а не вызывает ни `gh`, ни git. На диск ничего не пишется. Путь вычисляется из событий при каждом чтении и не
  хранится, так что ADR-0092 не задет.
- Пока Ticket читается первый раз, `get` отдаёт `{ state: 'reading' }`, а не пустой путь. Подписчики (`subscribe`,
  `ticket-path-reader.ts:174`) получают каждый прочитанный путь.
- Опрос (`watch`: `ticket-path-reader.ts:183`, `pollOnce`: `ticket-path-reader.ts:237`). Пока Project открыт хоть
  одним `watch`, его Ticket-ы в работе (`work`, `blocked`, `ticket-path-reader.ts:93`) читаются заново раз в 5 минут
  (`POLL_INTERVAL_MS`, `ticket-path-reader.ts:38`). Таймер один на все Project-ы; он останавливается с последним
  `watch`. Ticket в Done и в Queued читается только по запросу. Ticket, вышедший из работы, забывается
  (`ticket-path-reader.ts:247`), и если его чтение ещё идёт — когда оно кончится (`forget`, `ticket-path-reader.ts:274`):
  следующий запрос прочтёт его конец.
- Бюджет `gh` — один на reader, то есть на все Project-ы вместе: квота GitHub одна на аккаунт. Каждый шаг таймера
  (`tick`, `ticket-path-reader.ts:214`) даёт 30 вызовов (`POLL_GH_CALLS`, `ticket-path-reader.ts:40`), каждый Ticket
  опроса берёт из них 2 (`ticket-path-reader.ts:257`). Первыми идут Ticket-ы, прочитанные давнее всего, остальные ждут
  следующего шага. Опрос сразу после `watch` берёт из того же остатка. Так опрос тратит не больше 30 вызовов `gh` за 5
  минут и не больше 360 за час при любом числе Ticket-ов в работе и открытых Project-ов. Чтения по запросу (popover,
  Ticket в Done) в этот бюджет не входят: каждое стоит не больше 2 вызовов и держится в кэше.
- Канал. Один общий reader в main (`sharedTicketPathReader`, `src/main/ipc/ticket-path.ts:80`), его закрывает
  `will-quit`. Домен IPC `ticketPath` (`src/shared/ipc/ticket-path.ts:65`–`77`): `ticketPath.get` — путь Ticket-а по
  Epic-у и номеру (Ticket, которого нет в workflow model, — `failed` с причиной), `ticketPath.open` и
  `ticketPath.close` — `watch` Project-а, событие `ticketPath.changed` — каждый прочитанный путь окнам, открывшим его
  Project. Все четыре — `project` и `read`, так что Linked machine с доступом на чтение вызывает их так же, как окно
  этой машины. Клиент держится через `ClientHolders`: когда он закрыт или доступ выключен, его `watch` снимаются
  (`src/main/ipc/ticket-path.ts:26`). Preload не меняется: каналы находятся сами (ADR-0006). `appProfile` в
  `src/main/ipc/runs.ts:51` стал экспортом, чтобы reader брал Profile так же, как Flight Recorder.
- Main thread: `gh` и git — дочерние процессы, Ticket-ы читаются по одному. Сценарий `ticket-path` бюджета main
  thread (`test/contract/main-thread-budget.test.ts:514`) опрашивает Ticket-ы в работе heavy-user fixture-а и
  читает по запросу Ticket-ы в Done. На Mac под нагрузкой: p99 2.6 ms, самый длинный блок 19.8 ms.

Файлы вне «Где в коде», которые вошли в trail этого Ticket-а по решению Orchestrator-а в review round 1:
`src/shared/ipc/ticket-path.ts`, `src/main/ipc/ticket-path.ts`, `src/main/ipc/runs.ts` (экспорт `appProfile`),
`test/unit/link-access.test.ts` (три канала в `READ_CALLS`), `test/contract/ticket-path-ipc.test.ts`.

Выбор, где Ticket молчит:

- «До 3 `gh` и 2 `git log`» — reader тратит меньше: 2 `gh`. Ticket без PR (Silent mode, `local-green`, ветка без PR)
  вызывает `gh` не больше 1 раза, но reflog добавляет свои локальные вызовы git (`git log -g` ветки и `main`,
  `merge-base`), как у Flight Recorder-а. Ещё один локальный вызов — `git rev-parse` корня Ticket-ов. Квоту GitHub они
  не тратят.
- История `Status:` читается с `HISTORY_SINCE` (2001-01-01, `ticket-path-reader.ts:44`), то есть вся: путь Ticket-а —
  вся его жизнь.
- Строка `Status:` workflow model, у которой есть только дата, ставится на начало этого дня, но не раньше последнего
  события, известного из других источников.
- Опрос запускается сразу при первом `watch` Project-а, если с прошлого опроса этого Project-а прошло не меньше 5
  минут; иначе — по таймеру. Второй `watch` того же Project-а не опрашивает его ещё раз.
- Если не ответил GitHub или git, путь строится из того, что прочитано. Причина — в `problems`, например
  `GitHub did not answer: …` или `branch deleted`. Состояние `failed` — только если не прочитан сам Project или его
  Profile; такое чтение повторяется не раньше чем через 5 минут (`stale`, `ticket-path-reader.ts:287`).
- По каналу путь идёт без части Journal (`journal: null`): у пути Ticket-а нет Run-а.
- Сценарий `ticket-path` не входит в `all-at-once`: так правка `main-thread-budget.test.ts` остаётся отдельной от
  открытого PR worfy-results 03 (#2625). Добавить его туда — после merge #2625.

Чего здесь нет:

- Не покрыты test-ом: повторное чтение после `failed` по истечении 5 минут и ветка `local-green` (GitHub не читается).
  Это low-замечания review round 1, оставлены.
- Renderer пока не вызывает каналы: карточка (`↺N`, Ticket 04) и popover (Ticket 05) — следующие Ticket-ы.
- ADR-0092 reader не задевает: на диске ничего нет, путь вычисляется при каждом чтении.
