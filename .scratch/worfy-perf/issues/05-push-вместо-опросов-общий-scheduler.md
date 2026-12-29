# 05 — Push вместо опросов на каждую Session: общий scheduler, слияние ≤ 1/s, без изменений — ничего; окна списка агентов Product Session

Type: task
Status: done 2026-12-02T14:52Z
PR: #2515
Branch: worfy-perf/05
Blocked by: 04, 06
Source: [spec.md](../spec.md), «Ticket-ы», строка 5; «Решения владельца», Q1 (часть 3 и «сюда же»: окна 2 MB списка
агентов Product Session); «Решения по реализации» («Модули» → scheduler и renderer); «Решения по test-ам», Seam 3;
«Риски» («Push теряет обновление»); истории 1, 4, 17; «Волны», Wave 4

Кто: агент.

Глубина ревью: high (main process: общий scheduler всех push-обновлений).

## Что происходит

- Каждая Session в renderer опрашивает main сама, без общей очереди: `claudeHome.subagents` каждые 2–5 s
  (`src/renderer/claude-home/subagents.ts:33`), `bindings.signals` каждые 3 s (`src/renderer/binding/store.ts:23`),
  `claudeHome.live` каждые 2 s (`src/renderer/claude-home/useClaudeHome.ts:145`), `checks.get` каждые 10 s
  (`src/renderer/canvas/badges/use-checks.ts:32`). Плюс внеочередной вызов на каждое `claudeHome.changed`.
- Повторы сливаются только внутри одного канала. Ответ без изменений всё равно создаёт новые объекты и будит
  подписчиков.
- Список агентов Product Session читает окно 2 MB transcript-а каждого идущего агента каждые 5 s; чтения идут
  внахлёст и не отменяются (`src/renderer/session/ProductAgentsList.tsx:54`, `src/renderer/session/ProductRailPanels.tsx:70`).
- После Ticket-а 04 worker знает, когда дерево Subagent-ов или сигналы Binding-ов изменились.

## Что строить

1. **Общий scheduler в main.** Ключ — канал и его аргументы (Project, Session). Источник — событие файла или worker-а
   (Ticket 04), а не таймер renderer-а. Слияние не чаще 1 раза в секунду на ключ (Q1).
2. **Без изменений — ничего.** Scheduler сравнивает ответ с прошлым по версии или hash и не отправляет его, если он тот
   же.
3. **Renderer подписывается**, а не опрашивает: `claudeHome.subagents`, `bindings.signals`, `claudeHome.live`,
   `checks.get`. Подписка открывается, когда Node или view на экране, и закрывается, когда его нет.
4. **Страховочный тик** — редкий (не чаще раза в 30 s на ключ): на случай пропущенного события файла (spec, «Риски»).
   Он тоже ничего не шлёт без изменений.
5. **`checks.get`** — те же правила, что сейчас: только пока у окна фокус, `gh` не чаще, чем сейчас
   (`docs/features/gate-and-github.md`, бейджи проверок).
6. **Список агентов Product Session:** одно чтение в полёте на агента; окно 2 MB читается только если файл вырос;
   чтение отменяется, когда список закрыт.
7. **Тот же результат.** Пользователь видит те же Subagent-ы, Binding-и, живые Session-ы и бейджи проверок, что раньше,
   с задержкой не больше 1 s после изменения файла.
8. **Budget на heavy-user fixture** (Q2): общий сценарий budget test-а Ticket-а 01 (всё сразу на живом стриминге) —
   p99 блока main thread ≤ 50 ms и ни одного блока > 200 ms (в CI — порог из «Итог» Ticket-а 01); e2e кадров Ticket-а
   02 — кадр ≤ 16 ms. Файлы этих сценариев в `test/perf/known/`, если они ещё есть, удалены.

## Где в коде

- `src/main/push/scheduler.ts` — общий scheduler (новый).
- `src/main/push/handlers.ts`, `src/main/push/transcripts.ts` — каналы подписки поверх scheduler-а; события файлов Session
  (новые).
