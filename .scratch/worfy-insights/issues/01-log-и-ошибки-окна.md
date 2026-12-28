# 01: Общий log worfy и ошибки окна

Type: task
Status: done 2026-12-28T07:15Z
PR: #3589
Blocked by: —
Source: [spec.md](../spec.md), «Log и ошибки (Ticket 01)»; «Проба модели, 2026-12-28»; «Waves», Wave 1

Кто: агент. Глубина review — `medium` (запись на диск при старте и при падении; в файл может попасть чужой текст). Номера строк — по main `71e350647`.

## Что получает человек

В папке log-ов (Settings → Diagnostics → `Open log folder`) лежит `app.log`: что пошло не так в worfy, когда и в какой сборке. Его можно прислать
разработчику. По сети ничего не уходит.

## Что строить

### 1. `app.log`

Новый модуль `src/main/diagnostics/app-log.ts`, файл `<data folder>/diagnostics/app.log` (`diagnosticsDir()`, `src/main/storage/paths.ts:50`).

Строка: `<ISO> <build> <level> <text>`. `build` — `appBuildNumber()` (`src/main/build-number.ts`), без номера — `-`. `level` — `warn`, `error`, `uncaught`,
`window`.

| Что | Правило |
|---|---|
| Источник | `console.warn` и `console.error` в main, первый аргумент которых начинается с `[метка]` |
| Строка без метки | не пишется; растёт счётчик, раз в час и при выходе — строка `[app-log] unlabelled: <n>` |
| Многострочный текст | продолжения начинаются с двух пробелов, не больше 30 строк и 8 000 знаков на запись |
| Секреты | каждая запись — через `redactSecrets` (`src/shared/terminal-ai/redact.ts`), как у log-а Link |
| Размер | 1 MiB и три старых файла, права 0600: `LinkLogFile` (`src/main/link/log-file.ts:61`) уже умеет это |
| Сбой записи | одна строка в console, дальше worfy работает без файла |

- Ротацию второй раз не пиши: вынеси общий класс из `log-file.ts` или передай ему имя файла. `BlockLog` (`src/main/perf/watchdog.ts:136`) не трогай.
- Обёртка console — по образцу `teeLinkConsole` (`src/main/link/log-file.ts:149`). Две обёртки стоят одновременно: снятая первой не должна снять вторую.
- Предупреждение самого log-а о сбое записи не должно вернуться в него же: test на отсутствие рекурсии.
- **Подписка.** `onAppLogRecord(listener)` отдаёт запись после очистки: `{ at, build, level, label, text }`. Её берёт Ticket 02. Ошибка подписчика не
  останавливает запись.

### 2. Когда открывать

`reportUncaughtToStderr()` стоит в `src/main/index.ts:90`, до `setBuildKind` (`:95`) и до проверки папки `dataFolderUsable()` (`:103`). Путь к данным раньше
неизвестен. Поэтому:

- `app.log` открывается сразу после того, как `dataFolderUsable()` ответила «да» и взят lock единственного экземпляра. Второй экземпляр в файл не пишет.
- Необработанное исключение: подписка на `uncaughtExceptionMonitor` рядом с существующей (`src/main/diagnostics/uncaught-stderr.ts:25`). Запись синхронная.
  Окно ошибки Electron остаётся как было.
- `unhandledRejection` в main: проверь, доходит ли он до `uncaughtExceptionMonitor` в нашей версии Electron, и запиши ответ в «Итог». Не доходит — слушай
  `process.on('unhandledRejection')` только если это не меняет поведение, которое есть сегодня.

### 3. Ошибки окна

- Новый канал `diagnostics.windowError`, класс `local`, рядом с `diagnostics.rendererLog` (`src/shared/ipc/diagnostics.ts`):
  `{ kind: 'react' | 'error' | 'rejection', message ≤ 1 000, stack ≤ 8 000, component? ≤ 200 }`.
- Три источника: `ErrorBoundary` (`src/renderer/shell/ErrorBoundary.tsx:50`, `topComponent` из `error-text.ts`), `window` `error`, `window`
  `unhandledrejection`. Слушатели ставит `src/renderer/main.tsx` рядом с `installLongFrameLog()` (`:124`).
- Предел — 20 ошибок в минуту с одного окна; остальные считаются, и их число уходит одной строкой `[window] <n> more errors`.
- `ResizeObserver loop …` не пишется: это не ошибка.
- main пишет запись с меткой `[window]` и уровнем `window`. Отказ канала окно глотает: ошибка об ошибке не нужна.

