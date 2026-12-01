# 08 — Docs watch без событий node_modules, .git и out в JS

Type: task
Status: claimed 2026-12-01T19:30Z
Branch: worfy-perf/08
Blocked by: 01
Source: [spec.md](../spec.md), «Ticket-ы», строка 8; «Решения владельца», Q1 (часть 6); «Решения по реализации»
(«Модули» → docs watch); «Решения по test-ам», Seam 3; истории 1, 5; «Волны», Wave 2

Кто: агент.

Глубина ревью: high (main process).

## Что происходит

- Docs watch ставит recursive `fs.watch` на корень каждого открытого Project-а (`src/main/docs/watch.ts:617`).
- Каждое событие в `node_modules`, `.git` и `out` доходит до JS и только там отбрасывается. Во время `pnpm install` или
  работы агента это тысячи событий в секунду на main thread.

## Что строить

1. **События `node_modules`, `.git` и `out` не доходят до JS вовсе.** Механизм выбирает Ticket: например, recursive
   watch на каждую папку первого уровня, кроме этих трёх, плюс неглубокий watch самого корня, который замечает новую
   папку первого уровня. Решение и причина — в «Итог».
2. **То же поведение для документов:** ADR, `HANDOFF.md`, `CONTEXT.md`, feature pages и другие файлы, за которыми
   следит docs watch, видны так же, как раньше. Новая папка первого уровня тоже попадает под watch.
3. **Windows и Linux** — тот же результат; если на платформе нужен другой механизм, test это показывает.
4. **Budget на heavy-user fixture** (Q2): сценарий «docs watch» budget test-а Ticket-а 01 (10 000 файлов, записанных в
   `node_modules` fixture-Project-а) — p99 блока main thread ≤ 50 ms и ни одного блока > 200 ms (в CI — порог из
   «Итог» Ticket-а 01). Его файл в `test/perf/known/` удалён.

## Где в коде

- `src/main/docs/watch.ts` — docs watch.
- `test/contract/docs-watch-root.test.ts`, `test/unit/docs-watch-root-gone.test.ts` — test-ы watch.
- `test/contract/docs-watch-ignored.test.ts` — test событий игнорируемых папок (новый).
- `test/perf/known/` — удалить файл сценария docs watch.
- `docs/features/projects.md` — раздел о docs watch.
- Read only: `test/contract/perf/heavy-user.ts`.

## Test-ы

- Contract test: 10 000 файлов, записанных в `node_modules`, `.git` и `out`, дают 0 вызовов обработчика событий JS.
- Contract test: изменение ADR и нового файла в новой папке первого уровня видно, как раньше.
- Budget test Ticket-а 01: сценарий «docs watch».

## Готово, когда

- [ ] Contract test: 10 000 файлов, записанных в `node_modules`, `.git` и `out` fixture-Project-а, дают 0 вызовов
      обработчика событий в JS.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/contract/docs-watch-ignored.test.ts` exit 0 · mac - · 4d84f021d3ac473d7203afdf91ac4c6eeb9f5b9a
- [ ] Contract test: изменение ADR, `HANDOFF.md` и файла в новой папке первого уровня видно в docs так же, как раньше.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/contract/docs-watch-ignored.test.ts test/unit/docs-watch-root-gone.test.ts` exit 0 · mac - · 4d84f021d3ac473d7203afdf91ac4c6eeb9f5b9a
- [ ] Сценарий «docs watch» budget test-а на heavy-user fixture: p99 ≤ 50 ms, ни одного блока > 200 ms; его файл в
      `test/perf/known/` удалён; числа до и после — в «Итог».
  - evidence: test-run pass · `pnpm test:perf -t docs-watch` exit 0 · mac - · 4d84f021d3ac473d7203afdf91ac4c6eeb9f5b9a
- [ ] (вручную) Сделай: в Stable worfy открой Project и запусти в его папке `pnpm install` с чистым `node_modules` →
      Должно быть: worfy не замирает, пока идёт установка; ADR, открытый в docs, обновляется после правки, как раньше.
  - needs: mac stable
