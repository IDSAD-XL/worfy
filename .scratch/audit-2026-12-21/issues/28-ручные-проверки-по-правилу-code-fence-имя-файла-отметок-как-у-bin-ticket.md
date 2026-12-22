# 28 — Ручные проверки Ticket-а читают блоки кода по общему правилу; имя файла отметок — как у `bin/ticket`

Type: task
Status: done 2026-12-22T05:45Z
PR: #3248
Branch: audit-2026-12-21-28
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
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/unit/manual-checks.test.ts --repeats 9` exit 0 · mac - · c251fa8202bee54e2f05dafcd1791113b367c544
- [ ] Unit test: для Ticket-а `007-x.md` путь отметок `<epic>-007.json`, для `05-x.md` — `<epic>-05.json`.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/unit/workflow-marks.test.ts --repeats 9` exit 0 · mac - · c251fa8202bee54e2f05dafcd1791113b367c544
- [ ] gate fast зелёный.

## Тесты

- `test/unit/manual-checks.test.ts` — пункт 1 (extend, рядом с `:51`).
- `test/unit/workflow-marks.test.ts` — пункт 2 (new).

## Где в коде

- `src/shared/workflow/manual-checks.ts` — `FENCE`
- `src/main/workflow/marks.ts` — `markFilePath`
- `test/unit/manual-checks.test.ts`, `test/unit/workflow-marks.test.ts` — test-ы

## Итог

- `manualChecks` пропускает строки кода через `codeLines` из `evidence.ts`; свой `FENCE` удалён. Блок закрывает только его же символ,
  не короче открывающего.
- `markFilePath` принимает номер строкой, как он написан в имени файла Ticket-а.
- Модель workflow хранит номер числом, поэтому `SilentMarks.read` берёт написание из имён файлов в папке отметок: `05` всегда, плюс
  файлы `<epic>-<цифры>.json` с тем же числом. Два файла остаются после переименования `5-x.md` в `05-x.md`: их отметки
  соединяются по времени.
- gate fast локально не запускался (решение Orchestrator-а): полный набор — `ci-ok`.
