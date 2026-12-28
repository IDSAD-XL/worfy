# 02: Report на диске: схема, fingerprint, очистка, outbox

Type: task
Status: open
Blocked by: 01
Source: [spec.md](../spec.md), «Слова»; «Fingerprint (Ticket 02)»; «Схема»; «Очистка до записи в `outbox/`»; «Waves», Wave 2

Кто: агент. Глубина review — `high` (по этим файлам решается, что уйдёт с чужой машины). Номера строк — по main `71e350647`.

## Что получает человек

Пока ничего видимого. Раз в сутки worfy может собрать Report за прошлый день в `<data folder>/insights/outbox/`. Ничего не уходит, и без адреса сервера сбор
не включён: включает его Ticket 05. До него Report собирают только test-ы и сборка с `WORFY_INSIGHTS_URL`.

## Что строить

### 1. Схема

`src/shared/insights/schema.ts`, zod, `strictObject` на каждом уровне: лишнее поле — отказ. Поля и пределы — ровно из spec-а, раздел «Схема». `src/shared` не
импортирует node и electron, поэтому тот же файл берёт Worker (Ticket 04).

- Экспорт: `reportSchema`, `diagnosisSchema`, `answerSchema`, `registerAnswerSchema` (`{ id, token }`), `FEATURE_IDS` (15 ID), `REPORT_BYTES_MAX = 65_536`.
- `diagnosis` получает необязательное `weak: true`: ответ Haiku после «не найдена» у Sonnet.
- `kind`: `autopilot-stop`, `process-gone`, `exception`, `log`, `main-thread`. Необработанное исключение main — `exception` с меткой `main-uncaught`.
- `day` — дата UTC. Файл в `outbox/` хранится **без** `install`: ID появляется при регистрации, поле добавляет отправка (Ticket 05).
- `usage` и `code` пока пустые: их наполняет Ticket 03.

### 2. Fingerprint

`src/shared/insights/fingerprint.ts`, чистая функция: 16 знаков hex от SHA-256, рядом `rules: 1`. Берётся первое подходящее правило:

| Правило | Из чего |
|---|---|
| Остановка Autopilot, упавший процесс | вид, код причины, тип процесса |
| Исключение со стеком | тип и до 5 верхних функций worfy, без номеров строк |
| Строка log-а с меткой | метка и шаблон текста: числа, пути, ID, строки в кавычках, имена заменены |
| Блок main thread | метка задачи; от 10 блоков в день или одного дольше 2 s |

- Остановки, которые **не** ошибка: `no-ready-wave`, `tickets-done`, `blocked-tickets`, `waits-owner`, `window-too-short`, `user-stop`, `user-force-stop`,
  `app-quit`, `start-cancelled`, `discarded`, `limits-timeout`, `vendor-quota`, `interrupted`, `session-closed`. Остальные 10 из `AUTOPILOT_STOP_REASONS`
  (`src/shared/autopilot/cycle.ts:80`) — ошибки. Список полный: новая причина без решения не проходит typecheck.
- Имена функций в сборке сохраняются: electron-vite собирает с `minify: false`, `electron.vite.config.ts` это не меняет. Test закрепляет это на `out/`-сборке,
  если она есть в CI, иначе — проверкой конфигурации.
- SHA-256 в `src/shared`: `node:crypto` там запрещён. Бери `crypto.subtle` (есть в Electron и Workers) или передавай hash аргументом.

### 3. Сборщик

`src/main/insights/collect.ts`. Источники:

- `onAppLogRecord` (Ticket 01) — строки и исключения;
- остановки Autopilot — подписка в одном месте, где журнал дописывает `run-stopped` (`src/main/autopilot/journal.ts`); текст `message` в Report не идёт;
- `process-gone.jsonl` и `main-thread.log` (`parseBlockLine`, `src/main/perf/watchdog.ts:109`) — чтением за нужный день.

Счёт за текущий день лежит в памяти и в `insights/day.json`: запись не чаще раза в минуту и при `will-quit`. Так ротация `app.log` счёт не портит. День
закрывается при первой проверке после полуночи UTC или при следующем старте. Больше 50 групп — остаются самые частые.

`context` — до 40 строк `app.log` вокруг последнего случая, только для fingerprint-ов из входа `wantContext: string[]`. Его даст ответ сервера (Ticket 05).

### 4. Очистка

`src/main/insights/clean.ts`. Порядок: Masking → свои правила → схема.