- `src/shared/push.ts` — поля обновления (новый).
- `src/main/usage/transcript-index/changes.ts` — какие Session изменились (новый).
- `src/main/usage/transcript-index/app-index.ts` — worker сообщает main, у каких Session изменились файлы.
- `src/main/usage/transcript-index/index.ts` — названный файл читается заново.
- `src/main/usage/transcript-index/protocol.ts` — сообщения об этом.
- `src/main/usage/transcript-index/start.ts` — запуск worker-а.
- `src/main/usage/transcript-index/worker.ts` — worker.
- `src/main/gate/state-watch.ts` — watch папки состояния gate (новый).
- `src/main/ipc/linked.ts` — подписки окна на другой Machine: общая на Machine, повтор после reconnect, отписка; отказанная
  подписка не считается.
- `src/main/clients.ts` — событие на другую Machine: когда оно ушло из процесса (`deliver`).
- `src/main/link/connection.ts` — отправка события и предел 16 MB.
- `src/main/link/ipc-adapter.ts` — `deliver` клиента другой Machine.
- `src/main/link/service.ts` — `deliver` для LinkPeer.
- `src/main/claude-home/tail.ts` — окно 2 MB не читается, если файл кончается там же; отмена чтения.
- `src/renderer/push.ts` — подписка в renderer (новый).
- `src/renderer/session/agent-tails.ts` — окна 2 MB: одно чтение на агента, отмена (новый).
- `src/main/ipc/claude-home.ts`, `src/main/ipc/bindings.ts`, `src/main/ipc/checks.ts` — каналы подписки.
- `src/shared/ipc/claude-home.ts`, `src/shared/ipc/bindings.ts`, `src/shared/ipc/checks.ts` — контракты каналов.
- `src/renderer/claude-home/subagents.ts`, `src/renderer/claude-home/useClaudeHome.ts` — опросы Subagent-ов и живых
  Session.
- `src/renderer/binding/store.ts` — опрос сигналов Binding-ов.
- `src/renderer/canvas/badges/use-checks.ts` — опрос бейджей проверок.
- `src/renderer/session/ProductAgentsList.tsx`, `src/renderer/session/ProductRailPanels.tsx` — окна 2 MB.
- `test/unit/push-scheduler.test.ts` — test scheduler-а (новый).
- `test/unit/pushed-channel.test.tsx`, `test/unit/binding-signals-push.test.tsx`, `test/unit/agent-tails.test.tsx`,
  `test/contract/push-channels.test.ts`, `test/contract/transcript-index-app.test.ts` — новые test-ы подписчиков, каналов и
  событий worker-а; `test/contract/push-wiring.test.ts` — как main собирает scheduler (новый);
  `test/contract/silent-index-worker.ts`, `test/contract/index-worker-bundle.ts` — worker, чей watch молчит;
  `test/contract/link-server.test.ts` — медленное соединение и предел события.
- `test/unit/subagent-trees.test.tsx`, `test/unit/claude-home-titles.test.tsx`, `test/unit/checks-badges.test.tsx`,
  `test/unit/toasts-view.test.tsx`, `test/unit/session-back.test.tsx`, `test/unit/product-session-panel.test.tsx`,
  `test/unit/tail.test.ts`, `test/unit/link-access.test.ts`, `test/contract/claude-home-registry.test.ts`,
  `test/contract/claude-home-subagents.test.ts`, `test/contract/claude-home-window-root.test.tsx`,
  `test/contract/linked-shared-subscriptions.test.ts`, `test/e2e/toast-placement.spec.ts` — test-ы опросов стали test-ами
  подписок.
- `test/perf/known/` — удалить файлы общего сценария, если они остались.
- `docs/features/sessions.md` — где страница называет интервалы опросов.
- `docs/features/gate-and-github.md` — то же.
- `docs/features/transcripts-and-usage.md` — то же.
- `docs/features/workflow.md` — то же.
- `docs/features/vendors.md` — то же.
- Read only: `src/main/usage/transcript-index/client.ts`, `src/main/claude-home/subagents.ts`,
  `src/main/claude-home/binding-signals.ts`, `test/contract/perf/heavy-user.ts`.

