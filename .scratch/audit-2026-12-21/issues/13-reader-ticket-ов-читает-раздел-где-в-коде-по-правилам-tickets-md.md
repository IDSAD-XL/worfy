# 13 — Reader Ticket-ов читает раздел «Где в коде» по правилам `TICKETS.md`; glob пересекается с файлами

Type: task
Status: claimed 2026-12-22T02:21Z
Branch: audit-2026-12-21-13
Blocked by: —
Source: [spec.md](../spec.md), раздел «Workflow: Ticket-ы и Wave-ы», находки workflow-1, workflow-2, workflow-7

Кто: агент. Глубина review — `medium`. Важность: MED (workflow-1), LOW (workflow-2, workflow-7).

## Что происходит

Приложение читает раздел «Где в коде» Ticket-а, чтобы решить, какие Ticket-ы могут идти в одной Wave (без общих файлов).

- `src/main/workflow/reader.ts:314` (`codeSection`) берёт каждый span в обратных кавычках из пунктов списка как файл.
  Правила `harness/bin/TICKETS.md:162-170` другие: отрезать суффикс строки (`land:12-20`); span с пробелом или без `/` и
  `.` (`ready()`, `PR_FIELDS`) — не файл; пункт, который начинается с `Read only` / `Read-only` (слова — в
  `harness/lib/input-words.json`), и его вложенные пункты не считаются.
- Пример: `.scratch/worfy-perf/issues/07-*.md:46` — `- Read only: …`. Read-only путь и `ready()` дают ложное пересечение
  (Ticket ждёт зря); `src/x.ts:12` не совпадает с `src/x.ts` (пересечение пропущено).
- `reader.ts:286` — `FENCE = /^\s*(```|~~~)/`, простое переключение; `~~~` внутри блока ```` ``` ```` закрывает его.
  Правильное правило уже есть: `codeLines` в `src/shared/workflow/evidence.ts:128` (не экспортирован).
- `src/shared/workflow/waves.ts:180` (`filesOverlap`) сравнивает буквально: `test/quarantine/**` не пересекается с
  `test/quarantine/a.ts`, и Autopilot пускает параллельно Ticket-ы на одних файлах. `TICKETS.md:163` разрешает glob.
- `reader.ts:605` — при `facts === null` (временный сбой чтения) Ticket получает `files: []`: его файлы на это время
  ни с чем не пересекаются.

## Что делаем

1. `codeSection` следует `TICKETS.md:162-170`: суффикс `:N`/`:N-M` отрезан, span с пробелом или без `/` и `.` — не файл,
   read-only пункт (слова из `input-words.json`) и его вложенные пункты не считаются.
2. `codeLines` экспортируется из `evidence.ts`; `codeSection` пропускает строки кода через него вместо `FENCE`.
3. `filesOverlap`: хвост `/**` или `/*` — папка; прочий glob сравнивается через `picomatch` в обе стороны; при сомнении
   — пересечение есть.
4. `reader.ts:605`: при сбое чтения Ticket берёт последние известные факты из cache, если они есть.

## Готово, когда

- [ ] Unit test: раздел из трёх пунктов — read-only пункт с путём `a/b.ts`, пункт с `src/x.ts:12`, пункт с `ready()` —
      даёт `['src/x.ts']`.
- [ ] Unit test: строка `~~~` внутри блока ```` ``` ```` не закрывает его.
- [ ] Unit test: `filesOverlap('test/quarantine/**', 'test/quarantine/a.ts')` и `('src/*.ts', 'src/a.ts')` — true.
- [ ] Contract test: файл Ticket-а временно не читается — Ticket держит прежние файлы.
- [ ] Прежние случаи test-ов — без правки ожиданий; gate fast зелёный.

## Тесты

- `test/unit/waves.test.ts` — пункты 1–3 (extend; describe `codeSection` на `:97`, `filesOverlap` на `:233`).
- `test/contract/workflow-reader.test.ts` — пункт 4 (extend).

## Где в коде

- `src/main/workflow/reader.ts` — `codeSection`, `FENCE`, факты при сбое чтения
- `src/shared/workflow/waves.ts` — `filesOverlap`
- `src/shared/workflow/evidence.ts` — `codeLines`, экспорт
- `test/unit/waves.test.ts`, `test/contract/workflow-reader.test.ts` — test-ы
