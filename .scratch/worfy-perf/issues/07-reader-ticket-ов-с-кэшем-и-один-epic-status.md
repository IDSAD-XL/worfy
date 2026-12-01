# 07 — Reader Ticket-ов с кэшем по mtime и один epic-status на все ref-ы

Type: task
Status: claimed 2026-12-01T19:30Z
Branch: worfy-perf/07
Blocked by: 01
Source: [spec.md](../spec.md), «Ticket-ы», строка 7; «Решения владельца», Q1 (часть 5); «Решения по реализации»
(«Модули» → reader Ticket-ов); «Решения по test-ам», Seam 3 и «Данные не меняются»; истории 1, 2, 17; «Волны», Wave 2

Кто: агент.

Глубина ревью: high (main process; правка `harness/bin/epic-status`, если она нужна, ждёт проверки на Windows).

## Что происходит

- Reader workflow на каждое изменение (debounce 300 ms, не дольше 1 s) заново читает и разбирает каждый Ticket, без
  кэша (`src/main/workflow/reader.ts:465`), и запускает `epic-status` и git (`reader.ts:512`).
- Stages каждые 60 s на Project (`src/main/workflow/stages.ts:407`) запускают по одному `epic-status --ref` на каждый
  ref worktree. У `epic-status` один `--ref` на запуск.
- На heavy-user fixture это ~500 файлов Ticket-ов на каждое изменение одного из них и десятки процессов `epic-status` в
  минуту на Project.

## Что строить

1. **Кэш разбора Ticket-а** по пути, mtime и размеру. Изменение одного Ticket-а разбирает один файл; остальные берутся
   из кэша. Удалённый файл уходит из кэша.
2. **Один `epic-status` на все ref-ы** одного обновления stages. Если `epic-status` не умеет читать несколько ref-ов
   за запуск, Ticket добавляет это (несколько `--ref`, ответ по ref-у в `--json`); прежний вызов с одним `--ref`
   отвечает байт в байт как раньше.
3. **Тот же snapshot.** На одной fixture новый путь даёт тот же snapshot workflow (Epic-и, Ticket-ы, статусы, stages),
   что старый.
4. **Budget на heavy-user fixture** (Q2): сценарий «reader Ticket-ов и stages» budget test-а Ticket-а 01 — p99 блока
   main thread ≤ 50 ms и ни одного блока > 200 ms (в CI — порог из «Итог» Ticket-а 01). Его файл в `test/perf/known/`
   удалён.

## Где в коде

- `src/main/workflow/reader.ts` — reader Ticket-ов.
- `src/main/workflow/stages.ts` — stages по ref-ам worktree.
- `harness/bin/epic-status` — несколько `--ref` за запуск, если нужно.
- `harness/bin/tests/` — test-ы `epic-status` для нескольких `--ref`.
- `test/contract/workflow-reader.test.ts`, `test/contract/workflow-stages.test.ts` — test-ы reader-а и stages.
- `test/perf/known/` — удалить файл сценария reader-а и stages.
- `docs/features/workflow.md` — если страница описывает, как читаются Ticket-ы и stages.
- Read only: `test/contract/perf/heavy-user.ts`, `harness/bin/TICKETS.md`.

## Test-ы

- Contract test: изменение одного Ticket-а из 500 разбирает один файл; snapshot тот же, что у полного разбора.
- Contract test: одно обновление stages с 5 ref-ами запускает один процесс `epic-status`.
- Test `epic-status`: несколько `--ref`; один `--ref` — тот же вывод, что раньше.
- Budget test Ticket-а 01: сценарий «reader Ticket-ов и stages».

## Готово, когда

- [ ] Contract test: после изменения одного Ticket-а из ~500 reader разбирает один файл, а snapshot равен snapshot-у
      полного разбора.
- [ ] Contract test: удалённый Ticket уходит из snapshot-а; файл с тем же mtime, но другим размером разбирается
      заново.
- [ ] Contract test: одно обновление stages с 5 ref-ами worktree запускает один процесс `epic-status`.
- [ ] Если правился `harness/bin/epic-status`: test на несколько `--ref`, и вызов с одним `--ref` отвечает как раньше.
- [ ] Сценарий «reader Ticket-ов и stages» budget test-а на heavy-user fixture: p99 ≤ 50 ms, ни одного блока > 200 ms;
      его файл в `test/perf/known/` удалён; числа до и после — в «Итог».
- [ ] `pnpm lint`, `pnpm typecheck`, `pnpm test` — exit 0; `ci-ok` зелёный на head PR.
