# 15 — `HistoryMasker` узнаёт значение таблицы в другом регистре и написании

Type: task
Status: open
Blocked by: —
Source: [spec.md](../spec.md), раздел «Masking», находка masking-3

Кто: агент. Глубина review — `low`. Важность: LOW (перекрёстная проверка снизила с MED). Начинать после worfy-polish
262 (тот же файл `masking.ts`, другой Epic).

## Что происходит

- `src/main/agent/session/masking.ts:369` — `for (const [value, placeholder] of this.known) if (masked.includes(value))
  masked = masked.replaceAll(value, placeholder)`: только точное написание и вариант со схлопнутыми пробелами (`:360`).
- `PlaceholderTable` нормализует значения по типу (`src/shared/masking/placeholders.ts:29-43`: регистр у EMAIL, HOST,
  NAME, WORD, цифры у CARD и PHONE). Detector-ы ловят варианты заново, но не когда settings = null («the table
  alone»), категория выключена после маскировки, или значение — own word / NAME, которое detector не нашёл. Тогда
  вариант (`Alice@Example.com` вместо `alice@example.com`) уходит на Linked machine как есть.
- `docs/features/masking.md:77`: окно Linked machine показывает placeholder-ы, никогда значения.

## Что делаем

1. `text()` ищет значения таблицы по нормализованной форме их типа (та же функция, что в `PlaceholderTable`), а не по
   точному написанию.
2. Точное совпадение работает как сейчас; на вариант ставится тот же placeholder.

## Готово, когда

- [ ] Unit test: таблица с EMAIL `alice@example.com`, settings = null — текст с `Alice@Example.COM` замаскирован тем же
      placeholder-ом. До исправления — нет (записано в PR).
- [ ] Unit test: CARD `4111 1111 1111 1111` и вариант `4111-1111-1111-1111` — один placeholder.
- [ ] Прежние случаи `masking-history.test.ts` — без правки ожиданий; gate fast зелёный.

## Тесты

- `test/unit/masking-history.test.ts` — пункты 1, 2 (extend).

## Где в коде

- `src/main/agent/session/masking.ts` — `HistoryMasker.text`
- `test/unit/masking-history.test.ts` — test-ы маскировки истории
