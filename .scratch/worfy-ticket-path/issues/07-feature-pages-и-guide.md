# 07 — Feature pages EN и RU (Workflow, Flight Recorder, Epic frames) и статья Guide

Type: task
Status: done 2026-12-05T09:14Z
PR: #2664
Branch: worfy-ticket-path/07
Blocked by: 02, 04, 05, 06
Source: [spec.md](../spec.md), «Ticket-ы», 7; «Слова» (Stage, возврат, путь Ticket-а); «Решение»; «Решено советником»;
«Волны», Wave 5

Кто: агент. Глубина ревью — `medium`.

## Что происходит

- `docs/features/workflow.md` описывает флаг `↺` без счёта; путь Ticket-а и popover «путь» нигде не описаны.
- `docs/features/flight-recorder.md` описывает Retries и вкладку Rounds без ряда Stages с дугами.
- `docs/features/epic-frames.md` не знает сводки Epic-а.

## Что строить

1. `docs/features/workflow.md` и ru: `↺N`, `Rework ×N`, popover «путь» — Stages, дуги, список попыток, причины,
   «новый commit · причина неизвестна», время «≈»; как читается путь и как часто (Ticket-ы в работе раз в 5 минут,
   остальные по запросу, ничего на диске).
2. `docs/features/flight-recorder.md` и ru: ряд Stages с дугами в Detail panel и во вкладке Rounds.
3. `docs/features/epic-frames.md` и ru: сводка Epic-а в шапке Epic frame.
4. Статья Guide: путь Ticket-а в теме Workflow, EN и RU.
5. Страницы описывают то, что влито Ticket-ами 01–06, с путями кода в How it works.

## Где в коде

- `docs/features/workflow.md`, `docs/features/ru/workflow.md`
- `docs/features/flight-recorder.md`, `docs/features/ru/flight-recorder.md`
- `docs/features/epic-frames.md`, `docs/features/ru/epic-frames.md`
- `src/renderer/guide/topics/workflow/en.json`, `src/renderer/guide/topics/workflow/ru.json` — тема Guide Workflow

## Готово, когда

- [ ] Страницы EN и RU говорят одно и то же: `↺N`, `Rework ×N`, popover «путь», ряд в Run history, сводка Epic-а,
      частота чтения и квота GitHub.
  - evidence: test-run pass · `node scripts/feature-docs-lag.mjs` exit 0, workflow, flight-recorder and epic-frames not behind; `node scripts/check-feature-docs.mjs` exit 0 · mac - · 8d71c5c3112ea3c97563928a16a8be4bbbb2d291
  - evidence: review pass · PR #2664 · - - · f3d693548febe2ecb22a4b0b86334873cdf7e4a4
