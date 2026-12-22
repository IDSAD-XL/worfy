# 04 — Данные Card пишутся тем же компактным JSON, по которому считается предел 1 MB

Type: task
Status: claimed 2026-12-22T01:21Z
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

- [ ] Contract test: значение глубиной 5000 уровней в пределах 1 MB записано; файл на диске не больше 1 MB + перевод
      строки. До исправления — десятки MB (записано в PR).
- [ ] Unit test `writeJsonFile`: без опции файл с отступами, как раньше; с опцией — компактный.
- [ ] Данные Card, записанные старой версией (с отступами), читаются; gate fast зелёный.

## Тесты

- `test/contract/card-data.test.ts` — пункты 1, 3 (new).
- `test/unit/json-file.test.ts` — пункт 2 (extend).

## Где в коде

- `src/main/cards/data.ts` — `CardDataStore.set`
- `src/main/storage/json-file.ts` — `writeJsonFile`, опция компактной записи
- `test/contract/card-data.test.ts` — новый test
- `test/unit/json-file.test.ts` — test-ы записи JSON
