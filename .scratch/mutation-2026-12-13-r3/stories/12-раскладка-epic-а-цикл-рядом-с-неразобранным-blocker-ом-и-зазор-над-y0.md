# Code story — mutation-2026-12-13-r3 12: Раскладка Epic-а: цикл рядом с неразобранным blocker-ом в «Needs attention», зазор над y = 0

Kind: pr · Epic: mutation-2026-12-13-r3 · Ticket: 12 · PR: - · Language: ru

## 1. Что было не так

`src/renderer/canvas/epic-layout.ts` раскладывает Ticket-ы Epic-а по колонкам Level и ставит полосу рамок Epic-ов на
Canvas. Два mutant-а выживали. M1: рёбра графа раскладки шли бы и на Ticket со своим дефектом; тогда Ticket цикла,
у которого есть ещё blocker с неразобранной строкой «Blocked by», получает `missing-blocker` вместо `cycle` и встаёт в
Level 1 — человек не видит цикл. M2: полоса рамок не держала бы `FRAME_GAP` от Node, который кончается чуть выше
y = 0. Код верен и сейчас: PR добавляет только test-ы.

- Требование: [Что происходит](../issues/12-раскладка-epic-а-цикл-рядом-с-неразобранным-blocker-ом-и-зазор-над-y0.md#что-происходит)

## 2. Test 1: цикл рядом с неразобранным blocker-ом остаётся в «Needs attention»

Code: `test/unit/epic-layout.test.ts:366-375` · key lines: 373

```ts
  it('keeps a cycle member in "Needs attention" when its other blocker has an unreadable "Blocked by"', () => {
    const tickets = [
      ticket(1, blocked(2, 3)),
      ticket(2, blocked(1)),
      ticket(3, { blockedRaw: 'after the release', blockedNums: [], blockedParsed: false }),
    ]
    const { columns, attention } = epicColumns(tickets)
    expect(attention.get(1)).toEqual({ kind: 'cycle', cycle: [1, 2] })
    expect(columns.map((c) => `${c.label}: ${c.tickets.map((t) => t.num).join(',')}`)).toEqual(['Needs attention: 1,2,3'])
  })
```

- Что делает: Ticket-ы 1 и 2 блокируют друг друга, у Ticket-а 1 есть ещё blocker 3 с неразобранной строкой. Ожидается,
  что Ticket 1 в «Needs attention» с причиной `cycle`, и колонок Level нет.
- Почему здесь: Ticket велит поставить test рядом с test-ом «Needs attention» и звать `epicColumns`.
- Без него: без `&& !own.has(blocker)` в `deps` Ticket 1 получает ребро на Ticket 3 вне графа, `ticketLevels` называет
  это `missing-blocker` раньше цикла, и Ticket 1 встаёт в Level 1 — test-ы оставались зелёными.
- Требование: [Готово, когда, п. 1](../issues/12-раскладка-epic-а-цикл-рядом-с-неразобранным-blocker-ом-и-зазор-над-y0.md#готово-когда)
- Риски и пробелы test-ов: test берёт `epicColumns`, а не `layoutEpic` с ELK; координаты карточек в этом случае не
  проверяются.

## 3. Test 2: полоса рамок держит зазор от Node над y = 0

Code: `test/unit/epic-layout.test.ts:458-462` · key lines: 460

```ts
describe('frameColumnX', () => {
  it('keeps FRAME_GAP below a Node that ends just above y = 0', () => {
    expect(frameColumnX(300, 500, [{ x: 0, y: -30, w: 100, h: 25 }])).toBe(100 + FRAME_GAP)
  })
})
```

- Что делает: Node кончается на y = -5, ближе `FRAME_GAP` к верху полосы. Полоса не встаёт на x = 0 и уходит вправо от
  Node на `FRAME_GAP`.
- Почему здесь: Ticket велит завести новый блок `describe('frameColumnX')` в этом файле. Test проверяет точное значение,
  а не только «больше 0» из Ticket-а: так виден и сдвиг не на тот кандидат.
- Без него: условие `0 < node.y + node.h` вместо `-FRAME_GAP < node.y + node.h` пропускает такой Node, и первая рамка
  встаёт к нему вплотную.
- Требование: [Готово, когда, п. 1](../issues/12-раскладка-epic-а-цикл-рядом-с-неразобранным-blocker-ом-и-зазор-над-y0.md#готово-когда)
- Риски и пробелы test-ов: остальные стороны зазора (снизу у `bottom`, слева и справа) этот test не берёт.

## 4. Как проверено

- Без mutant-ов `node scripts/vitest-electron.mjs test/unit/epic-layout.test.ts` — exit 0, 50 test-ов.
- Mutant M1 (убрано `&& !own.has(blocker)`, `src/renderer/canvas/epic-layout.ts:198`) — exit 1, красный test 1.
- Mutant M2 (`-FRAME_GAP <` → `0 <`, `src/renderer/canvas/epic-layout.ts:486`) — exit 1, красный test 2.
- `pnpm typecheck` — exit 0; `pnpm lint` — exit 0.

## Проверить себя

1. Почему с mutant-ом M1 Ticket 1 попадает в Level 1, а не остаётся в цикле?
   Ответ: его ребро на Ticket 3 ведёт вне графа, и `ticketLevels` сначала видит `missing-blocker`, который раскладка не переносит в «Needs attention».
   Строки: `test/unit/epic-layout.test.ts:368-373`
2. Почему ожидается x = 100 + `FRAME_GAP`, а не просто x > 0?
   Ответ: кандидаты — 0 и правый край каждого Node плюс зазор; при одном Node единственный свободный кандидат — 148.
   Строки: `test/unit/epic-layout.test.ts:460`
