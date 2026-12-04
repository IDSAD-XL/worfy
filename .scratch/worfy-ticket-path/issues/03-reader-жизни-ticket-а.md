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
- [ ] Contract test считает вызовы `gh` за час на Epic-е с 10 Ticket-ами в работе: не больше 360.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/contract/ticket-path-reader.test.ts` exit 0 · mac - · 72ddb6246d4a241e9c02c604a64ac793b0f944db
- [ ] Contract test: пока идёт чтение, reader отдаёт состояние «читается».
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/contract/ticket-path-reader.test.ts` exit 0 · mac - · 72ddb6246d4a241e9c02c604a64ac793b0f944db
- [ ] Test: reader ничего не пишет ни в репозиторий проекта, ни в папку данных worfy (ADR-0005, ADR-0092).
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/contract/ticket-path-reader.test.ts` exit 0 · mac - · 72ddb6246d4a241e9c02c604a64ac793b0f944db
- [ ] `pnpm test:perf` — exit 0.
- [ ] `pnpm lint`, `pnpm typecheck`, `pnpm test` — exit 0; `ci-ok` зелёный на head PR.

## Итог

Новый модуль `src/main/flight-recorder/ticket-path-reader.ts`, класс `TicketPathReader`. Он читает события одного
Ticket-а и строит его путь моделью Ticket-а 01 (`ticketPath`, `ticket-path-reader.ts:289`):

- Источники. История строки `Status:` в git — только файл этого Ticket-а (`NN-*.md` или `NN.md`,
  `ticket-path-reader.ts:250`), через `readTicketStatusChanges`: 2 `git log` (`ticket-path-reader.ts:251`). GitHub по
  ветке Ticket-а через `GithubReader` Flight Recorder-а: PR-ы ветки, запуски ветки, запуски merge commit-а — до 3
  вызовов `gh` (`ticket-path-reader.ts:262`). Только у Project-а, чьи Ticket-ы кончаются PR-ом (не Silent mode, не
  `local-green`), как у сервиса Flight Recorder. Ticket без PR, над которым работали: marks file и reflog его ветки
  через `readLocalVerdicts` (`ticket-path-reader.ts:275`).
- `src/main/work-track/ticket-status.ts` получил два необязательных параметра: `pathspec`
  (`ticket-status.ts:50`) — какие файлы Ticket-ов читать, и `lines` (`ticket-status.ts:52`, тип `GitLines`) — чем
  запускать git. Без них Work track читает как раньше.
- Кэш в памяти (`get`, `read`: `ticket-path-reader.ts:127`, `ticket-path-reader.ts:137`). Второй запрос того же
  Ticket-а не вызывает ни `gh`, ни git. На диск ничего не пишется. Путь вычисляется из событий при каждом чтении и не
  хранится, так что ADR-0092 не задет.
- Пока Ticket читается первый раз, `get` отдаёт `{ state: 'reading' }`, а не пустой путь. Подписчики (`subscribe`,
  `ticket-path-reader.ts:145`) получают каждый прочитанный путь.
- Опрос (`watch`, `poll`: `ticket-path-reader.ts:151`, `ticket-path-reader.ts:177`). Пока Project открыт хоть одним
  `watch`, его Ticket-ы в работе (`work`, `blocked`, `ticket-path-reader.ts:183`) читаются заново раз в 5 минут
  (`POLL_INTERVAL_MS`, `ticket-path-reader.ts:32`). Ticket в Done и в Queued читается только по запросу. Ticket,
  вышедший из работы, забывается (`ticket-path-reader.ts:185`): следующий запрос прочтёт его конец.
- Бюджет `gh`: не больше 30 вызовов за опрос (`POLL_GH_CALLS`, `ticket-path-reader.ts:34`, проверка
  `ticket-path-reader.ts:198`). Первыми идут Ticket-ы, прочитанные давнее всего (`ticket-path-reader.ts:195`), остальные
  ждут следующего опроса. Так за час не больше 360 вызовов при любом числе Ticket-ов в работе.
- Main thread: `gh` и git — дочерние процессы, Ticket-ы читаются по одному. Новый сценарий `ticket-path` бюджета main
  thread (`test/contract/main-thread-budget.test.ts:514`) опрашивает Ticket-ы в работе heavy-user fixture-а и
  читает по запросу Ticket-ы в Done. На Mac под нагрузкой: p99 2.5 ms, самый длинный блок 21.3 ms.

Выбор, где Ticket молчит:

- «До 3 `gh` и 2 `git log`» — у Ticket-а с PR. Ticket без PR (Silent mode, `local-green`, ветка без PR) вызывает `gh`
  не больше 1 раза, но reflog добавляет свои локальные вызовы git (`git log -g` ветки и `main`, `merge-base`), как у
  Flight Recorder-а. Квоту GitHub они не тратят.
- История `Status:` читается с `HISTORY_SINCE` (2001-01-01, `ticket-path-reader.ts:38`), то есть вся: путь Ticket-а —
  вся его жизнь.
- Опрос запускается сразу при первом `watch`, если с прошлого опроса этого Project-а прошло не меньше 5 минут; иначе —
  по таймеру.
- Если не ответил GitHub или git, путь строится из того, что прочитано. Причина — в `problems`, например
  `GitHub did not answer: …` или `branch deleted`. Состояние `failed` — только если не прочитан сам Project или его
  Profile; такое чтение повторяется не раньше чем через 5 минут (`ticket-path-reader.ts:222`).
- Сценарий `ticket-path` не входит в `all-at-once`: так правка `main-thread-budget.test.ts` остаётся отдельной от
  открытого PR worfy-results 03.

Чего здесь нет:

- Канала IPC нет: renderer и Linked machine пока не спрашивают путь. Reader принимает id Project-а, как сервис Flight
  Recorder, так что Linked machine получит тот же ответ, когда появится канал. Ни один файл канала (`src/shared/ipc/*`,
  `src/main/ipc/*`, preload) не назван в «Где в коде» этого Ticket-а. Канал и вызов `watch` нужны Ticket-у 04 (`↺N` на
  карточке) или 05 (popover).
- ADR-0092 reader не задевает: на диске ничего нет, путь вычисляется при каждом чтении.
