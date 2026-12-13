# 03 — «Hide rejected» прячет всю ветку отклонённой Decision при любом порядке узлов

Type: task
Status: claimed 2026-12-13T07:36Z
Blocked by: —
Source: [spec.md](../spec.md), раздел «Выжившие — MED», находка M1

Кто: агент. Глубина review — `low`.

## Что происходит

На коммите `a0102fac3` `buildMindMapGraph` (`src/renderer/product/mind-map-layout.ts:80`) строит граф Mind map Product
Session. При включённом «Hide rejected» (`:108`) он для каждого узла идёт вверх по родителям до отклонённой Decision
или до узла, который уже решён, и помечает весь пройденный путь: `for (const each of path) { decided.set(each, hide);
if (hide) hidden.add(each) }` (`:128`–`:131`).

Выживший mutant: `if (hide) hidden.add(each)` → `if (hide && each === id) hidden.add(each)` (`:130`). Test-ы остаются
зелёными: test «Hide rejected» (`test/unit/mind-map-layout.test.ts:124`) и test цепочки в 4000 узлов (`:138`) кладут
родителя раньше ребёнка, и каждый узел сам доходит до Decision. Если же в `mind-map.json` ребёнок стоит раньше
родителя, первый проход решает весь путь, а скрытым помечает только начальный узел. Остальные узлы пути уже решены и
больше не проверяются. С mutant-ом отклонённая Decision и часть её ветки остаются на Mind map, хотя человек включил
«Hide rejected».

`mind-map-layout.ts` — чистая функция без компонента; её `nodes` — это Node-ы, которые рисует Mind map, то есть то, что
видит человек. Поэтому test читает `nodes`, а не внутреннее состояние.

## Что делаем

Добавить test в `test/unit/mind-map-layout.test.ts`, блок `buildMindMapGraph` (`:91`), рядом с test-ом на `:124`. Узлы
через `topic` (`:36`) и `decision` (`:47`), в порядке «внук, ребёнок, Decision»:

```ts
topic([
  { id: 'deeper', kind: 'idea', text: 'Deeper', from: 'under-no' },
  { id: 'under-no', kind: 'idea', text: 'Under no', from: 'no' },
  decision('no', 'ticket:01', 'rejected'),
])
```

`buildMindMapGraph(…, { hideRejected: true }).nodes.map((node) => node.id)` равно `[ROOT_ID, 'ticket:01']`. С mutant-ом
получается `[ROOT_ID, 'ticket:01', 'no', 'under-no']`.

Если test покажет, что код и сейчас неверен, код исправляется в том же PR, и это записывается в «Итог».

## Готово, когда

- [ ] Новый test в `test/unit/mind-map-layout.test.ts`: с mutant-ом «`if (hide) hidden.add(each)` →
      `if (hide && each === id) hidden.add(each)`» (`src/renderer/product/mind-map-layout.ts:130`) красный, без mutant-а —
      зелёный. Исполнитель ставит mutant в своём worktree, запускает test
      (`node scripts/vitest-electron.mjs test/unit/mind-map-layout.test.ts`), снимает mutant
      (`git checkout -- src/renderer/product/mind-map-layout.ts`) и записывает оба exit code как evidence.
- [ ] Ни один существующий test не изменён; остальные test-ы файла зелёные.
- [ ] `pnpm lint`, `pnpm typecheck` — exit 0; `ci-ok` зелёный на head PR.

## Тесты

- `test/unit/mind-map-layout.test.ts` — критерий 1 (extend: блок `buildMindMapGraph`, `:91`; `topic`, `:36`; `decision`, `:47`)

## Где в коде

- `src/renderer/product/mind-map-layout.ts` — `buildMindMapGraph` (`:80`), проход «Hide rejected» (`:108`), пометка пути (`:130`).
- `test/unit/mind-map-layout.test.ts` — `topic` (`:36`), `decision` (`:47`), test «Hide rejected» (`:124`), цепочка 4000 узлов (`:138`).
