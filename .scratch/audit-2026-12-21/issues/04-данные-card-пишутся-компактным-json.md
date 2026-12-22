# 04 — Данные Card пишутся тем же компактным JSON, по которому считается предел 1 MB

Type: task
Status: done 2026-12-22T03:05Z
PR: #3235
Branch: audit-2026-12-21-04
Blocked by: —
Source: [spec.md](../spec.md), раздел «Cards», находка cards-1

Кто: агент. Глубина review — `medium`. Важность: MED (перекрёстная проверка измерила: 900 KB компактного JSON
становятся 272 MB с отступами).

## Что происходит

- Предел данных Card — 1 MB (`src/shared/cards/bridge.ts:21`). Проверка (`:39-41`) считает `jsonByteLength`
  (`:34-36`), то есть `JSON.stringify(value)` без отступов.
- Запись: `src/main/cards/data.ts:30-31` зовёт `writeJsonFile`, а он пишет `JSON.stringify(parsed.data, null, 2)`
  (`src/main/storage/json-file.ts:103`) синхронно в main process.
- Отступы растут с глубиной: глубоко вложенное значение в пределах 1 MB даёт сотни MB на диске и синхронную запись,
  которая останавливает окно. `docs/features/cards.md:172` обещает «1 MB of compact JSON».

## Что делаем

1. `writeJsonFile` получает опцию компактной записи (без отступов); `CardDataStore.set` (`data.ts`) пишет с ней. Другие
   вызовы `writeJsonFile` пишут как раньше.
2. Чтение старых файлов с отступами работает как раньше (`JSON.parse` им безразличен).

Границы: предел и его проверка не меняются; запись через временный файл и rename — как сейчас.

## Готово, когда

- [ ] Contract test: значение глубиной 300 уровней в пределах 1 MB записано; файл на диске не больше 1 MB + перевод
      строки. До исправления — десятки MB (записано в PR). Значение глубже 2000–3000 уровней `cardDataSchema` отвергает
      до записи.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/contract/card-data.test.ts test/unit/json-file.test.ts` exit 0 · mac - · f48362d9aa1c29fb4ef98de60b654007da73b41a
  - evidence: review pass · PR #3218 · - - · 0ad8459fca5dee88d49b5618ac905ae427d260f5
- [ ] Unit test `writeJsonFile`: без опции файл с отступами, как раньше; с опцией — компактный.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/contract/card-data.test.ts test/unit/json-file.test.ts` exit 0 · mac - · f48362d9aa1c29fb4ef98de60b654007da73b41a
  - evidence: review pass · PR #3218 · - - · 0ad8459fca5dee88d49b5618ac905ae427d260f5
- [ ] Данные Card, записанные старой версией (с отступами), читаются; gate fast зелёный.

## Тесты

- `test/contract/card-data.test.ts` — пункты 1, 3 (new).
- `test/unit/json-file.test.ts` — пункт 2 (extend).

## Где в коде

- `src/main/cards/data.ts` — `CardDataStore.set`
- `src/main/storage/json-file.ts` — `writeJsonFile`, опция компактной записи
- `test/contract/card-data.test.ts` — новый test
- `test/unit/json-file.test.ts` — test-ы записи JSON

## Итог

- PR #3218. `writeJsonFile` получил опцию `compact`, с ней пишет только `CardDataStore.set`; остальные файлы worfy
  по-прежнему с отступами. Файл данных Card — компактный JSON и перевод строки.
- Замер: 300 уровней и 450 000 чисел — 900 601 байт компактного JSON, с отступами было 272 431 802. Значение из
  contract test-а до исправления занимало на диске 60 681 803 байта.
- Пункт 1 «Готово, когда» переписан с 5000 уровней на 300: значение в 5000 уровней до записи не доходит. Рекурсивная
  проверка `cardDataSchema` падает с `RangeError` (2000 уровней проходят, 3000 — нет; замер под Node из Electron), на
  диск ничего не пишется. Предел и его проверка — вне границ ticket-а; понятный отказ на таком значении — отдельный
  ticket.
- Первый gate fast (на f48362d9a) был красным: 5 test-ов в 4 файлах, которых правка не касается. Три файла отдельно
  зелёные, `test/contract/status-by-app-env.test.ts` падал из-за `WORFY_STATUS_BY_APP` в окружении shell-а. Ответ
  повторного gate на head-е PR — в описании PR, поэтому у пункта 3 здесь нет строки evidence.
