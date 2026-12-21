# 04 — решение приёмки для другой платформы не пишет в evidence commit Stable copy этого Mac

Type: task
Status: done 2026-12-21T02:47Z
PR: #3193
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
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/unit/acceptance-view.test.tsx` with mutant S25-M7 (platform === currentPlatform() dropped) exit 1 (the new test red, sha abcdef1234567), without it exit 0 (34 passed) · mac - · 29c8a340931da4e356b7f3dee5ff6f2d6b9889c6
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/unit/acceptance-view.test.tsx` with mutant windowPlatform in place of platform exit 1 (the new test red), without it exit 0 · mac - · 29c8a340931da4e356b7f3dee5ff6f2d6b9889c6
- [ ] Test проходит через то, что видит и нажимает человек (список платформы, кнопка Pass), и проверяет отправленное
      решение; ни один существующий test не изменён; остальные test-ы файла зелёные.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/unit/acceptance-view.test.tsx` exit 0 (34 passed); the test clicks the acceptance-platform list, option windows and Pass; the diff only adds one it-block · mac - · 29c8a340931da4e356b7f3dee5ff6f2d6b9889c6
- [ ] `pnpm lint`, `pnpm typecheck` — exit 0; `ci-ok` зелёный на head PR.
  - evidence: test-run pass · `pnpm lint` exit 0, `pnpm typecheck` exit 0 · mac - · 29c8a340931da4e356b7f3dee5ff6f2d6b9889c6

## Тесты

- `test/unit/acceptance-view.test.tsx` — критерии 1 и 2 (extend: рядом с `:418`; образец выбора платформы `:532`; `ownerChecks`, `:220`)

## Где в коде

- `src/renderer/acceptance/AcceptanceView.tsx` — `linked` (`:210`), `here` (`:211`), commit (`:212`), `where` (`:214`).
- `src/renderer/platform.ts` — `currentPlatform` (`:28`), `markPlatform` (`:35`).
- `test/unit/acceptance-view.test.tsx` — `view` (`:202`), `ownerChecks` (`:220`), test commit (`:418`), test выбора платформы (`:532`).

## Итог

Код не менялся: новый test зелёный на нынешнем коде — проверка `platform === currentPlatform()`
(`src/renderer/acceptance/AcceptanceView.tsx:211`) уже не даёт решению для Windows на Mac взять commit Stable copy этого Mac.

Новый test — `test/unit/acceptance-view.test.tsx:426`, сразу за test-ом commit-а Stable copy. Окно на Mac
(`markPlatform('mac')`, разметка возвращается в `finally`), Linked machine нет, у Stable copy есть commit
`abcdef1234567`. Test открывает список `acceptance-platform`, выбирает option `windows`, нажимает Pass и ждёт решение
`{ platform: 'windows', copy: 'stable', sha: '-' }`.

Mutant-ы (ставились в своём worktree, снимались `git checkout`), команда
`node scripts/vitest-electron.mjs test/unit/acceptance-view.test.tsx`:

- S25-M7, `&& platform === currentPlatform()` убрано — exit 1, красный только новый test: `sha` — `abcdef1234567`.
  Без mutant-а — exit 0, 34 passed.
- `platform` → `windowPlatform` в той же проверке (сравнивать платформу окна, а не выбранную) — exit 1, красный только
  новый test.
- `here ? …` → `here || copy === 'stable' ? …` на `:212` — exit 1, красные новый test и два прежних (окно на Linked
  machine).

Не проверено: `ci-ok` на head PR — его ждёт Orchestrator. Gate fast не запускался: по брифу он на этом Mac зависает.
