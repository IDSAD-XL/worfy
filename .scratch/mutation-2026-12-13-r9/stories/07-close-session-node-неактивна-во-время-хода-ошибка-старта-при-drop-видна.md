# Code story — mutation-2026-12-13-r9 07: Close Session Node неактивна во время хода; ошибка старта Session при drop файла остаётся видна

Kind: pr · Epic: mutation-2026-12-13-r9 · Ticket: 07 · PR: - · Language: ru

## 1. Что было не так

Node Session на Canvas делает две вещи, которые не держал ни один test. Кнопка Close неактивна, пока идёт ход агента:
main закрывает Session по `sessions.close` без условий, и ход оборвался бы вместе с ней. Файл, брошенный на Node
неработающей Session, сначала запускает Session; если старт не удался, Node показывает причину и больше ничего не
делает. Mutation testing нашёл два выживших mutant-а: M8 (`disabled: busy` → `disabled: false`) и M9 (убран ранний
выход после неудачного старта, после чего `setProblem(refused)` стирает ошибку старта). Все test-ы при этом
оставались зелёными.

- Требование: [Что происходит](../issues/07-close-session-node-неактивна-во-время-хода-ошибка-старта-при-drop-видна.md#что-происходит)

## 2. Ранний выход после неудачного старта

Code: `src/renderer/canvas/nodes/SessionNode.tsx:664-675` · key lines: 670, 674

```tsx
  const attachDropped = async (files: readonly File[]): Promise<void> => {
    if (readOnly !== null) return setProblem(readOnly)
    setProblem(null)
    const read = await readFiles(files, 'dropped', room())
    // Nothing to attach: no reason to start the Session.
    const sessionId = read.sources.length === 0 ? null : await ensure()
    if (read.sources.length > 0 && sessionId === null) return
    const outcome = sessionId === null ? { results: [], refused: read.refused } : await checkFiles(read, sessionId, invoke)
    const { taken, problem: refused } = takeAttached(outcome, room())
    if (taken.length > 0) changeChips((current) => [...current, ...taken.map((attachment) => ({ key: nextKey.current++, attachment }))])
    setProblem(refused)
  }
```

- Что делает: `ensure()` при неудачном старте сам пишет причину в строку ошибки Node и отвечает `null`; строка 670
  выходит, пока эту причину ничто не перезаписало. Код не менялся: новый test на нём зелёный.
- Почему здесь: Ticket называет строку 670 местом выжившего mutant-а M9.
- Без него: код идёт дальше, `takeAttached` отвечает `problem: null`, строка 674 стирает ошибку старта — файл пропал,
  а Node молчит.
- Требование: [Что происходит, п. 2](../issues/07-close-session-node-неактивна-во-время-хода-ошибка-старта-при-drop-видна.md#что-происходит)
- Риски и пробелы test-ов: test берёт один текстовый файл; смесь из файла, отказанного до старта, и файла, ради
  которого Session стартует, не проверена — Ticket её не просит.

## 3. Close неактивна во время хода

Code: `src/renderer/canvas/nodes/SessionNode.tsx:711-718` · key lines: 717

```tsx
        ...(busy ? [{ label: 'Interrupt', testId: 'session-node-interrupt', run: () => act(() => invoke('agent.interrupt', { sessionId: view.sessionId })) }] : []),
        {
          label: 'Close',
          testId: 'session-node-close',
          run: () => act(() => invoke('sessions.close', { nodeId: id })),
          hint: busy ? 'Interrupt the turn before closing the Session' : 'Close the Session; the Node stays',
          disabled: busy,
        },
```

- Что делает: пока Session в состоянии `busy`, кнопка Close получает атрибут `disabled`, а её подсказка просит
  сначала прервать ход. Код не менялся.
- Почему здесь: Ticket называет строку 717 местом выжившего mutant-а M8.
- Без него: Close нажимается во время хода, main закрывает Session без условий, ход обрывается.
- Требование: [Что происходит, п. 1](../issues/07-close-session-node-неактивна-во-время-хода-ошибка-старта-при-drop-видна.md#что-происходит)
- Риски и пробелы test-ов: проверена кнопка в заголовке; Close в меню «⋯» узкого заголовка при `busy` не
  проверена — Ticket её не просит.

## 4. Два новых test-а

Code: `test/unit/session-node-drop.test.tsx:376-404` · key lines: 378, 386, 394, 397, 402

```tsx
  it('a Session that does not start: the Node keeps saying why, and nothing is attached', async () => {
    views = []
    startAnswer = () => Promise.resolve({ ok: false, error: 'cannot start' })
    const node = await mount({ origin: 'worfy', sessionId: SAVED }, 'finished')
    await drop(node, [text()])
    await vi.waitFor(() => expect(called('sessions.start')).toHaveLength(1))
    // Let the drop finish: whatever it does after the failed start happens before the check.
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 20))
    })
    expect(screen.getByTestId('session-node-error').textContent).toBe('cannot start')
    expect(called('agent.attach')).toEqual([])
    expect(chips()).toHaveLength(0)
  })
})

describe('Close of a Session whose turn runs', () => {
  it('is inactive and says why, and a click does not close the Session', async () => {
    views = [{ ...view('live-1'), state: 'busy' }]
    await mount({ origin: 'worfy' }, 'busy')
    const close = screen.getByRole('button', { name: 'Close' })
    expect(close).toHaveProperty('disabled', true)
    expect(close.getAttribute('title')).toBe('Interrupt the turn before closing the Session')
    await act(async () => {
      fireEvent.click(close)
    })
    expect(called('sessions.close')).toEqual([])
  })
})
```

- Что делает: первый test роняет старт Session, бросает файл и после того, как drop доработал, требует видимую
  ошибку «cannot start» без `agent.attach` и без chip-ов. Второй монтирует Node работающей Session в состоянии
  `busy`, находит Close по роли и имени и требует неактивную кнопку с подсказкой и ни одного `sessions.close`
  после клика.
- Почему здесь: Ticket просит test-ы в этом файле: M9 — в блоке drop на неработающую Session, M8 — новым блоком
  или рядом с test-ами Close.
- Без него: оба mutant-а проходят незамеченными.
- Требование: [Готово, когда](../issues/07-close-session-node-неактивна-во-время-хода-ошибка-старта-при-drop-видна.md#готово-когда)
- Риски и пробелы test-ов: пауза в 20 ms — тот же приём, что у test-а read-only drop этого файла. После
  `sessions.start` stub-ы отвечают только через Promise, и одна macrotask дожидается всех их; без паузы ошибка с
  mutant-ом могла бы ещё не стереться к моменту проверки.

## 5. Как проверено

- Без mutant-а: `node scripts/vitest-electron.mjs test/unit/session-node-drop.test.tsx` — exit 0, 31 passed.
- Mutant M8 (`disabled: busy` → `disabled: false`): та же команда — exit 1, красный только test Close.
- Mutant M9 (убрана строка 670): та же команда — exit 1, красный только test неудачного старта (строки ошибки нет).
- `pnpm typecheck` — exit 0; `pnpm lint` — exit 0.

## Проверить себя

1. Почему test неудачного старта ждёт, пока drop доработает, а не проверяет ошибку сразу, как только она появилась?
   Ответ: с mutant-ом M9 ошибка старта сначала появляется (её пишет `ensure`), а стирается позже, на строке 674;
   проверка в момент появления была бы зелёной и с mutant-ом.
   Строки: `src/renderer/canvas/nodes/SessionNode.tsx:670-674`, `test/unit/session-node-drop.test.tsx:381-386`
2. Почему клик по Close не должен доходить до main, если main сам мог бы отказать закрытию во время хода?
   Ответ: main закрывает Session по `sessions.close` без условий; единственная защита хода — неактивная кнопка на
   Node.
   Строки: `src/renderer/canvas/nodes/SessionNode.tsx:715-717`
