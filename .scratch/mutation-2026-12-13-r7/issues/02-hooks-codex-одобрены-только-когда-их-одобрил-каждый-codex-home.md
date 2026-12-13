# 02 — Hooks Codex одобрены, только когда их одобрил каждый CODEX_HOME

Type: task
Status: claimed 2026-12-13T06:52Z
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
- [ ] Ни один существующий test не изменён; остальные test-ы файла зелёные.
- [ ] `pnpm lint`, `pnpm typecheck` — exit 0; `ci-ok` зелёный на head PR.

## Тесты

- `test/contract/harness-changed.test.ts` — критерии 1 и 2 (extend: новый блок; `firstWindowCaller`, `:117`)

## Где в коде

- `src/main/ipc/harness.ts` — `accountFolders` (`:122`), `accountHooksTrust` (`:132`), `every` (`:138`), `checkCodexHooks` (`:207`), handler (`:222`).
- `src/main/vendors/registry.ts` — `vendorDriver` (`:9`).
- `src/main/vendors/accounts-store.ts` — `vendorAccountStore` (`:160`).
- `src/main/vendors/harness-hooks.ts` — `trustIn` (`:27`).
- `test/contract/harness-changed.test.ts` — mock installer-а (`:59`), `modules` (`:111`), `firstWindowCaller` (`:117`).