### 4. Строки сборки Update

Сбой сборки уходит только в `build.log` (`UpdateBuilder.note()`, `src/main/update/build.ts:404`; шаги — `step()`, `:526`). Добавь одну запись:
`[update] build failed: <шаг>, exit <код>` и под ней последние 20 строк вывода этого шага. Остановка человеком сбоем не считается.

### 5. `process-gone.jsonl`

`record()` (`src/main/diagnostics/process-gone.ts:65`) получает поле `build`. Файл больше 256 KB обрезается при старте до последних 500 строк, через
временный файл и переименование. Старые строки без `build` читаются как раньше. Поправь шапку модуля: там сказано, что файл не обрезается.

## Чего здесь нет

- Разбора, fingerprint, очистки имён и путей — Ticket 02. Отправки — Ticket 05.
- Записи `console.log` и `console.info`; нового экрана.
- Native crash самого main: его не видит ни один из этих источников.

## Где в коде

- `src/main/diagnostics/app-log.ts` (новый), `src/main/diagnostics/process-gone.ts`, `src/main/index.ts`, `src/main/link/log-file.ts`
- `src/shared/ipc/diagnostics.ts`, `src/main/ipc/diagnostics.ts`, `src/renderer/shell/ErrorBoundary.tsx`, `src/renderer/main.tsx`,
  `src/renderer/diagnostics/window-errors.ts` (новый)
- `src/main/update/build.ts`
- Документы: `docs/features/storage-and-diagnostics.md:286` («worfy has no general log file» станет неправдой), таблица файлов и раздел о завершившемся
  процессе (`:318`); та же русская страница в `docs/features/ru/`; ADR-0005 — строка о `diagnostics/app.log`.
- Дальше `src/main/index.ts` правят Ticket-ы 02 и 05, `process-gone.ts` читает Ticket 02. В своей Wave этот Ticket — единственный с кодом.

Windows: переименование занятого файла падает — запись идёт дальше в тот же файл. Права 0600 там не проверяются.

## Готово, когда

Каждый test красный без своего изменения; в «Итог» — какой mutant это показал. Папки — из `mkdtemp`, `platform` не подменяется.

- [ ] Unit test: `console.error('[update] …')` даёт строку со временем, сборкой и уровнем; строка без метки не пишется, но посчитана.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/unit/app-log.test.ts test/unit/link-log-file.test.ts` exit 0 · mac - · b79ee8af3ec1fef4828807e7b0deabd00c3a1954
  - evidence: review pass · PR #3556 · - - · 7e6258360c19cfde203882105805b4e21e7c3f9d
- [ ] Unit test: ротация на 1 MiB оставляет три старых файла; сбой записи не бросает исключение и даёт одну строку в console.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/unit/app-log.test.ts test/unit/link-log-file.test.ts` exit 0 · mac - · b79ee8af3ec1fef4828807e7b0deabd00c3a1954
  - evidence: review pass · PR #3556 · - - · 7e6258360c19cfde203882105805b4e21e7c3f9d
- [ ] Unit test: ключ из набора fixture `redactSecrets` в файле не найден.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/unit/app-log.test.ts test/unit/link-log-file.test.ts` exit 0 · mac - · b79ee8af3ec1fef4828807e7b0deabd00c3a1954
  - evidence: review pass · PR #3556 · - - · 7e6258360c19cfde203882105805b4e21e7c3f9d
- [ ] Unit test: две обёртки console снимаются в любом порядке, и console остаётся исходной; строка `[link]` попадает в оба log-а.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/unit/app-log.test.ts test/unit/link-log-file.test.ts` exit 0 · mac - · b79ee8af3ec1fef4828807e7b0deabd00c3a1954
  - evidence: review pass · PR #3556 · - - · 7e6258360c19cfde203882105805b4e21e7c3f9d
- [ ] Contract test: `diagnostics.windowError` — `local`; длинный стек отклонён схемой; 21-я ошибка за минуту только посчитана.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/contract/diagnostics-ipc.test.ts test/contract/link-access.test.ts` exit 0 · mac - · b79ee8af3ec1fef4828807e7b0deabd00c3a1954
  - evidence: review pass · PR #3556 · - - · 7e6258360c19cfde203882105805b4e21e7c3f9d
- [ ] Component test: ошибка React под `ErrorBoundary`, `error` и `unhandledrejection` вызывают канал по одному разу; `ResizeObserver loop` — ни разу.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/unit/window-errors.test.tsx test/unit/error-boundary.test.tsx` exit 0 · mac - · b79ee8af3ec1fef4828807e7b0deabd00c3a1954
  - evidence: review pass · PR #3556 · - - · 7e6258360c19cfde203882105805b4e21e7c3f9d
