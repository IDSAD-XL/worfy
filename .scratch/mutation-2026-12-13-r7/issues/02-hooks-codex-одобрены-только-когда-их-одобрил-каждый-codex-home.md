# 02 — Hooks Codex одобрены, только когда их одобрил каждый CODEX_HOME

Type: task
Status: done 2026-12-13T08:51Z
PR: #3027
Blocked by: —
Source: [spec.md](../spec.md), раздел «Выжившие — HIGH», находка H3

Кто: агент. Глубина review — `medium`.

## Что происходит

На коммите `1d8ef591b` кнопка «Check again» шага «Approve the Harness hooks in Codex» идёт в handler
`harness.codexHooks` (`src/main/ipc/harness.ts:222`) → `checkCodexHooks` (`:207`). Сначала он спрашивает драйвер Codex
про CODEX_HOME по умолчанию (`harnessHooks.trust()`, `:210`). Если там hooks Harness одобрены, он спрашивает каждую
папку Codex account-ов этой Machine (`accountHooksTrust`, `:132`, вызов на `:212`): Codex доверяет hooks по папкам.
Папки берёт `accountFolders` (`:122`) из `vendorAccountStore()` (`src/main/vendors/accounts-store.ts:160`), ответ папки —
`trustIn` драйвера (`src/main/vendors/harness-hooks.ts:27`). `:138` — `if (answers.every((answer) => answer === 'approved')) return 'approved'`,
иначе `not-approved`, если хоть одна папка так ответила, или `unknown`.

Выживший mutant: `every` → `some` (`:138`). Test-ы остаются зелёными: `accountHooksTrust` приватна, и ни один test не
вызывает `harness.codexHooks`. `test/contract/codex-harness-hooks.test.ts` проверяет только `trustIn` одной папки
(`:251`), `test/contract/harness-changed.test.ts` — другие handler-ы того же модуля. С таким кодом шаг считает hooks
одобренными, когда их одобрил хотя бы один CODEX_HOME, и больше не спрашивает. Codex Session под другим account-ом
идёт без hooks Harness, и человек об этом не знает.

## Что делаем

Добавить test-ы в `test/contract/harness-changed.test.ts`, новым блоком `harness.codexHooks`. Handler зовётся через
`firstWindowCaller` (`:117`), модуль уже подключён (`modules`, `:111`), installer подменён (`:59`).

1. Драйвер Codex (mock `../../src/main/vendors/registry` с `importOriginal`, `vendorDriver('codex')` с подменённым
   `harnessHooks`): `trust()` → `approved`; два Codex account-а с папками, которые существуют (временные папки под
   `env.scratch`; список account-ов — mock `../../src/main/vendors/accounts-store` или настоящий файл account-ов в
   `WORFY_DATA_DIR`); `trustIn` отвечает `approved` для первой и `not-approved` для второй → ответ handler-а
   `trust: 'not-approved'`.
2. Обе папки отвечают `approved` → `trust: 'approved'`.

Код не меняется: test идёт через экспортированный handler. Если mock-и ломают другие test-ы файла, разрешено
минимальное изменение кода: экспортировать `accountHooksTrust` без изменения поведения и вызвать её прямо. Это
изменение записывается в «Итог».

Если test покажет, что код и сейчас неверен, код исправляется в том же PR, и это записывается в «Итог».

## Готово, когда

- [ ] Новый test 1 в `test/contract/harness-changed.test.ts`: с mutant-ом «`every` → `some`»
      (`src/main/ipc/harness.ts:138`) он красный, без mutant-а — зелёный. Исполнитель ставит mutant в своём worktree,
      запускает test (`node scripts/vitest-electron.mjs test/contract/harness-changed.test.ts`), снимает mutant
      (`git checkout -- src/main/ipc/harness.ts`) и записывает оба exit code как evidence. Если исполнитель
      экспортировал код для test-а, mutant ставится в тот же код после этого изменения.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/contract/harness-changed.test.ts` exit 1 with the mutant every -> some at src/main/ipc/harness.ts:138 (2 of 20 red, the new tests not-approved and unknown), exit 0 without it (20 of 20) · mac - · f3bcff4f02f68939e48cac6fca77190fb2409393
- [ ] Ни один существующий test не изменён; остальные test-ы файла зелёные.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/contract/harness-changed.test.ts` exit 0, 20 of 20; the diff only adds imports, a vendors/registry mock and a new describe block · mac - · f3bcff4f02f68939e48cac6fca77190fb2409393
- [ ] `pnpm lint`, `pnpm typecheck` — exit 0; `ci-ok` зелёный на head PR.

## Тесты

- `test/contract/harness-changed.test.ts` — критерии 1 и 2 (extend: новый блок; `firstWindowCaller`, `:117`)

## Где в коде

- `src/main/ipc/harness.ts` — `accountFolders` (`:122`), `accountHooksTrust` (`:132`), `every` (`:138`), `checkCodexHooks` (`:207`), handler (`:222`).
- `src/main/vendors/registry.ts` — `vendorDriver` (`:9`).
- `src/main/vendors/accounts-store.ts` — `vendorAccountStore` (`:160`).
- `src/main/vendors/harness-hooks.ts` — `trustIn` (`:27`).
- `test/contract/harness-changed.test.ts` — mock installer-а (`:59`), `modules` (`:111`), `firstWindowCaller` (`:117`).

## Итог

- Код верен: новые test-ы зелёные на текущем `src/main/ipc/harness.ts`, правки кода нет, `accountHooksTrust` не
  экспортирована — test-ы идут через handler `harness.codexHooks` (`firstWindowCaller`).
- В `test/contract/harness-changed.test.ts` добавлены: mock `../../src/main/vendors/registry` (`:110`), который при
  заданном сценарии подменяет `harnessHooks` драйвера Codex (`trust()` и `trustIn` по папке, папки запоминаются), и
  блок `harness.codexHooks` (`:330`). Два Codex account-а добавлены в настоящий список account-ов
  (`vendorAccountStore().add`, `WORFY_DATA_DIR` — папка test-а), их папки созданы под `env.scratch`; после блока
  account-ы снимаются (`remove`). Status installer-а в этих test-ах читается через `vi.spyOn` на экземпляре
  `appInstaller()`: fake installer файла на `status()` отвечает отказом, сам fake не менялся.
- Test-ы: папки отвечают `approved` и `not-approved` → `trust: 'not-approved'` (`:364`); обе `approved` →
  `approved` (`:369`); `approved` и `unknown` → `unknown` (`:374`). В первых двух проверено, что спрошены обе папки.
- Mutant «`every` → `some`» (`harness.ts:138`): exit 1, красные test-ы `not-approved` и `unknown`; без него — exit 0,
  20 из 20.
- Mutant «всегда `not-approved`» вместо `answers.includes('not-approved') ? … : 'unknown'` (`harness.ts:139`): exit 1,
  красный test `unknown`.
- Mutant «account-ы не спрашиваются» (`harness.ts:212`, `trust = first`): exit 1, красные все три новых test-а.
- Существующие test-ы не тронуты; `pnpm typecheck`, `pnpm lint` — exit 0.
