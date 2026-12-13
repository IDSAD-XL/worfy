# Code story — mutation-2026-12-13-r13 03: второй Enter в Command palette не запускает идущую команду ещё раз

Kind: pr · Epic: mutation-2026-12-13-r13 · Ticket: 03 · PR: - · Language: ru

## 1. Что было не так

Код был верен, но одно его условие ничем не держалось. Command palette (окно ⌘K со списком команд) запускает команду в
`pick`; пока promise асинхронной команды не завершился, палитра в состоянии `running`, и `if (running) return` не даёт
запустить что-то ещё. Mutant S22-M7 удаляет эту строку (`src/renderer/palette/CommandPalette.tsx:462`): второй Enter во
время работы команды запускает её снова — например, две новые Session вместо одной. Test-ы палитры проверяли только,
что Enter запускает команду, и с mutant-ом все были зелёные.

- Требование: [Что происходит](../issues/03-второй-enter-в-command-palette-не-запускает-идущую-команду-ещё-раз.md#что-происходит)

## 2. Test: второй Enter, пока команда идёт

Code: `test/unit/palette-groups.test.tsx:224-232` · key lines: 226, 229, 230, 231

```tsx
  it('does not run a command again on a second Enter while its first run is still going', () => {
    // A promise that never settles: the command stays running for the whole test.
    const run = vi.fn(() => new Promise<string | undefined>(() => undefined))
    render(<PaletteBody commands={[command('new:session', 'Action', 'New session', { run })]} empty="Nothing matches" onClose={() => undefined} />)
    const input = screen.getByRole('combobox')
    fireEvent.keyDown(input, { key: 'Enter' })
    fireEvent.keyDown(input, { key: 'Enter' })
    expect(run).toHaveBeenCalledTimes(1)
  })
```

- Что делает: рисует палитру с одной командой группы Action, чей `run` отдаёт promise, который не завершается; дважды
  нажимает Enter в поле `combobox` и требует ровно один вызов `run`.
- Почему здесь: Ticket называет этот файл и блок «the palette list», рядом с test-ом «Enter runs it».
- Без него: mutant S22-M7 выживает — двойной запуск команды остаётся незамеченным.
- Требование: [Готово, когда, п. 1–2](../issues/03-второй-enter-в-command-palette-не-запускает-идущую-команду-ещё-раз.md#готово-когда)
- Риски и пробелы test-ов: test идёт через Enter; второй клик мышью по строке ведёт в тот же `pick` (Enter кликает
  активную строку), отдельно не проверен. Что `running` снимается после завершения promise и палитра закрывается, этот
  test не проверяет.

## 3. Что сознательно не меняли

`src/renderer/palette/CommandPalette.tsx` не тронут: без mutant-а test зелёный. Существующие test-ы файла не менялись.

## 4. Как проверено

- `node scripts/vitest-electron.mjs test/unit/palette-groups.test.tsx` — exit 1 с mutant-ом S22-M7 (красный только
  новый test: `run` вызван 2 раза), exit 0 без него (11 из 11).
- Ещё два mutant-а дают exit 1 на новом test-е: удалён `setRunning(true)` (`CommandPalette.tsx:469`); из зависимостей
  `useCallback` убран `running` (`:476`), и `pick` видит старое `running = false`. Каждый снят.
- `pnpm typecheck` — exit 0; `pnpm lint` (с `evidence-check`) — exit 0.

## Проверить себя

1. Почему promise в test-е не завершается никогда?
   Ответ: пока он не завершился, палитра остаётся в `running`; завершённый promise снял бы `running` и закрыл
   палитру, и второй Enter уже ничего не проверял бы.
   Строки: `test/unit/palette-groups.test.tsx:225-226`
2. Почему test ловит и mutant, который убирает `running` из зависимостей `useCallback`?
   Ответ: без этой зависимости `pick` не пересоздаётся после `setRunning(true)`, и второй Enter вызывает старый `pick`,
   где `running` ещё false.
   Строки: `src/renderer/palette/CommandPalette.tsx:460-477`