- [ ] Unit test: сбой шага сборки Update даёт запись `[update] build failed` с хвостом вывода; остановка человеком — нет.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/contract/update-build.test.ts test/unit/update-build-light.test.ts` exit 0 · mac - · b79ee8af3ec1fef4828807e7b0deabd00c3a1954
  - evidence: review pass · PR #3556 · - - · 7e6258360c19cfde203882105805b4e21e7c3f9d
- [ ] Unit test: `process-gone.jsonl` больше предела обрезан до 500 последних строк; новая строка содержит `build`; старая без него читается.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/unit/process-gone.test.ts` exit 0 · mac - · b79ee8af3ec1fef4828807e7b0deabd00c3a1954
  - evidence: review pass · PR #3556 · - - · 7e6258360c19cfde203882105805b4e21e7c3f9d
- [ ] Необработанное исключение до открытия файла по-прежнему видно в stderr; test `uncaught-stderr.test.ts` зелёный без правок.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/unit/uncaught-stderr.test.ts` exit 0 · mac - · b79ee8af3ec1fef4828807e7b0deabd00c3a1954
  - evidence: review pass · PR #3556 · - - · 7e6258360c19cfde203882105805b4e21e7c3f9d
- [ ] Старт worfy не стал заметно дольше: время открытия файла — в «Итог», предел 5 ms.
  - evidence: review pass · PR #3556 · - - · 7e6258360c19cfde203882105805b4e21e7c3f9d
- [ ] Обе страницы Feature и ADR-0005 говорят правду; `node scripts/check-feature-docs.mjs` — exit 0.
  - evidence: test-run pass · `node scripts/check-feature-docs.mjs` exit 0 · mac - · b79ee8af3ec1fef4828807e7b0deabd00c3a1954
  - evidence: review pass · PR #3556 · - - · 7e6258360c19cfde203882105805b4e21e7c3f9d
- [ ] `pnpm lint`, `pnpm typecheck`, `pnpm test` — exit 0.
- [ ] `ci-ok` зелёный на head PR.

## Итог

В папке log-ов лежит `app.log`: предупреждения и ошибки main с меткой, необработанные исключения и rejection-ы, ошибки окон и сбой сборки Update, каждая
запись со временем и номером сборки. По сети ничего не уходит. Код — `src/main/diagnostics/app-log.ts` (форма записи, очистка, счётчики, `onAppLogRecord`),
`console-tee.ts`, `uncaught-log.ts`, `src/main/storage/rotating-file.ts`, `src/renderer/diagnostics/window-errors.ts`.

**Что берёт Ticket 02**

- `onAppLogRecord(listener)`, `appLogRecordSchema`, `parseAppLog(text)`. `text` начинается с метки, как в файле; `build` — строка, `-` у сборки без номера.
- Метка исключения и rejection-а main — `main-uncaught`, ошибки окна — `window`. Число в `[app-log] unlabelled: <n>` — с прошлой такой строки, не нарастающее.
- `[window] <n> more errors` и `[app-log] unlabelled` подписчик тоже получает. То, что печатает сам подписчик во время записи, в log не идёт.
- `parseProcessGoneLine` в `process-gone.ts` читает строки с `build` и без него.

**`unhandledRejection` в main.** До `uncaughtExceptionMonitor` он не доходит: Electron 44.10.2 ставит main режим `warn-with-error-code`
(`shell/browser/electron_browser_main_parts.cc`), Node печатает предупреждение и работает дальше. Слушатель `unhandledRejection` убрал бы это предупреждение
и exit code 1, то есть изменил бы поведение. Поэтому слушается событие `warning`: оно ничего не отменяет. Проверено на настоящем Node в том же режиме
(`uncaught-log.test.ts`), в самом Electron — нет.

**Время.** Открытие — 0,17 ms в первый раз, обычно 0,03 ms: до первой записи файл не создаётся. Первая запись вместе с папкой и файлом — 3,1 ms, следующие —
около 0,1 ms. На Mac под нагрузкой девяти агентов; одна из 30 первых записей заняла 31 ms.

**Решено по ходу**

- Объект в строке консоли пишется как `(object)`, а ошибка — только stack-ом и причинами: в полях ошибки `child_process` лежат аргументы, вывод и окружение.
- От «Command failed: …» остаются программа и подкоманда. Цитата текста, которую V8 кладёт в ошибку `JSON.parse`, убирается: это мог быть ответ или prompt.
- Строка `[link]` проходит и правила журнала Link: token устройства и код для связи `redactSecrets` не знает.
- Секреты ищутся в первых 10 000 знаках записи: `redactSecrets` на 64 000 букв подряд занимал main больше секунды, время растёт как квадрат длины.
- Предел 20 ошибок в минуту стоит в main, по id окна: окну не нужно доверять, и число пропущенных не теряется.
- Сбой сборки без упавшей команды тоже запись: `start, exit none` (нет pnpm), `package, exit 0` (приложения после сборки нет).

**После review**

- Из URL убираются пользователь, пароль, query и fragment (`https://host/path?…`); строка и столбец в stack-е остаются.
- «Command failed: …», пришедшее текстом без самой ошибки, обрезается до первой строки stack-а. Вместе с командой уходит и её ответ: по тексту не видно, где
  кончается команда. Когда в console передана сама ошибка, ответ остаётся.
