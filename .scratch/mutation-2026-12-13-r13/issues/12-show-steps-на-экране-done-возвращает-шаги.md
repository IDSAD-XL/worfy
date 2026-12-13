# 12 — «Show steps» на экране Done панели Getting started возвращает список шагов

Type: task
Status: done 2026-12-13T13:03Z
PR: #3086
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
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/unit/getting-started-panel.test.tsx` exit 1 with mutant S22-M5 (&& !showSteps removed at GettingStartedPanel.tsx:535), exit 0 without it · mac - · d464d6789346e675706c1cffbda92cd4d43e1655
- [ ] Ни один существующий test не изменён; остальные test-ы файла зелёные.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/unit/getting-started-panel.test.tsx test/unit/project-panel.test.tsx` exit 0 (72 passed), only one test added · mac - · d464d6789346e675706c1cffbda92cd4d43e1655
- [ ] `pnpm lint`, `pnpm typecheck` — exit 0; `ci-ok` зелёный на head PR.
  - evidence: test-run pass · `pnpm lint` exit 0, `pnpm typecheck` exit 0 · mac - · d464d6789346e675706c1cffbda92cd4d43e1655

## Тесты

- `test/unit/getting-started-panel.test.tsx` — критерий 1 (extend: блок «the Getting started panel», `:147`; образец — `:325`)

## Где в коде

- `src/renderer/getting-started/GettingStartedPanel.tsx` — `showSteps` (`:382`), выбор экрана Done (`:535`), список шагов (`:549`).
- `src/renderer/getting-started/DoneScreen.tsx` — кнопка «Show steps» (`:91`).
- `test/unit/getting-started-panel.test.tsx` — `snapshot` (`:36`), `renderPanel` (`:125`), `region` (`:134`), test экрана Done (`:325`).

## Итог

- Только test: код верен, новый test без mutant-а зелёный; `src/renderer/getting-started/GettingStartedPanel.tsx` и
  `DoneScreen.tsx` не тронуты.
- Test `test/unit/getting-started-panel.test.tsx:335`: панель со всеми шестью отмеченными шагами показывает экран Done
  без списка «Steps»; клик по «Show steps» возвращает список «Steps» из шести `getting-started-step`, а кнопки «Show
  steps» больше нет.
- С mutant-ом S22-M5 (`&& !showSteps` удалено, `GettingStartedPanel.tsx:535`) — exit 1: после клика списка «Steps»
  нет. Без mutant-а — exit 0.
- Второй mutant: кнопка «Show steps» не вызывает `onShowSteps` (`DoneScreen.tsx:91`, `onClick={() => undefined}`) —
  exit 1 на том же test-е. Оба mutant-а сняты.
- Существующие test-ы не менялись; `test/unit/getting-started-panel.test.tsx` и `test/unit/project-panel.test.tsx` —
  exit 0 (72 test-а); `pnpm typecheck`, `pnpm lint` — exit 0.
