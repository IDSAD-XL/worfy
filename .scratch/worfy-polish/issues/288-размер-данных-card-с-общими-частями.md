# 288 — Данные Card с общими частями не вешают окно при проверке размера

Type: task
Status: claimed 2026-12-22T13:35Z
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
- [ ] Test: значение с общей частью, которое укладывается в 1 MB, по-прежнему принимается.
- [ ] CI PR-а зелёный.

## Где в коде

- `src/shared/cards/bridge.ts` — `jsonByteLength`, `cardDataSchema`, `newCardDataSchema`
- `test/contract/card-bridge.test.ts`
