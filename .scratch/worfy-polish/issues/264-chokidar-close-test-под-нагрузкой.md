# 264 — `chokidar-close.test.ts` краснеет под нагрузкой: turn раньше первого closer-а

Type: task
Status: done 2026-12-22T12:33Z
PR: #3211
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

Test пишет в журнал каждый turn до конца закрытия и требует не больше двух closer-ов подряд между соседними turn-ами.
Каждый closer занимает не меньше половины slice-а, поэтому нагрузка этот предел не нарушает.

## Готово, когда

- [x] Test проходит, когда настоящий handle закрывается дольше `CLOSE_SLICE_MS`.
- [x] Mutants «`closeInSlices` не отдаёт event loop» и «отдаёт один раз, до первого closer-а» красные.

## Где в коде

- `test/unit/chokidar-close.test.ts` — test про turns
- `src/main/chokidar-close.ts` — `closeInSlices` (не меняется)

## Итог

Первый вариант правки (turn есть и стоит раньше последнего closer-а) review отклонил: он пропускал `closeInSlices`,
который отдаёт event loop один раз до цикла, а потом закрывает всё одним блоком. Теперь test ограничивает число
closer-ов между соседними turn-ами. Проверено временными правками `src/main/chokidar-close.ts`, все откачены: первый
handle закрывается 15 мс — зелёный; без `await nextTurn()` — красный; turn только до цикла — красный; один turn на
всё закрытие — красный.
