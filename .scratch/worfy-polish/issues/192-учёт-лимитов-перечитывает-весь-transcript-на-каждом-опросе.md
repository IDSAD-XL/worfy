# 192 — Учёт лимитов перечитывает весь transcript на каждом опросе и вешает главный процесс

Type: bug
Status: done 2026-12-01T10:20Z
PR: #2477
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
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/contract/transcript-grow.test.ts` exit 0 (red before the change: 4 failed) · mac - · ab22978b6
  - evidence: review pass · PR #2477 · - - · 603f8e186f20834a7cdc42d9c0dc066c9aa0fd9a
- [ ] Test: равенство с разбором с нуля по многим случайным точкам разреза fixture-transcript-а, в том числе внутри
      строки и внутри многобайтового символа UTF-8 — для `readProjectTranscripts` и `readOtherProjectsUsage`.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/contract/transcript-grow.test.ts` exit 0 · mac - · ab22978b6
  - evidence: review pass · PR #2477 · - - · 603f8e186f20834a7cdc42d9c0dc066c9aa0fd9a
- [ ] Test: файл заменён или укорочен — разбор с 0.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/contract/transcript-grow.test.ts` exit 0 · mac - · ab22978b6
  - evidence: review pass · PR #2477 · - - · 603f8e186f20834a7cdc42d9c0dc066c9aa0fd9a
- [ ] Test: два одновременных чтения — один проход (кэш разборов и `LedgerService.read`).
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/contract/transcript-grow.test.ts test/contract/usage-service.test.ts` exit 0 · mac - · ab22978b6
  - evidence: review pass · PR #2477 · - - · 603f8e186f20834a7cdc42d9c0dc066c9aa0fd9a
- [ ] Test: холодное чтение большого файла идёт кусками, между кусками event loop успевает отработать (счётчик, не
      время).
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/contract/transcript-grow.test.ts` exit 0 · mac - · ab22978b6
  - evidence: review pass · PR #2477 · - - · 603f8e186f20834a7cdc42d9c0dc066c9aa0fd9a
- [ ] Прежние test-ы учёта не изменены, ни одно ожидание не ослаблено.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs` over the 27 test files of usage, work-track, flight-recorder, ledger and the limits chips exit 0 (496 passed) · mac - · ab22978b6
  - evidence: review pass · PR #2477 · - - · 603f8e186f20834a7cdc42d9c0dc066c9aa0fd9a
- [ ] Все unit- и contract-test-ы `src/main/usage`, `src/main/work-track`, `src/main/flight-recorder`,
      `src/main/ipc/ledger` и chip-ов лимитов зелёные; `pnpm typecheck`, `pnpm lint` — exit 0; gate fast зелёный;
      `ci-ok` зелёный на head PR.
  - evidence: ci-check pass · https://github.com/IDSAD-XL/worfy/actions/runs/46621043305/job/142558392210 · ci - · 603f8e186f20834a7cdc42d9c0dc066c9aa0fd9a
- [x] (вручную) Сделай: на Mac после обновления Stable открой проект с открытой Session Orchestrator (длинный
      transcript, сотни Subagent-ов), подожди 5 минут в фокусе окна, покликай по холсту и попечатай в поле ввода →
      Должно быть: ни клик, ни ввод не дают крутящегося курсора; Activity Monitor не показывает главный процесс worfy
      на 90% CPU дольше нескольких секунд.
  - needs: mac stable
  - evidence: review pass · PR #2477 · - - · 603f8e186f20834a7cdc42d9c0dc066c9aa0fd9a
  - evidence: owner-check pass · 2026-12-01: Обновил, вроде бы не подвисает · mac stable · 3526fb7cc0dd57672089e90d700eef0a29dee391

## Итог

- Чтение с места остановки — `TranscriptCache.grow` (`src/main/work-track/transcripts.ts:386`, `:401`): файл, который
  только вырос, читается `readNewLines` (`src/main/claude-home/tail.ts`) с курсора, сохранённый разбор берёт новые целые
  строки; заменённый (`dev:ino`), укороченный или переписанный файл разбирается с 0. Куски по `TAIL_CHUNK_BYTES` = 256 KB
  (`:286`), между ними `setImmediate`. Один разбор файла за раз: второй ждёт первый и находит его результат. Чтение с
  ошибкой ничего не оставляет — следующее начнёт с 0. Продолжение с курсора — только если файл стал больше и hash его
  первых 4 KB прежний: файл, переписанный на месте (тот же размер с новым временем или другое начало), разбирается с 0.
- Красный `ci-ok` на Windows (run 46615923560): там `readNewLines` открывает папку с именем `*.jsonl` и читает её как
  пустой файл (размер 0), поэтому проход по другим папкам не засчитывал её как нечитаемую
  (`usage-service.test.ts:188`, `:694`, ожидался `unreadable: 1`). Теперь `grow` получает штамп `statOf` с `isFile` и
  отказывает папке с `EISDIR` до чтения. Test с хвостом, который читает папку как на Windows, — на любой ОС.
- Разборы, которые дополняются: `sessionGrowing` и `agentGrowing` (`:478`, `:504`) вместо `readSession` и `readAgent`;
  `responsesGrowing` в `src/main/usage/other-projects.ts:91` вместо `readResponses`. Опция `lines` (ею test-ы считают
  открытые файлы) осталась: такой источник читает файл целиком при каждом изменении (`wholeFile`).
- Сервис: `LedgerService.read` и `.cache` делят одно обещание на (проект, scope) и (проект, Session)
  (`src/main/usage/service.ts:255`, `:265`); живой Claude Run, у всех Wave-ов которого есть Session, читается хвостом
  `TailLines`, как его читает Flight Recorder (`:518`, `:550`). Интервал опроса renderer-а не менялся.
- Отличие от прежнего чтения: последняя строка файла без `\n` ждёт своего `\n` и до него не разбирается. Прежний разбор
  брал её, если она уже была целым JSON. Claude Code пишет каждую строку с `\n`, так что строка без него — недописанная.
- Сначала красный: `test/contract/transcript-grow.test.ts` до изменения — 4 из 5 упали (равенство проходило и на старом
  чтении с нуля); два новых test-а `test/contract/usage-service.test.ts` («the cost of a read») — красные на прежнем
  `service.ts`. Мутанты (в дереве, восстановлены из копии): без замка на файл, без сохранённого курсора, без сброса при
  замене, `NamesOnly` заново на каждое чтение, без слияния ответов по id — все дают красный test.
- Проверки: 27 файлов test-ов модулей — exit 0 (496 passed); `pnpm typecheck` — exit 0; `pnpm lint` — exit 0; gate
  fast — exit 0, `[gate] green (fast)`.
- Не проверено: замер на настоящей Session на 142 MB (только fixture-ы, по правилу владельца) и `ci-ok` на head PR.
