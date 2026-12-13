# Code story — mutation-2026-12-13-r13 12: «Show steps» на экране Done панели Getting started возвращает список шагов

Kind: pr · Epic: mutation-2026-12-13-r13 · Ticket: 12 · PR: - · Language: ru

## 1. Что было не так

Код был верен, но одно его условие ничем не держалось. Панель Getting started, когда все шесть шагов пройдены,
показывает экран Done; его кнопка «Show steps» ставит `showSteps`, и панель снова рисует список шагов. Mutant S22-M5
удаляет `&& !showSteps` из выбора экрана (`src/renderer/getting-started/GettingStartedPanel.tsx:535`): кнопка ничего
не делает. Unit test экрана Done нажимал только «worfy Guide», и с mutant-ом все unit test-ы были зелёные.

- Требование: [Что происходит](../issues/12-show-steps-на-экране-done-возвращает-шаги.md#что-происходит)

## 2. Test: «Show steps» возвращает список

Code: `test/unit/getting-started-panel.test.tsx:335-344` · key lines: 339, 340, 342, 343

```tsx
  it('"Show steps" on the screen Done brings back the list of the six steps', async () => {
    const steps6 = Object.fromEntries(['1', '2', '3', '4', '5', '6'].map((step) => [step, '2026-10-30T09:00:00.000Z']))
    await renderPanel(snapshot({ steps: steps6 }))
    const panel = await waitFor(region)
    expect(within(panel).queryByRole('list', { name: 'Steps' })).toBeNull()
    fireEvent.click(within(panel).getByRole('button', { name: 'Show steps' }))
    const list = within(panel).getByRole('list', { name: 'Steps' })
    expect(within(list).getAllByTestId('getting-started-step')).toHaveLength(6)
    expect(within(panel).queryByRole('button', { name: 'Show steps' })).toBeNull()
  })
```

- Что делает: рисует панель со всеми шестью отмеченными шагами, проверяет, что списка «Steps» нет (стоит экран Done),
  нажимает «Show steps» и требует список «Steps» из шести шагов; кнопки «Show steps» после клика больше нет.
- Почему здесь: Ticket называет этот файл и блок «the Getting started panel», рядом с test-ом экрана Done.
- Без него: mutant S22-M5 выживает — список шагов после Done не вернуть, а unit test-ы зелёные.
- Требование: [Готово, когда, п. 1](../issues/12-show-steps-на-экране-done-возвращает-шаги.md#готово-когда)
- Риски и пробелы test-ов: test идёт через роли и текст, которые видит человек; что `showSteps` сбрасывается при
  новом монтировании панели, он не проверяет.

## 3. Что сознательно не меняли

`GettingStartedPanel.tsx` и `DoneScreen.tsx` не тронуты: без mutant-а test зелёный. Существующие test-ы не менялись.

## 4. Как проверено

- `node scripts/vitest-electron.mjs test/unit/getting-started-panel.test.tsx` — exit 1 с mutant-ом S22-M5 (красный
  только новый test: списка «Steps» после клика нет), exit 0 без него.
- Второй mutant — `onClick={() => undefined}` у кнопки «Show steps» (`DoneScreen.tsx:91`) — exit 1 на новом test-е.
  Оба сняты.
- `test/unit/getting-started-panel.test.tsx` и `test/unit/project-panel.test.tsx` — exit 0 (72 test-а);
  `pnpm typecheck`, `pnpm lint` — exit 0.

## Проверить себя

1. Почему test сначала проверяет, что списка «Steps» нет, а не сразу жмёт кнопку?
   Ответ: так он доказывает, что список появился именно от клика; без этой строки зелёным был бы и код, который
   показывает список рядом с экраном Done всегда.
   Строки: `test/unit/getting-started-panel.test.tsx:339-341`
2. Что делает mutant S22-M5 с экраном после клика, и где test это ловит?
   Ответ: условие экрана Done перестаёт смотреть на `showSteps`, экран Done остаётся, и `getByRole('list', { name:
   'Steps' })` бросает ошибку.
   Строки: `test/unit/getting-started-panel.test.tsx:340-341`
