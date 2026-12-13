# Code story — mutation-2026-12-13-r9 03: «Hide rejected» прячет всю ветку отклонённой Decision при любом порядке узлов

Kind: pr · Epic: mutation-2026-12-13-r9 · Ticket: 03 · PR: - · Language: ru

## 1. Что было не так

`buildMindMapGraph` строит граф Mind map Product Session. При включённом «Hide rejected» он для каждого узла идёт вверх
по родителям до отклонённой Decision или до уже решённого узла и помечает весь пройденный путь. Mutation testing нашёл
выжившего mutant-а: если скрывать только узел, с которого начался обход, test-ы остаются зелёными. Оба прежних test-а
кладут родителя раньше ребёнка, и каждый узел сам доходит до Decision. Если ребёнок стоит в файле раньше родителя,
с mutant-ом отклонённая Decision остаётся на Mind map.

- Требование: [Что происходит](../issues/03-hide-rejected-прячет-всю-ветку-при-любом-порядке-узлов.md#что-происходит)

## 2. Правило, которое охраняет test

Code: `src/renderer/product/mind-map-layout.ts:128-131` · key lines: 130

```ts
      for (const each of path) {
        decided.set(each, hide)
        if (hide) hidden.add(each)
      }
```

- Что делает: каждый узел пройденного пути получает одно решение, и при `hide` скрывается весь путь, включая саму
  Decision, на которой обход остановился. Код не менялся: новый test на нём зелёный.
- Почему здесь: Ticket называет строку 130 местом выжившего mutant-а M1.
- Без него: узлы пути, кроме первого, уже решены и больше не проверяются; если их не скрыть сейчас, отклонённая
  Decision остаётся на Mind map, хотя человек включил «Hide rejected».
- Требование: [Что происходит](../issues/03-hide-rejected-прячет-всю-ветку-при-любом-порядке-узлов.md#что-происходит)
- Риски и пробелы test-ов: mutant `hide = known` → `hide = false` (строка 117) выживает, но он эквивалентен для
  видимого результата: `nodes` собираются обходом от корня, и узел под скрытой Decision недостижим.

## 3. Новый test

Code: `test/unit/mind-map-layout.test.ts:138-147` · key lines: 141, 142, 143, 144, 146

```ts
  it('«Hide rejected» leaves out the whole branch when the file lists a child before its parent', () => {
    // The first node walked decides the whole path up to the Decision: every node on it must be hidden,
    // not only the one the walk started from (mutation-2026-12-13-r9 ticket 03).
    const nodes: MindMapNode[] = [
      { id: 'deeper', kind: 'idea', text: 'Deeper', from: 'under-no' },
      { id: 'under-no', kind: 'idea', text: 'Under no', from: 'no' },
      decision('no', 'ticket:01', 'rejected'),
    ]
    expect(buildMindMapGraph(topic(nodes), { hideRejected: true }).nodes.map((node) => node.id)).toEqual([ROOT_ID, 'ticket:01'])
  })
```

- Что делает: кладёт узлы в порядке «внук, ребёнок, Decision», так что первый же обход решает весь путь, и требует,
  чтобы на Mind map остались только корень и Ticket.
- Почему здесь: Ticket просит test в блоке `buildMindMapGraph`, рядом с test-ом «Hide rejected», и задаёт эти узлы.
  Test читает `nodes` — то, что рисует Mind map, а не внутреннее состояние функции.
- Без него: сужение пометки пути до одного узла проходит незамеченным.
- Требование: [Готово, когда, п. 1](../issues/03-hide-rejected-прячет-всю-ветку-при-любом-порядке-узлов.md#готово-когда)
- Риски и пробелы test-ов: проверен один порядок (ребёнок раньше родителя) и одна ветка; ветка, где два узла сходятся
  к одной Decision через уже решённый узел, отдельного test-а не имеет.

## 4. Как проверено

- Без mutant-а: `node scripts/vitest-electron.mjs test/unit/mind-map-layout.test.ts` — exit 0, 22 passed.
- Mutant M1 (`if (hide && each === id) hidden.add(each)`): та же команда — exit 1, красный только новый test, на
  Mind map остаются `no` и `under-no`.
- Mutant `hidden.add(each)` → `hidden.add(id)`: та же команда — exit 1, тот же test.
- `pnpm typecheck` — exit 0; `pnpm lint` — exit 0.

## Проверить себя

1. Почему прежние test-ы не ловили mutant, хотя в них тоже есть ветка под отклонённой Decision?
   Ответ: в них родитель стоит раньше ребёнка, так что Decision обходится первой и скрывается своим собственным
   обходом; mutant ломает только путь, который решил кто-то из потомков.
   Строки: `src/renderer/product/mind-map-layout.ts:128-131`, `test/unit/mind-map-layout.test.ts:141-144`
2. Почему достаточно проверить, что исчезла сама Decision, и не важно, попали ли её потомки в `hidden`?
   Ответ: `nodes` собираются обходом от корня по детям не скрытых узлов, и потомок скрытой Decision туда не попадает.
   Строки: `src/renderer/product/mind-map-layout.ts:146-153`
