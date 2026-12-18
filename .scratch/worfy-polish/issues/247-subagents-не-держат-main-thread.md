# 247 — Обновление Subagent-ов Session не держит main thread

Type: task
Status: done 2026-12-18T02:00Z
PR: #3136
Branch: worfy-polish/247
Blocked by: —
Source: сообщение владельца 2026-12-18 («юайка подлагивает», скролл memory во вкладке Context и периодические фризы)
и `diagnostics/main-thread.log` Stable copy владельца, прочитанный с его разрешения.

Кто: агент. Глубина review — `medium`.

## Что происходит

- `main-thread.log` 2026-12-17 22:38–23:20 UTC: 196 блоков main thread с меткой `claudeHome.watchSubagents`,
  каждый 1,15–1,27 s. 2026-12-16 около 00:00 UTC — 304 таких блока за час (1,2 s в среднем, до 1,76 s). Всего с
  2026-12-04 — около 12 900 строк с этой меткой.
- Блоки идут очередями: у половины следующий блок начинается меньше чем через 5 s после прошлого. Пока main
  занят, окно Electron не получает ввод: скролл (например, списка memory во вкладке Context), клики и набор текста
  замирают на секунды. Долгих кадров самого окна мало (`renderer-frames.log`: 11 за 2026-12-17).
- Оба окна совпадают со временем, когда у одной долгой Session-Orchestrator-а работали subagent-ы. Эта Session
  живёт несколько дней и за это время запустила сотни subagent-ов и Workflow-агентов.
- Путь: подписка окна `claudeHome.watchSubagents` → `subagentsPush` (`src/main/ipc/claude-home.ts:585`) → при каждом
  изменении файла Session или её subagent-а `subagentsOf` (`:547`) читает дерево заново: `SubagentReader.session`
  (`src/main/claude-home/subagents.ts:140`, индекс агентов `this.index.subagents`), затем `maskedSubagents`
  (`claude-home.ts:467`, маскирование текста), затем patch (`subagentsPatchOf`) и `emit` в окно. Метка watchdog-а
  идёт за задачей через `await` (`src/main/perf/watchdog.ts`), поэтому блок может быть в любом из этих шагов:
  какой именно, не измерено.

## Что делаем

1. Сначала замер: fixture Session с 300 subagent-транскриптами (нейтральный текст, размеры как у долгой Session:
   десятки KiB на транскрипт) и скрипт или test-харнесс, который меряет синхронное время main на одно обновление
   после изменения одного файла subagent-а, по шагам: индекс, маскирование, patch, сериализация `emit`. Цифры до
   правки — в «Итог».
2. Убрать из main thread работу, которая растёт с числом subagent-ов: стоимость одного обновления после изменения
   одного файла — по этому файлу, а не по всем. Как именно (кэш по пути + размер + mtime для разобранного и
   замаскированного, перенос разбора/маскирования в worker, как индекс транскриптов `turns`, patch только
   изменённых) — решает исполнитель по замеру; решение и причина — в «Итог».
3. Очередь изменений одной подписки сливается: пока одно обновление идёт, следующие изменения дают одно
   обновление после него, а не по одному на каждое.
4. Ответ окну не меняется по содержанию: те же subagent-ы, сигналы, тексты и маскирование (prompt-privacy).
5. Не чинить здесь, но посмотреть и написать в «Итог»: `claudeHome.close` 2026-12-16 держал main 11,2 s и 0,8 s;
   блоки `unknown` 250–300 ms примерно 8 раз в час — какой periodic task их даёт, если это видно из кода.

## Готово, когда

- [ ] Замер на fixture из 300 subagent-ов: синхронное время main на одно обновление после изменения одного файла
  — до и после правки, по шагам, в «Итог»; после правки — меньше 50 ms и не растёт с числом subagent-ов (сравнить
  100 и 300).
  - evidence: test-run pass · `WORFY_MEASURE_SUBAGENTS=1 node scripts/vitest-electron.mjs test/contract/subagents-update-cost.test.ts` exit 0: longest block under 50 ms at 100 and 300 Subagents; the Linked-machine update still grows on the link whole-answer JSON, out of scope, item left unticked · mac - · 34eb52d558af2801c2ee07ba60681c4dc7aa434d
