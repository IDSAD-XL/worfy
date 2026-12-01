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
- [ ] Contract test: изменение ADR, `HANDOFF.md` и файла в новой папке первого уровня видно в docs так же, как раньше.
- [ ] Сценарий «docs watch» budget test-а на heavy-user fixture: p99 ≤ 50 ms, ни одного блока > 200 ms; его файл в
      `test/perf/known/` удалён; числа до и после — в «Итог».
- [ ] (вручную) Сделай: в Stable worfy открой Project и запусти в его папке `pnpm install` с чистым `node_modules` →
      Должно быть: worfy не замирает, пока идёт установка; ADR, открытый в docs, обновляется после правки, как раньше.
  - needs: mac stable
- [ ] `pnpm lint`, `pnpm typecheck`, `pnpm test` — exit 0; `ci-ok` зелёный на head PR.
