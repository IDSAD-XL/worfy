# Code story — mutation-2026-12-13-r14 07: тег сохраняется, когда человек уходит из поля без Enter; Pin двигает только незакреплённые Node

Kind: pr · Epic: mutation-2026-12-13-r14 · Ticket: 07 · PR: - · Language: ru

## 1. Что было не так

Selection toolbar (панель над выделенными Node на Canvas) добавляет тег и закрепляет выделение на экране. Два её
правила не держал ни один test. Mutation testing нашёл два выживших mutant-а: S27-M14 убирает `submit()` из `onBlur`
поля «New tag», и тег, набранный и оставленный кликом в другое место, пропадает; S27-M15 убирает отбор
незакреплённых Node перед Pin, и уже закреплённая Node пересчитывается из своих экранных координат как из координат
Canvas — она прыгает и меняет масштаб. Единственный test, который рисует весь toolbar, проверял только «Show family».

- Требование: [Что происходит](../issues/07-тег-сохраняется-по-уходу-из-поля-pin-только-незакреплённых.md#что-происходит)

## 2. Правила, которые охраняют test-ы

Code: `src/renderer/canvas/overlays/SelectionToolbar.tsx:136-140` · key lines: 139

```tsx
    // Converted through the viewport and the Canvas size of this moment (pinning.ts).
    const viewport = flow.getViewport()
    const size = canvasSizeOf(store.getState())
    const list = allPinned ? nodes.map((node) => unpinOp(node, viewport, size)) : nodes.filter((node) => !node.pinned).map((node) => pinOp(node, viewport, size))
    void applyAll(ops, list)
```

- Что делает: когда закреплено не всё выделение, Pin строит операцию `pin` только для незакреплённых Node; `pinOp`
  переводит их координаты Canvas в экранные через viewport. Второе правило — `onBlur` поля «New tag»
  (`SelectionToolbar.tsx:201-204`): сначала `submit()`, потом поле закрывается. Код не менялся: новые test-ы на нём
  зелёные.
- Почему здесь: Ticket называет эти строки местами выживших mutant-ов S27-M14 и S27-M15; почему тег сохраняется
  именно по уходу из поля, а не только по Enter, — not recorded.
- Без него: закреплённая Node на смешанном выделении получает `pin` с уже экранными x/y, умноженными на zoom ещё раз,
  а тег без Enter теряется молча.
- Требование: [Что происходит](../issues/07-тег-сохраняется-по-уходу-из-поля-pin-только-незакреплённых.md#что-происходит)
- Риски и пробелы test-ов: Unpin (`allPinned`) и уход из пустого поля «New tag» своих test-ов здесь не получили;
  Ticket их не просит.

## 3. Два новых test-а

Code: `test/unit/show-family-toolbar.test.tsx:110-126` · key lines: 115, 116, 121, 125

```tsx
  it('adds the typed tag when the person leaves the New tag field without Enter', async () => {
    const apply = drawToolbar([flowNode('note:n', 'note', [], 0, true)])
    fireEvent.click(screen.getByRole('button', { name: 'Add tag' }))
    const field = screen.getByRole('textbox', { name: 'New tag' })
    fireEvent.change(field, { target: { value: 'plan' } })
    fireEvent.blur(field)
    await waitFor(() => expect(sent(apply)).toEqual([{ op: 'tag', id: 'note:n', add: ['plan'] }]))
    expect(screen.queryByRole('textbox', { name: 'New tag' })).toBeNull()
  })

  it('pins only the unpinned Nodes of a mixed selection, leaving the pinned one where it is', async () => {
    const pinned: Node = { ...flowNode('note:a', 'note', [], 0, true), data: { node: { ...layoutNode('note:a', 'note', []), pinned: true } } }
    const apply = drawToolbar([pinned, flowNode('note:b', 'note', [], 300, true)], { x: 0, y: 0, zoom: 2 })
    fireEvent.click(screen.getByRole('button', { name: 'Pin' }))
    await waitFor(() => expect(sent(apply).length).toBeGreaterThan(0))
    expect(sent(apply)).toEqual([expect.objectContaining({ op: 'pin', id: 'note:b', pinned: true, w: 400, h: 200 })])
  })
```

- Что делает: toolbar рисуется на React Flow внутри `LayoutOpsContext.Provider` (helper `drawToolbar`, `:95`), и
  операции, которые он шлёт в main, ловит `apply: vi.fn(…)`. Первый test вводит тег и уводит фокус без Enter: ждёт
  ровно одну операцию `tag` для этой Note и закрытое поле. Второй жмёт «Pin» на смешанном выделении при zoom 2: ждёт
  ровно одну операцию `pin`, для `note:b`, с размером, умноженным на zoom.
- Почему здесь: Ticket просит новый блок в этом файле — единственном, где весь toolbar рисуется на React Flow — и
  ловить операции через `LayoutOpsContext.Provider`, как `test/unit/browser-layer.test.tsx`.
- Без него: любое из двух ослаблений проходит незамеченным.
- Требование: [Готово, когда](../issues/07-тег-сохраняется-по-уходу-из-поля-pin-только-незакреплённых.md#готово-когда)
- Риски и пробелы test-ов: точные экранные x/y операции `pin` test не сверяет, только размер; перевод координат
  держат test-ы `pinning.ts`.

## 4. Как проверено

- Без mutant-а: `node scripts/vitest-electron.mjs test/unit/show-family-toolbar.test.tsx` — exit 0, 3 passed.
- Mutant S27-M14 (`submit()` убран из `onBlur`): та же команда — exit 1, красный только test тега.
- Mutant S27-M15 (`.filter((node) => !node.pinned)` убран): та же команда — exit 1, красный только test Pin.
- `node scripts/vitest-electron.mjs test/unit/show-family-toolbar.test.tsx test/unit/show-family.test.tsx test/unit/linked-read-only.test.tsx`
  — exit 0; `pnpm typecheck` — exit 0; `pnpm lint` — exit 0.

## Проверить себя

1. Почему test Pin проверяет весь список операций, а не только то, что среди них есть операция для `note:b`?
   Ответ: mutant S27-M15 тоже шлёт операцию для `note:b`; его выдаёт только лишняя операция для закреплённой `note:a`.
   Строки: `src/renderer/canvas/overlays/SelectionToolbar.tsx:139`, `test/unit/show-family-toolbar.test.tsx:125`
2. Зачем в test-е тега `waitFor`, а не проверка сразу после `blur`?
   Ответ: операции уходят через `applyAll`, который ждёт `grouped(…)` асинхронно; вызов `apply` может прийти позже
   события.
   Строки: `src/renderer/canvas/overlays/SelectionToolbar.tsx:67-71`, `test/unit/show-family-toolbar.test.tsx:116`
