# 04 — Шаг без revision не устаревает от старых чужих правок

Type: task
Status: done 2026-12-13T08:51Z
PR: #3027
Blocked by: —
Source: [spec.md](../spec.md), раздел «Выжившие — MED», находка M4

Кто: агент. Глубина review — `low`.

## Что происходит

На коммите `b6e5df1a4` у каждого шага history Canvas-а есть метка `Mark` (`src/renderer/canvas/history.ts:337`). Метка
следит за правками других экранов: если такая правка задела Node-ы шага, ⌘Z отвечает `'skipped'`. При создании
(`:340`) и после undo/redo (`moved`, `:359`) метка вызывает `catchUp` (`:369`) и догоняет правки, которые пришли раньше
ответа main. Чтобы отличить такие правки от старых, ей нужна revision Layout-а из ответа канала. Ответ без неё
(`SendAnswer` допускает `undefined`, `:54`; `revisionOf`, `:60`) `catchUp` пропускает: `:370` —
`if (this.revision === undefined) return`.

Выживший mutant: убран ранний выход на `:370`. Test-ы остаются зелёными: канал блока `history: changes made on
another screen` (`test/unit/history.test.ts:811`, `mine`, `:819`) всегда отвечает с revision. С таким кодом `see`
(`:353`) без revision не отсекает старые правки, и свежий шаг сразу устаревает от чужих правок того же Node-а,
сделанных до него. ⌘Z отвечает `'skipped'`, и удалённый Node не возвращается.

## Что делаем

Добавить test в `test/unit/history.test.ts`, в блок `:811`, по образцу test-а `:1019` («another screen's change made
before the step does not make it out of date»), но через канал, который применяет операцию так же, как `mine`, и
отвечает `undefined` (без revision): `make('n', 0)`, `other({ op: 'move', id: 'n', x: 0, y: 100 })`, потом
`applyRecorded(SCREENS, { op: 'move', id: 'n', x: 0, y: 300 }, thatChannel)` → `await steps().undo()` равно `true`, и
`place('n')` равно `{ x: 0, y: 100 }`.

Если test покажет, что код и сейчас неверен, код исправляется в том же PR, и это записывается в «Итог».

## Готово, когда

- [ ] Новый test в `test/unit/history.test.ts`: с mutant-ом «убрать `if (this.revision === undefined) return`»
      (`src/renderer/canvas/history.ts:370`) он красный, без mutant-а — зелёный. Исполнитель ставит mutant в своём
      worktree, запускает test (`node scripts/vitest-electron.mjs test/unit/history.test.ts`), снимает mutant
      (`git checkout -- src/renderer/canvas/history.ts`) и записывает оба exit code как evidence.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/unit/history.test.ts` exit 1 with mutant M4 (early return removed at history.ts:370), exit 0 without it · mac - · 84730db2ec07c326e0e25c8752e19c06bae440c6
- [ ] Ни один существующий test не изменён; остальные test-ы файла зелёные.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/unit/history.test.ts` exit 0 (59 of 59; diff only adds one test) · mac - · 84730db2ec07c326e0e25c8752e19c06bae440c6
- [ ] `pnpm lint`, `pnpm typecheck` — exit 0; `ci-ok` зелёный на head PR.

## Тесты

- `test/unit/history.test.ts` — критерии 1 и 2 (extend: блок `history: changes made on another screen`, `:811`; образец `:1019`)

## Где в коде

- `src/renderer/canvas/history.ts` — `SendAnswer` (`:54`), `revisionOf` (`:60`), `Mark` (`:337`), `see` (`:353`), `catchUp` (`:369`), ранний выход (`:370`), `applyRecorded` (`:782`).
- `test/unit/history.test.ts` — блок (`:811`), канал `mine` (`:819`), test-образец (`:1019`).

## Итог

- Новый test в `test/unit/history.test.ts:1027`, сразу после test-а-образца, в блоке `history: changes made on
  another screen`. Канал `blind` объявлен внутри test-а: применяет операцию в store с id этого экрана, как `mine`,
  и отвечает `undefined`. Существующие test-ы и код не менялись. Код и сейчас верен: без mutant-ов файл зелёный,
  59 из 59, exit 0.
- Mutant M4 (убран `if (this.revision === undefined) return`, `src/renderer/canvas/history.ts:370`) — exit 1,
  падает только новый test.
- Ещё два mutant-а, оба красные (exit 1): `revisionOf(answer) ?? 0` в `applyRecorded` (`:807`) — падает новый test;
  `this.revision !== undefined` вместо `=== undefined` (`:370`) — падают новый test и test «another screen's change
  that reaches this one before main's answer to the step still makes it out of date».
- `pnpm typecheck`, `pnpm lint` — exit 0. `ci-ok` на head PR не ждали: его ждёт Orchestrator.
- Code story: [stories/04](../stories/04-шаг-без-revision-не-устаревает-от-старых-чужих-правок.md).