- [ ] Тема Guide Workflow на EN и RU называет путь Ticket-а и `↺N`.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/unit/guide-content.test.tsx` exit 0 · mac - · 8d71c5c3112ea3c97563928a16a8be4bbbb2d291
  - evidence: review pass · PR #2664 · - - · f3d693548febe2ecb22a4b0b86334873cdf7e4a4
- [ ] `pnpm lint`, `pnpm typecheck`, `pnpm test` — exit 0; `ci-ok` зелёный на head PR.
  - evidence: ci-check pass · https://github.com/IDSAD-XL/worfy/actions/runs/47489772444/job/145584774008 · ci - · f3d693548febe2ecb22a4b0b86334873cdf7e4a4

## Итог

Ticket-ы 02, 04 и 05 уже описали `↺N`, `Rework ×N`, popover «путь» и ряд Stages в Run history на английских страницах
(по ADR-0088 правится только английская). Этот Ticket добавил то, чего не хватало, и перевод:

- **`docs/features/workflow.md`**, раздел Pipeline: в How it works — два пункта. «The path of a Ticket is computed, not
  stored»: источники reader-а (PR и запуски CI ветки — не больше 2 `gh`, файл отметок и reflog для Ticket-а без PR,
  история строки `Status:` — 2 `git log`), те же Stage spans, что у Flight Recorder, что считается возвратом и откуда
  «new commit · reason unknown» и `≈`. «Reading and the GitHub quota»: опрос только Ticket-ов в работе (`claimed`,
  `blocked`) раз в 5 минут, не больше 30 вызовов `gh` за интервал на все Project-ы и 360 за час, Ticket в Queued и Done
  и сводка Epic-а — по запросу (до 2 вызовов на Ticket), на диск ничего, ADR-0092 в силе. После абзаца «The path of a
  Ticket» — ссылки на сводку Epic-а и на ряд в Run history. В Implementation — пять строк (модель, reader, каналы,
  счёт в окне, popover), в Main tests — три. Числа сверены с `src/main/flight-recorder/ticket-path-reader.ts`
  (`POLL_INTERVAL_MS`, `POLL_GH_CALLS`, `GH_CALLS_PER_TICKET`, `inWork`).
- **`docs/features/epic-frames.md`**: абзацы «Returns of an Epic» — действие Returns справа от «N sessions» и «Code
  story», пары «откуда → куда» самые частые первыми, причины и Ticket-ы пары, отдельная строка `New commit · reason
  unknown ×N`, чтение только при открытии (`Reading the paths of N Tickets…`), один поиск GitHub на Epic, не больше
  29 вызовов `gh` на Epic из 28 Ticket-ов, когда у каждого есть PR, Linked machine; три строки Implementation и test-ы. Тексты сверены с
  `src/renderer/canvas/actions/EpicReturns.tsx`.
- **`docs/features/flight-recorder.md`**: `Retries` — повторы работы, а не возвраты Stage (возвраты — дуги ряда в панели
  подробностей); в «Stages are computed» — та же `stagesOf` строит путь любого Ticket-а вне run-а, а ряд в Run history
  берётся из уже посчитанных span-ов run-а.
- **Переводы `docs/features/ru/`** всех трёх страниц говорят то же, что английские, во всех частях Ticket-а.
- **Тема Guide Workflow, EN и RU**: второй абзац summary (путь Ticket-а, причины возвратов, `↺N`, `Rework ×N`, popover,
  Returns Epic-а), абзац Under the hood (путь вычисляется теми же Stage spans, держится в памяти, модель не
  вызывается) и строка limits (опрос раз в 5 минут, 30 вызовов `gh` за 5 минут и 360 за час, Done и Returns — при
  открытии).

Test-ы: нового test-а нет — Ticket меняет только документы и тексты Guide. Красным до правки был отчёт
`node scripts/feature-docs-lag.mjs`: `ru/workflow.md` и `ru/flight-recorder.md` отставали на 7 commit-ов каждый; после
commit-а их в отчёте нет. Прогнаны 15 файлов test-ов Guide и feature pages (290 test-ов), `pnpm lint` (в нём
`check-feature-docs`), `pnpm typecheck` — exit 0. Четыре mutant-а, каждый красный: в `ru.json` нет нового абзаца summary
(`test/unit/guide-content.test.tsx`, «workflow: every string has its English and its Russian version»); путь
`useTicketReturn.ts` в `workflow.md` и `epic-return.ts` в `epic-frames.md` (`check-feature-docs.mjs` exit 1); испорченная
шапка `ru/workflow.md` (`feature-docs-lag.mjs` exit 1).

Выбор, где Ticket молчит:

- **Переводы догнаны целиком.** `ru/workflow.md` и `ru/flight-recorder.md` отставали и в частях, не связанных с путём
  Ticket-а: строка агента на карточке, чтение по mtime и одним `epic-status`, Esc из Code story и Run history, блоки
  Where the Limits went и Guard, живая шкала в worker-е, чтение transcript-ов Binding-а. Они переведены тоже, поэтому шапки
  `same-pr` остаются верными. Иначе по правилу README шапка получила бы старый SHA, а перевод нёс бы новые абзацы при
  отставании в старых.
- **`topic.json` темы Workflow** вне «Где в коде»: его `sources` и `files` не менялись. `guide-lag` продолжит считать тему
  отстающей от `workflow.md`, а новых строк в таблице файлов Under the hood нет — test требует, чтобы она совпадала со
  списком `files` в `topic.json`.
- Отложенный старт reader-а и запись пути без возвратов (main fix PR #2662) страницы не описывают: они описывают
  поведение, а не порядок запуска.

Не проверено: `pnpm test` целиком и `ci-ok` (пункт 3) — по брифу полный набор гонит CI; gate fast не запускался (Mac
занят eval-ом). Как тексты Guide выглядят в приложении, не смотрелось: приложение не запускалось.

Review round 1 (REJECTED, один med и один low): в `ru/workflow.md` Linked machine со старым worfy теперь «спрашивают», а
не «спрашивает» сама (`src/renderer/push.ts:8-10`); «about 29 `gh` calls» на `epic-frames.md` и в переводе стало «не
больше 29, когда у каждого Ticket-а есть PR».
