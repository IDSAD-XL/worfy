# 03 — Project с Vendor accounts от Linked machine не меняет активный Project

Type: task
Status: claimed 2026-12-13T05:49Z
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
- [ ] Ни один существующий test не изменён; остальные test-ы файла зелёные.
- [ ] `pnpm lint`, `pnpm typecheck` — exit 0; `ci-ok` зелёный на head PR.

## Тесты

- `test/contract/projects.test.ts` — критерии 1 и 2 (extend: блок `from a Linked machine (the link adapter)`, `:915`)

## Где в коде

- `src/main/ipc/projects.ts` — `addWithAccounts` (`:256`), ветка без account-ов (`:262`), выбор активного Project-а (`:269`), handler `projects.add` (`:453`).
- `src/shared/ipc/projects.ts` — схема `projects.add` с `vendorAccounts` (`:100`).
- `test/contract/projects.test.ts` — блок account-ов (`:381`), `linkedCaller` (`:798`), блок Linked machine (`:915`), test `:934`.
