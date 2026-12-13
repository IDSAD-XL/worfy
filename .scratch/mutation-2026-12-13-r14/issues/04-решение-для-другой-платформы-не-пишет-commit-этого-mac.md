# 04 — решение приёмки для другой платформы не пишет в evidence commit Stable copy этого Mac

Type: task
Status: claimed 2026-12-13T12:48Z
Blocked by: —
Source: [spec.md](../spec.md), раздел «Выжившие — MED», находка S25-M7

Кто: агент. Глубина review — `medium`.

## Что происходит

На коммите `d2e77091b` экран Acceptance (приёмка ручных пунктов Ticket-ов владельцем) отправляет решение Pass или Fail с
местом проверки `where = { platform, copy, sha }` (`src/renderer/acceptance/AcceptanceView.tsx:214`). Commit берётся у
Linked machine выбранной платформы (`:210`), иначе у Stable copy этой Machine — но только когда выбранная платформа и
есть платформа этого окна: `const here = linked === null && shownOn === null && copy === 'stable' && platform === currentPlatform()`
(`:211`, commit на `:212`). Иначе `sha` — `'-'` («не знаем»).

Выживший mutant S25-M7: `&& platform === currentPlatform()` удалено. На Mac без Linked machine с Windows решение по
пункту, выбранному как проверенный на «windows», записывает commit и версию Stable copy этого Mac: в Ticket уходит
evidence, будто Windows-сборку с этим commit проверили. Test-ы файла проверяют commit для платформы этого окна (`:418`)
и для окна на PC (`:532`), но не другую платформу без Linked machine.

## Что делаем

Добавить test в `test/unit/acceptance-view.test.tsx` рядом с test-ом «a decision in the Stable copy carries the commit
main names for it…» (`:418`, его форма — образец) и test-ом выбора платформы (`:532`, как открыть список
`acceptance-platform` и выбрать option).

1. Окно на Mac: `markPlatform('mac')` из `src/renderer/platform.ts` (`:35`; вернуть разметку после test-а). Linked
   machine нет.
2. `view({ ...queue({ ready: [ROWS.cart] }), stableCommit: 'abcdef1234567' }, …)` как в `:420`.
3. Клик `acceptance-platform`, option `windows`; дождаться `windows` в `acceptance-platform`.
4. Клик `acceptance-pass` → `ownerChecks()` равно `[expect.objectContaining({ platform: 'windows', copy: 'stable', sha: '-' })]`.

С mutant-ом `sha` — `abcdef1234567`.

Если test покажет, что код и сейчас неверен, код исправляется в том же PR, и это записывается в «Итог».

## Готово, когда

- [ ] Новый test в `test/unit/acceptance-view.test.tsx`: с mutant-ом «удалено `&& platform === currentPlatform()`»
      (`src/renderer/acceptance/AcceptanceView.tsx:211`) красный, без mutant-а — зелёный. Исполнитель ставит mutant в
      своём worktree, запускает test (`node scripts/vitest-electron.mjs test/unit/acceptance-view.test.tsx`), снимает
      mutant (`git checkout -- src/renderer/acceptance/AcceptanceView.tsx`) и записывает оба exit code как evidence.
- [ ] Test проходит через то, что видит и нажимает человек (список платформы, кнопка Pass), и проверяет отправленное
      решение; ни один существующий test не изменён; остальные test-ы файла зелёные.
- [ ] `pnpm lint`, `pnpm typecheck` — exit 0; `ci-ok` зелёный на head PR.

## Тесты

- `test/unit/acceptance-view.test.tsx` — критерии 1 и 2 (extend: рядом с `:418`; образец выбора платформы `:532`; `ownerChecks`, `:220`)

## Где в коде

- `src/renderer/acceptance/AcceptanceView.tsx` — `linked` (`:210`), `here` (`:211`), commit (`:212`), `where` (`:214`).
- `src/renderer/platform.ts` — `currentPlatform` (`:28`), `markPlatform` (`:35`).
- `test/unit/acceptance-view.test.tsx` — `view` (`:202`), `ownerChecks` (`:220`), test commit (`:418`), test выбора платформы (`:532`).
