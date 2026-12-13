# 12 — «Show steps» на экране Done панели Getting started возвращает список шагов

Type: task
Status: claimed 2026-12-13T12:41Z
Branch: mutation-2026-12-13-r13/12
Blocked by: —
Source: [spec.md](../spec.md), раздел «Выжившие — MED», находка S22-M5

Кто: агент. Глубина review — `low`.

## Что происходит

На коммите `cbfce7c84` панель Getting started (шесть шагов демо-проекта для нового пользователя), когда все шаги
пройдены, показывает экран Done (`src/renderer/getting-started/DoneScreen.tsx`). Его кнопка «Show steps» (`:91`) ставит
`showSteps` (`src/renderer/getting-started/GettingStartedPanel.tsx:382`), и панель снова рисует список: экран Done
стоит, только пока `snapshot.steps['6'] !== undefined && !showSteps` (`:535`).

Выживший mutant S22-M5: `&& !showSteps` удалено. «Show steps» ничего не делает, список шагов после Done не вернуть.
Unit test экрана Done (`test/unit/getting-started-panel.test.tsx:325`) проверяет кнопку «worfy Guide», а «Show steps» не
нажимает. E2e `test/e2e/getting-started-done.spec.ts:133` её нажимает, но e2e в mutation testing не участвовали.

## Что делаем

Добавить test в `test/unit/getting-started-panel.test.tsx`, блок «the Getting started panel» (`:147`), рядом с test-ом
экрана Done (`:325`). Helper-ы файла: `snapshot` (`:36`), `renderPanel` (`:125`), `region` (`:134`). Проверка — через
то, что человек видит и нажимает.

1. `steps6` — все шесть шагов с датой (как на `:327`); `await renderPanel(snapshot({ steps: steps6 }))`;
   `const panel = await waitFor(region)`.
2. Списка «Steps» нет (`queryByRole('list', { name: 'Steps' })` — null).
3. Клик по `getByRole('button', { name: 'Show steps' })` → `getByRole('list', { name: 'Steps' })` есть, в нём 6
   `getting-started-step`.

С mutant-ом после клика остаётся экран Done и списка нет.

Если test покажет, что код и сейчас неверен, код исправляется в том же PR, и это записывается в «Итог».

## Готово, когда

- [ ] Новый test в `test/unit/getting-started-panel.test.tsx`: с mutant-ом «`&& !showSteps` удалено»
      (`src/renderer/getting-started/GettingStartedPanel.tsx:535`) красный, без mutant-а — зелёный. Исполнитель ставит
      mutant в своём worktree, запускает test (`node scripts/vitest-electron.mjs test/unit/getting-started-panel.test.tsx`),
      снимает mutant (`git checkout -- src/renderer/getting-started/GettingStartedPanel.tsx`) и записывает оба exit
      code как evidence.
- [ ] Ни один существующий test не изменён; остальные test-ы файла зелёные.
- [ ] `pnpm lint`, `pnpm typecheck` — exit 0; `ci-ok` зелёный на head PR.

## Тесты

- `test/unit/getting-started-panel.test.tsx` — критерий 1 (extend: блок «the Getting started panel», `:147`; образец — `:325`)

## Где в коде

- `src/renderer/getting-started/GettingStartedPanel.tsx` — `showSteps` (`:382`), выбор экрана Done (`:535`), список шагов (`:549`).
- `src/renderer/getting-started/DoneScreen.tsx` — кнопка «Show steps» (`:91`).
- `test/unit/getting-started-panel.test.tsx` — `snapshot` (`:36`), `renderPanel` (`:125`), `region` (`:134`), test экрана Done (`:325`).
