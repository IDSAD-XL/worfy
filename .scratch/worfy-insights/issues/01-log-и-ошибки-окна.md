# 01: Общий log worfy и ошибки окна

Type: task
Status: open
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
- [ ] Unit test: ротация на 1 MiB оставляет три старых файла; сбой записи не бросает исключение и даёт одну строку в console.
- [ ] Unit test: ключ из набора fixture `redactSecrets` в файле не найден.
- [ ] Unit test: две обёртки console снимаются в любом порядке, и console остаётся исходной; строка `[link]` попадает в оба log-а.
- [ ] Contract test: `diagnostics.windowError` — `local`; длинный стек отклонён схемой; 21-я ошибка за минуту только посчитана.
- [ ] Component test: ошибка React под `ErrorBoundary`, `error` и `unhandledrejection` вызывают канал по одному разу; `ResizeObserver loop` — ни разу.
- [ ] Unit test: сбой шага сборки Update даёт запись `[update] build failed` с хвостом вывода; остановка человеком — нет.
- [ ] Unit test: `process-gone.jsonl` больше предела обрезан до 500 последних строк; новая строка содержит `build`; старая без него читается.
- [ ] Необработанное исключение до открытия файла по-прежнему видно в stderr; test `uncaught-stderr.test.ts` зелёный без правок.
- [ ] Старт worfy не стал заметно дольше: время открытия файла — в «Итог», предел 5 ms.
- [ ] Обе страницы Feature и ADR-0005 говорят правду; `node scripts/check-feature-docs.mjs` — exit 0.
- [ ] `pnpm lint`, `pnpm typecheck`, `pnpm test` — exit 0.
- [ ] `ci-ok` зелёный на head PR.
