# 10 — двойной клик внутри Node не создаёт новую Note; на пустом Canvas — создаёт

Type: task
Status: done 2026-12-21T02:47Z
PR: #3193
Blocked by: —
Source: [spec.md](../spec.md), раздел «Выжившие — MED», находка S25-M2

Кто: агент. Глубина review — `low`.

## Что происходит

На коммите `d2e77091b` двойной клик по пустому месту Canvas создаёт Note в точке клика (`onDoubleClick`,
`src/renderer/canvas/Canvas.tsx:393`, обработчик на обёртке Canvas `:480`; операция `create` на `:400`). Двойной клик
внутри Node принадлежит Node (выделить слово в Note, открыть что-то), поэтому обработчик работает только на самой
плоскости: `if (!(event.target instanceof Element) || !event.target.classList.contains('react-flow__pane')) return`
(`:396`).

Выживший mutant S25-M2: `|| !event.target.classList.contains('react-flow__pane')` удалено. Двойной клик внутри любой
Node — например, чтобы выделить слово в Note — создаёт на этом месте новую пустую Note. Ни один test Canvas двойной клик
не делает.

## Что делаем

Добавить test в `test/unit/canvas.test.tsx`, блок «Canvas» (`:173`). Helper `renderCanvas` (`:337`) рисует Canvas над
подменённым main и возвращает каждую операцию `layout.apply` (`:395`–`:397`); Node строит `node` (`:136`).

1. `renderCanvas('p1', [node('n1', 'note', 0, { text: 'hello' })])`.
2. `fireEvent.doubleClick` по элементу Note на экране (по её тексту «hello») → среди отправленных операций нет
   `op: 'create'`.
3. `fireEvent.doubleClick` по `.react-flow__pane` → ровно одна операция `{ op: 'create', node: { kind: 'note', … } }`
   (test не проверяет ничего пустого).

С mutant-ом на шаге 2 уходит `create`.

Если test покажет, что код и сейчас неверен, код исправляется в том же PR, и это записывается в «Итог».

## Готово, когда

- [ ] Новый test в `test/unit/canvas.test.tsx`: с mutant-ом «удалено
      `|| !event.target.classList.contains('react-flow__pane')`» (`src/renderer/canvas/Canvas.tsx:396`) красный, без
      mutant-а — зелёный. Исполнитель ставит mutant в своём worktree, запускает test
      (`node scripts/vitest-electron.mjs test/unit/canvas.test.tsx`), снимает mutant
      (`git checkout -- src/renderer/canvas/Canvas.tsx`) и записывает оба exit code как evidence.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/unit/canvas.test.tsx` exit 1 with mutant S25-M2 (pane check removed), exit 0 without it · mac - · da9e5c65e23fd3ca73680cd07c0e3a4d3120de78
- [ ] Test кликает по тому, что видит человек (текст Note, плоскость Canvas); ни один существующий test не изменён;
      остальные test-ы файла зелёные.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/unit/canvas.test.tsx` exit 0, 47 tests; the new test double-clicks the Note text and the plane, no existing test changed · mac - · da9e5c65e23fd3ca73680cd07c0e3a4d3120de78
- [ ] `pnpm lint`, `pnpm typecheck` — exit 0; `ci-ok` зелёный на head PR.
  - evidence: test-run pass · `pnpm lint` exit 0, `pnpm typecheck` exit 0; ci-ok not awaited · mac - · da9e5c65e23fd3ca73680cd07c0e3a4d3120de78

## Тесты

- `test/unit/canvas.test.tsx` — критерии 1 и 2 (extend: блок «Canvas», `:173`; `renderCanvas` `:337`)

## Где в коде

- `src/renderer/canvas/Canvas.tsx` — `onDoubleClick` (`:393`, проверка плоскости `:396`, `create` `:400`), обёртка (`:480`).
- `test/unit/canvas.test.tsx` — `node` (`:136`), блок `:173`, `renderCanvas` (`:337`), подменённый `layout.apply` (`:395`–`:397`).

## Итог

- Новый test `a double click inside a Note creates nothing; a double click on the empty plane creates one Note` в
  `test/unit/canvas.test.tsx:321-337`, блок «Canvas», перед test-ом подсказки без Project. `renderCanvas` с одной Note
  `hello`; двойной клик по её textarea (`getByDisplayValue('hello')`), затем по `.react-flow__pane` в точке (700, 500).
  Среди операций `layout.apply` ровно один `create` — Note в точке (500, 300): начало Canvas сдвинуто на
  `PANE_ORIGIN` = 200. Клик по Note идёт первым, поэтому лишний `create` от него дал бы два.
- Код верен и сейчас: правки в `src/renderer/canvas/Canvas.tsx` нет. Существующие test-ы не тронуты; файл — 47 passed.
- Mutant-ы на `Canvas.tsx:396`, команда `node scripts/vitest-electron.mjs test/unit/canvas.test.tsx`:
  S25-M2 (`|| !event.target.classList.contains('react-flow__pane')` удалено) — exit 1, два `create` вместо одного;
  проверка плоскости обращена (`!` снят) — exit 1, единственный `create` от клика по Note, не в точке плоскости.
  Без mutant-а — exit 0.