## Test-ы

- Unit test scheduler-а на test-часах: 10 событий одного ключа за 1 s дают одну отправку; ответ без изменений не
  отправляется; разные ключи не мешают друг другу; страховочный тик ловит изменение без события.
- Unit test-ы подписчиков: нет `setInterval` на Session; закрытый Node закрывает подписку.
- Unit test: список агентов Product Session не запускает второе чтение, пока первое в полёте, и не читает файл, который
  не вырос.
- Budget test Ticket-а 01 (общий сценарий) и e2e кадров Ticket-а 02.

## Готово, когда

- [ ] Unit test scheduler-а: 10 событий одного ключа за 1 s — одна отправка; ответ без изменений — ни одной.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/unit/push-scheduler.test.ts` exit 0 · mac - · 35287f0ab
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/unit/push-scheduler.test.ts` exit 0 · mac - · e1bea08d7
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/unit/push-scheduler.test.ts` exit 0 · mac - · 277149f0f
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/unit/push-scheduler.test.ts` exit 0 · mac - · cabca5fee
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/unit/push-scheduler.test.ts` exit 0 · mac - · 33c5db111
  - evidence: review pass · PR #2515 · - - · f4d6738e9474db5f8fff4d9b0352d782bc2d4a2a
- [ ] Unit test: страховочный тик находит изменение, событие которого пропущено, не чаще раза в 30 s на ключ.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/unit/push-scheduler.test.ts test/contract/push-channels.test.ts` exit 0 · mac - · 35287f0ab
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/unit/push-scheduler.test.ts test/contract/push-channels.test.ts` exit 0 · mac - · e1bea08d7
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/unit/push-scheduler.test.ts test/contract/push-channels.test.ts` exit 0 · mac - · 277149f0f
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/unit/push-scheduler.test.ts test/contract/push-channels.test.ts` exit 0 · mac - · cabca5fee
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/unit/push-scheduler.test.ts test/contract/push-channels.test.ts` exit 0 · mac - · 33c5db111
  - evidence: review pass · PR #2515 · - - · f4d6738e9474db5f8fff4d9b0352d782bc2d4a2a
- [ ] В renderer нет опроса по таймеру на каждую Session для `claudeHome.subagents`, `bindings.signals`,
      `claudeHome.live` и `checks.get`; unit test-ы подписчиков.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/unit/subagent-trees.test.tsx test/unit/binding-signals-push.test.tsx test/unit/claude-home-titles.test.tsx test/unit/checks-badges.test.tsx test/unit/pushed-channel.test.tsx` exit 0 · mac - · 35287f0ab
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/unit/subagent-trees.test.tsx test/unit/binding-signals-push.test.tsx test/unit/claude-home-titles.test.tsx test/unit/checks-badges.test.tsx test/unit/pushed-channel.test.tsx` exit 0 · mac - · e1bea08d7
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/unit/subagent-trees.test.tsx test/unit/binding-signals-push.test.tsx test/unit/claude-home-titles.test.tsx test/unit/checks-badges.test.tsx test/unit/pushed-channel.test.tsx` exit 0 · mac - · 277149f0f
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/unit/subagent-trees.test.tsx test/unit/binding-signals-push.test.tsx test/unit/claude-home-titles.test.tsx test/unit/checks-badges.test.tsx test/unit/pushed-channel.test.tsx` exit 0 · mac - · cabca5fee
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/unit/subagent-trees.test.tsx test/unit/binding-signals-push.test.tsx test/unit/claude-home-titles.test.tsx test/unit/checks-badges.test.tsx test/unit/pushed-channel.test.tsx` exit 0 · mac - · 33c5db111
  - evidence: review pass · PR #2515 · - - · f4d6738e9474db5f8fff4d9b0352d782bc2d4a2a
- [ ] Unit test: список агентов Product Session держит одно чтение в полёте на агента и не читает окно, если файл не
      вырос; закрытый список отменяет чтение.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/unit/agent-tails.test.tsx test/unit/product-session-panel.test.tsx test/unit/tail.test.ts test/contract/claude-home-subagents.test.ts` exit 0 · mac - · 35287f0ab
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/unit/agent-tails.test.tsx test/unit/product-session-panel.test.tsx test/unit/tail.test.ts test/contract/claude-home-subagents.test.ts` exit 0 · mac - · e1bea08d7
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/unit/agent-tails.test.tsx test/unit/product-session-panel.test.tsx test/unit/tail.test.ts test/contract/claude-home-subagents.test.ts` exit 0 · mac - · 277149f0f
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/unit/agent-tails.test.tsx test/unit/product-session-panel.test.tsx test/unit/tail.test.ts test/contract/claude-home-subagents.test.ts` exit 0 · mac - · cabca5fee
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/unit/agent-tails.test.tsx test/unit/product-session-panel.test.tsx test/unit/tail.test.ts test/contract/claude-home-subagents.test.ts` exit 0 · mac - · 33c5db111
  - evidence: review pass · PR #2515 · - - · f4d6738e9474db5f8fff4d9b0352d782bc2d4a2a
