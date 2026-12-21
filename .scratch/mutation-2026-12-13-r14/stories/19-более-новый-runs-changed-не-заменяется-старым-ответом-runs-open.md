# Code story — mutation-2026-12-13-r14 19: Run history: более новый `runs.changed` не заменяется старым ответом `runs.open`

Kind: pr · Epic: mutation-2026-12-13-r14 · Ticket: 19 · PR: - · Language: ru

## 1. Что было не так

Прогон mutation testing нашёл выжившего mutant-а S27-M13: в `openRun` (`src/renderer/flight-recorder/store.ts`)
выбор вида заменён на `const view = result.value`. Тогда целый вид Run-а, который main прислал через `runs.changed`,
пока считал ответ на `runs.open`, затирается более старым ответом: Run, который только что остановился, остаётся на
экране Run history «running» до следующего изменения. Test-ы оставались зелёными: ни один не присылал более новый
`runs.changed` раньше ответа на open. Ticket — только test; код верен, правки кода нет.

- Требование: [Что происходит](../issues/19-более-новый-runs-changed-не-заменяется-старым-ответом-runs-open.md#что-происходит)

## 2. Более новый вид, пришедший до ответа на open, остаётся на экране

Code: `test/unit/flight-recorder-view.test.tsx:699-714` · key lines: 700, 701, 709, 710, 711, 713

```tsx
  it('a newer runs.changed that came before the answer to the open is kept: the Run that stopped does not read «running» again', async () => {
    const running = { ...viewOf(smallFacts({ run: { id: RUN_X, startedAt: T('10:00'), stoppedAt: null, live: true }, now: T('11:00') })), rev: 4 }
    const stopped = { ...viewOf(smallFacts()), rev: 5 }
    const main = slowMain([smallItem({ live: true, stoppedAt: null, reason: null })], { [RUN_X]: running })
    render(<RunHistoryView />)
    act(() => void openRunHistory('p-1', RUN_X))
    // The list comes; the open of X waits while main computes the view it held at rev 4.
    await main.answer(false, true)
    expect(main.calls).toEqual(['runs.list', `runs.open ${RUN_X}`])
    // Meanwhile the Run stops, and main sends its whole view at rev 5.
    act(() => main.send(stopped))
    await main.answer()
    expect(screen.getByTestId('run-history-reason').textContent).not.toBe('running')
    expect(screen.getByTestId('run-history-reason').textContent).toContain('stopped')
    expect(useRunHistory.getState().view?.rev).toBe(5)
  })
```

- Что делает: открывает Run X через `slowMain`, который держит ответы main, отпускает только ответ `runs.list`;
  пока `runs.open` X ждёт, шлёт `runs.changed` с остановленным видом X `rev` 5, потом отпускает ответ на open с
  живым видом X `rev` 4. Ждёт на экране причину остановки, а не «running», и `rev` 5 в store.
- Почему здесь: Ticket называет этот файл, блок «the screen and main hold the same Run, whatever order main answers
  in» и helper `slowMain`; проверка экрана по `run-history-reason` — как в test-е живого Run-а того же файла.
- Без него: с S27-M13 или с перевёрнутым сравнением `rev` в `openRun` старый ответ на open заменяет новый вид, и
  остановленный Run читается «running»; ни один test этого не видит.
- Требование: [Что делаем, п. 1–4](../issues/19-более-новый-runs-changed-не-заменяется-старым-ответом-runs-open.md#что-делаем)
- Риски и пробелы test-ов: присланный вид здесь того же Run-а, что и открытый, поэтому mutant «`sent?.run === run`
  → `true`» этот test не убивает; равные `rev` (сравнение `>` против `>=`) тоже не проверены.

## 3. Как проверено

`node scripts/vitest-electron.mjs test/unit/flight-recorder-view.test.tsx`: с mutant-ом S27-M13
(`const view = result.value`, `store.ts:183`) — exit 1, красный только новый test; с mutant-ом «`>` → `<`» в
сравнении `rev` — exit 1, красный тот же test; без mutant-ов — exit 0. Вместе с
`test/unit/flight-recorder-detail.test.tsx` — exit 0, 105 из 105. `pnpm typecheck`, `pnpm lint` — exit 0.

## Проверить себя

1. Почему после старого ответа на open вид с mutant-ом не чинится сам следующим `reopen()`?
   Ответ: `reopen()` спрашивает main снова, только когда пропущенный `runs.patched` новее вида на экране; целый вид
   из `runs.changed` пропуском не считается, и с mutant-ом на экране остаётся `rev` 4 до следующего изменения.
   Строки: `test/unit/flight-recorder-view.test.tsx:709-713`
2. Зачем test проверяет и экран, и `view.rev` в store?
   Ответ: экран показывает то, что видит человек («running» против причины остановки), а `rev` 5 — что в store лежит
   именно присланный вид, а не другой остановленный.
   Строки: `test/unit/flight-recorder-view.test.tsx:711-713`
