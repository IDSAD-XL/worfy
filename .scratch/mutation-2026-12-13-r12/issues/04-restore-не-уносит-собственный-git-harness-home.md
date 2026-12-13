# 04 — restore.mjs не уносит собственный `.git` Harness home

Type: task
Status: done 2026-12-13T13:03Z
PR: #3086
Blocked by: —
Source: [spec.md](../spec.md), раздел «Выжившие — MED», находка S20-M4

Кто: агент. Глубина review — `medium`.

## Что происходит

На коммите `171ecb27b` перенос старого Harness из `~/.claude` в Harness home (папку Harness вне Claude home) делает
commit своих изменений в Harness home. Если Harness home ещё не git-репозиторий, перенос сам делает `git init`
(`commit`, `src/main/harness/migrate/apply.ts:715`; проверка — `:722`) и пишет в manifest backup-а
`harnessGitInit = true` (`:724`). Откат (`restore.mjs`, из `src/main/harness/migrate/restore.ts`) читает этот флаг:
репозиторий, который сделал перенос, он не откатывает commit-ом (`:436`), а уносит его `.git` в
`<backup>/after/harness-git/` (`:445`; `harnessGit` — `:413`, `keepAside` — `:355`).

Выживший mutant S20-M4: `manifest.harnessGitInit &&` на `:445` убрано. Если Harness home был git-репозиторием человека
до переноса, restore.mjs уносит его `.git` в `after/`: собственный репозиторий человека остаётся без истории на месте.
Test `test/contract/harness-migrate.test.ts:602` проверяет только случай, когда `.git` сделал перенос
(`after/` = `['harness-git']`); случай `harnessGitInit: false` не проверяет никто.

## Что делаем

Добавить test в `test/contract/harness-migrate-boundaries.test.ts`, блок «boundaries, races and what changed after
the move» (`:15`), по образцу `:52` и с `runRestore` (`:17`).

1. До переноса: `git(sandbox.harnessHome, 'init', '-q')` и один commit файла в Harness home (`git`,
   `test/contract/harness-migrate-harness.ts:60`; имя и e-mail автора — пример, `test@example.com`).
2. `applyMigration(selection(plan()), applyOptions())` → `done`; в manifest backup-а `harnessGitInit` — `false`.
3. `runRestore()` → exit 0, `stderr` пуст.
4. `<harnessHome>/.git` на месте, в нём commit шага 1 (`git log` его называет); `<backup>/after/harness-git` нет.

С mutant-ом на шаге 4 `.git` ушёл в `<backup>/after/harness-git/`. Harness home песочницы лежит внутри Claude home
(`test/contract/harness-migrate-harness.ts:134`), который сам git-репозиторий: вложенный репозиторий там — то, что есть
у человека с собственным репозиторием Harness.

Если test покажет, что код и сейчас неверен, код исправляется в том же PR, и это записывается в «Итог».

## Готово, когда

- [ ] Новый test в `test/contract/harness-migrate-boundaries.test.ts`: с mutant-ом «`manifest.harnessGitInit &&`
      убрано» (`src/main/harness/migrate/restore.ts:445`) красный, без mutant-а — зелёный. Исполнитель ставит mutant в
      своём worktree, запускает test (`node scripts/vitest-electron.mjs test/contract/harness-migrate-boundaries.test.ts`),
      снимает mutant (`git checkout -- src/main/harness/migrate/restore.ts`) и записывает оба exit code как evidence.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/contract/harness-migrate-boundaries.test.ts` exit 1 with mutant S20-M4 (restore.ts manifest.harnessGitInit && removed), exit 0 without it · mac - · 7aadeddf5e264e3b5967dbb3d7221416c2837bf8
- [ ] Ни один существующий test не изменён; остальные test-ы файла зелёные.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/contract/harness-migrate-boundaries.test.ts` exit 0, 15 passed, no existing test changed · mac - · 7aadeddf5e264e3b5967dbb3d7221416c2837bf8
- [ ] `pnpm lint`, `pnpm typecheck` — exit 0; `ci-ok` зелёный на head PR.

## Тесты

- `test/contract/harness-migrate-boundaries.test.ts` — критерий 1 (extend: блок «boundaries, races and what changed after the move», `:15`; образец `:52`; `runRestore`, `:17`)

## Где в коде

- `src/main/harness/migrate/restore.ts` — `keepAside` (`:355`), `harnessGit` (`:413`), откат Harness home (`:436`), унос `.git` (`:445`).
- `src/main/harness/migrate/apply.ts` — `commit` (`:715`), `git init` и `harnessGitInit = true` (`:722`–`:724`).
- `test/contract/harness-migrate-boundaries.test.ts` — `runRestore` (`:17`), test того, что изменилось после переноса (`:52`).
- `test/contract/harness-migrate-harness.ts` — `git` (`:60`), Harness home песочницы (`:134`), `backupDir` (`:260`).

## Итог

- Код верен: правки в `src/` нет, PR добавляет только test.
- Новый test `test/contract/harness-migrate-boundaries.test.ts:79-100`: до переноса Harness home — git-репозиторий
  с одним commit-ом; перенос `done`, в manifest `harnessGitInit` — `false`; `restore.mjs` — exit 0, `stderr` пуст;
  `.git` на месте, commit человека в `git log`, `after/harness-git` нет.
- Сверх тикета test проверяет, что commit переноса в этом репозитории откачен commit-ом (`Revert "…`) и tracked-файлы
  не отличаются от него: так ловится и mutant «откат Harness home убран» (`restore.ts:436`), иначе выживавший в
  этом файле.
- Mutant-ы (`node scripts/vitest-electron.mjs test/contract/harness-migrate-boundaries.test.ts`): S20-M4
  (`manifest.harnessGitInit &&` убрано, `restore.ts:445`) — exit 1; `if (false) revert(harnessHome…)`
  (`restore.ts:436`) — exit 1; `if (true)` вместо `if (!isRepoRoot(harnessHome))` (`apply.ts:722`) — exit 1; без
  mutant-ов — exit 0, 15 test-ов.
- `pnpm typecheck` — exit 0, `pnpm lint` — exit 0. Gate по брифу не запускался.
