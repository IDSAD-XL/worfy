# Code story — worfy-polish 288: Данные Card с общими частями не вешают окно при проверке размера

Kind: pr · Epic: worfy-polish · Ticket: 288 · PR: - · Language: ru

## 1. Что было не так

Размер данных Card считался через `JSON.stringify` всего значения. `postMessage` передаёт `x = [x, x]` сто раз как сто
массивов, а в JSON это 2^100 элементов: окно worfy зависало или процесс падал.

- Требование: [Что происходит](../issues/288-размер-данных-card-с-общими-частями.md#что-происходит)

## 2. Счёт байтов с остановкой за пределом

Code: `src/shared/cards/bridge.ts:61-93` · key lines: 66, 67, 70

```ts
export function jsonByteLength(value: unknown): number {
  const root = jsonOf(value, '')
  if (!isObject(root)) return leafBytes(root) ?? 0
  let bytes = 0
  /** The arrays and objects not counted yet; their order does not change the sum. */
  const left: object[] = [root]
  for (let part = left.pop(); part !== undefined && bytes <= CARD_DATA_LIMIT_BYTES; part = left.pop()) {
    if (Array.isArray(part)) {
      // The brackets and the commas; an array past the limit by them alone is not walked.
      bytes += 2 + Math.max(0, part.length - 1)
      for (let at = 0; at < part.length && bytes <= CARD_DATA_LIMIT_BYTES; at += 1) {
        const item = jsonOf(part[at], String(at))
        if (isObject(item)) left.push(item)
        // `null` stands for an item JSON has no form for, and for a hole.
        else bytes += leafBytes(item) ?? 4
      }
      continue
    }
    bytes += 2
    let members = 0
    for (const [key, held] of Object.entries(part)) {
      const member = jsonOf(held, key)
      const size = isObject(member) ? 0 : leafBytes(member)
      if (size === undefined) continue
      if (isObject(member)) left.push(member)
      // The key and its colon, and the comma after the member before it.
      bytes += (leafBytes(key) ?? 0) + 1 + size + (members > 0 ? 1 : 0)
      members += 1
      if (bytes > CARD_DATA_LIMIT_BYTES) break
    }
  }
  return bytes
}
```

- Что делает: складывает байты каждой части, как их написал бы `JSON.stringify`, и останавливается, как только сумма прошла предел. Порядок частей не важен, поэтому хватает списка без рекурсии.
- Почему здесь: ticket называет `jsonByteLength`. Имя и смысл результата прежние, поэтому `src/main/cards/data.ts` не менялся.
- Без него: окно зависает на `[x, x]`, а значение, которое содержит само себя, не кончается.
- Требование: [Что происходит](../issues/288-размер-данных-card-с-общими-частями.md#что-происходит)
- Риски и пробелы test-ов: за пределом результат — просто число больше предела, а не точный размер. Объект с очень многими полями `undefined`, повторённый во многих местах, прибавляет мало байтов за обход; такое значение не JSON, скорость на нём не мерили.

## 3. Что считается текстом и числом

Code: `src/shared/cards/bridge.ts:46-53` · key lines: 48, 52

```ts
function leafBytes(value: unknown): number | undefined {
  // No longer than its JSON: a text past the limit is not worth writing out.
  if (typeof value === 'string') return value.length > CARD_DATA_LIMIT_BYTES ? value.length + 2 : utf8.encode(JSON.stringify(value)).length
  if (typeof value === 'number') return Number.isFinite(value) ? String(value).length : 4
  if (typeof value === 'boolean' || value === null) return String(value).length
  // A bigint, which JSON.stringify refuses, too: the schema refuses it after this count.
  return undefined
}
```

- Что делает: даёт размер одного простого значения. Строку пишет сам `JSON.stringify`, поэтому escape-ы и одиночные surrogate-ы считаются верно. Слишком длинная строка не пишется вовсе.
- Почему здесь: счёт должен совпадать с `JSON.stringify` для всего, что укладывается в предел; test сравнивает их на наборе значений.
- Без него: размер разошёлся бы с тем, что main потом пишет в файл.
- Требование: [Что происходит](../issues/288-размер-данных-card-с-общими-частями.md#что-происходит)
- Риски и пробелы test-ов: bigint считается нулём: его отклоняет схема сразу после счёта, это проверено.

## 4. Размер проверяется первым

Code: `src/shared/cards/bridge.ts:132-134` · key lines: 133, 134

```ts
export const cardDataSchema = z
  .custom<CardData>((value) => jsonByteLength(value) <= CARD_DATA_LIMIT_BYTES, `Card data is limited to ${CARD_DATA_LIMIT_BYTES} bytes of JSON`)
  .refine((value) => levelsOf(value) > CARD_DATA_LIMIT_LEVELS || jsonSchema.safeParse(value).success)
```

- Что делает: сначала размер, потом проверка, что значение — JSON.
- Почему здесь: `z.json()` обходит общую часть заново в каждом месте, как и `JSON.stringify`; предел размера ограничивает и этот обход.
- Без него: быстрый счёт не помог бы: окно зависло бы в `z.json()`.
- Требование: [Что происходит](../issues/288-размер-данных-card-с-общими-частями.md#что-происходит)
- Риски и пробелы test-ов: значение больше 1 MB, которое к тому же не JSON, теперь получает текст о размере, а не «Invalid input».

## 5. Что сознательно не меняли

- Предел 1 MB, предел 200 уровней и тексты отказов.
- Проверку глубины в `newCardDataSchema`: она стоит раньше размера и сама отклоняет цикл своим текстом.

## 6. Как проверено

- `node scripts/vitest-electron.mjs test/contract/card-bridge.test.ts test/contract/card-data.test.ts --repeats 9` — exit 0;
  до правки процесс test-а падал с SIGTRAP.
- `pnpm lint`, `pnpm typecheck` — exit 0. gate fast не запускался: полный прогон делает CI.

## Проверить себя

1. Почему значение, которое содержит само себя, не обходится вечно?
   - Ответ: каждый массив и объект прибавляет байты скобок, и сумма проходит предел.
   - Строки: `src/shared/cards/bridge.ts:67`
2. Зачем размер проверяется до `z.json()`?
   - Ответ: `z.json()` сам обходит общие части заново в каждом месте и завис бы на том же значении.
   - Строки: `src/shared/cards/bridge.ts:133`
