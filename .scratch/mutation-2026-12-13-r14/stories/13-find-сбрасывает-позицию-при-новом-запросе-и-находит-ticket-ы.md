# Code story — mutation-2026-12-13-r14 13: ⌘F на Canvas сбрасывает позицию при новом запросе и находит заголовки Ticket-ов

Kind: pr · Epic: mutation-2026-12-13-r14 · Ticket: 13 · PR: - · Language: ru

## 1. Что было не так

Строка поиска ⌘F на Canvas (`src/renderer/find/CanvasFind.tsx`) держит две вещи, которые test-ы не видели. Правка
запроса сбрасывает текущую позицию (`setCurrent(-1)` в `onChange`), и Ticket-ы модели Workflow попадают в документы
поиска. Выжили два mutant-а: S27-M1 (сброс удалён) и S27-M2 (`tickets: []`). Единственный test файла правит запрос и
сразу жмёт Enter, а `useWorkflow` не подменяет — модели Workflow в нём нет. Ticket — только test-ы; код верен, правки
кода нет.

- Требование: [Что происходит](../issues/13-find-сбрасывает-позицию-при-новом-запросе-и-находит-ticket-ы.md#что-происходит)

## 2. Подмена `useWorkflow` с моделью по умолчанию «нет»

Code: `test/unit/canvas-find-transcripts.test.tsx:13-18` · key lines: 14, 17

```tsx
// The workflow model of the Project; by default none, as before main answers.
const workflow = vi.hoisted(() => ({ entry: { model: undefined, error: undefined } as WorkflowEntry }))
vi.mock('../../src/renderer/workflow/useWorkflow', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../src/renderer/workflow/useWorkflow')>()),
  useWorkflow: () => workflow.entry,
}))
```

- Что делает: `useWorkflow` отдаёт значение из `vi.hoisted`; по умолчанию модели нет — как в настоящем hook-е до ответа
  main. `afterEach` возвращает это значение.
- Почему здесь: ticket, «Что делаем», п. 2 — подмена через `vi.hoisted`, чтобы test про transcript-ы дал тот же ответ.
- Без него: test не может дать CanvasFind модель с Ticket-ом, и S27-M2 не виден.
- Требование: [Что делаем](../issues/13-find-сбрасывает-позицию-при-новом-запросе-и-находит-ticket-ы.md#что-делаем)
- Риски и пробелы test-ов: подмена возвращает один и тот же объект на каждой отрисовке; обновление модели во время
  открытой строки (delta `workflow.changed`) здесь не проверено.

## 3. Правка запроса сбрасывает позицию

Code: `test/unit/canvas-find-transcripts.test.tsx:93-102` · key lines: 100, 101

```tsx
  it('drops the position of the old query as soon as the query is edited', () => {
    says('a', 'a pear')
    says('b', 'a plum')
    const input = openBar()
    fireEvent.change(input, { target: { value: 'pear' } })
    fireEvent.keyDown(input, { key: 'Enter' })
    expect(shown()).toEqual(['1 of 1', 'node-a'])
    fireEvent.change(input, { target: { value: 'plum' } })
    expect(shown()).toEqual(['1 match', ''])
  })
```

- Что делает: находит `pear` с Enter («1 of 1», `node-a`), затем меняет запрос на `plum` без Enter и требует счётчик
  «1 match» и пустой `data-current-node`.
- Почему здесь: ticket, «Что делаем», п. 1.
- Без него: с mutant-ом S27-M1 строка держит старую позицию — «1 of 1» и рамку на `node-b`, и первый Enter нового
  запроса пропускает первое совпадение.
- Требование: [Что делаем](../issues/13-find-сбрасывает-позицию-при-новом-запросе-и-находит-ticket-ы.md#что-делаем)
- Риски и пробелы test-ов: проверен только ввод в поле; сброс позиции при смене выделения (scope) — другая ветка кода,
  здесь не трогается.

## 4. Заголовок Ticket-а находится

Code: `test/unit/canvas-find-transcripts.test.tsx:104-114` · key lines: 112, 113

```tsx
  it('finds the title of a Ticket of the workflow model', () => {
    workflow.entry = {
      model: { error: null, epics: [{ epic: 'e', title: null }], tickets: [{ epic: 'e', num: 7, title: 'Pear ticket' }] } as unknown as WorkflowModel,
      error: undefined,
    }
    const input = openBar()
    fireEvent.change(input, { target: { value: 'pear ticket' } })
    fireEvent.keyDown(input, { key: 'Enter' })
    expect(screen.getByTestId('find-count').textContent).toBe('1 of 1')
    expect(screen.getByTestId('canvas-find').getAttribute('data-current-field')).toBe('ticket')
  })
```

- Что делает: даёт модель с одним Ticket-ом «Pear ticket», ищет `pear ticket` с Enter и требует «1 of 1» и поле
  совпадения `ticket`.
- Почему здесь: ticket, «Что делаем», п. 2.
- Без него: с mutant-ом S27-M2 ⌘F никогда не находит Ticket-ы — счётчик «No matches».
- Требование: [Что делаем](../issues/13-find-сбрасывает-позицию-при-новом-запросе-и-находит-ticket-ы.md#что-делаем)
- Риски и пробелы test-ов: модель приведена через `as unknown as WorkflowModel` и несёт только поля, которые читает
  `findDocs`; модель с `error` не `null` здесь не проверена.

## 5. Как проверено

`node scripts/vitest-electron.mjs test/unit/canvas-find-transcripts.test.tsx`: с mutant-ом S27-M1 (`setCurrent(-1)`
удалён из `onChange`) — exit 1, красный только test шага 3; с mutant-ом S27-M2 (`tickets: []`) — exit 1, красный
только test шага 4; с третьим mutant-ом (`field: 'node'` у Ticket-а в `findDocs`, `search-index.ts`) — exit 1, test
шага 4. Без mutant-ов файл и `test/unit/palette-new-browser.test.tsx` — exit 0, 6 test-ов. `pnpm typecheck`,
`pnpm lint` — exit 0.

## Проверить себя

1. Почему старый test файла не ловил удаление `setCurrent(-1)`?
   Ответ: его helper после каждой правки запроса сразу жмёт Enter; без сброса позиция всё равно попадает на совпадение
   нового запроса, а что видно до Enter, он не смотрит.
   Строки: `test/unit/canvas-find-transcripts.test.tsx:100-101`
2. Зачем подмена `useWorkflow` по умолчанию отдаёт «нет модели», а не модель с пустыми списками?
   Ответ: так test про transcript-ы видит то же, что и до подмены, и его ответ не меняется — ticket запрещает менять
   существующий test.
   Строки: `test/unit/canvas-find-transcripts.test.tsx:13-14`
