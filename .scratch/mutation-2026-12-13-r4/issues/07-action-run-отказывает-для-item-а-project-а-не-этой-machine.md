# 07 — action_run отказывает для item-а Project-а не этой Machine

Type: task
Status: done 2026-12-21T02:47Z
PR: #3193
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
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/contract/worfy-app-tools.test.ts` exit 1 with the mutant (ownProject check removed in action_run), exit 0 without it · mac - · 1a7e94546453acc34554a8fa07906fbbbc4524a8
- [ ] Ни один существующий test не изменён; остальные test-ы файла зелёные.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/contract/worfy-app-tools.test.ts` exit 0, 61 passed; no existing test changed · mac - · 1a7e94546453acc34554a8fa07906fbbbc4524a8
- [ ] `pnpm lint`, `pnpm typecheck` — exit 0; `ci-ok` зелёный на head PR.

## Тесты

- `test/contract/worfy-app-tools.test.ts` — критерии 1 и 2 (extend: блок `worfy-app: actions`, `:640`)

## Где в коде

- `src/main/mcp/app-server.ts` — `ownProject` (`:418`), `action_run` (`:730`), проверка Project-а (`:740`).
- `test/contract/worfy-app-tools.test.ts` — `world()` (`:237`), `rpcWith` (`:310`), блок `worfy-app: actions` (`:640`).

## Итог

- Новый test «refuses an action on an item of a Project this Machine does not have: main is never asked»
  (`test/contract/worfy-app-tools.test.ts:701`): режим `self` для `wake-orchestrator`, сервер через
  `rpcWith({ projects: () => [] })`; `action_run` над item-ом Session отвечает `isError` с текстом «is done only in a
  Project of this Machine», `closedList.act` не вызван.
- Код верен и сейчас: правки в `src/main/mcp/app-server.ts` нет. Существующие test-ы не тронуты.
- Mutant-ы в своём worktree (`node scripts/vitest-electron.mjs test/contract/worfy-app-tools.test.ts`, каждый снят
  `git checkout`): mutant Ticket-а «строка `:740` удалена» — exit 1, красный только новый test; «`item.projectId !==
  null` → `=== null`» (`:740`) — exit 1, красный только новый test. Без mutant-а — exit 0, 61 из 61.
  `pnpm typecheck` — exit 0, `pnpm lint` — exit 0.
- Code story: [stories/07](../stories/07-action-run-отказывает-для-item-а-project-а-не-этой-machine.md).
