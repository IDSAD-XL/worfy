# Code story — mutation-2026-12-13-r6 06: Новый mount Canvas не повторяет старый Re-pack

Kind: pr · Epic: mutation-2026-12-13-r6 · Ticket: 06 · PR: - · Language: ru

## 1. Что было не так

Команда палитры Re-pack кладёт в store запрос с растущим номером `seq`, а Canvas выполняет его через
`useRepackRequests`. Новый mount не должен повторять запрос, который уже лежал в store до него. Mutant
`request.seq <= handled.current` → `<` выживал: единственный test Re-pack монтировал hook до первого запроса и проверял
только новые запросы. С таким кодом каждый новый mount Canvas заново выполнял бы последний Re-pack, и рамки Epic-ов
двигались бы без команды.

- Требование: [Что происходит](../issues/06-новый-mount-canvas-не-повторяет-старый-re-pack.md#что-происходит)

## 2. Правило, которое держит новый test

Code: `src/renderer/canvas/sources/epics.ts:340-347` · key lines: 342, 344

```ts
export function useRepackRequests(projectId: string, run: () => Promise<void>): void {
  const request = useEpicsUi((state) => state.repack)
  const handled = useRef(useEpicsUi.getState().repack?.seq ?? 0)
  useEffect(() => {
    if (!request || request.projectId !== projectId || request.seq <= handled.current) return
    handled.current = request.seq
    void run()
  }, [request, projectId, run])
```

- Что делает: при mount-е запоминает номер запроса, который уже лежит в store, и выполняет `run` только для запроса с
  большим номером.
- Почему здесь: Ticket называет `handled` (`:342`) и границу (`:344`) в разделе файлов; код не менялся, его держит
  новый test.
- Без него: `<` вместо `<=` пропускает запрос с номером, равным запомненному, и новый mount выполняет старый Re-pack.
- Требование: [Что происходит](../issues/06-новый-mount-canvas-не-повторяет-старый-re-pack.md#что-происходит)
- Риски и пробелы test-ов: вызов из `CanvasMenu.tsx` (`:49`) этим test-ом не проверяется — test зовёт hook напрямую.

## 3. Test: mount после запроса не выполняет его, следующий запрос — выполняет

Code: `test/unit/palette-commands.test.tsx:342-351` · key lines: 344, 347, 349

```ts
  it('a Canvas mounted after a Re-pack request does not run that old request again, only the next one (mutation-2026-12-13-r6/06)', async () => {
    // A new mount (going to the Canvas, switching the Project) must not move the Epic frames without a command.
    requestRepack('p1')
    const fresh = vi.fn(() => Promise.resolve())
    renderHook(() => useRepackRequests('p1', fresh))
    expect(fresh).not.toHaveBeenCalled()
    act(() => requestRepack('p1'))
    await waitFor(() => expect(fresh).toHaveBeenCalledTimes(1))
    expect(fresh).toHaveBeenCalledTimes(1)
  })
```

- Что делает: кладёт запрос до mount-а, монтирует hook и требует, чтобы `fresh` не был вызван; затем новый запрос
  должен вызвать `fresh` ровно один раз.
- Почему здесь: Ticket просит test в блоке `palette commands` рядом с test-ом Re-pack (`:321`).
- Без него: mutant M7 снова выживает.
- Требование: [Готово, когда, п. 1](../issues/06-новый-mount-canvas-не-повторяет-старый-re-pack.md#готово-когда)
- Риски и пробелы test-ов: store `useEpicsUi` между test-ами не сбрасывается, test не зависит от его прежнего `seq`,
  потому что кладёт свой запрос до mount-а. Повторный mount после размонтирования отдельно не проверяется.

## 4. Как проверено

- Без mutant-а `node scripts/vitest-electron.mjs test/unit/palette-commands.test.tsx` — exit 0, 64 test-а.
- Mutant M7 `<=` → `<` (`epics.ts:344`) — exit 1.
- Mutant «`handled` начинается с `0`» (`epics.ts:342`) — exit 1.
- Mutant «проверка `request.seq` убрана» (`epics.ts:344`) — exit 1.
- `pnpm typecheck` — exit 0; `pnpm lint` — exit 0. Gate не запускался.

## Проверить себя

1. Почему test кладёт запрос в store до mount-а hook-а, а не после?
   Ответ: только так номер запроса равен запомненному при mount-е, и граница `<=` против `<` становится видна.
   Строки: `test/unit/palette-commands.test.tsx:344`
2. Зачем после первой проверки test кладёт ещё один запрос?
   Ответ: чтобы test не прошёл на hook-е, который вообще ничего не выполняет: новый запрос должен вызвать `run`.
   Строки: `test/unit/palette-commands.test.tsx:347-349`
