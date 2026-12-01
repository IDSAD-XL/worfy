# worfy-perf: worfy не замирает под нагрузкой — budget main thread, тяжёлое чтение в worker, push вместо опросов

Status: принят владельцем 2026-12-01 («все да»: черновик, Q-a и Q-c); черновик Orchestrator-а по решениям владельца Q1–Q5
Critic: [docs/product/critic/worfy-perf-2026-12-01.md](../../docs/product/critic/worfy-perf-2026-12-01.md) — Keep, три
возражения; правки по ним внесены в черновик 2026-12-01 (чтение учёта лимитов — по коду `main`, ratchet вместо
«нарушение ещё есть», метка watchdog-а через `await`).
Source: решения владельца 2026-12-01 на вопросы Q1–Q5 («1-5 все да»); карта нагрузки Orchestrator-а от 2026-12-01
(`<home>/Stuff/worfy-orch/perf/load-map-2026-12-01.md`, вне репозитория: чтение кода `origin/main` и 6 снимков `sample`
main process установленного приложения). Строки кода сверены с `3526fb7cc`. Ticket `worfy-polish` 193 (учёт лимитов
читает transcript-ы через worker с индексом, PR #2482) на эту дату не влит; после его merge строки в `src/main/usage`
сдвинутся, и Ticket-ы этого Epic-а сверяют их заново.
Ticket-ы: Epic `worfy-perf`, 14 Ticket-ов, `issues/01`–`issues/14`, нумерация с `01`. Шапка — `Type:` / `Status:` /
`Blocked by:` / `Source:`. Порядок — раздел «Волны».

## Проблема

**worfy замирает на 10–15 секунд у пользователя с большой историей.**

- Владелец видел такие паузы и при смене Project-а, и без неё.
- 6 снимков `sample` main process за 4 минуты: каждый раз main thread занят ~6 s одним синхронным вызовом JS, который
  начался из callback-а `fs.stat`. CPU 85–100 % почти всё время.
- Данные такого пользователя: один transcript Session ~142 MB, ~1700 файлов Subagent-ов, сотни Ticket-ов, десятки
  Project-ов.
- Самый длинный блок — построение учёта лимитов (linear scan ответов против turn-ов,
  `src/shared/usage/ledger.ts:320`). Его чинит `worfy-polish` 193 (PR #2482): worker и binary search. Остальное ниже он
  не чинит.

**Main process читает одно и то же снова и снова, на каждом опросе.**

- `claudeHome.subagents`: renderer спрашивает каждые 2 s на каждую Session с идущим Subagent-ом
  (`src/renderer/claude-home/subagents.ts:33`) и на каждое `claudeHome.changed`. Main на каждого агента делает stat,
  чтение meta, open, stat и чтение одного байта (`src/main/claude-home/subagents.ts:271`, `tail.ts:93`). Первый вызов
  читает 142 MB в один массив строк (`subagents.ts:80`). Ответ ~1700 записей копируется в renderer целиком. Итого
  ~5–7 тысяч операций с файлами за 2 s.
- `bindings.signals`: каждые 3 s на каждую живую Session (`src/renderer/binding/store.ts:23`). Main открывает transcript
  Session и ~1700 файлов агентов на каждый вызов (`src/main/claude-home/binding-signals.ts:58`). Auto-archive читает
  тем же reader-ом.
- `registry.sessions` (`src/main/claude-home/registry.ts:841`) на каждое изменение `~/.claude`: `git worktree list`
  (`:132`), stat всех transcript-ов Project-а, `ps -p` на каждую живую Session (`:299`). Плюс опрос каждые 250 ms на
  каждую подписку (`:1073`).
- Flight Recorder считает всё заново каждые 5 s, пока открыт живой Run (`src/main/flight-recorder/service.ts:58`), и
  целиком читает transcript-ы, если Wave не называет Session (`transcripts.ts:459`).
- Reader Ticket-ов разбирает каждый Ticket на каждое изменение, без кэша (`src/main/workflow/reader.ts:465`), и
  запускает `epic-status` (`:512`). Stages каждые 60 s на Project запускают по `epic-status` на каждый ref worktree
  (`src/main/workflow/stages.ts:407`).
- Auto-archive каждые 10 минут проходит все Project-ы (`src/main/layout/archive.ts:58`, `:315`).
- Учёт лимитов: renderer спрашивает каждые 120 s (`src/renderer/canvas/badges/limits-share.ts:27`) и ещё после каждого
  turn-а, на каждое изменение costUsd (`src/renderer/session/SessionView.tsx:166`,
  `src/renderer/canvas/nodes/OrchestratorNode.tsx:114`). Одно чтение Project-а и периода в полёте уже есть
  (`once()`, `src/main/usage/service.ts:265`, `worfy-polish` 192, PR #2477), а transcript-ы живого Run-а уже читаются
  хвостами (`TailLines`, `service.ts:244`, `:551`). Чего нет: предела чтений от изменений costUsd — `refreshLimits`
  запускает новое чтение сразу после конца прошлого (`limits-share.ts:197`); хвосты живого Run-а разбираются в main
  thread, а не в worker; сигналы Binding-ов всех Session читаются заново на каждое чтение (`service.ts:117-122`).
- Docs watch: recursive `fs.watch` на корень каждого открытого Project-а (`src/main/docs/watch.ts:617`). Каждое событие
  в `node_modules`, `.git` и `out` доходит до JS и отбрасывается там — тысячи в секунду во время `pnpm install`.

**Renderer перерисовывает всё на каждый кусок стриминга.**

- Каждое `agent.event`, и каждый `delta` стриминга тоже, заменяет весь объект `logs` и копирует массив событий до 5000
  (`src/renderer/session/store.ts:127`). Просыпаются все подписчики.
- `useSubagentTrees` подписан на все `logs` (`src/renderer/claude-home/subagents.ts:288`). На каждый кусок стриминга
  он строит деревья всех Session заново, а `buildSubagentNodes` заново расставляет Node-ы всех Session
  (`src/renderer/canvas/sources/subagents.ts:351`). Это главный источник рывков.
- Опросы на каждую Session без общей очереди: `bindings.signals` 3 s, `claudeHome.subagents` 2–5 s,
  `claudeHome.live` 2 s (`src/renderer/claude-home/useClaudeHome.ts:145`), `checks.get` 10 s
  (`src/renderer/canvas/badges/use-checks.ts:32`). Ответ без изменений всё равно создаёт новые объекты и будит
  подписчиков.
- Список агентов Product Session читает окно 2 MB transcript-а каждого идущего агента каждые 5 s, чтения идут внахлёст
  и не отменяются (`src/renderer/session/ProductAgentsList.tsx:54`, `ProductRailPanels.tsx:70`).

**Hook-и Harness стоят процессов на каждый вызов tool-а.**

- `harness/hooks/guard.mjs` (PreToolUse; Bash, Edit, Write и другие tool-ы, которые пишут, — matcher в
  `harness/hooks/hooks.json:187`, Read, Grep и Glob он уже пропускает): новый node на вызов, плюс `git rev-parse`
  (`:1861`), `node bin/profile --json` (`:1366`, `:1801`) и `git config`. ~100–250 ms CPU на вызов. С 5 агентами это
  ~100 вызовов в минуту, 10–25 s CPU.
- `harness/hooks/calls.mjs` (PostToolUse и PostToolUseFailure) стоит без matcher-а: node на каждый вызов любого
  tool-а, и каждый раз он читает и переписывает log вызовов Session. Чистка папки state идёт на каждый новый log, то
  есть на каждую новую Session и каждого Subagent-а.
- `harness/hooks/stage-lines.mjs` (UserPromptSubmit): profile, 2 git и 3 `epic-status` на каждый prompt, 0,5–1,5 s.
- Stop: `stop.mjs`, `bin/worktree-lock beat` и `bin/qmd-refresh --quiet` — 3 процесса node на конец каждого turn-а.
  `qmd-refresh` ходит в сеть не чаще раза в 300 s, но процесс запускается каждый раз и сначала ищет заметки новее
  индекса.
- `scripts/statusline-bridge.mjs`: node на каждое обновление status line, до ~3 в секунду при стриминге; каждый раз
  пишет файл limits через tmp и rename (`:102`).

**Никто не узнаёт о паузе, пока владелец её не заметил.** Нет ни test-а, который краснеет на долгом блоке main thread,
ни записи о блоках в самом приложении.

## Решение

Порядок — по решению владельца Q1:

1. **Сначала budget и замер.** Генератор heavy-user fixture, test budget-а main thread в CI, test кадров renderer-а при
   стриминге и watchdog в приложении.
2. **Subagent-ы и сигналы Binding-ов — в worker** индекса transcript-ов, который строит `worfy-polish` 193.
3. **Push вместо опросов на каждую Session.** Один общий scheduler в main, слияние не чаще 1 раза в секунду; ответ без
   изменений не отправляется вовсе.
4. **Renderer.** Store на каждую Session вместо одного объекта `logs`; delta стриминга копятся до кадра анимации;
   раскладка Subagent-ов пересчитывается только для изменившейся Session.
5. **Reader Ticket-ов** с кэшем по mtime и один `epic-status` на все ref-ы.
6. **Docs watch**, который не доносит до JS события `node_modules`, `.git` и `out`.
7. **Hook-и Harness, сначала дешёвое.**

И ещё, по тому же решению:

- чтения учёта лимитов от изменений costUsd — не чаще одного в 20 s (одно чтение в полёте на Project и период уже
  есть, PR #2477);
- хвосты transcript-ов живого Run-а (уже есть, `TailLines`) считаются в worker, а не в main thread;
- Flight Recorder пересчитывает по новым строкам, а не всё заново;
- `registry.sessions` без `git` и `ps` на каждую запись;
- auto-archive проходит только изменившееся;
- список агентов Product Session читает окна 2 MB без нахлёста.

Что не меняется:

- данные и поведение, которые видит пользователь, остаются теми же; меняется только, когда и сколько читается;
- worfy по-прежнему ничего не пишет в репозитории Project-ов и в `~/.claude` (ADR 0005);
- watchdog ничего никуда не отправляет.

## Решения владельца (2026-12-01)

- **Q1.** Epic `worfy-perf`, около 10 Ticket-ов, порядок: (1) budget и замер — генератор heavy-user fixture (один
  transcript Session ~142 MB, ~1700 файлов Subagent-ов, ~500 Ticket-ов, десятки Project-ов, живой стриминг), test
  budget-а main thread в CI, watchdog в приложении; (2) сервис Subagent-ов и сигналы Binding-ов — в worker индекса
  transcript-ов (`src/main/usage/transcript-index/*`, PR #2482); (3) push вместо опросов на каждую Session, один общий
  scheduler, слияние не чаще 1 раза в секунду, ответ без изменений ничего не отправляет; (4) renderer — store на
  Session, delta по кадрам анимации, раскладка Subagent-ов только для изменившейся Session; (5) reader Ticket-ов с
  кэшем по mtime и один `epic-status` на все ref-ы; (6) docs watch без событий `node_modules`, `.git`, `out` в JS;
  (7) hook-и Harness, сначала дешёвое. Сюда же: слияние чтений учёта лимитов, хвосты transcript-ов живого Run-а в
  worker, пересчёт Flight Recorder по новым строкам, `registry.sessions` без `git` и `ps` на каждую запись,
  auto-archive по изменившемуся, окна 2 MB списка агентов Product Session. Ответ: «да».
- **Q2. Budget.** На heavy-user fixture: p99 блока main thread ≤ 50 ms и ни одного блока > 200 ms; кадр renderer-а
  ≤ 16 ms при стриминге; CI красный при нарушении. Если runner-ы CI слишком шумные для 50 ms, CI проверяет только
  200 ms, а 50 ms меряется локально. Ответ: «да».
- **Q3.** `worfy-perf` идёт раньше Wave 3 Epic-а `worfy-memory` и раньше `worfy-schedules`. Ответ: «да».
- **Q4. Watchdog.** Каждый блок main thread > 200 ms пишется в локальный log диагностики: метка задачи и ms. Ничего
  никуда не отправляется. Settings → Diagnostics показывает число блоков по дням. Ответ: «да».
- **Q5. Hook-и — сначала дешёвое:** кэш profile и корня репозитория на cwd; matcher-ы, чтобы Read, Grep и Glob не
  запускали guard и calls; status-line bridge пишет только при изменении и не чаще 1 раза в 5 s; папка state чистится
  редко; TTL у отметки `qmd-refresh`. Постоянный процесс hook-ов — только если замер покажет, что дешёвого мало. Ответ:
  «да».

- **Q-a. Шум CI для кадра.** Правило Q2 распространено на кадр 16 ms: если runner macOS в CI не держит 16 ms, CI
  проверяет только кадры > 200 ms, а 16 ms меряется локально. Ответ: «да» (2026-12-01).
- **Q-c. Выбор Orchestrator-а.** 14 Ticket-ов вместо ~10; `stage-lines.mjs` в Ticket-е 12; порог вопроса о постоянном
  процессе hook-ов — больше 2 s CPU на 100 вызовов после дешёвых правок. Ответ: «да» (2026-12-01).
- **Приёмка.** Spec и нарезка приняты: «все да» (2026-12-01).

## Решено Orchestrator-ом (подтверждено владельцем 2026-12-01)

- **Как мерить блок main thread.** Блок — время, когда event loop main process не отвечает. Мера — задержка таймера,
  как у `perf_hooks.monitorEventLoopDelay` Node: p99 и максимум за сценарий. Test запускает модули main под Node из
  Electron (`ELECTRON_RUN_AS_NODE=1`), как весь `pnpm test`, без окна.
- **Как мерить кадр renderer-а.** Кадр — промежуток между двумя callback-ами `requestAnimationFrame` в окне worfy, пока
  Session на Canvas стримит ответ. E2e test на собранном приложении (Playwright `_electron`).
- **Шум CI решает замер, а не догадка.** Ticket 01 гоняет пустой сценарий (без нагрузки) на runner-е Linux. Если p99
  пустого сценария больше 25 ms (половина budget-а) хотя бы в одном из 5 прогонов, CI проверяет только 200 ms, а 50 ms
  проверяется локально командой из Ticket-а 01. Ticket 02 так же решает о кадре: если пустой Canvas на runner-е macOS не
  держит 16 ms, CI проверяет только кадры > 200 ms, а 16 ms меряется локально. Решение и числа — в «Итог» Ticket-а.
  Это расширяет правило Q2 на кадры; владелец подтверждает.
- **Ratchet известных нарушений** (возражение критика 2). Budget test приходит раньше исправлений, а `ci-ok` должен
  остаться зелёным. Поэтому у каждого сценария, который сегодня нарушает budget, есть файл
  `test/perf/known/<NN>-<сценарий>.ts`: номер Ticket-а-владельца, который его чинит, и измеренные максимум и p99. Для
  такого сценария test красный, только если число выросло выше сохранённого больше чем на запас шума (50 % или
  25 ms — что больше; было 20 % или 20 ms). Запас изменил Orchestrator 2026-12-01 после CI run 46706889574: на
  runner-е в 1,5 раза медленнее эталона 20 % / 20 ms давал красный без регрессии
  ([ADR-0116](../../docs/adr/0116-main-thread-budget.md)). Если число упало, test печатает сообщение; упало ниже
  budget-а — сообщение «файл можно удалить». Ticket, который улучшил число своего сценария, снижает сохранённое
  значение; файл чужого сценария он не
  трогает — его снижает Ticket-владелец или Orchestrator после Wave. Так Ticket-ы одной Wave не правят общий файл, а
  улучшение чужого сценария не делает PR красным. Ticket-владелец удаляет файл, когда сценарий в budget-е; дальше
  test проверяет budget напрямую. Это не карантин: test идёт и проверяет. На приёмке папка пуста.
- **Метка задачи watchdog-а** (возражение критика 3). Таймеры, обработчики IPC и обработчики событий файлов main
  получают имя через одну обёртку на `AsyncLocalStorage` Node: метка идёт и через `await`, в callback `fs.stat` и в
  продолжения promise-ов задачи. Watchdog пишет метку того callback-а, что держал main thread, а блок без метки — как
  `unknown`. Цена механизма меряется против предела 1 ms к p99. Log лежит в папке
  данных worfy, по строке на блок; он ротируется на 1 MiB и занимает не больше 4 MiB, как строки `[link]`.
- **Порог watchdog-а = 200 ms**, как предел budget-а (Q4). Сам watchdog дешёвый: одна гистограмма и один таймер, без
  записи в обычном случае.
- **`stage-lines.mjs` входит в Ticket hook-ов**, хотя Q5 его не называет: 0,5–1,5 s на каждый prompt — пауза, которую
  человек ждёт. Дешёвое исправление то же: кэш profile и один `epic-status` вместо трёх.
- **Когда спрашивать о постоянном процессе hook-ов.** Ticket 12 меряет 100 вызовов смешанного набора (половина —
  Read, Grep, Glob). Если после дешёвых правок CPU hook-ов больше 2 s на 100 вызовов, Orchestrator спрашивает владельца
  о постоянном процессе (Q5). Порог 2 s — выбор Orchestrator-а.
- **Matcher calls стоит log-у вызовов повторов Read, Grep и Glob.** Log вызовов (`worfy-stuck-agents` 07) меряет, как
  часто агенты повторяют один вызов. После matcher-а Q5 повторы этих трёх tool-ов он не видит. Владелец это уже
  выбрал; feature page это называет.
- **14 Ticket-ов вместо «около 10».** Сервисы main лежат в разных файлах; если их склеить, Ticket-ы одной Wave
  правили бы общие файлы. Нарезка ниже держит Wave-ы без общих файлов.
- **Epic начинается после merge PR #2482.** Ticket-ы 04 и 09 строятся на его worker-е. Ticket-ы Wave 1 от него не
  зависят.

## Истории пользователя

1. Как пользователь с большой историей, я хочу, чтобы worfy не замирал ни на секунду, пока агенты работают.
2. Как пользователь, я хочу переключать Project-ы без паузы.
3. Как пользователь, я хочу, чтобы Canvas не дёргался, пока Session стримит ответ.
4. Как пользователь, я хочу видеть Subagent-ы идущей Session так же быстро, как раньше, но без нагрузки на приложение.
5. Как пользователь, я хочу, чтобы `pnpm install` в Project-е не нагружал worfy.
6. Как пользователь, я хочу, чтобы учёт лимитов обновлялся, но не пересчитывался после каждого turn-а каждой Session.
7. Как пользователь, я хочу, чтобы открытый Flight Recorder живого Run-а не нагружал приложение.
8. Как владелец, я хочу видеть в Settings → Diagnostics, сколько раз за день worfy замирал дольше 200 ms.
9. Как владелец, я хочу знать, что запись о паузах остаётся на моей Machine и никуда не уходит.
10. Как разработчик worfy, я хочу, чтобы CI краснел, если моя правка снова блокирует main thread дольше 200 ms на
    тяжёлых данных.
11. Как разработчик worfy, я хочу одной командой проверить локально p99 ≤ 50 ms и кадр ≤ 16 ms.
12. Как разработчик worfy, я хочу получить тяжёлые данные генератором, а не копией чужой истории.
13. Как разработчик worfy, я хочу по метке в log диагностики найти задачу, которая заблокировала main thread.
14. Как агент, я хочу, чтобы Read, Grep и Glob не ждали hook-ов Harness.
15. Как владелец, я хочу, чтобы мой prompt уходил без паузы на hook UserPromptSubmit.
16. Как владелец, я хочу, чтобы 5 агентов параллельно не съедали десятки секунд CPU в минуту на запуск hook-ов.
17. Как пользователь, я хочу, чтобы данные, которые я вижу, остались теми же: те же Subagent-ы, Binding-и, Ticket-ы,
    лимиты и Session-ы.

## Решения по реализации

- **Модули.**
  - test: генератор heavy-user fixture и сценарии budget-а (Ticket 01), e2e кадров (Ticket 02).
  - main: watchdog и log блоков; IPC числа блоков по дням (Ticket 03).
  - worker индекса transcript-ов (`worfy-polish` 193): ещё деревья Subagent-ов, сигналы Binding-ов (Ticket 04) и хвосты
    transcript-ов живого Run-а (Ticket 09).
  - main: общий scheduler push-обновлений (Ticket 05). Ключ — канал и его аргументы (Project, Session). Слияние не чаще
    1 раза в секунду на ключ. Ответ сравнивается с прошлым, без изменений не отправляется.
  - renderer: store на Session, delta по кадрам анимации, раскладка Subagent-ов на Session (Ticket 06); подписка вместо
    `setInterval` (Ticket 05).
  - main: reader Ticket-ов с кэшем по пути, mtime и размеру; один `epic-status` на все ref-ы (Ticket 07).
  - main: docs watch без событий `node_modules`, `.git`, `out` (Ticket 08).
  - renderer и worker: предел чтений учёта лимитов от costUsd, хвосты живого Run-а в worker (Ticket 09); main: Flight Recorder по новым строкам (Ticket 10); `registry.sessions`
    и auto-archive (Ticket 11).
  - Harness: hook-и (Ticket 12).
- **Heavy-user fixture, по смыслу.** Пишется во временную папку test-а при запуске, в репозиторий ничего такого размера
  не коммитится — как `test/big-transcript.ts`. Детерминированно по seed. Состав:
  - папка Claude: transcript одной Session ~142 MB и ~1700 файлов Subagent-ов этой Session;
  - ~30 Project-ов с папками transcript-ов;
  - Workflow folder с ~500 Ticket-ами в нескольких Epic-ах, ref-ы worktree;
  - живой стриминг: писатель дописывает записи в transcript Session и в 5 файлов Subagent-ов с темпом стриминга, пока
    идёт сценарий.
- **Сценарии budget-а main thread.** По одному на источник нагрузки из раздела «Проблема»: Subagent-ы, сигналы
  Binding-ов, `registry.sessions`, Flight Recorder, reader Ticket-ов и stages, auto-archive, учёт лимитов, docs watch.
  Плюс общий сценарий: всё сразу на живом стриминге. Каждый сценарий печатает p99 и максимум.
- **Никаких реальных данных.** Test-ы и генератор работают только во временных папках (`HOME` и `CLAUDE_CONFIG_DIR`
  test-а). Test проверяет, что в репозиторий fixture-Project-а и в папку Claude ничего не записано (ADR 0005).
- **ADR.** Budget main thread как правило worfy: тяжёлое чтение — в worker, обновления — push через общий scheduler,
  budget test и ratchet известных нарушений. Номер даёт Orchestrator при брифе Ticket-а 13.

## Решения по test-ам

- Хороший test проверяет то, что видит пользователь или разработчик: длину блока, длину кадра, число событий, данные
  ответа. Не внутренние вызовы.
- **Seam 1 — budget test main thread** на heavy-user fixture (Ticket 01). Контракт: сценарий, его p99 и максимум против
  50 ms и 200 ms; ratchet известных нарушений. Prior art — `test/big-transcript.ts` и contract test-ы
  `test/contract/flight-recorder-service.test.ts`.
- **Seam 2 — e2e кадров** (Ticket 02). Prior art — `test/e2e/session-history-tail.spec.ts` (большой transcript в
  e2e) и `test/e2e/app-stall.ts`.
- **Seam 3 — unit test-ы каждого изменения на test-часах:** scheduler сливает и молчит без изменений; кэш reader-а
  перечитывает только изменённый файл; docs watch доносит 0 событий из `node_modules`; watchdog пишет блок с меткой;
  hook-и не запускают процессов на Read, Grep, Glob.
- **Данные не меняются.** Каждый Ticket, который переносит чтение, сравнивает ответ нового пути со старым на одной
  fixture: те же Subagent-ы, Binding-и, Ticket-ы, Session-ы и числа лимитов.
- Timeout-ы test-ов не подстраиваются по одному (правило проекта). Генерация fixture укладывается в общий предел набора
  или кэшируется на прогон.

## Не в этом Epic-е

- Постоянный процесс hook-ов. Только если замер Ticket-а 12 покажет, что дешёвого мало — тогда отдельный Ticket (Q5).
- Кадры Browser Node-а (`src/renderer/browser/frames.ts:37`), `CardBridge` и пересчёт Edge-ей и Node-ов Canvas на каждое
  изменение, таймеры 1 s в renderer. Карта нагрузки их называет, но Q1 — нет. Если test кадров (Ticket 02) после
  Ticket-а 06 всё ещё красный из-за них, это Ticket `worfy-polish`.
- Мелкие опросы main: Pulse 1 s, status line limits 1 s, память 5 s, inbox 30 s, attention 60 s, проверка тишины
  Session 60 s. Если budget test их поймает, это Ticket `worfy-polish`.
- Память процессов: 21 helper renderer-а (~2,1 GB) и процессы SDK. Это про RAM, а не про паузы.
- Сам учёт лимитов в worker — его делает `worfy-polish` 193.
- Аналитика и отправка блоков куда-либо: log остаётся на Machine (Q4).

## Ticket-ы (черновая нарезка)

1. **Heavy-user fixture и budget test main thread в CI.** Генератор, сценарии, замер шума CI, ratchet известных
   нарушений.
   Blocked by: —.
2. **Budget кадра renderer-а при стриминге: e2e.** Blocked by: 1.
3. **Watchdog main thread и Settings → Diagnostics.** Blocked by: —.
4. **Subagent-ы и сигналы Binding-ов в worker индекса transcript-ов.** Blocked by: 1; вне Epic-а — `worfy-polish` 193.
5. **Push вместо опросов: общий scheduler, слияние ≤ 1/s, без изменений — ничего.** И окна 2 MB списка агентов
   Product Session. Blocked by: 4, 6.
6. **Renderer: store на Session, delta по кадрам, раскладка Subagent-ов на Session.** Blocked by: 2.
7. **Reader Ticket-ов с кэшем по mtime и один `epic-status` на все ref-ы.** Blocked by: 1.
8. **Docs watch без событий `node_modules`, `.git`, `out` в JS.** Blocked by: 1.
9. **Учёт лимитов: предел чтений от costUsd и хвосты живого Run-а в worker.** Blocked by: 4; вне Epic-а —
   `worfy-polish` 193.
10. **Flight Recorder по новым строкам.** Blocked by: 9.
11. **`registry.sessions` без `git` и `ps` на каждую запись; auto-archive по изменившемуся.** Blocked by: 4.
12. **Hook-и Harness: сначала дешёвое.** Blocked by: —.
13. **ADR о budget-е main thread и термины в глоссарии.** Blocked by: 1, 3.
14. **Приёмка владельцем.** Blocked by: 1–13.

## Волны

- Wave 1: Ticket-ы 1, 3, 12.
- Wave 2: Ticket-ы 2, 4, 7, 8, 13.
- Wave 3: Ticket-ы 6, 9, 11.
- Wave 4: Ticket-ы 5, 10.
- Wave 5: Ticket 14.

Ticket-ы одной Wave не правят общих файлов. Поэтому Ticket 05 идёт после 06 (оба правят
`src/renderer/claude-home/subagents.ts`), а 09 — после 04 (оба правят worker индекса transcript-ов). Папку
`test/perf/known/` правят многие Ticket-ы, но каждый — только файлы своих сценариев.

## Риски

- **Шумный CI.** Test времени на общем runner-е краснеет без причины. Мера: замер шума в Ticket-ах 01 и 02 решает
  порог; правило Q2 о 200 ms в CI и 50 ms локально.
- **Генерация 142 MB съедает время набора.** Мера: генератор пишет потоком, без строк в памяти, и сценарии одного файла
  делят одну fixture.
- **Перенос чтения меняет данные.** Пользователь увидит не те Subagent-ы или Binding-и. Мера: test «тот же ответ» на
  одной fixture в каждом Ticket-е переноса.
- **Push теряет обновление.** Renderer не узнаёт об изменении, которое раньше ловил опрос. Мера: scheduler шлёт и по
  событию файла, и редким страховочным тиком; test на пропущенное событие.
- **PR #2482 меняется на ревью.** Ticket-ы 04 и 09 строятся на его worker-е. Мера: Epic начинается после его merge.
- **Hook-и Harness на Windows.** Правка `harness/` ждёт проверки на Windows. Мера: Ticket 12 — Wave 1, чтобы проверка
  на ПК успела до конца Epic-а.

## Как поймём, что работает

- Budget test в CI зелёный, а папка `test/perf/known/` пуста.
- Локальная команда Ticket-а 01 на heavy-user fixture: p99 ≤ 50 ms, ни одного блока > 200 ms; Ticket 02 — кадр ≤ 16 ms
  при стриминге.
- В Settings → Diagnostics у владельца за неделю после выхода Epic-а — 0 блоков > 200 ms в обычной работе (5 агентов,
  большой Project).
- Владелец не видит пауз при смене Project-а и при стриминге.

Аналитики использования нет: всё проверяется на владельце и на fixture.

## Готово, когда

Ticket-ы 1–13 влиты с зелёным `ci-ok`, папка `test/perf/known/` пуста, и владелец принял Ticket 14.

## Заметки

- Цифры о размере данных — из карты нагрузки на 2026-12-01; у владельца они растут.
- Карта нагрузки — оценка по чтению кода, а не замер. Замер даёт Ticket 01; если он покажет другой порядок
  источников, Orchestrator переставляет Wave-ы.
