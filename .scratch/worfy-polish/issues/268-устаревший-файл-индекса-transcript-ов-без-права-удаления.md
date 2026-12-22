# 268 — Индекс transcript-ов переживает файл, который нельзя удалить

Type: task
Status: done 2026-12-22T04:39Z
PR: #3248
Branch: worfy-polish/268
Blocked by: —
Source: review PR #3214 (audit-2026-12-21/08), находка вне diff-а.

Кто: агент. Глубина review — `low`.

## Что происходит

`src/main/usage/transcript-index/store.ts:249`: файл сохранённого индекса, чей transcript исчез или вышел за горизонт,
удаляется вызовом `removeFile(path)` вне `try`. Когда удалить нельзя (EACCES; на Windows — файл открыт другой
программой), чтение индекса целиком отклоняется, и все вопросы к нему падают до restart-а worfy, даже когда доступ
вернулся.

## Что делаем

Неудачное удаление не мешает прочитать остальные файлы: строка в журнал, файл пропускается, при следующем чтении
удаление пробуется снова.

## Готово, когда

- [ ] Test: удаление одного файла бросает ошибку — остальные файлы загружены, вопрос отвечен.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/contract/transcript-index-store.test.ts --repeats 9` exit 0 · mac - · eebb754abe16a499e8b756bae36b322e8833cacc
  - evidence: review pass · PR #3242 · - - · fa1c0f942c29b69dd6bd1955cfc3b05ecf07b5f3
- [ ] Mutant «удаление без защиты» красный.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/contract/transcript-index-store.test.ts` exit 1 with the unguarded removal, exit 0 without the mutant · mac - · eebb754abe16a499e8b756bae36b322e8833cacc
  - evidence: review pass · PR #3242 · - - · fa1c0f942c29b69dd6bd1955cfc3b05ecf07b5f3
- [ ] gate fast зелёный; CI PR-а зелёный.

## Где в коде

- `src/main/usage/transcript-index/store.ts` — чтение сохранённых файлов
- `test/contract/transcript-index*.test.ts`

## Итог

Удаление сохранённого файла при чтении индекса идёт через `SavedIndex.remove`: отказ даёт строку в журнал с именем файла
и причиной, файл пропускается, остальные загружаются. Оставшийся файл следующий start проверяет теми же правилами
(transcript исчез или вышел за горизонт) и пробует удалить снова, его данные в индекс не попадают.

Тот же незащищённый вызов стоял в `setAside`: битый файл, который нельзя ни отложить, ни удалить, тоже отклонял всё
чтение. Защищён так же; новое состояние потом пишется поверх него.

Отказ удаления в test-ах подставлен вместо `removeFile`, а не через права на папку: так он одинаков на Windows и под root.