- [ ] `pnpm lint`, `pnpm typecheck`, `pnpm test` — exit 0; `ci-ok` зелёный на head PR.
  - evidence: gate pass · `gate fast` exit 0 · mac - · 4d84f021d3ac473d7203afdf91ac4c6eeb9f5b9a

## Итог

- **Механизм** (`watchRootFolders`, `src/main/docs/watch.ts`): не рекурсивный `fs.watch` самого корня плюс
  рекурсивный `fs.watch` только тех папок первого уровня, где лежат документы: `docs` (ADR, `docs/product` в Full mode)
  и первая папка Product Session folder (`product` в Silent mode). `node_modules`, `.git`, `out` не watch-атся никогда,
  даже если их назвать (`SKIPPED_FOLDERS`). Новая такая папка первого уровня получает watch по событию `rename` корня и
  ещё раз сообщается через 100, 400 и 1000 ms (поток её watch-а стартует с задержкой). Имена сравниваются без учёта
  регистра; путь события собирается через `path.sep` системы.
- **Почему не «рекурсивный watch на каждую папку первого уровня, кроме трёх»** (пример из «Что строить»): на macOS libuv
  держит один поток FSEvents на все watch-и процесса, и закрытие каждого watch-а перестраивает поток и ждёт этого на
  main thread. Замер на этом Mac (Node 24.19): закрыть 21 watch — 50–100 ms одним блоком, 61 watch — 190–320 ms; один
  рекурсивный watch корня закрывается за 0,2–1,3 ms. Документы лежат в одной-двух папках; watch остальных папок
  (`src`, `test`…) ничего не даёт docs watch-у, а запись агента в `src` теперь тоже не доходит до JS.
- **Windows.** Ожидается (по фильтрам `ReadDirectoryChangesW`, которые ставит libuv; не измерено), что не рекурсивный watch
  корня сообщает `change` папки первого уровня, когда прямо в ней создают или удаляют запись (меняется время записи папки). Такое событие отбрасывается сразу: по имени для `SKIPPED_FOLDERS`,
  по последнему просмотру корня для остальных папок. Записи глубже событий не должны давать. Contract test допускает на Windows
  только такие события (имя самой папки, у watch-а корня); на Windows локально не проверено — первый прогон там даст job
  Windows в CI. Папка первого уровня, удалённая на Windows, шлёт `\\?\`-путь без конца (как корень в worfy-windows 27):
  её watch закрывается на первом таком событии. Chokidar в docs watch нет — запасного механизма, который тоже надо было
  бы научить пропускать эти папки, не существует.
- **Числа.** Contract test `test/contract/docs-watch-ignored.test.ts`, 10 000 файлов в `node_modules`, `.git`, `out` и
  100 в `src`: до — 19 469 вызовов обработчика событий в JS (прогон test-а против прежнего механизма), после — 0 (macOS).
  Сценарий «docs watch» budget test-а (`pnpm test:perf -t docs-watch`, этот Mac): до 2,8 / 3 ms (p99 / максимум,
  machine speed 10,9 ms), после 2,6 / 2,8 ms (machine speed 11,6 ms); в Итоге Ticket-а 01 — 1,7 / 1,7 и 2,9 / 2,9.
  Сценарий был под budget-ом и до Ticket-а, файла `docs-watch` в `test/perf/known/` не было — удалять нечего. Выигрыш —
  в числе событий, а не в длине блока: сценарий пишет около 30 файлов за 20 ms.
- **Проверки** (head `worfy-perf/08`): test-ы модуля (17 файлов: unit и contract docs watch, docs hub, product watch,
  watch-gone и соседние) — exit 0, 316 passed, 3 skipped; `pnpm test:perf -t docs-watch` — exit 0; `pnpm typecheck` —
  exit 0; `pnpm lint` (с `evidence-check --changed`) — exit 0; gate fast на 4d84f021d — exit 0, `[gate] green (fast)`
  (lint, typecheck, test). Story-check — exit 0. Полный `pnpm test:perf` на нагруженном Mac (load average
  ~50) — exit 1: красные `flight-recorder` и `all-at-once` (Ticket-ы 10 и 04/05/09, не этот), `docs-watch` 32,4 / 34,1 ms
  при machine speed 27,9 ms — в budget-е.
