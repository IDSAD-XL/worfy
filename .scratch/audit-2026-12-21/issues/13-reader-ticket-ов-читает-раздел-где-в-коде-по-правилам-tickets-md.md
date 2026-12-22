# 13 — Reader Ticket-ов читает раздел «Где в коде» по правилам `TICKETS.md`; glob пересекается с файлами

Type: task
Status: done 2026-12-22T04:39Z
PR: #3248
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
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/unit/waves.test.ts` exit 0 · mac - · c430aabba7ea61d3934e4df7ec0728a8dbc3ed13
  - evidence: review pass · PR #3234 · - - · fa1c0f942c29b69dd6bd1955cfc3b05ecf07b5f3
- [ ] Unit test: строка `~~~` внутри блока ```` ``` ```` не закрывает его.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/unit/waves.test.ts` exit 0 · mac - · c430aabba7ea61d3934e4df7ec0728a8dbc3ed13
  - evidence: review pass · PR #3234 · - - · fa1c0f942c29b69dd6bd1955cfc3b05ecf07b5f3
- [ ] Unit test: `filesOverlap('test/quarantine/**', 'test/quarantine/a.ts')` и `('src/*.ts', 'src/a.ts')` — true.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/unit/waves.test.ts` exit 0 · mac - · c430aabba7ea61d3934e4df7ec0728a8dbc3ed13
  - evidence: review pass · PR #3234 · - - · fa1c0f942c29b69dd6bd1955cfc3b05ecf07b5f3
- [ ] Contract test: файл Ticket-а временно не читается — Ticket держит прежние файлы.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/contract/workflow-reader.test.ts` exit 0 · mac - · c430aabba7ea61d3934e4df7ec0728a8dbc3ed13
  - evidence: review pass · PR #3234 · - - · fa1c0f942c29b69dd6bd1955cfc3b05ecf07b5f3
- [ ] Прежние случаи test-ов — без правки ожиданий; gate fast зелёный.

## Тесты

- `test/unit/waves.test.ts` — пункты 1–3 (extend; describe `codeSection` на `:97`, `filesOverlap` на `:233`).
- `test/contract/workflow-reader.test.ts` — пункт 4 (extend).

## Где в коде

- `src/main/workflow/reader.ts` — `codeSection`, `FENCE`, факты при сбое чтения
- `src/shared/workflow/waves.ts` — `filesOverlap`
- `src/shared/workflow/evidence.ts` — `codeLines`, экспорт
- `test/unit/waves.test.ts`, `test/contract/workflow-reader.test.ts` — test-ы

## Итог

- `codeSection` читает раздел по правилам `TICKETS.md`: суффикс строки отрезан (и список вида `:12,30-31`), span с
  пробелом или без `/` и `.` — не файл, read-only пункт и его вложенные пункты не считаются. Строки кода пропускает
  `codeLines` из `evidence.ts`.
- Слова read-only пункта на русском — копия `trailReadOnly` из `harness/lib/input-words.json`: `reader.ts` не может
  импортировать JSON, его грузит Playwright. Unit test сравнивает копию с файлом Harness-а.
- `filesOverlap` сравнивает glob своим кодом, а не через `picomatch`: пакет не стоит в `package.json` (есть только как
  зависимость `vite`), `waves.ts` работает и в renderer-е, и `picomatch` не отвечает, есть ли общий файл у двух glob-ов
  (`src/a*.ts` и `src/*b.ts`). На 300 000 случайных пар «glob и путь» ни одного совпадения `picomatch` не потеряно; лишние
  есть только там, где ответ намеренно «пересечение есть» (`[ab]`, `@(a|b)`, хвост `/*`).
- При сбое чтения файла Ticket-а или папки `issues` Ticket берёт факты последнего удачного чтения из `TicketCache`. Для
  ссылки на чужой host правило прежнее: её файл не читается и фактов не даёт. Чтение из commit-а главной ветки cache-а не
  имеет: там сбой git — ошибка всего чтения, а не одного Ticket-а.
- Старый и новый reader на всех 1762 Ticket-ах `.scratch`: список изменился у 893. Причины: слово или номер строки без `/`
  и `.` — 845 Ticket-ов, суффикс строки — 163, span с пробелом — 115, read-only пункт — 66. Путь вне read-only пункта не
  потерял ни один.
- Ветка — `audit-2026-12-21-13`: имя `audit-2026-12-21/13` git не создаёт, пока есть ветка `audit-2026-12-21`.
