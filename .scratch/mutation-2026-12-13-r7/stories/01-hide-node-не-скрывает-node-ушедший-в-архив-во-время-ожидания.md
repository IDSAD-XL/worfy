# Code story — mutation-2026-12-13-r7 01: hide_node не скрывает Node, который ушёл в архив во время ожидания Browser-ов

Kind: pr · Epic: mutation-2026-12-13-r7 · Ticket: 01 · PR: - · Language: ru

## 1. Что было не так

Tool `hide_node` MCP-сервера Canvas (`src/main/mcp/canvas-server.ts:266`) проверяет Node, ждёт ответа страниц
Browser-ов про несохранённые правки (`askBrowsersFirst`, `:275`) и проверяет Node ещё раз (`:276`). Mutant
«`id: checked().id` → `id: op.id`» убирает вторую проверку, и test-ы оставались зелёными: ни один test не менял Node
во время ожидания. С таким кодом Node, который человек убрал в архив, пока Browser-ы отвечали, всё равно становится
скрытым. Ticket — только test-ы; код верен, правки кода нет.

- Требование: [Что происходит](../issues/01-hide-node-не-скрывает-node-ушедший-в-архив-во-время-ожидания.md#что-происходит)

## 2. Node ушёл в архив во время ожидания

Code: `test/contract/canvas-tools.test.ts:523-542` · key lines: 530, 535, 538

```ts
  it('a Session Node the user archived while its Browsers answered is refused as archived and stays not hidden', async () => {
    store.apply(PROJECT, { op: 'create', node: { id: 'session:a', kind: 'session', x: 0, y: 0, w: 300, h: 120, data: { sessionId: 'a', origin: 'external', source: 'terminal', cwd: '/p' } } })
    store.apply(PROJECT, { op: 'create', node: { id: 'browser-a1', kind: 'browser', x: 0, y: 600, w: 640, h: 440, data: { profile: 'p', openedBy: 'a' } } })
    const unset = store.setBrowserKeeper(
      () => false,
      async () => {
        await new Promise((resolve) => setTimeout(resolve, 5))
        store.apply(PROJECT, { op: 'archive', batch: 'b', nodes: [{ id: 'session:a', rule: 'idle' }] })
      },
    )
    try {
      const rpc = await connect()
      const result = await rpc.call('hide_node', { id: 'session:a', hidden: true })
      expect(result.isError, textOf(result)).toBe(true)
      expect(textOf(result)).toMatch(/archived/)
      expect(nodeOf('session:a')).toMatchObject({ hidden: false })
    } finally {
      unset()
    }
  })
```

- Что делает: Node Session с Browser-ом; ответ Browser-ов кладёт Node в архив через настоящий store. `hide_node` должен
  отказать с `archived`, а в Layout у Node остаётся `hidden: false`.
- Почему здесь: Ticket называет этот файл и блок `hide_node of a Session Node`, п. 1 раздела «Что делаем».
- Без него: с mutant-ом отказ `archived` всё равно приходит (его даёт `nodeOf` внутри `apply`), но запись `hidden`
  уже сделана; только последняя строка test-а это видит.
- Требование: [Что делаем, п. 1](../issues/01-hide-node-не-скрывает-node-ушедший-в-архив-во-время-ожидания.md#что-делаем)
- Риски и пробелы test-ов: показ Node-а (`hidden: false`) во время ожидания не проверен: такая операция Browser-ы не
  спрашивает.

## 3. Node стал закреплённым во время ожидания

Code: `test/contract/canvas-tools.test.ts:544-569` · key lines: 552, 559, 565, 567

```ts
  it('a Node that became locked while the Browsers answered is refused as locked, and no hide is applied', async () => {
    store.apply(PROJECT, note('n1'))
    let waited = false
    const applied: LayoutOpInput[] = []
    const layout: CanvasLayout = {
      // After the wait the Node reads as locked; before it, as the store holds it.
      get: (projectId) => {
        const state = store.get(projectId)
        if (!waited) return state
        return { ...state, layout: { ...state.layout, nodes: state.layout.nodes.map((node) => (node.id === 'n1' ? { ...node, locked: true } : node)) } }
      },
      apply: (projectId, op) => {
        applied.push(op)
        return store.apply(projectId, op)
      },
      askBrowsersFirst: async () => {
        await new Promise((resolve) => setTimeout(resolve, 5))
        waited = true
      },
    }
    const rpc = await connect(context({ layout }))
    await refused(rpc, 'hide_node', { id: 'n1', hidden: true }, /locked/)
    expect(waited).toBe(true)
    expect(applied.filter((op) => op.op === 'hide')).toEqual([])
    expect(nodeOf('n1')).toMatchObject({ hidden: false })
  })
```

- Что делает: свой `CanvasLayout` поверх настоящего store; после ожидания `get` отдаёт Node с `locked: true`.
  `hide_node` должен отказать с `locked`, и операция `hide` до `apply` не доходит.
- Почему здесь: Ticket, п. 2: операции, которая меняет `locked`, сегодня нет, поэтому закреплённость подставляет
  `get`; tool отвечает за эту проверку сам.
- Без него: с mutant-ом второй проверки нет, `hide` записан, и tool отвечает успехом.
- Требование: [Что делаем, п. 2](../issues/01-hide-node-не-скрывает-node-ушедший-в-архив-во-время-ожидания.md#что-делаем)
- Риски и пробелы test-ов: `hidden: false` (показать) закреплённого Node-а после ожидания не проверен: tool его
  разрешает.

## 4. Как проверено

`node scripts/vitest-electron.mjs test/contract/canvas-tools.test.ts`: с mutant-ом «`id: checked().id` → `id: op.id`»
— exit 1, красные оба новых test-а; с mutant-ом «ожидание без `await`» — exit 1, красные оба новых и существующий test
на `:496`; без mutant-ов — exit 0, 56 passed, 2 skipped. `pnpm typecheck`, `pnpm lint` — exit 0.

## Проверить себя

1. Почему в первом test-е мало проверить отказ `archived`?
   Ответ: с mutant-ом отказ тоже приходит — его бросает `nodeOf` после `layout.apply`; запись `hidden` уже сделана,
   и только `hidden: false` в Layout отличает верный код.
   Строки: `test/contract/canvas-tools.test.ts:535-538`
2. Зачем во втором test-е свой `CanvasLayout`, а не настоящий store?
   Ответ: в store нет операции, которая делает Node закреплённым; `get` после ожидания подставляет `locked: true`,
   а `apply` записывает операции, чтобы проверить, что `hide` не дошёл.
   Строки: `test/contract/canvas-tools.test.ts:548-561`
