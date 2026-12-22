# Code story — worfy-polish 267: Глубоко вложенные данные Card не теряются после restart-а

Kind: pr · Epic: worfy-polish · Ticket: 267 · PR: - · Language: ru

## 1. Что было не так

Данные Card проверяла рекурсивная схема `z.json()`. Прогретый процесс записывал значение, на котором новый процесс при
чтении исчерпывал стек. Файл откладывался в сторону, и Card начинала с пустых данных.

- Требование: [Что происходит](../issues/267-глубоко-вложенные-данные-card-не-теряются-после-restart-а.md#что-происходит)

## 2. Глубина считается без рекурсии

Code: `src/shared/cards/bridge.ts:48-69` · key lines: 53, 59, 66

```ts
function levelsOf(root: unknown): number {
  if (!isObject(root)) return 0
  /** Levels of the parts walked; undefined for the ones around the part being walked. */
  const levels = new Map<object, number | undefined>()
  const stack: object[] = [root]
  for (let part = stack.at(-1); part !== undefined; part = stack.at(-1)) {
    const children = Object.values(part).filter(isObject)
    if (!levels.has(part)) {
      levels.set(part, undefined)
      for (const child of children) {
        if (!levels.has(child)) stack.push(child)
        else if (levels.get(child) === undefined) return Infinity
      }
      continue
    }
    stack.pop()
    // Held in two places of one parent, or of two: done already.
    if (levels.get(part) !== undefined) continue
    levels.set(part, 1 + children.reduce((most, child) => Math.max(most, levels.get(child) ?? 0), 0))
  }
  return levels.get(root) ?? 0
}
```

- Что делает: обходит значение своим стеком и считает, сколько массивов и объектов лежит друг в друге.
- Почему здесь: файл назван в ticket-е; счёт идёт до `z.json()`, как просит ticket.
- Без него: глубокое значение исчерпывает стек раньше, чем его можно отклонить с числом.
- Требование: [Что делаем](../issues/267-глубоко-вложенные-данные-card-не-теряются-после-restart-а.md#что-делаем)
- Риски и пробелы test-ов: полный 1 MB проверяется примерно на 30 мс дольше; test-а на время нет.

## 3. Чтение и запись держат разные правила

Code: `src/shared/cards/bridge.ts:79-92` · key lines: 80, 88, 92

```ts
export const cardDataSchema = z
  .custom<CardData>((value) => levelsOf(value) > CARD_DATA_LIMIT_LEVELS || jsonSchema.safeParse(value).success)
  .refine((value) => jsonByteLength(value) <= CARD_DATA_LIMIT_BYTES, `Card data is limited to ${CARD_DATA_LIMIT_BYTES} bytes of JSON`)

/** The data a Card may save: cardDataSchema, and no deeper than CARD_DATA_LIMIT_LEVELS. */
export const newCardDataSchema = z
  .unknown()
  .superRefine((value, context) => {
    const levels = levelsOf(value)
    if (levels <= CARD_DATA_LIMIT_LEVELS) return
    const found = levels === Infinity ? 'Card data cannot contain itself' : `Card data is limited to ${CARD_DATA_LIMIT_LEVELS} levels of nesting, this value has ${levels}`
    context.addIssue({ code: 'custom', message: found })
  })
  .pipe(cardDataSchema)
```

- Что делает: `cardDataSchema` читает значение любой глубины, `newCardDataSchema` сначала отклоняет глубже 200 уровней.
- Почему здесь: файл назван в ticket-е; он же требует не терять файл, записанный раньше глубже предела.
- Без него: либо старый файл откладывается в сторону, либо новый снова пишется глубже, чем прочтёт новый процесс.
- Требование: [Что делаем](../issues/267-глубоко-вложенные-данные-card-не-теряются-после-restart-а.md#что-делаем)
- Риски и пробелы test-ов: значение глубже предела при чтении не проверяется как JSON; в store оно приходит из
  `JSON.parse`. Путь через настоящее окно Electron test-ами не пройден.

## 4. Store отклоняет до записи

Code: `src/main/cards/data.ts:32-34` · key lines: 34

```ts
  set(projectId: string, cardId: string, value: CardData): number {
    const file = this.file(projectId, cardId)
    writeJsonFile(file, newCardDataSchema, value, { compact: true })
```

- Что делает: `set` пишет по строгой схеме, `get` читает по схеме чтения.
- Почему здесь: файл назван в ticket-е.
- Без него: вызов мимо окна записал бы значение глубже предела.
- Требование: [Готово, когда](../issues/267-глубоко-вложенные-данные-card-не-теряются-после-restart-а.md#готово-когда)
- Риски и пробелы test-ов: на Windows проверяет только CI.

## 5. Что сознательно не меняли

`src/card-runtime/worfy-card.ts`: значение глубже примерно 3500 уровней не выходит со страницы Card, и отказ там остаётся
«Maximum call stack size exceeded», без числа. Файл не входит в «Где в коде».

## 6. Как проверено

- `node scripts/vitest-electron.mjs test/contract/card-data.test.ts test/contract/card-bridge.test.ts --repeats 9` —
  exit 0, 68 passed. Холодное чтение идёт в отдельном процессе Node.
- Девять временных правок кода (предел на единицу в обе стороны, `z.json()` на любой глубине, `set` без предела и
  другие) — каждая даёт exit 1.

## Проверить себя

1. Почему чтение не держит тот же предел, что запись?
   - Ответ: файл от старой версии может быть глубже, а строгая схема при чтении отложила бы его в сторону.
   - Строки: `src/shared/cards/bridge.ts:79-80`
2. Что случится со значением, которое содержит само себя?
   - Ответ: обход встретит часть, которая ещё открыта, вернёт `Infinity`, и запись будет отклонена.
   - Строки: `src/shared/cards/bridge.ts:59`