- Ротация сначала откладывает текущий файл в `<файл>.next`, потом двигает старые, и только до первого свободного номера. Пока файл держит другая программа,
  теряется не больше самого старого. Отложенный файл, оставшийся от прерванной ротации, подбирает следующая.
- `BlockLog` теперь пишет через тот же `RotatingFile`: своя копия ротации теряла старые файлы так же. Тексты двух его предупреждений прежние.
- Ошибка, у которой `message` не строка, больше не теряется.
- Худшая запись занимала main 58 ms CPU при 16 000 знаков и 27 ms при 10 000 (в review на другой загрузке Mac — 202 ms при 16 000).

**Разошлось с текстом Ticket-а**

- `BlockLog` тронут, хотя Ticket просил этого не делать: так решено после review.

- Ротация вынесена в `src/main/storage/rotating-file.ts`, обёртка console — в `console-tee.ts`: ими пользуются оба log-а.
- Сбой, при котором шаг бросил исключение, пишет прежняя строка `[update] the build of <sha> failed`, второй записи нет.
- При выходе log только дописывает счётчики и не закрывается: следующие шаги выхода тоже могут упасть.

**Какой mutant что показал.** 40 mutant-ов, 39 красные. Один выжил: вторая проверка `writing` в `print()` ничего не меняла, она убрана. После review ещё 16:
все красные в `app-log.test.ts` (URL — 6, команда — 4, `message` — 1, ротация — 5).

| Пункт | Mutant | Красный test |
|---|---|---|
| 1 | строка без метки не считается; продолжение без двух пробелов; нет предела 30 строк | `app-log.test.ts` |
| 2 | два старых файла вместо трёх; сбой не запомнен; права 0644; нет защиты от рекурсии; ошибка подписчика мешает записи | `app-log.test.ts` |
| 3 | нет `redactSecrets`; нет правил Link; обрез раньше очистки; объект целиком; командная строка (два правила); цитата JSON | `app-log.test.ts` |
| 4 | снятая нижняя обёртка остаётся | `app-log.test.ts` |
| 5 | канал `desktop`; стек 9 000; предел 21; один предел на все окна; выход не пишет счётчик | `diagnostics-ipc.test.ts` |
| 6 | нет вызова из `ErrorBoundary`, слушателя `error`, слушателя rejection-а; `ResizeObserver` пишется; объект целиком | `window-errors.test.tsx` |
| 7 | сбой не пишется; остановка пишется; хвост всего `build.log`; exit code потерян | `update-build.test.ts` |
| 8 | нет обрезки; первые 500 строк; нет `build`; `build` обязателен | `process-gone.test.ts` |
| 9 и rejection | слушается `unhandledRejection`; взято второе предупреждение Node | `uncaught-log.test.ts` |
| Старт | пишет второй экземпляр; log не открыт; выход не пишет счётчик | `main-app-log-wiring.test.ts` |

**Не проверено**

- Полный `pnpm test`, gate fast, e2e и Windows не запускались: их запускает CI. В настоящем приложении log не смотрели.
- Ротация при занятом файле проверена подменой `rename`, а не на Windows.
- Строки старого вида `worfy: …` и `Browser <id>: …` метки не имеют и только считаются. Дать им метки — отдельная правка.