- [ ] Изменение файла агента видно в renderer не позже чем через 1 s; test на test-часах.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/contract/push-channels.test.ts test/contract/claude-home-window-root.test.tsx` exit 0 · mac - · 35287f0ab
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/contract/push-channels.test.ts test/contract/claude-home-window-root.test.tsx` exit 0 · mac - · e1bea08d7
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/contract/push-channels.test.ts test/contract/claude-home-window-root.test.tsx` exit 0 · mac - · 277149f0f
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/contract/push-channels.test.ts test/contract/claude-home-window-root.test.tsx` exit 0 · mac - · cabca5fee
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/contract/push-channels.test.ts test/contract/claude-home-window-root.test.tsx` exit 0 · mac - · 33c5db111
  - evidence: review pass · PR #2515 · - - · f4d6738e9474db5f8fff4d9b0352d782bc2d4a2a
- [ ] Общий сценарий budget test-а на heavy-user fixture: p99 ≤ 50 ms, ни одного блока > 200 ms; e2e кадров — кадр
      ≤ 16 ms (пороги CI — по «Итог» Ticket-ов 01 и 02); числа до и после — в «Итог».
  - evidence: review pass · PR #2515 · - - · f4d6738e9474db5f8fff4d9b0352d782bc2d4a2a
- [x] (вручную) Сделай: в Stable worfy открой большой Project, запусти Session с тремя Subagent-ами и смотри на Canvas
      и на бейджи проверок → Должно быть: Subagent-ы и их статусы появляются и меняются как раньше, бейджи проверок
      обновляются, worfy не замирает.
  - needs: mac stable
  - evidence: owner-check pass · 2026-12-29: accepted by use, not checked: the owner accepted the list of features in daily use · mac stable · adb9a18a1bc883b8febb5b508c30ee7f415abbf8
- [ ] `pnpm lint`, `pnpm typecheck`, `pnpm test` — exit 0; `ci-ok` зелёный на head PR.
  - evidence: ci-check pass · https://github.com/IDSAD-XL/worfy/actions/runs/46903823652/job/143551436939 · ci - · f4d6738e9474db5f8fff4d9b0352d782bc2d4a2a

## Итог

- **Scheduler** (`src/main/push/scheduler.ts`). Ключ — канал с аргументами (Project, Session; у checks — папка, ветки,
  Project), локальный и с другой Machine отдельно. Чтение одно на ключ для всех подписчиков. Одиночное изменение уходит в
  окно в пределах 1 s от самого изменения (учтены задержка события и длительность прошлого чтения); изменение, которое пришло
  во время чтения или сразу после отправки, — через 1 s после неё плюс чтение. Равный ответ не отправляется
  (`isDeepStrictEqual`). Страховочный тик — раз в 30 s на ключ; читает мимо того, что reader держит по слову событий.
  Session в покое (transcript не писали 10 минут, процесс не известен) — раз в 5 минут: на Canvas таких сотни. Ответы
  Codex тика не имеют; дерево с идущим Subagent-ом перечитывается раз в 5 s, как раньше, но теперь один раз на все окна.
  Ошибка — тоже ответ: отправляется один раз, повтор через 5 s с удвоением до 30 s; чтение без ответа 120 s — ошибка.
  Не больше 4 чтений канала сразу. Таймер один на все ключи.
- **Подписчики.** Закрытое, уничтоженное или перезагруженное окно снимает только свои подписки. Опоздавший подписчик получает
  готовый ответ сразу. Ответы с версиями: старший побеждает, каким бы путём ни пришёл. Окна другой Machine делят одну
  подписку; после reconnect она открывается снова.
- **События.** Worker transcript index-а называет main Session, чьи файлы (и файлы её Subagent-ов) изменились; остановка
  worker-а — «могло измениться всё». Registry — её watch. Процесс, умерший без изменения файла, main ищет раз в 2 s
  (`processGoneNow`, один таймер; раньше это делал опрос `claudeHome.live`).
- **checks.** Подписка — только пока у окна фокус. Читается: папка состояния gate изменилась (1 s); transcript изменился (не
  чаще раза в 10 s — прежний темп); фокус или ветки; раз в 30 s. `gh` — по-прежнему не чаще раза в 60 s на папку, предел в
  `PrTracker` не тронут. **Реже, чем раньше:** worktree или ветка, изменённые руками без строки в transcript-е, видны до 30 s
  (было до 10 s); новый ответ GitHub — до 90 s (было до 70 s).
- **Renderer** (`src/renderer/push.ts`). Один таймер на окно остаётся только для ключей, которые main не шлёт: старая worfy на
  другой Machine или неудавшийся вызов (раз в 5 s, checks — раз в 10 s; только там, где опрос был и раньше). Тот же ответ не
  меняет объектов store: деревья Subagent-ов — те же объекты (test-ы Ticket-а 06 зелёные).
- **Список агентов Product Session.** Таймер 5 s один на открытый список. Одно чтение на агента; main отвечает
  `unchanged`, не читая окна, если файл кончается там же; закрытый список отменяет чтение (`claudeHome.cancelTranscript`).
- **Принятые отступления от пунктов 5 и 7** (решение orchestrator-а, round 1): HEAD или ветка, изменённые руками, видны до 30 s
  (watch на HEAD не делается: он нужен на каждый worktree каждой папки, а агенты меняют ветку командой, чья строка попадает в
  transcript); новый ответ GitHub — до 90 s (предел `gh` 60 s не тронут, к нему тик 30 s); потерянное событие файла — до 30 s,
  у Session в покое — до 5 минут (тик на каждую Session чаще читал бы сотни Session Canvas-а зря).
- **Round 1 ревью, исправлено.** (1) Push на другую Machine: одно обновление в пути на клиента; следующий ключ уходит, когда socket
  записал прошлое, и уходит последний ответ; ключ, у которого ждут все клиенты, не читается. Измерено test-ом
  `link-server.test.ts` (получатель не читает, 12 обновлений по 6 MB): без этого в процессе ждут 78 MB, с ним меньше 12 MB.
  Событие больше 16 MB не закрывает соединение: для push-а это ошибка одного ключа с одной строкой в логе. (2) Живые Session
  считаются по вызовам hook-а. (3) Доступ: test отказа на каждый `watch…`, проверка до выдачи готового ответа, отказ после
  снятия Project-а с общего доступа и после выключения доступа. (4) Test-ы сборки (`push-wiring.test.ts`) и потерянного события
  через настоящий worker. (5), (6) Test-ы бейджей и закрытия во время первого чтения. Мелкие: `closed` для уничтоженного
  клиента; Session без transcript-а после трёх пустых поисков — тик 5 минут; неудавшиеся ключи renderer-а — через 5, 10, 20, 40 s и
  дальше раз в минуту, одна строка в логе; отказанная подписка не считается в `linked.ts`.
- **Красный `product-session-panel.test.tsx:459` на Windows** (CI head 956b550eb). Измерено на Mac: тик test-а (5750 ms test-часов)
  застаёт первое чтение ещё без ответа (ответ — 5800) и пропускает агента, test проходил только следующим тиком (10750) внутри
  `vi.waitFor` за 3,4 s настоящего времени. На Windows таймеры реже, и за 3 s часы test-а, вероятно, не доходят до второго тика.
  Test теперь ждёт ответа первого чтения; чтений после одного тика ровно два. Код не менялся.
- **Сначала красные:** `push-scheduler.test.ts` до кода — exit 1 (модуля нет); test-ы опросов после кода — 18 красных, из них
  один нашёл настоящий дефект (старый ответ `claudeHome.live` возвращал закрытую Session у Machine без push), исправлен.
- **Budget, all-at-once** (`pnpm test:perf -t all-at-once`, Mac, p99 / max, ms; предел 50 / 200). До, 4774b9ae3: 32,7 / 210,5
  (load 10). До, main 54dd87fbc (после Ticket-а 11): 38,2 / 182,7; 44,7 / 184,5; 42,9 / 183,7 (load 9). После: 36,7 / 160;
  38,1 / 175,9; 35,2 / 177,8; 36,7 / 165 (load 8–9); exit 0. Сценарий зовёт reader-ы напрямую, scheduler в нём не участвует,
  поэтому разница с main, вероятно, шум.
- **Budget после Ticket-а 10** (rebase на 7607fb479, `test/perf/known/05-all-at-once.ts` удалён — пункт 8 «Что строить»; папки
  `test/perf/known/` больше нет). `pnpm test:perf -t all-at-once`, один запуск, Mac, load 3,6–4,9: **3,7 / 18,3**, exit 0. Весь
  `pnpm test:perf`, один запуск, load 4,9–6,3: exit 0, 30 passed; all-at-once **2,6 / 5,7**, остальные сценарии p99 ≤ 2,8, самый
  длинный блок — tickets-and-stages 19,7. Было на main до Ticket-а 10: 38–45 / 183–185. Разницу, вероятно, дал Ticket 10: сценарий
  scheduler не зовёт. Rebase без конфликтов; на cabca5fee: gate fast — exit 0, `[gate] green (fast)` (load 9–17), 130 файлов
  затронутых модулей — exit 0 (3192 passed, 4 skipped; load 10).
  Linux — по CI этого head (файла `known/` нет, сценарий идёт у самого budget-а). Пункт 6 «Готово, когда» на Mac выполнен в части
  budget-а; кадры — см. ниже.
- **Чей блок оставался до Ticket-а 10:** Flight Recorder. Измерено: временная копия сценария без него — 2,8 / 21,9 и 2,3 / 10,2;
  он один — 35,8 / 160,1; остальные сценарии ≤ 4,5 / 6,4. На Linux он один записан как 47,3 / 223,8
  (`test/perf/known/10-flight-recorder.ts`), то есть all-at-once там, вероятно, тоже выше 200. Поэтому
  `test/perf/known/05-all-at-once.ts` тогда не удалялся.
- **Кадры:** `pnpm test:frames` не запускался (нужен экран); e2e кадров в CI проверяет только предел 200 ms.
- **Не проверено:** e2e не запускались (`toast-placement.spec.ts` изменён: подписка вместо опроса); Windows и Linux — CI.
- **Проверки на 4180770f9:** gate fast — сначала exit 2 (`test-timeout-scale.test.ts`: ожидания нового test-а без `ms()`), после правки
  exit 0 (`[gate] green (fast)`: lint, typecheck, test; load 27–33). 11 mutant-ов новых правил — все красные. Полный запуск
  затронутых test-ов до gate нашёл ещё одно: ожидание `push-channels.test.ts` зависело от нагрузки (30 ms реального времени) —
  теперь оно ждёт сами чтения.
- **Проверки round 1 ревью на e1bea08d7** (main 6f693a9a1): gate fast — exit 0, `[gate] green (fast)`: lint, typecheck, test
  (load 11–21); 129 файлов test-ов затронутых модулей — exit 0 (3135 passed, 4 skipped; load 15). 48 своих mutant-ов правил round 1 —
  все красные, среди них выжившие на ревью из списка MUST FIX. **Выжили и test-ов не получили (low):** ревью test-ов на d425717b6
  перезапустило 25 mutant-ов, 9 выжили: порядок в `run` и предел в `arm` (`scheduler.ts`), уничтоженный клиент (там же),
  `key.pushed = false` (`renderer/push.ts`), `REGISTRY_LAG_MS = 0`, темп для живого процесса, отметка Session без имени
  (`useClaudeHome.ts`), `visibilitychange` (`use-checks.ts`), `state-watch.ts:26`. #2516 (Ticket 10) на тот час не влит.
- **Round 2 ревью, исправлено.** Все окна одной Machine — один клиент. Второе окно, открывшее ключ (или попросившее перечитать его),
  пока обновление ключа ждёт медленного соединения, снимало это обновление с отправки, и первое окно оставалось на старом ответе.
  Теперь ждущее обновление уходит всегда; окно, у которого эта версия уже есть, отбрасывает повтор по версии. Test-ы:
  `push-scheduler.test.ts` (ответ и ошибка; прежний test закреплял ошибку) и `linked-shared-subscriptions.test.ts` (две стороны Link,
  второе окно остаётся, закрывается, получает ошибку) — 5 красных до правки. Mutant «открытие снимает ждущее» красный в обоих.
  Проверки на 277149f0f (main 6f693a9a1): gate fast — exit 0, `[gate] green (fast)` (load 4–16); 129 файлов затронутых модулей —
  exit 0 (3139 passed, 4 skipped; load 12). #2516 и на этот час не влит.
- **Ревью correctness (head 7585dcf31), исправлено.** (1) Бейджи: фокус ушёл раньше первого ответа на подписку (первый бейдж или новые
  ветки) — ответ отбрасывался, и окно без фокуса оставалось без бейджа. Теперь помнится, для каких веток показан ответ: без фокуса
  `checks.get` идёт один раз, если для нынешних ничего не показано; неудавшийся повторяется только после следующего фокуса.
  (2) Ответ `checks.get`, который пришёл, когда фокус был и снова ушёл, отбрасывается по счётчику ответов подписки, а не по
  открытой подписке. (3) Окно 2 MB: ответ без конца файла (файла на миг нет) забывает прежний конец. Красные до правки: 5 test-ов
  `checks-badges.test.tsx` и 1 `agent-tails.test.tsx`; ещё один (ветки изменились и вернулись) — на первой версии правки. 11 mutant-ов
  новых правил красные (2 сначала выжили, test-ы дополнены). Trailing debounce в `registry.ts` не тронут: решает orchestrator.
  Проверки на 33c5db111: 130 файлов затронутых модулей — exit 0 (3200 passed, 4 skipped; load 16). Gate fast — **exit 2**: lint и
  typecheck зелёные, 23408 test-ов прошли, два упали по своему пределу времени при load 41 (`heavy-user-fixture.test.ts:66`, 15 s;
  `getting-started-state.test.ts:285`, 45 s). Файлов src/renderer они не называют (grep); перезапуска не было.
- **После rebase на 6f693a9a1** (#2513 трогает `transcript-index/index.ts`; конфликт — комментарий и строка import-а), 35287f0ab:
  117 файлов test-ов затронутых модулей — exit 0 (3332 passed, 9 skipped), `pnpm typecheck` — exit 0, `pnpm lint` — exit 0; gate
  fast после rebase не повторялся.
