# 288 — Данные Card с общими частями не вешают окно при проверке размера

Type: task
Status: done 2026-12-22T15:56Z
PR: #3280
Branch: worfy-polish/276
Blocked by: 267
Source: review PR #3253 (worfy-polish/267), находка вне diff-а, 2026-12-22

Кто: агент. Глубина review — `low`.

## Что происходит

`jsonByteLength` (`src/shared/cards/bridge.ts`) считает размер через `JSON.stringify` целого значения. `postMessage` передаёт
значение, одна часть которого лежит во многих местах: `x = [x, x]` сто раз. В памяти это сто массивов, в JSON — 2^100
элементов. Замер reviewer-а: 28 уровней — 2,4 с, 100 уровней — процесс падает (exit 133). `z.json()` обходит такие части
заново так же. Card — код, который написал агент, поэтому это не атака, а ошибка в Card, которая вешает окно worfy.

## Готово, когда

- [ ] Test: значение `[x, x]` на 100 уровней отклоняется быстрее чем за секунду с тем же текстом о 1 MB.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/contract/card-bridge.test.ts --repeats 9` exit 0 · mac - · 68179c401744904352d1838c68b12ac34c6393ed
- [ ] Test: значение с общей частью, которое укладывается в 1 MB, по-прежнему принимается.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/contract/card-bridge.test.ts --repeats 9` exit 0 · mac - · 68179c401744904352d1838c68b12ac34c6393ed
- [ ] CI PR-а зелёный.
  - evidence: review pass · PR #3274 · - - · e6c03d7c7db88e1bfa44df7328fe97c155cee6ad

## Где в коде

- `src/shared/cards/bridge.ts` — `jsonByteLength`, `cardDataSchema`, `newCardDataSchema`
- `test/contract/card-bridge.test.ts`

## Итог

`jsonByteLength` больше не пишет JSON целиком: она обходит значение, складывает байты и останавливается за пределом 1 MB.
Для значения в пределах 1 MB результат равен длине `JSON.stringify` в байтах. Размер проверяется до `z.json()`, поэтому
общая часть не обходится заново во всех местах. `[x, x]` на 100 уровней отклоняется сразу с прежним текстом о 1 MB, а
значение с общей частью в пределах 1 MB принимается. Значение, которое содержит само себя, тоже отклоняется.

Массив из 20 000 объектов (0,8 MB JSON) считается за 34 мс, вся проверка сообщения занимает 59 мс (один замер на Mac).

gate fast не запускался: полный прогон делает CI (`ci-ok`).