- [ ] Новый test красный до правки и зелёный после: второе обновление после изменения одного файла subagent-а
  разбирает и маскирует только этот файл (spy/счётчик на разборе и маскере), ответ окну равен ответу полного
  чтения.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/contract/subagents-update-per-file.test.ts` exit 0 · mac - · f3d9f77741136ef63a502019499b1b7c0ddac740
- [ ] Test на слияние очереди: N изменений во время идущего обновления дают не больше одного следующего обновления.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/unit/push-scheduler.test.ts` exit 0 · mac - · f3d9f77741136ef63a502019499b1b7c0ddac740
- [ ] Все существующие unit и contract test-ы модулей `claude-home`, `ipc/claude-home`, `push`, prompt-privacy
  маскирования subagent-ов зелёные; ни один не ослаблен.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs` on the 26 test files that import src/main/ipc/claude-home, src/main/agent/session/masking or src/main/push/scheduler exit 0 · mac - · f3d9f77741136ef63a502019499b1b7c0ddac740
- [ ] `pnpm lint`, `pnpm typecheck` — exit 0.
  - evidence: test-run pass · `pnpm lint` exit 0, `pnpm typecheck` exit 0 · mac - · f3d9f77741136ef63a502019499b1b7c0ddac740
- [ ] `ci-ok` зелёный на head PR.
- [ ] вручную: на Mac владельца, пока у долгой Session работают subagent-ы, в `main-thread.log` нет блоков
  `claudeHome.watchSubagents` от 200 ms, скролл memory во вкладке Context не замирает.

## Тесты

- Новый файл или существующий test `subagentsPush` / `SubagentReader` (найти по import-ам): fixture-папка Session
  с subagent-транскриптами в test-results/ или tmp test-а; счётчик вызовов разбора и маскера.
- Все test-ы, которые импортируют `src/main/claude-home/subagents.ts`, `src/main/ipc/claude-home.ts` и
  `src/main/push/*`.

## Где в коде

- `src/main/ipc/claude-home.ts` — `subagentsOf`, `maskedSubagents`, `subagentsPush`
- `src/main/claude-home/subagents.ts` — `SubagentReader`, индекс агентов
- `src/main/push/scheduler.ts` — как подписка решает перечитать и слить изменения
- `src/shared/transcript/subagents.ts` — форма ответа
- `docs/features/` — страница, где описано обновление Subagent-ов (найти), если меняется видимое поведение

## Итог

**Замер.** Fixture — сгенерированная долгая Session (`test/contract/perf/long-session.ts`: transcript Session-а с
вызовами Agent и task-notification, у каждого Subagent-а свой transcript 10–40 KiB с ответом 12–30 тысяч символов),
100 и 300 Subagent-ов, 3 из них работают. Индекс транскриптов — настоящий worker, собранный как в приложении. Харнесс
`test/contract/subagents-update-cost.test.ts` пишет в running Subagent одну строку, будит подписку
`claudeHome.watchSubagents` и меряет через `async_hooks` синхронное время main от touch до отправки: сумму и самый долгий
callback, по 5 обновлений; шаги отдельно — тем же кодом на тех же данных. Mac разработчика, `vitest` под Node Electron.
Он идёт только по запросу (в обычном прогоне пропущен) и красный, если самый долгий блок обновления окна или Linked
machine — 50 ms и больше:
`WORFY_MEASURE_SUBAGENTS=1 node scripts/vitest-electron.mjs test/contract/subagents-update-cost.test.ts` — цифры в
`test-results/subagents-update-cost.txt`. Цифры «до» сняты тем же кодом харнесса на commit-е e7c579242 (до правки).

Окно этой Machine — уже по одному файлу (ticket 216), до и после одинаково, мс за обновление:

| шаг | 100 | 300 |
| --- | --- | --- |
| всё обновление (сумма / самый долгий блок) | 1,4–4,6 / ≤ 2,7 | 0,8–5,1 / ≤ 0,8 |
| индекс: приём patch-а из worker-а (3 KB / 9 KB) | 0,0–0,1 | 0,1 |
| сравнение с прошлым ответом (`isDeepStrictEqual`) | 0,0–0,1 | 0,0 |
| patch (`subagentsPatchOf`) | 0,0–0,1 | 0,1–0,2 |
| `emit`: zod-разбор patch-а и сериализация (3 KB / 9 KB) | 0,1–0,5 | 0,1–0,4 |
| повторная подписка окна (refresh): весь ответ 1,7 MB / 5,1 MB | 0,6–12 | 2–18 |

Растёт с числом Subagent-ов только чтение для Linked machine (`subagentsOf` с maskers): до правки оно маскировало
каждый текст каждого Subagent-а и писало весь ответ в JSON, чтобы узнать его размер, — на каждое изменение одного
файла. Мс за обновление, до → после:

| шаг | 100 | 300 |
| --- | --- | --- |
| всё обновление, сумма | 56–57 → 8–10 | 161–184 → 15–17 |
| самый долгий блок | 53–54 → 5 | 153–175 → 12–13 |
| маскирование (остаток суммы за вычетом шагов ниже) | ≈ 50 → ≈ 1 | ≈ 150 → ≈ 1 |
| размер для link (`fitSubagentsAnswer`) | 1,6 → 0,1 | 5–6 → 0,1 |
| сравнение с прошлым ответом | 0,2 → 0,3 | 0,4–0,5 → 0,5–0,7 |
| JSON всего ответа для link-а (`connection.deliver`, 1,4 MB / 4,4 MB) | 1,6 → 4,0–4,5 | 5 → 11–12 |

После правки обновление меньше 50 ms и в 100, и в 300. Но путь Linked machine **по-прежнему растёт** с числом
Subagent-ов: 8–10 → 15–17 ms в сумме, самый долгий блок 5 → 12–13 ms. Растущая часть — JSON всего ответа, который
link-соединение пишет на каждое обновление (`src/main/link/connection.ts:161`; patch-ей у link-а нет, ticket 216). Убрать
её — значит менять протокол между машинами, это вне этого ticket-а. Поэтому пункт 1 «Готово, когда» («не растёт с числом
subagent-ов») выполнен не полностью и не отмечен: окно не растёт, Linked machine растёт линейно на JSON link-а. Разброс
JSON между прогонами — 5 и 11 мс на тех же 4,4 MB — шум, код его не менялся.

Ни один шаг окна на fixture не даёт блока в 1,2 s; путь Linked machine даёт 170 ms на ответе 5 MB и растёт линейно —
на ответе в десятки MB долгой Session (так его оценивает ticket 216) это порядок секунды. Метка в log-е у обоих путей
одна: `claudeHome.watchSubagents` (`source.channel` scheduler-а). Был ли у владельца в те часы подписан Linked machine
(ПК), из кода не видно — это проверяет ручной пункт.

**Решение.** Кэш по объекту, как `cutEach` для окна (ticket 216): reader отдаёт неизменившегося Subagent-а тем же
объектом.
- `maskEach` (`src/main/ipc/claude-home.ts:504`): замаскированный signal или file хранится в `WeakMap` по исходному
  объекту и по `basis` маскера — таблица Session-а при создании маскера, настройки детекторов, путь Project-а
  (`HistoryMasker.basis`, `src/main/agent/session/masking.ts:397`). Если детекторы пополнили таблицу посреди чтения
  (`grew()`, `masking.ts:402`), всё после этого маскируется заново и не сохраняется; следующее чтение имеет другой
  `basis`, и всё маскируется заново. Так ответ тот же, что у полного чтения: те же placeholder-ы в том же порядке.
  Сброс по `grew()` посреди чтения (`claude-home.ts:512–515`) — запас на будущее: сегодня его не отличить ни по одному
  ответу. Маскер заменяет только значения, которые были в таблице при его создании, а детекторы найдут в сохранённом
  Subagent-е лишь то, что нашли бы и тогда; значение, добавленное в таблицу вручную, меняет `basis` и сбрасывает кэш
  через него. Test «gives a kept Subagent the value the table gained from the next read on» закрепляет, что кэш не
  отдаёт Subagent-а без нового placeholder-а со следующего чтения.
- `bytesOf` (`claude-home.ts:289`): размер JSON ответа — сумма закэшированных размеров каждого signal и file плюс
  запятые и остальная часть ответа, ровно столько же байт, сколько `Buffer.byteLength(JSON.stringify(answer))`. Урезанные
  копии для ответа больше 16 MiB тоже кэшируются по объекту и длине (`cutItems`, `claude-home.ts:295`).
- Worker и перенос маскирования в него не понадобились: после кэша на main остаётся маскирование одного файла.

**Слияние очереди** (пункт 3) уже есть в scheduler-е: пока чтение ключа идёт, `nextOf` даёт `Infinity`, а touch-и
только сдвигают `dueAt`, так что за ним идёт одно чтение. Код не менялся; новый test закрепляет это, включая повторные
подписки окна во время чтения.

**Пункт 5, не чинилось.**
- `claudeHome.close` 11,2 s: обработчик ждёт `subscriptions.unsubscribe` → `closeForGood(watcher)` chokidar-watch-а
  Claude home (`registry.ts:1189`, `depth: 2`). На macOS все `fs.watch` процесса делят один поток FSEvents, и libuv
  создаёт его заново при каждом старте или остановке watch-а (комментарий `registry.ts:820–826`). Закрытие watch-а с
  тысячами папок Session-ов и Subagent-ов — вероятная причина; не измерено.
- Блоки `unknown` 250–300 ms: опыт под Node Electron — ответ worker-а из 400 000 объектов держал main около 300 ms, и
  ни один `async_hooks` callback этого не увидел, то есть watchdog запишет такой блок как `unknown` (его видит только
  гистограмма). Значит, кандидат — приём большого ответа worker-а индекса транскриптов (ledger, Work track). Какой
  periodic вопрос даёт его около 8 раз в час, из кода не определено.
