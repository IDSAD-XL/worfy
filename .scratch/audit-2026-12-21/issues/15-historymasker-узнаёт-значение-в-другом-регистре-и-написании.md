# 15 — `HistoryMasker` узнаёт значение таблицы в другом регистре и написании

Type: task
Status: done 2026-12-22T05:45Z
PR: #3248
Branch: audit-2026-12-21-15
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
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/unit/masking-history.test.ts` exit 0; before the fix exit 1 · mac - · 94bcea8d976d5a8c32952f836218dbaf7359038b
- [ ] Unit test: CARD `4111 1111 1111 1111` и вариант `4111-1111-1111-1111` — один placeholder.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/unit/masking-history.test.ts` exit 0 · mac - · 94bcea8d976d5a8c32952f836218dbaf7359038b
- [ ] Прежние случаи `masking-history.test.ts` — без правки ожиданий; gate fast зелёный.

## Тесты

- `test/unit/masking-history.test.ts` — пункты 1, 2 (extend).

## Где в коде

- `src/main/agent/session/masking.ts` — `HistoryMasker.text`
- `test/unit/masking-history.test.ts` — test-ы маскировки истории

## Итог

`HistoryMasker.text` ищет значения таблицы ещё и по нормализованной форме их типа, функцией `normalized` из
`PlaceholderTable` (теперь экспортирована из `src/shared/masking/placeholders.ts`). Email, host, имя и own word находятся в
любом регистре, card, phone и IBAN — с другими разделителями; placeholder тот же.

Точное совпадение работает как раньше, в том числе внутри слова: 40 000 случайных текстов с точными значениями дали до и
после одинаковый ответ. Другое написание ищется строже, чтобы обычные слова не маскировались:

- только целое слово или целое число;
- значение короче 4 букв и цифр (`US`), число короче 7 цифр и host из одного слова (`primary`) — только точно;
- имя из одного слова (`Mark`) не берётся в нижнем регистре (`mark it`); own word берётся в любом, как у detector-а;
- другое написание внутри пути Project-а остаётся;
- secret-ы — только точно.

Заодно значение таблицы больше не попадает внутрь placeholder-а, поставленного в этом же вызове (`KEY` в `‹API_KEY_1›`).

Цена `text()`, таблица из 300 значений, Mac под нагрузкой, медиана пяти повторов, до → после:

| Текст | Только таблица | Level secrets |
|---|---|---|
| 2000 текстов по 5 KB (10 MB), значений нет | 257 → 668 ms | 599 → 953 ms |
| 2000 текстов по 5 KB, значения есть | 332 → 896 ms | 685 → 1208 ms |
| 20 000 текстов по 100 B | 95 → 139 ms | 177 → 233 ms |
| один текст 1 MB, значений нет | 32 → 68 ms | 57 → 94 ms |
| один текст 1 MB, есть все 300 | 80 → 139 ms | 107 → 166 ms |

Gate fast не запускался (правило Wave): полный набор test-ов гоняет CI.
