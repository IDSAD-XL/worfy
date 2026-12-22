# Code story — audit-2026-12-21 15: `HistoryMasker` узнаёт значение таблицы в другом регистре и написании

Kind: pr · Epic: audit-2026-12-21 · Ticket: 15 · PR: - · Language: ru

## 1. Что было не так

Историю Session, которую читает Linked machine (второй компьютер, который смотрит Session этого), маскирует
`HistoryMasker`. Значения таблицы он искал только в точном написании. Когда detector-ы выключены или не знают значения,
`Alice@Example.com` уходил открытым рядом с замаскированным `alice@example.com`.

- Требование: [Что происходит](../issues/15-historymasker-узнаёт-значение-в-другом-регистре-и-написании.md#что-происходит)

## 2. Какое другое написание считается тем же значением

Code: `src/main/agent/session/masking.ts:365-370` · key lines: 367, 368

```ts
    case 'WORD': {
      const oneWord = /^[\p{L}\p{N}_]+$/u.test(value)
      if ((value.match(/[\p{L}\p{N}]/gu) ?? []).length < MIN_WORD || (oneWord && type !== 'WORD' && type !== 'NAME')) return null
      const capital = oneWord && type === 'NAME' ? '(?=[\\p{L}\\p{N}_]*\\p{Lu})' : ''
      const body = value.split(/\s+/).map(literal).join('\\s+')
      return { as: 'WORD', form, pattern: `(?<![\\p{L}\\p{N}_])${capital}(?i:${body})(?![\\p{L}\\p{N}_])` }
```

- Что делает: строит шаблон других написаний имени, email, host-а и own word: целое слово, любой регистр.
- Почему здесь: файл назван в ticket-е. Ограничения просил Orchestrator: короткое или частое значение не должно маскировать обычные слова.
- Без него: таблица с `US` и `Mark` закрыла бы каждое `us` и `mark` в истории.
- Требование: [Что делаем](../issues/15-historymasker-узнаёт-значение-в-другом-регистре-и-написании.md#что-делаем)
- Риски и пробелы test-ов: own word из обычного слова (`Apple`) закроет и `apple`, как это делает detector; имя из одного слова в нижнем регистре останется открытым.

## 3. Сначала дешёвый поиск, потом шаблон

Code: `src/main/agent/session/masking.ts:459-464` · key lines: 461, 462

```ts
    let masked = text
    for (const value of this.known) {
      if (value.others !== null && has(value.others)) masked = this.replaced(masked, value)
      else if (value.asItIs && masked.includes(value.spelling)) masked = this.replaced(masked, value)
    }
    return this.settings === null ? masked : maskAround(masked, this.keep, this.settings, this.table, false)
```

- Что делает: проверяет, есть ли нормализованное значение в нормализованном тексте, и только тогда запускает шаблон.
- Почему здесь: ticket велит искать той же функцией, что в `PlaceholderTable`; каждая форма текста строится один раз на вызов.
- Без него: шаблон каждого из сотен значений проходил бы каждый текст.
- Требование: [Что делаем](../issues/15-historymasker-узнаёт-значение-в-другом-регистре-и-написании.md#что-делаем)
- Риски и пробелы test-ов: на 10 MB истории и 300 значениях `text()` дороже: 257 → 668 ms. Test на время не добавлен.

## 4. Что остаётся как есть

Code: `src/main/agent/session/masking.ts:481-487` · key lines: 483, 486, 487

```ts
    let kept: [number, number][] | undefined
    return text.replace(value.pattern, (found: string, already: string | undefined, start: number) => {
      if (already !== undefined) return found
      if (found === spelling) return placeholder
      kept ??= keptSpans(text, this.keep)
      if (kept.some(([from, to]) => from <= start && start + found.length <= to)) return found
      return this.exact.get(found) ?? placeholder
```

- Что делает: не трогает placeholder-ы и путь Project-а; написание, которое само есть в таблице, получает свой placeholder.
- Почему здесь: ticket требует, чтобы точное совпадение работало как сейчас; путь Project-а `HistoryMasker` сохранял и раньше.
- Без него: own word `Demo` испортил бы путь `/projects/demo`, а значение `Email` попало бы внутрь `‹EMAIL_1›`.
- Требование: [Что делаем](../issues/15-historymasker-узнаёт-значение-в-другом-регистре-и-написании.md#что-делаем)
- Риски и пробелы test-ов: точное значение внутри пути маскируется, как и раньше.

## 5. Обычные слова не маскируются

Code: `test/unit/masking-history.test.ts:261-263` · key lines: 261

```ts
    const ordinary = 'let us mark it: Us, MAY, may. Primary orionids, 1234 of 1-2-3-4'
    expect(text(ordinary)).toBe(ordinary)
    expect(text('US Mark MARK May primary orion 12 34')).toBe('‹WORD_1› ‹NAME_1› ‹NAME_1› ‹NAME_2› ‹HOST_1› ‹WORD_2› ‹PHONE_1›')
```

- Что делает: при таблице с `US`, `Mark`, `May`, `primary`, `Orion` и `12 34` обычная фраза остаётся прежней.
- Почему здесь: файл test-ов назван в ticket-е.
- Без него: ослабление любого из ограничений прошло бы незаметно.
- Требование: [Тесты](../issues/15-historymasker-узнаёт-значение-в-другом-регистре-и-написании.md#тесты)
- Риски и пробелы test-ов: проверены английские слова; для других языков действуют те же правила, отдельного случая нет.

## 6. Что сознательно не меняли

Secret-ы ищутся только точно: другой регистр — другой secret. Detector-ы и `PlaceholderTable` ведут себя как раньше.

## 7. Как проверено

- `node scripts/vitest-electron.mjs test/unit/masking-history.test.ts` — exit 0, с `--repeats 9` — exit 0; до исправления exit 1.
- `pnpm lint`, `pnpm typecheck` — exit 0.
- 17 временных правок кода, каждая exit 1.
- 40 000 случайных текстов с точными значениями: ответ до и после одинаков.

## Проверить себя

1. Почему `mark it` остаётся открытым, когда в таблице есть имя `Mark`?
   - Ответ: имя из одного слова берётся в другом регистре, только если в нём есть заглавная буква.
   - Строки: `src/main/agent/session/masking.ts:368`
2. Что получит `ORION`, если в таблице есть own word `Orion` и secret `ORION`?
   - Ответ: placeholder secret-а: написание, которое само есть в таблице, получает свой.
   - Строки: `src/main/agent/session/masking.ts:487`
