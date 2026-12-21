# Code story — mutation-2026-12-13-r14 10: двойной клик внутри Node не создаёт новую Note; на пустом Canvas — создаёт

Kind: pr · Epic: mutation-2026-12-13-r14 · Ticket: 10 · PR: - · Language: ru

## 1. Что было не так

Прогон mutation testing нашёл выжившего mutant-а S25-M2 в `onDoubleClick` Canvas
(`src/renderer/canvas/Canvas.tsx:396`): часть условия `|| !event.target.classList.contains('react-flow__pane')` можно
удалить, и test-ы остаются зелёными. Тогда двойной клик внутри любой Node — например, чтобы выделить слово в Note —
создаёт на этом месте новую пустую Note. Ни один test Canvas двойной клик не делал. Ticket — только test; код верен,
правки кода нет.

- Требование: [Что происходит](../issues/10-двойной-клик-внутри-node-не-создаёт-note.md#что-происходит)

## 2. Двойной клик по тексту Note, затем по плоскости — ровно один `create`, в точке плоскости

Code: `test/unit/canvas.test.tsx:322-333` · key lines: 324, 327, 329, 332

```tsx
    const canvas = await renderCanvas('double-click-0000', [node('n1', 'note', 0, { text: 'hello' })])
    try {
      fireEvent.doubleClick(screen.getByDisplayValue('hello'))
      const pane = document.querySelector('.react-flow__pane') as HTMLElement
      expect(pane).not.toBeNull()
      fireEvent.doubleClick(pane, { clientX: 700, clientY: 500 })
      // The Note's double click went out first: had it created a Note, there would be two creates.
      await waitFor(() => expect(canvas.sent.filter((op) => op.op === 'create')).toHaveLength(1))
      // The pane's point (700, 500) is (500, 300) on a Canvas whose origin sits PANE_ORIGIN pixels in.
      expect(canvas.sent.filter((op) => op.op === 'create')).toEqual([
        { op: 'create', node: expect.objectContaining({ kind: 'note', x: 700 - PANE_ORIGIN, y: 500 - PANE_ORIGIN }) },
      ])
```

- Что делает: рисует Canvas с одной Note `hello` над подменённым main, делает двойной клик по полю текста Note (его
  человек видит со словом `hello`), затем по пустой плоскости в точке (700, 500). Среди операций `layout.apply`
  ровно один `create`, это Note в точке (500, 300) Canvas.
- Почему здесь: Ticket называет файл, блок «Canvas» и helper `renderCanvas`, который возвращает все отправленные
  операции; почему клик по Node принадлежит Node, записано в комментарии кода `Canvas.tsx:395`.
- Без него: с S25-M2 клик по Note отправляет второй `create`, и ни один test этого не видит. С обращённой проверкой
  плоскости (`!` снят) единственный `create` идёт от клика по Note, в точке (-200, -200), и test тоже красный.
- Требование: [Что делаем](../issues/10-двойной-клик-внутри-node-не-создаёт-note.md#что-делаем)
- Риски и пробелы test-ов: двойной клик внутри Node других видов (Card, Terminal) не проверен — только Note;
  размер новой Note и пустой текст test не проверяет, как и просит Ticket.

## 3. Как проверено

`node scripts/vitest-electron.mjs test/unit/canvas.test.tsx`: с mutant-ом S25-M2 — exit 1 (два `create` вместо
одного); с обращённой проверкой плоскости — exit 1; без mutant-ов — exit 0, 47 из 47. `pnpm typecheck`, `pnpm lint` —
exit 0.

## Проверить себя

1. Почему двойной клик по Note делается до клика по плоскости, а не после?
   Ответ: операции уходят в main асинхронно; когда первым идёт клик по Note, лишний `create` от него уже в списке к
   моменту, когда `waitFor` видит `create` плоскости, и счёт даёт два, а не один.
   Строки: `test/unit/canvas.test.tsx:324-329`
2. Зачем test сверяет координаты новой Note, если уже проверено, что `create` ровно один?
   Ответ: при обращённой проверке плоскости `create` тоже один, но от клика по Note; только точка (500, 300)
   показывает, что Note создала плоскость.
   Строки: `test/unit/canvas.test.tsx:331-333`
