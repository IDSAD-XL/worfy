# 02 — Перенос файлов отказывает, пока Session работает в Workflow folder

Type: task
Status: done 2026-12-13T08:51Z
PR: #3027
Blocked by: —
Source: [spec.md](../spec.md), раздел «Выжившие — MED», находка M1

Кто: агент. Глубина review — `low`.

## Что происходит

На коммите `33e8393fb` handler `profileEditMove` (`src/main/ipc/profile-edit.ts:330`) переносит файлы workflow между
корнем Project-а (Full mode) и Workflow folder (Silent mode). Пока Session Project-а работает в одной из этих папок,
перенос отказывает. `:337` собирает список папок: корень, текущая Workflow folder (поле `workflow.folder`, прочитанное
на `:336`) и новая папка, если она задана:
`const folders = [checked, ...(typeof current === 'string' ? [current] : []), ...(folder === null ? [] : [folder])]`.
`:338` ищет Session в состоянии работы с cwd внутри любой из них, `:339` отказывает.

Выживший mutant: из списка на `:337` убрана текущая Workflow folder (`[checked, folder]`). Test-ы остаются
зелёными: test занятой Session (`test/contract/profile-move.test.ts:237`) кладёт её cwd только внутрь корня
репозитория. С таким кодом перенос Silent → Full проходит, пока Session работает в Workflow folder вне корня Project-а:
файлы уезжают у неё из-под рук.

## Что делаем

Добавить test в `test/contract/profile-move.test.ts`, в блок `profileEdit.move over the real bin/profile-set --move`
(`:208`), рядом с test-ом занятой Session (`:237`): перенести Project в Silent mode (`move(module, 'silent')`, `:151`),
потом `sessions = [{ cwd: join(workflow, 'x'), state: 'busy' }]` (`workflow` — `:174`, вне корня `repo`) и перенос в Full
(`move(module, 'full')`) → `status: 'refused'`, причина содержит `a Session of the Project is at work`, файлы остались в
Workflow folder. После `sessions = []` перенос в Full проходит.

Если test покажет, что код и сейчас неверен, код исправляется в том же PR, и это записывается в «Итог».

Отчёт прогона 8: базовый прогон этого test-файла вместе с `profile-edit.test.ts` и `claude-mcp-allow.test.ts` однажды
упал на одном test-е и прошёл при повторе. Если прогон без mutant-а красный, исполнитель повторяет его один раз и
записывает оба результата; повторно красный — разбирает причину до того, как ставить mutant.

## Готово, когда

- [ ] Новый test в `test/contract/profile-move.test.ts`: с mutant-ом «убрать текущую Workflow folder из списка папок»
      (`src/main/ipc/profile-edit.ts:337`, список `[checked, ...(folder === null ? [] : [folder])]`) он красный, без
      mutant-а — зелёный. Исполнитель ставит mutant в своём worktree, запускает test
      (`node scripts/vitest-electron.mjs test/contract/profile-move.test.ts`), снимает mutant
      (`git checkout -- src/main/ipc/profile-edit.ts`) и записывает оба exit code как evidence.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/contract/profile-move.test.ts` exit 0 without the mutant; exit 1 with the mutant (folders list without the current Workflow folder, the new test red) · mac - · b5ae8fe35e3406076a2ac1a18de988a9942ec752
- [ ] Ни один существующий test не изменён; остальные test-ы файла зелёные.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/contract/profile-move.test.ts` exit 0, 8 of 8 passed; the diff adds one test and changes no existing one · mac - · b5ae8fe35e3406076a2ac1a18de988a9942ec752
- [ ] `pnpm lint`, `pnpm typecheck` — exit 0; `ci-ok` зелёный на head PR.

## Тесты

- `test/contract/profile-move.test.ts` — критерии 1 и 2 (extend: блок `:208`, рядом с test-ом занятой Session `:237`)

## Где в коде

- `src/main/ipc/profile-edit.ts` — `profileEditMove` (`:330`), текущая Workflow folder (`:336`), список папок (`:337`), поиск занятой Session (`:338`).
- `test/contract/profile-move.test.ts` — `sessions` (`:49`), `move` (`:151`), `workflow` (`:174`), блок (`:208`), test занятой Session (`:237`).

## Итог

- Код верен: правки в `src/main/ipc/profile-edit.ts` нет, PR добавляет только test.
- Новый test `test/contract/profile-move.test.ts:253-270` переносит Project в Silent mode, кладёт занятую Session в
  `join(workflow, 'x')` (Workflow folder вне корня репозитория) и ждёт отказа переноса в Full с причиной
  `a Session of the Project is at work`: `profile-set --move` не вызван второй раз, Profile не изменился, файлы
  остались в Workflow folder. После `sessions = []` перенос в Full проходит, и файлы снова в корне.
- Mutant-ы (`node scripts/vitest-electron.mjs test/contract/profile-move.test.ts`): «текущая Workflow folder убрана из
  списка папок» (`profile-edit.ts:337`, `[checked, ...(folder === null ? [] : [folder])]`) — exit 1, упал новый test;
  «вместо `workflow.folder` прочитано поле `mode`» (`profile-edit.ts:336`) — exit 1, упал новый test. Без mutant-а —
  exit 0, 8 из 8.
- Прогон того же файла после снятия mutant-ов упал на другом test-е — `the real Tickets and documents watches follow
  the files to the Workflow folder and back` (`:329`, ожидание нового Ticket-а из Workflow folder, `timed out`); тот же
  test упал по timeout-у и в прогоне с mutant-ом 2. Новый test в этих прогонах вёл себя как ожидалось. Повтора ради
  зелёного не было; это test наблюдения за файлами, не код этого Ticket-а.
