# 07 — action_run отказывает для item-а Project-а не этой Machine

Type: task
Status: claimed 2026-12-13T12:47Z
Blocked by: —
Source: [spec.md](../spec.md), раздел «Выжившие — MED», находка M3

Кто: агент. Глубина review — `low`.

## Что происходит

На коммите `7e9837745` инструмент Assistant-а `action_run` (`src/main/mcp/app-server.ts:730`) выполняет действие из
закрытого списка над item-ом, который Assistant показал. Перед действием `:740` проверяет, что Project item-а есть на
этой Machine: `if (item.projectId !== null) ownProject(item.projectId, …)`; `ownProject` (`:418`) бросает ошибку для
Project-а, которого нет в `deps.projects()`. Project-ы Linked machine только для чтения.

Выживший mutant: убрана строка `:740`. Test-ы остаются зелёными: в test-ах блока `worfy-app: actions`
(`test/contract/worfy-app-tools.test.ts:640`) Project каждого item-а есть на этой Machine. С таким кодом Assistant
будит Orchestrator, продолжает Session или открывает Start Autopilot для Project-а, которого на этой Machine нет, —
то есть делает то, что для Project-ов другой Machine запрещено.

## Что делаем

Добавить test в `test/contract/worfy-app-tools.test.ts`, в блок `worfy-app: actions` (`:640`): `world()`, режим
`self` для `wake-orchestrator` (`duties.configure`), сервер через `rpcWith({ projects: () => [] })` (`:310`) →
`action_run` над item-ом Session отвечает `isError`, текст называет «is done only in a Project of this Machine»,
`closedList.act` не вызван.

Если test покажет, что код и сейчас неверен, код исправляется в том же PR, и это записывается в «Итог».

## Готово, когда

- [ ] Новый test в `test/contract/worfy-app-tools.test.ts`: с mutant-ом «убрать проверку `ownProject` в `action_run`»
      (`src/main/mcp/app-server.ts:740`) он красный, без mutant-а — зелёный. Исполнитель ставит mutant в своём
      worktree, запускает test (`node scripts/vitest-electron.mjs test/contract/worfy-app-tools.test.ts`), снимает
      mutant (`git checkout -- src/main/mcp/app-server.ts`) и записывает оба exit code как evidence.
- [ ] Ни один существующий test не изменён; остальные test-ы файла зелёные.
- [ ] `pnpm lint`, `pnpm typecheck` — exit 0; `ci-ok` зелёный на head PR.

## Тесты

- `test/contract/worfy-app-tools.test.ts` — критерии 1 и 2 (extend: блок `worfy-app: actions`, `:640`)

## Где в коде

- `src/main/mcp/app-server.ts` — `ownProject` (`:418`), `action_run` (`:730`), проверка Project-а (`:740`).
- `test/contract/worfy-app-tools.test.ts` — `world()` (`:237`), `rpcWith` (`:310`), блок `worfy-app: actions` (`:640`).
