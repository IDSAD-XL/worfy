# 03 — Project с Vendor accounts от Linked machine не меняет активный Project

Type: task
Status: done 2026-12-13T08:51Z
PR: #3027
Blocked by: —
Source: [spec.md](../spec.md), раздел «Выжившие — MED», находка M2

Кто: агент. Глубина review — `low`.

## Что происходит

На коммите `33e8393fb` «Add project» может передать Vendor accounts нового Project-а (`vendorAccounts`); схема канала
`projects.add` (`src/shared/ipc/projects.ts:100`) принимает поле от любого вызывающего, в том числе от Linked machine.
Handler (`src/main/ipc/projects.ts:453`) зовёт `addWithAccounts` (`:256`) с `remote = isRemoteCall(event)`. С выбранными
account-ами Project добавляется без переключения, получает account-ы в settings, и только потом становится активным —
если вызов не от Linked machine: `:269` — `if (!remote) store.select(id)`. Вызов Linked machine активный Project этой
Machine не меняет никогда.

Выживший mutant: `if (!remote) store.select(id)` → `store.select(id)`. Test-ы остаются зелёными: test Linked machine
(`test/contract/projects.test.ts:934`) добавляет Project без `vendorAccounts`, и `addWithAccounts` уходит в ветку
`add(remote)` (`:262`), а test-ы с account-ами (блок `:381`) идут из окна этой Machine. С таким кодом Linked machine,
добавив Project с account-ами, переключает активный Project этой Machine: меняются её экраны и запускается Orchestrator
другого Project-а.

## Что делаем

Добавить test в `test/contract/projects.test.ts`, в блок `from a Linked machine (the link adapter)` (`:915`), рядом с
test-ом `:934`: записать `vendor-accounts.json` с account-ом «Work» так же, как `beforeEach` блока `:381`, добавить свой
Project из окна (`addOk`), потом `linkedCaller(true)` (`:798`) и `projects.add` другого repo с
`vendorAccounts: { claude: <id Work> }` → вызов успешен, `projectsFile().activeId` — прежний Project, у нового Project-а
в `settings.json` записан `vendorAccounts`.

Если test покажет, что код и сейчас неверен, код исправляется в том же PR, и это записывается в «Итог».

## Готово, когда

- [ ] Новый test в `test/contract/projects.test.ts`: с mutant-ом «`if (!remote) store.select(id)` →
      `store.select(id)`» (`src/main/ipc/projects.ts:269`) он красный, без mutant-а — зелёный. Исполнитель ставит mutant
      в своём worktree, запускает test (`node scripts/vitest-electron.mjs test/contract/projects.test.ts`), снимает mutant
      (`git checkout -- src/main/ipc/projects.ts`) и записывает оба exit code как evidence.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/contract/projects.test.ts` exit 1 with mutant if (!remote) store.select(id) -> store.select(id) (new test red, 99 others green); exit 0 without it (100 passed) · mac - · 6554c7c2b28cc348fbf839ed14ff6b66df4d7119
- [ ] Ни один существующий test не изменён; остальные test-ы файла зелёные.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/contract/projects.test.ts` exit 0 (100 passed; diff adds one it, changes no existing test) · mac - · 6554c7c2b28cc348fbf839ed14ff6b66df4d7119
- [ ] `pnpm lint`, `pnpm typecheck` — exit 0; `ci-ok` зелёный на head PR.

## Тесты

- `test/contract/projects.test.ts` — критерии 1 и 2 (extend: блок `from a Linked machine (the link adapter)`, `:915`)

## Где в коде

- `src/main/ipc/projects.ts` — `addWithAccounts` (`:256`), ветка без account-ов (`:262`), выбор активного Project-а (`:269`), handler `projects.add` (`:453`).
- `src/shared/ipc/projects.ts` — схема `projects.add` с `vendorAccounts` (`:100`).
- `test/contract/projects.test.ts` — блок account-ов (`:381`), `linkedCaller` (`:798`), блок Linked machine (`:915`), test `:934`.

## Итог

- Новый test лёг в `test/contract/projects.test.ts`, блок «from a Linked machine (the link adapter)», `:947`, сразу после
  test-а Linked machine без account-ов. Существующие test-ы не тронуты, `src/` не менялся.
- Test пишет `vendor-accounts.json` с account-ом «Work», как `beforeEach` блока account-ов, добавляет Project из окна
  (`addOk`), затем через `linkedCaller(true)` зовёт `projects.add` другого repo с `vendorAccounts: { claude: <Work> }`.
  Ожидается: ответ `added`, `activeId` в `projects.json` — прежний Project, в `settings.json` нового Project-а —
  `vendorAccounts: { claude: <Work> }`.
- Mutant M2 (`if (!remote) store.select(id)` → `store.select(id)`, `src/main/ipc/projects.ts:269`): exit 1, красный только
  новый test (99 зелёных). Mutant «`bindNew` только для вызова из окна» (`if (!before.has(id) && !remote) bindNew`,
  `:268`): exit 1, красный только новый test. Без mutant-ов — exit 0, 100 test-ов.
- Код и сейчас верен: test зелёный на базе.
