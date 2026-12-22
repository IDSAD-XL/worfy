# 264 — `chokidar-close.test.ts` краснеет под нагрузкой: turn раньше первого closer-а

Type: task
Status: open
Blocked by: —
Source: gate fast на Mac 2026-12-21, несколько worktree подряд; test пришёл с worfy-polish 250.

Кто: Orchestrator. Глубина review — `low`.

## Что происходит

- `test/unit/chokidar-close.test.ts`, test «closes every handle, with turns of the event loop between runs…», падал с
  «expected 0 to be greater than 0»: `turn` стоит в журнале первым. Один, без нагрузки, test проходит.
- Причина: `closeForGood` закрывает и настоящий handle папки, он стоит в списке раньше двенадцати медленных closer-ов
  test-а. Под нагрузкой его закрытие само занимает больше `CLOSE_SLICE_MS` (10 мс), и `closeInSlices` отдаёт event
  loop раньше первого `close-0`. Это правильное поведение кода; лишним было требование test-а.

## Что делаем

Test требует, чтобы turn был и был раньше последнего closer-а. Требование «не раньше первого» убираем.

## Готово, когда

- [x] Test проходит, когда настоящий handle закрывается дольше `CLOSE_SLICE_MS`.
- [x] Mutant «`closeInSlices` не отдаёт event loop» красный.

## Где в коде

- `test/unit/chokidar-close.test.ts` — test про turns
- `src/main/chokidar-close.ts` — `closeInSlices` (не меняется)

## Итог

Test требует turn раньше последнего closer-а; требование «не раньше первого» убрано. Проверено двумя временными
правками `src/main/chokidar-close.ts`, обе откачены: первый handle закрывается 15 мс — test зелёный (раньше он падал
именно здесь); `closeInSlices` без `await nextTurn()` — красный («expected […] to include 'turn'»).
