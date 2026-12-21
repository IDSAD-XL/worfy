# 28 — Ручные проверки Ticket-а читают блоки кода по общему правилу; имя файла отметок — как у `bin/ticket`

Type: task
Status: open
Blocked by: 13
Source: [spec.md](../spec.md), раздел «Workflow: Ticket-ы и Wave-ы», находки workflow-3, workflow-4

Кто: агент. Глубина review — `low`. Важность: LOW (обе перечитаны, перекрёстной проверки не было). Во второй Волне:
использует `codeLines`, который экспортирует ticket 13.

## Что происходит

- `src/shared/workflow/manual-checks.ts:8` — `const FENCE = /^\s*(```|~~~)/`, а `:35-37` — `inFence = !inFence`: строка `~~~`
  внутри блока ```` ``` ```` закрывает его, и пункты внутри блока кода читаются как ручные проверки. `codeLines`
  (`src/shared/workflow/evidence.ts:128`) и `harness/lib/code-fence.cjs` закрывают блок только тем же символом, не
  короче, без текста после.
- `src/main/workflow/marks.ts:43` — имя файла отметок `${epic}-${String(num).padStart(2, '0')}.json`, а `harness/bin/
  ticket` (`:1300`, `:1381`) берёт номер так, как он написан в имени файла Ticket-а. Для `1-x.md` (`-1` против `-01`) и
  `007-x.md` (`-007` против `-07`) приложение и CLI смотрят в разные файлы.

## Что делаем

1. `manual-checks.ts` пропускает строки кода через `codeLines` из `evidence.ts` вместо своего `FENCE`.
2. `markFilePath` получает номер так, как он написан в имени файла Ticket-а (строкой), а не число.

## Готово, когда

- [ ] Unit test: пункт `- [ ]` внутри блока ```` ``` ````, в котором есть строка `~~~`, — не ручная проверка.
- [ ] Unit test: для Ticket-а `007-x.md` путь отметок `<epic>-007.json`, для `05-x.md` — `<epic>-05.json`.
- [ ] gate fast зелёный.

## Тесты

- `test/unit/manual-checks.test.ts` — пункт 1 (extend, рядом с `:51`).
- `test/unit/workflow-marks.test.ts` — пункт 2 (new).

## Где в коде

- `src/shared/workflow/manual-checks.ts` — `FENCE`
- `src/main/workflow/marks.ts` — `markFilePath`
- `test/unit/manual-checks.test.ts`, `test/unit/workflow-marks.test.ts` — test-ы
