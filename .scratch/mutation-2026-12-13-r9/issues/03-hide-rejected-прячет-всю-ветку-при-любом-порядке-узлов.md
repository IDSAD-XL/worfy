# 03 — «Hide rejected» прячет всю ветку отклонённой Decision при любом порядке узлов

Type: task
Status: done 2026-12-13T08:51Z
PR: #3027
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
  - evidence: test-run pass · mutant `if (hide && each === id) hidden.add(each)` at src/renderer/product/mind-map-layout.ts:130: `node scripts/vitest-electron.mjs test/unit/mind-map-layout.test.ts` exit 1 (new test red); mutant removed: same command exit 0 (22 passed) · mac - · cd9c59d18739384e9a25ffb9e9ca27b0b1eae08a
- [ ] Ни один существующий test не изменён; остальные test-ы файла зелёные.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/unit/mind-map-layout.test.ts` exit 0 (22 passed; diff only adds a test) · mac - · cd9c59d18739384e9a25ffb9e9ca27b0b1eae08a
- [ ] `pnpm lint`, `pnpm typecheck` — exit 0; `ci-ok` зелёный на head PR.
  - evidence: test-run pass · `pnpm lint` exit 0; `pnpm typecheck` exit 0 (ci-ok not awaited) · mac - · cd9c59d18739384e9a25ffb9e9ca27b0b1eae08a

## Тесты

- `test/unit/mind-map-layout.test.ts` — критерий 1 (extend: блок `buildMindMapGraph`, `:91`; `topic`, `:36`; `decision`, `:47`)

## Где в коде

- `src/renderer/product/mind-map-layout.ts` — `buildMindMapGraph` (`:80`), проход «Hide rejected» (`:108`), пометка пути (`:130`).
- `test/unit/mind-map-layout.test.ts` — `topic` (`:36`), `decision` (`:47`), test «Hide rejected» (`:124`), цепочка 4000 узлов (`:138`).

## Итог

- Новый test в `test/unit/mind-map-layout.test.ts:138-147`, блок `buildMindMapGraph`, сразу после test-а «Hide rejected»:
  узлы в порядке «внук, ребёнок, отклонённая Decision», при `hideRejected: true` на Mind map остаются только
  `ROOT_ID` и `ticket:01`.
- Код верен и сейчас: правки в `src/renderer/product/mind-map-layout.ts` нет. Существующие test-ы не тронуты; файл —
  22 passed (было 21).
- Mutant M1 (`if (hide) hidden.add(each)` → `if (hide && each === id) hidden.add(each)`, `:130`) — exit 1, красный
  только новый test (на Mind map остаются `no` и `under-no`). Mutant `hidden.add(each)` → `hidden.add(id)` (`:130`) —
  exit 1, тот же test. Без mutant-а — exit 0.
- Mutant `hide = known` → `hide = false` (`:117`) выживает и на новом test-е, и на всех остальных: он эквивалентен
  для того, что видит человек. `nodes` строятся обходом от корня (`:146`–`:153`), и узел под скрытой Decision
  недостижим, даже если сам в `hidden` не попал. Видимый результат зависит только от того, скрыта ли сама Decision.
