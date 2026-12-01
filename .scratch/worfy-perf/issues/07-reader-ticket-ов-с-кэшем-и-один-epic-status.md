# 07 — Reader Ticket-ов с кэшем по mtime и один epic-status на все ref-ы

Type: task
Status: done 2026-12-01T22:58Z
PR: #2500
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
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/contract/workflow-reader.test.ts -t "worfy-perf 07"` exit 0 · mac - · 69c7e1b74
  - evidence: review pass · PR #2500 · - - · 978e87a69d058e8760dcb7a8cabb95efcece775d
- [ ] Contract test: удалённый Ticket уходит из snapshot-а; файл с тем же mtime, но другим размером разбирается
      заново.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/contract/workflow-reader.test.ts -t "worfy-perf 07"` exit 0 · mac - · 69c7e1b74
  - evidence: review pass · PR #2500 · - - · 978e87a69d058e8760dcb7a8cabb95efcece775d
- [ ] Contract test: одно обновление stages с 5 ref-ами worktree запускает один процесс `epic-status`.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/contract/workflow-stages.test.ts -t "worfy-perf 07"` exit 0 · mac - · 69c7e1b74
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/contract/workflow-reader.test.ts test/contract/workflow-stages.test.ts` exit 0 · mac - · 0e8fe4ec1
  - evidence: review pass · PR #2500 · - - · 978e87a69d058e8760dcb7a8cabb95efcece775d
- [ ] Если правился `harness/bin/epic-status`: test на несколько `--ref`, и вызов с одним `--ref` отвечает как раньше.
  - evidence: test-run pass · `bash harness/bin/tests/epic-status.test.sh` exit 0 · mac - · 69c7e1b74
  - evidence: review pass · PR #2500 · - - · 978e87a69d058e8760dcb7a8cabb95efcece775d
- [ ] Сценарий «reader Ticket-ов и stages» budget test-а на heavy-user fixture: p99 ≤ 50 ms, ни одного блока > 200 ms;
      его файл в `test/perf/known/` удалён; числа до и после — в «Итог».
  - evidence: test-run pass · `pnpm test:perf` exit 0 · mac - · 69c7e1b74
  - evidence: review pass · PR #2500 · - - · 978e87a69d058e8760dcb7a8cabb95efcece775d
- [ ] `pnpm lint`, `pnpm typecheck`, `pnpm test` — exit 0; `ci-ok` зелёный на head PR.
  - evidence: ci-check pass · https://github.com/IDSAD-XL/worfy/actions/runs/46755573760/job/143062493600 · ci - · 978e87a69d058e8760dcb7a8cabb95efcece775d

## Итог

- **Посылка тикета про stages неверна.** `src/main/workflow/stages.ts` сам `epic-status` не запускает: он берёт модель у
  workflow hub (`sources.workflow.model`). По одному `epic-status --json --ref <branch>` на ветку запускал
  `readBranches` в `src/main/workflow/reader.ts` (его зовут `watch.ts` и `readWorkflow`), по четыре сразу, только для
  веток, у которых сдвинулся head. Поэтому «один `epic-status` на все ref-ы» сделан в `readBranches`, а `stages.ts` не
  менялся. Contract test всё равно идёт через `StageHub`: одно обновление stages с 5 worktree — один процесс.
- **`harness/bin/epic-status`.** `--json` принимает `--ref` несколько раз и отвечает одной строкой `{"refs":[…]}`: на
  каждый ref, в порядке аргументов, тот же объект, что печатает один `--ref`, или `{"ref","error"}` для ref-а, которого
  нет (запуск всё равно exit 0). Общие отказы (Silent mode, root вне git, root = корень репозитория) — как с одним
  `--ref`. Один `--ref` печатает то же, что раньше: прежние case-ы `harness/bin/tests/epic-status.test.sh` не менялись.
- **Reader.** `EpicStatusRunner` получил необязательный `refs(cwd, refs)`. `readBranches` при двух и больше устаревших
  ветках спрашивает их одним запуском. Скрипт до этого тикета берёт последний `--ref` и печатает один объект без
  `refs` — тогда ветки читаются по одной, как раньше. Запуск с несколькими ref-ами, упавший целиком (скрипт упал на
  одной ветке, `git cat-file`, timeout), тоже переходит на чтение по одной: каждая ветка получает свою ошибку и своё
  время повтора (ревью PR #2500, раунд 1; test «only the branch that crashes the script fails» сначала был красным).
- **Кэш разбора Ticket-а** — `TicketCache` в `reader.ts`, ключ — путь, mtime и размер; хранит files трейла, manual
  checks, Evidence и version. Каждое чтение Tickets root оставляет в кэше только файлы, которые видело: удалённый
  Ticket уходит вместе с этим чтением. Смена заголовков Profile-а сбрасывает root. Ticket-ы, прочитанные из git-объектов
  main (ADR-0107), не кэшируются: правка в рабочем дереве их вообще не перечитывает.
- **Budget, сценарий `tickets-and-stages`** (`pnpm test:perf`, Mac, 50 ms проверялись): до — p99 4,2 ms, max 18,9 ms;
  после — p99 7 ms, max 7,9 ms (прогон всего файла; отдельный прогон сценария — 9,1 / 13,8 ms). Оба в бюджете, разница
  p99 — в пределах шума машины. Файла этого сценария в `test/perf/known/` не было и до тикета (на main там 04, 05, 09,
  10): удалять нечего.
- **Проверки:** `bash harness/bin/tests/epic-status.test.sh` — exit 0 (80 passed); contract и unit test-ы модулей
  reader, stages, watch (47 файлов) — exit 0; `pnpm test:perf` — exit 0; `pnpm typecheck` — exit 0; `pnpm lint` —
  exit 0; gate fast — exit 0 (`[gate] green (fast)`). Шесть мутантов новых правил — все красные.
