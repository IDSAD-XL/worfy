# 192 — Учёт лимитов перечитывает весь transcript на каждом опросе и вешает главный процесс

Type: bug
Status: claimed
Blocked by: None — can start immediately
Source: жалоба владельца 2026-12-01: после сегодняшнего обновления Stable приложение «висит» (крутящийся курсор на
каждый клик и ввод), пока открыта Session Orchestrator.

Кто: агент. Глубина review — `high`.

## Что происходит

- Отчёт macOS `cpu_resource`: главный процесс (main process) 100 с подряд на 90% CPU, стеки — в обратных вызовах
  libuv по файлам (`AfterStat`) и дальше в JS.
- Transcript открытой Session Orchestrator — 142 MB и растёт каждые несколько секунд; в её папке 1709 файлов
  Subagent-ов (1.0 GB); в папке проекта под `~/.claude/projects` — 7600 файлов, 4.3 GB.
- Причина — учёт лимитов (Epic worfy-limits-ledger, влит 2026-11-30):
  - renderer, пока окно в фокусе, раз в 120 с спрашивает `ledger.read` по каждому проекту
    (`src/renderer/canvas/badges/limits-share.ts`), плюс `ledger.cache` и чтения подробностей chip-а;
  - каждый `ledger.read` читает transcript-ы проекта (`projectTranscripts` в `src/main/usage/service.ts`) и
    калибровку (`calibrate`): окно месяца или недели и все папки других проектов (`readOtherProjectsUsage` в
    `src/main/usage/other-projects.ts`, каждая папка `subagents/`);
  - кэш разборов (`TranscriptCache.get` в `src/main/work-track/transcripts.ts`) узнаёт файл по времени изменения и
    размеру: файл, который вырос, разбирается заново с байта 0. Каждый опрос разбирает весь живой transcript 142 MB и
    каждый растущий файл Subagent-а; кэш только в памяти, так что первое чтение после запуска разбирает гигабайты;
  - одновременные чтения не делятся работой: у сервиса нет общего обещания на чтение, `calibrate` читает окно и
    другие папки параллельно, один файл может промахнуться мимо кэша дважды;
  - transcript-ы идущего Run-а Autopilot учёт читает целиком на каждом чтении (`readRunTranscripts` без хвостового
    чтения, которое есть у Flight Recorder).

## Что сделать

1. Чтение с места остановки: файл, который только вырос (тот же файл — те же `dev:ino`, байт перед курсором — конец
   строки), разбирается с байта, где остановился прошлый разбор, по границе целой строки (недописанная последняя
   строка остаётся до следующего чтения), и сохранённое состояние разбора дополняется. Файл, который уменьшился или
   заменён, разбирается с 0. Так читают все читатели учёта: `readSession` и `readAgent` в
   `src/main/work-track/transcripts.ts`, `src/main/usage/other-projects.ts`, а transcript-ы идущего Run-а — хвостовым
   чтением Flight Recorder (`TailLines`), как его читает сам Flight Recorder.
2. Сохранённое состояние даёт тот же результат, что разбор с нуля.
3. Одно чтение за раз: сервис делит одно обещание на (проект, scope) — одновременные `ledger.read` / `ledger.cache`
   ждут один проход; кэш разборов не разбирает один файл дважды, пока идёт его чтение. Интервал опроса renderer-а не
   меняется.
4. Главный поток не застывает при холодном чтении: файл читается кусками не больше `TAIL_CHUNK_BYTES`, между кусками —
   `setImmediate`.

## Где в коде

- `src/main/work-track/transcripts.ts` — `TranscriptCache` (новый метод `grow`, общий замок на файл), `readSession`,
  `readAgent`, опция `tail`.
- `src/main/usage/other-projects.ts` — `readResponses` как состояние, которое дополняется, опция `tail`.
- `src/main/usage/service.ts` — общее обещание на (проект, scope), хвостовое чтение transcript-ов идущего Run-а.
- `src/main/claude-home/tail.ts` — только читается (`readNewLines`), не меняется.
- `src/main/flight-recorder/service.ts` — только читается (`TailLines`), не меняется.
- Test-ы: `test/contract/transcript-grow.test.ts` (новый), `test/contract/usage-service.test.ts`.
- `docs/features/limits-ledger.md`, `docs/features/work-track.md` — чтение с места остановки и общий проход.

## Готово, когда

- [ ] Сначала красный test: второе чтение после дописанного 1 KB в большой fixture читает только дописанные байты
      (счётчик байтов через подменённое чтение, не время).
- [ ] Test: равенство с разбором с нуля по многим случайным точкам разреза fixture-transcript-а, в том числе внутри
      строки и внутри многобайтового символа UTF-8 — для `readProjectTranscripts` и `readOtherProjectsUsage`.
- [ ] Test: файл заменён или укорочен — разбор с 0.
- [ ] Test: два одновременных чтения — один проход (кэш разборов и `LedgerService.read`).
- [ ] Test: холодное чтение большого файла идёт кусками, между кусками event loop успевает отработать (счётчик, не
      время).
- [ ] Прежние test-ы учёта не изменены, ни одно ожидание не ослаблено.
- [ ] Все unit- и contract-test-ы `src/main/usage`, `src/main/work-track`, `src/main/flight-recorder`,
      `src/main/ipc/ledger` и chip-ов лимитов зелёные; `pnpm typecheck`, `pnpm lint` — exit 0; gate fast зелёный;
      `ci-ok` зелёный на head PR.
- [ ] (руками) Сделай: на Mac после обновления Stable открой проект с открытой Session Orchestrator (длинный
      transcript, сотни Subagent-ов), подожди 5 минут в фокусе окна, покликай по холсту и попечатай в поле ввода →
      Должно быть: ни клик, ни ввод не дают крутящегося курсора; Activity Monitor не показывает главный процесс worfy
      на 90% CPU дольше нескольких секунд.
  - needs: mac stable

## Итог
