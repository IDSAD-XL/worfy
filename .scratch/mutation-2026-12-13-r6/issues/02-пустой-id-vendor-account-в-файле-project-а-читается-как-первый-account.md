# 02 — Пустой id Vendor account в файле Project-а читается как первый account

Type: task
Status: done 2026-12-13T08:51Z
PR: #3027
Branch: mutation-2026-12-13-r6/02
Blocked by: —
Source: [spec.md](../spec.md), раздел «Выжившие — MED», находка M1

Кто: агент. Глубина review — `low`.

## Что происходит

На коммите `b6e5df1a4` файл настроек Project-а читает `readProjectSettings` (`src/main/projects/settings.ts:42`) через
`savedProjectSettingsSchema` (`:43`). Поле `vendorAccounts` в нём разбирается отдельно
(`src/shared/projects/action-templates.ts:403`). `:406` оставляет только Vendor-ы, которых знает эта версия, и только
непустые строки: `typeof accounts[vendor] === 'string' && accounts[vendor] !== ''`. Vendor без записи берёт первый
account: `projectVendorAccount` (`:462`) отвечает `settings.vendorAccounts?.[vendor] ?? firstVendorAccountId(vendor)`
(`:463`, `src/shared/vendors/account.ts:99`).

Выживший mutant: убрано `&& accounts[vendor] !== ''`. Test-ы остаются зелёными: блок `an old client`
(`test/contract/project-accounts.test.ts:147`) проверяет неизвестный Vendor (`:159`), но не пустой id. С таким кодом
файл с `vendorAccounts: { claude: '' }` даёт пустой id. `??` на пустой строке не срабатывает, и Limits, Integrations и
проверка Vendor-ов считают на account, которого нет.

## Что делаем

Добавить test в `test/contract/project-accounts.test.ts`, в блок `an old client` (`:147`), рядом с test-ом `:159`:
записать в `settingsPath(dataDir(ALPHA))` файл с `vendorAccounts: { claude: '' }` (как на `:160`). Тогда
`readProjectSettings(dataDir(ALPHA)).vendorAccounts` не содержит `claude`, а
`projectVendorAccount(readProjectSettings(dataDir(ALPHA)), 'claude')` равно `firstVendorAccountId('claude')`.
`projectVendorAccount` добавить в импорт из `src/shared/projects/action-templates` (`:17`).

Если test покажет, что код и сейчас неверен, код исправляется в том же PR, и это записывается в «Итог».

## Готово, когда

- [ ] Новый test в `test/contract/project-accounts.test.ts`: с mutant-ом «убрать `&& accounts[vendor] !== ''`»
      (`src/shared/projects/action-templates.ts:406`) он красный, без mutant-а — зелёный. Исполнитель ставит mutant в
      своём worktree, запускает test (`node scripts/vitest-electron.mjs test/contract/project-accounts.test.ts`),
      снимает mutant (`git checkout -- src/shared/projects/action-templates.ts`) и записывает оба exit code как evidence.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/contract/project-accounts.test.ts` with mutant M1 (drop && accounts[vendor] !== empty string) exit 1, without it exit 0 · mac - · 025d1716ea83f2670767169c420867ab62b01fa0
- [ ] Ни один существующий test не изменён; остальные test-ы файла зелёные.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/contract/project-accounts.test.ts` exit 0, 19 of 19; diff adds one test and one import, no existing test changed · mac - · 025d1716ea83f2670767169c420867ab62b01fa0
- [ ] `pnpm lint`, `pnpm typecheck` — exit 0; `ci-ok` зелёный на head PR.

## Тесты

- `test/contract/project-accounts.test.ts` — критерии 1 и 2 (extend: блок `an old client`, `:147`; импорт `:17`)

## Где в коде

- `src/shared/projects/action-templates.ts` — чтение `vendorAccounts` из файла (`:403`), пустой id (`:406`), `projectVendorAccount` (`:462`).
- `src/main/projects/settings.ts` — `readProjectSettings` (`:42`).
- `src/shared/vendors/account.ts` — `firstVendorAccountId` (`:99`).
- `test/contract/project-accounts.test.ts` — импорты (`:14`, `:17`, `:18`), блок `an old client` (`:147`), test неизвестного Vendor-а (`:159`).

## Итог

- Код верен: новый test зелёный на текущем `action-templates.ts`, правки кода нет.
- Один test в `test/contract/project-accounts.test.ts` (`:164`), в блоке `an old client` сразу за test-ом неизвестного
  Vendor-а: файл с `vendorAccounts: { claude: '' }` читается без `claude`, а `projectVendorAccount` отвечает
  `firstVendorAccountId('claude')`. `projectVendorAccount` добавлен в импорт (`:17`); существующие test-ы не тронуты.
- Mutant M1 (убрано `&& accounts[vendor] !== ''`, `action-templates.ts:406`): новый test красный, exit 1
  (`expected { claude: '' } to not have property "claude"`); без него — 19 из 19, exit 0.
- Второй mutant: `projectVendorAccount` (`action-templates.ts:463`) отвечает `''` вместо `firstVendorAccountId(vendor)`
  — новый test красный, exit 1 (`expected '' to be 'claude-first'`).
- `pnpm typecheck`, `pnpm lint` — exit 0. Gate fast не запускался (бриф: на этом Mac он зависает); `ci-ok` ждёт
  Orchestrator.
