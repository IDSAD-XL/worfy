# 07 — Close Session Node неактивна во время хода; ошибка старта Session при drop файла остаётся видна

Type: task
Status: done 2026-12-13T08:51Z
PR: #3027
Branch: mutation-2026-12-13-r9/07
Blocked by: —
Source: [spec.md](../spec.md), раздел «Выжившие — MED», находки M8 и M9

Кто: агент. Глубина review — `low`.

## Что происходит

На коммите `a0102fac3` Node Session на Canvas (`src/renderer/canvas/nodes/SessionNode.tsx`) делает две вещи, которые
никакой test не держит.

1. Кнопка Close в заголовке работающей Session (`:713`) неактивна, пока идёт ход агента: `disabled: busy` (`:717`;
   `busy` — Session работает и в состоянии `busy`, `:594`), подсказка «Interrupt the turn before closing the Session».
   Main закрывает Session по `sessions.close` без условий (`src/main/ipc/sessions.ts:21`).

   Выживший mutant M8: `disabled: busy` → `disabled: false`. Test-ы остаются зелёными: Close проверяется только у
   Session в состоянии `idle` и у read-only Session на Linked machine (`test/unit/session-node-drop.test.tsx:615`). С
   mutant-ом Close нажимается во время хода, и ход обрывается вместе с Session.

2. Файл, брошенный на Node, чья Session не работает, сначала запускает Session (`attachDropped`, `:664`; `ensure`,
   `:609`). Если старт не удался, `ensure` пишет причину в строку ошибки Node (`setProblem(result.error)`, `:613`), и
   `attachDropped` выходит: `if (read.sources.length > 0 && sessionId === null) return` (`:670`).

   Выживший mutant M9: этот ранний выход убран. Test-ы остаются зелёными: test-ы drop на неработающую Session
   (`test/unit/session-node-drop.test.tsx:355`) берут только удачный старт или файл, который отказан ещё до старта. С
   mutant-ом код идёт дальше, `takeAttached` отвечает `problem: null`, и `setProblem(refused)` (`:674`) стирает ошибку
   старта: файл пропал, а Node ничего не говорит.

## Что делаем

Добавить test-ы в `test/unit/session-node-drop.test.tsx`. Действия и проверки — через то, что видит человек.

1. M8 (новый блок или рядом с test-ами Close): `views = [{ ...view('live-1'), state: 'busy' }]` (`view`, `:25`), Node
   смонтирован (`mount`, `:103`). `getByRole('button', { name: 'Close' })` (или `session-node-close`) неактивна
   (`aria-disabled="true"`), её подсказка — «Interrupt the turn before closing the Session»; клик по ней не шлёт
   `sessions.close`.
2. M9, в блоке «a file dropped on the Node of a Session that is not running» (`:355`): `views = []`,
   `startAnswer = () => Promise.resolve({ ok: false, error: 'cannot start' })` (`:44`), Node с сохранённой Session
   (`mount({ origin: 'worfy', sessionId: SAVED }, 'finished')`), `drop(node, [text()])` (`:130`, `:123`) →
   `session-node-error` содержит «cannot start», `agent.attach` не вызван.

Если test покажет, что код и сейчас неверен, код исправляется в том же PR, и это записывается в «Итог».

## Готово, когда

- [ ] Test M8 в `test/unit/session-node-drop.test.tsx`: с mutant-ом «`disabled: busy` → `disabled: false`»
      (`src/renderer/canvas/nodes/SessionNode.tsx:717`) красный, без mutant-а — зелёный. Исполнитель ставит mutant в
      своём worktree, запускает test (`node scripts/vitest-electron.mjs test/unit/session-node-drop.test.tsx`), снимает
      mutant (`git checkout -- src/renderer/canvas/nodes/SessionNode.tsx`) и записывает оба exit code как evidence.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/unit/session-node-drop.test.tsx` exit 1 with mutant M8 (disabled: busy -> false), exit 0 without it · mac - · c1759b8952cf1d47bdd0d110965286fa7a67bbbd
- [ ] Test M9 там же: с mutant-ом «убрано `if (read.sources.length > 0 && sessionId === null) return`»
      (`SessionNode.tsx:670`) красный, без mutant-а — зелёный; оба exit code записаны так же.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/unit/session-node-drop.test.tsx` exit 1 with mutant M9 (early return removed), exit 0 without it · mac - · c1759b8952cf1d47bdd0d110965286fa7a67bbbd
- [ ] Ни один существующий test не изменён; остальные test-ы файла зелёные.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/unit/session-node-drop.test.tsx` exit 0, 31 passed; diff adds tests only · mac - · c1759b8952cf1d47bdd0d110965286fa7a67bbbd
- [ ] `pnpm lint`, `pnpm typecheck` — exit 0; `ci-ok` зелёный на head PR.

## Тесты

- `test/unit/session-node-drop.test.tsx` — критерии 1 и 2 (extend: блок «a file dropped on the Node of a Session that is not running», `:355`; `view`, `:25`; `startAnswer`, `:44`; `mount`, `:103`)

## Где в коде

- `src/renderer/canvas/nodes/SessionNode.tsx` — `busy` (`:594`), `ensure` (`:609`, ошибка старта на `:613`), `attachDropped` (`:664`, ранний выход на `:670`, `setProblem(refused)` на `:674`), Close (`:713`, `disabled` на `:717`).
- `src/main/ipc/sessions.ts` — `sessions.close` без условий (`:21`).
- `test/unit/session-node-drop.test.tsx` — `view` (`:25`), `startAnswer` (`:44`), `mount` (`:103`), `drop` (`:130`), блок drop на неработающую Session (`:355`), test Close read-only (`:615`).

## Итог

- Два новых test-а в `test/unit/session-node-drop.test.tsx`. M9: в блоке «a file dropped on the Node of a Session
  that is not running» (`:376`) — `sessions.start` отвечает `{ ok: false, error: 'cannot start' }`, на Node брошен
  текстовый файл; после того как drop доработал, `session-node-error` — «cannot start», `agent.attach` не вызван,
  chip-ов нет. M8: новый блок «Close of a Session whose turn runs» (`:392`) — Session в состоянии `busy`, кнопка
  Close (по роли и имени) неактивна, её подсказка — «Interrupt the turn before closing the Session», клик не шлёт
  `sessions.close`.
- Код верен и сейчас: правки в `src/renderer/canvas/nodes/SessionNode.tsx` нет. Существующие test-ы не тронуты;
  файл — 31 passed.
- Mutant M8 (`disabled: busy` → `disabled: false`, `SessionNode.tsx:717`) — exit 1, красный только test Close.
  Mutant M9 (убран ранний выход `SessionNode.tsx:670`) — exit 1, красный только test неудачного старта: строки
  ошибки на Node нет. Без mutant-а — exit 0.
