# 07 — тег сохраняется, когда человек уходит из поля без Enter; Pin двигает только незакреплённые Node

Type: task
Status: done 2026-12-21T02:47Z
PR: #3193
Blocked by: —
Source: [spec.md](../spec.md), раздел «Выжившие — MED», находки S27-M14 и S27-M15

Кто: агент. Глубина review — `low`.

## Что происходит

На коммите `d2e77091b` selection toolbar (панель над выделенными Node на Canvas,
`src/renderer/canvas/overlays/SelectionToolbar.tsx`) умеет добавить тег и закрепить выделение на экране.

- Тег (`TagsSection`, `:155`): «Add tag» открывает поле «New tag»; `submit` (`:162`) шлёт операции тега
  (`addTagOps`, `:166`). Поле отправляет тег по Enter и когда теряет фокус: `onBlur={() => { submit(); setAdding(false) }}`
  (`:201`–`:203`).
- Pin (`PinSection`, `:129`): если закреплено не всё, закрепляются только незакреплённые Node:
  `nodes.filter((node) => !node.pinned).map((node) => pinOp(node, viewport, size))` (`:139`). `pinOp` переводит
  координаты Canvas в экранные; main применяет `pin` как дано (`src/main/layout/store.ts:260`).

Выжившие mutant-ы:

- S27-M14: `submit()` удалён из `onBlur`. Тег, набранный и оставленный кликом в другое место (без Enter), пропадает.
- S27-M15: `.filter((node) => !node.pinned)` удалён. Pin на смешанном выделении пересчитывает уже закреплённую Node из
  её экранных x/y как из координат Canvas: она прыгает и меняет масштаб.

Весь toolbar на React Flow рисует только `test/unit/show-family-toolbar.test.tsx` (там — «Show family»); операции Layout
он не проверяет.

## Что делаем

Добавить блок test-ов в `test/unit/show-family-toolbar.test.tsx`. Helper-ы файла: `layoutNode` (`:35`), `flowNode`
(`:36`), подмена `ResizeObserver` (`:45`). Операции ловит `LayoutOpsContext.Provider` с `apply: vi.fn(…)`
(`src/renderer/canvas/useLayout.ts:148`), как в `test/unit/browser-layer.test.tsx:84`.

1. S27-M14. Выделена одна Note; клик «Add tag», ввести `plan` в textbox «New tag», `fireEvent.blur` → `apply` получил
   операцию тега, которая добавляет `plan` этой Note (как её строит `addTagOps`). С mutant-ом вызовов нет.
2. S27-M15. Выделены закреплённая `a` (`pinned: true`) и незакреплённая `b`, viewport с zoom 2; клик Pin (role button,
   его подпись на экране) → все операции `apply` — только для `b`. С mutant-ом есть операция и для `a`.

Если test покажет, что код и сейчас неверен, код исправляется в том же PR, и это записывается в «Итог».

## Готово, когда

- [ ] Новые test-ы в `test/unit/show-family-toolbar.test.tsx`: каждый красный со своим mutant-ом и зелёный без него —
      S27-M14 «`submit()` удалён из `onBlur`» (`src/renderer/canvas/overlays/SelectionToolbar.tsx:202`), S27-M15
      «удалён `.filter((node) => !node.pinned)`» (`:139`). Исполнитель ставит каждый mutant отдельно в своём worktree,
      запускает test-ы (`node scripts/vitest-electron.mjs test/unit/show-family-toolbar.test.tsx`), снимает mutant
      (`git checkout -- src/renderer/canvas/overlays/SelectionToolbar.tsx`) и записывает exit code с mutant-ом и без как
      evidence.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/unit/show-family-toolbar.test.tsx` exit 0; with S27-M14 (submit() removed from onBlur) exit 1; with S27-M15 (filter of unpinned removed) exit 1 · mac - · c53445d1506a4884474676bfa88d888448abcec4
- [ ] Test-ы нажимают кнопки и вводят текст по ролям и подписям; ни один существующий test не изменён; остальные
      test-ы файла, `test/unit/show-family.test.tsx` и `test/unit/linked-read-only.test.tsx` зелёные.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/unit/show-family-toolbar.test.tsx test/unit/show-family.test.tsx test/unit/linked-read-only.test.tsx` exit 0 · mac - · c53445d1506a4884474676bfa88d888448abcec4
- [ ] `pnpm lint`, `pnpm typecheck` — exit 0; `ci-ok` зелёный на head PR.

## Тесты

- `test/unit/show-family-toolbar.test.tsx` — критерии 1 и 2 (extend: новый блок; `layoutNode` `:35`, `flowNode` `:36`)
- `test/unit/show-family.test.tsx`, `test/unit/linked-read-only.test.tsx` — критерий 2 (без изменений)

## Где в коде

- `src/renderer/canvas/overlays/SelectionToolbar.tsx` — `PinSection` (`:129`, отбор `:139`), `TagsSection` (`:155`, `submit` `:162`, `onBlur` `:201`–`:203`).
- `src/renderer/canvas/useLayout.ts` — `LayoutOpsContext` (`:148`).
- `src/main/layout/store.ts` — применение `pin` (`:260`).
- `test/unit/show-family-toolbar.test.tsx` — `layoutNode` (`:35`), `flowNode` (`:36`), блок `:65`.

## Итог

- Новый блок «Tags and Pin in the selection toolbar» в `test/unit/show-family-toolbar.test.tsx` (`:94`): toolbar на
  React Flow внутри `LayoutOpsContext.Provider` с `apply: vi.fn(…)`. Test «adds the typed tag when the person leaves the
  New tag field without Enter» (`:110`): «Add tag», `plan` в textbox «New tag», `fireEvent.blur` → ровно одна операция
  `{ op: 'tag', id: 'note:n', add: ['plan'] }`, поле закрыто. Test «pins only the unpinned Nodes of a mixed selection»
  (`:120`): закреплённая `note:a` и незакреплённая `note:b`, zoom 2, кнопка «Pin» → одна операция `pin` для `note:b`
  с `w: 400`, `h: 200`.
- Код верен и сейчас: правки в `src/renderer/canvas/overlays/SelectionToolbar.tsx` нет. Существующий test файла не тронут.
- Mutant S27-M14 (`submit()` убран из `onBlur`, `SelectionToolbar.tsx:202`) — exit 1, красный только test тега.
  Mutant S27-M15 (`.filter((node) => !node.pinned)` убран, `:139`) — exit 1, красный только test Pin. Без mutant-а —
  exit 0 (3 passed); вместе с `show-family.test.tsx` и `linked-read-only.test.tsx` — exit 0.
- `pnpm typecheck` — exit 0, `pnpm lint` — exit 0. `ci-ok` на head PR — ждёт Orchestrator.