1. `maskText` (`src/shared/masking/engine.ts:42`) со всеми категориями (`exactlyCategories(CATEGORIES)`), своими словами человека (`appMaskingStore()`) и новой
   таблицей placeholder-ов на каждый Report. Таблица на диск не пишется.
2. Имена и корни Project-ов (`projectStore().list()`), имена репозиториев из `origin`, веток, домашняя папка, пользователь системы, имя компьютера. Замена на
   `<project>`, `<path>`, `<branch>`, `<user>`, `<machine>`. Длинное имя заменяется раньше короткого; имя короче 3 знаков — только целым словом.
3. Любой оставшийся абсолютный путь вида `/…/…` или `C:\…` — `<path>`; пути worfy внутри `src/` остаются.
4. `reportSchema`. Не прошёл — файла нет, в `app.log` строка `[insights] the report was not written: <поле>`, без значения.

Очистка упала — запись пропускается, сырой текст не пишется никогда. `machineName` и отпечаток сертификата Link (`src/main/link/identity.ts:60`, `:77`) не
читаются.

### 5. `outbox/`

`src/main/insights/outbox.ts`: `<day>-<id>.json`, запись через `writeJsonFile` (`src/main/storage/json-file.ts:152`), права 0600. Не больше 30 файлов и 14 дней,
лишние старые удаляются. Файл больше 64 KB: сначала убирается `context`, затем примеры, затем редкие группы.

### 6. Запуск

`startInsights()` в `src/main/index.ts` по образцу соседей (`app.on('will-quit', startX())`, `:339`). Включается функцией `insightsEnabled()`: сейчас — только при
непустом `WORFY_INSIGHTS_URL`. Сборки `dev` и `.dirty` (`isDirtyBuild`, `src/shared/version-number.ts`) собирают только с адресом `localhost`.

## Чего здесь нет

- Счётчиков Feature и строк кода — Ticket 03. Сети, регистрации, switch-а и banner-а — Ticket 05.
- Чтения transcripts, файлов Project-ов и текста карточек.

## Где в коде

- Новые: `src/shared/insights/{schema,fingerprint}.ts`, `src/main/insights/{collect,clean,outbox,index}.ts`, test-ы рядом с соседями в `test/unit/`.
- `src/main/index.ts` (дальше его правит Ticket 05), `src/main/autopilot/journal.ts`.
- `CONTEXT.md` — термины Report, Error group, fingerprint, Diagnosis, Digest, Promise. ADR-0005 — папка `insights/`.
- Новый ADR «Первые данные, которые уходят с машины», следующий свободный номер (последний сегодня — 0129; другие Epic-и могут занять следующий).

Linked machine: Report собирает каждая Machine о себе; каналов для Link здесь нет. Silent mode: содержимое Project-а не читается, правил больше не нужно.

## Готово, когда

Каждый test красный без своего изменения; в «Итог» — какой mutant это показал.

- [ ] Unit test: одна ошибка на двух установках с разными именами Project-ов, папок и пользователей даёт один fingerprint; разные метки — разные.
- [ ] Unit test: набор fixture (имя Project-а, ветка, путь macOS и Windows, пользователь, компьютер, ключ, email, своё слово): ни одно значение не найдено
  в байтах файла `outbox/`, в том числе в `template`, `functions` и `context`.
- [ ] Unit test: лишнее поле на каждом уровне схемы — отказ; 51 группа, 4 примера и 301 знак — отказ.
- [ ] Unit test: ошибка внутри очистки — запись пропущена, сырого текста на диске нет.
- [ ] Unit test: каждая причина остановки отнесена к одному из двух списков; `user-stop` в Report не попал.
- [ ] Unit test: 9 коротких блоков main thread — нет группы, 10 — есть, один на 2,1 s — есть.
- [ ] Unit test: 31-й файл и файл старше 14 дней удалены; Report больше 64 KB ужат, а не потерян.
- [ ] Unit test: перезапуск в середине дня не теряет и не удваивает счёт.
- [ ] Unit test: без адреса сборщик не создаёт ни файла, ни подписки.
- [ ] 20 случайных меток `console.warn/error` из `src/main` прочитаны глазами: какие несут текст пользователя — список и решение по ним в «Итог».
- [ ] `pnpm lint`, `pnpm typecheck`, `pnpm test` — exit 0.
- [ ] `ci-ok` зелёный на head PR.
