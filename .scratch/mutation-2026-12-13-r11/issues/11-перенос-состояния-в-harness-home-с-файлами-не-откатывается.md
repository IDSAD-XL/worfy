# 11 — перенос состояния в Harness home, где уже лежат файлы, не откатывается

Type: task
Status: claimed 2026-12-13T09:31Z
Blocked by: —
Source: [spec.md](../spec.md), раздел «Выжившие — MED», находка S18-M6

Кто: агент. Глубина review — `low`.

## Что происходит

На коммите `7aa0b65d9` перенос старого Harness из Claude home в Harness home (`applyMigration`,
`src/main/harness/migrate/apply.ts:320`) переносит и состояние: папки `gate/state` и `worktree-sessions` идут с
`merge: true` (`src/main/harness/migrate/plan.ts:502`–`:503`). План обещает в своей строке «files already in the target
stay as they are» (`plan.ts:514`). Это держит `stateCopies` (`apply.ts:544`): файл, который в Harness home уже есть, не
копируется — `if (state.merge && existsSync(join(harnessHome, state.to, rel))) continue` (`:556`). Шаг `state` потом
пишет копии в `moveState` (`:679`), и файл, оказавшийся на месте, — отказ «… appeared during the move» (`:684`).

Выживший mutant S18-M6: строка `:556` удалена. Перенос `gate/state` или `worktree-sessions` в Harness home, где уже есть
такой файл, падает на шаге `state`, и весь перенос откатывается — вместо обещанного «оставить, что уже есть». Test-ы
`test/contract/harness-migrate.test.ts` переносят состояние только в пустой Harness home.

## Что делаем

Добавить test в `test/contract/harness-migrate.test.ts`, блок «the move» (`:318`). Sandbox (временные Claude home и
Harness home) и хелперы — из `test/contract/harness-migrate-harness.ts`: `sandbox`, `plan` (`:242`), `selection`
(`:245`), `applyOptions` (`:252`).

1. В Harness home уже лежит `gate/state/a.json` с текстом `old`; в Claude home — `gate/state/a.json` и
   `gate/state/b.json` (свои тексты).
2. `const view = plan()`; для строки `state:gate-state` выбран remove:
   `await applyMigration(selection(view, (id) => (id === 'state:gate-state' ? 'remove' : undefined)), applyOptions())`.
3. Ответ — `outcome: 'done'`; `gate/state/a.json` в Harness home — по-прежнему `old`; `gate/state/b.json` скопирован
   из Claude home.

С mutant-ом ответ — `{ outcome: 'failed', step: 'state', …, rolledBack: true }`.

Если test покажет, что код и сейчас неверен, код исправляется в том же PR, и это записывается в «Итог».

## Готово, когда

- [ ] Новый test в `test/contract/harness-migrate.test.ts`: с mutant-ом «строка
      `if (state.merge && existsSync(join(harnessHome, state.to, rel))) continue` удалена»
      (`src/main/harness/migrate/apply.ts:556`) красный, без mutant-а — зелёный. Исполнитель ставит mutant в своём
      worktree, запускает test (`node scripts/vitest-electron.mjs test/contract/harness-migrate.test.ts`), снимает
      mutant (`git checkout -- src/main/harness/migrate/apply.ts`) и записывает оба exit code как evidence.
- [ ] Ни один существующий test не изменён (и `harness-migrate-harness.ts` тоже); остальные test-ы файла зелёные.
- [ ] `pnpm lint`, `pnpm typecheck` — exit 0; `ci-ok` зелёный на head PR.

## Тесты

- `test/contract/harness-migrate.test.ts` — критерий 1 (extend: блок «the move», `:318`)

## Где в коде

- `src/main/harness/migrate/apply.ts` — `applyMigration` (`:320`), `stateCopies` (`:544`, пропуск на `:556`), `moveState` (`:679`, отказ на `:684`).
- `src/main/harness/migrate/plan.ts` — состояния с `merge: true` (`:502`–`:503`), обещание плана (`:514`).
- `test/contract/harness-migrate.test.ts` — блок «the move» (`:318`).
- `test/contract/harness-migrate-harness.ts` — `plan` (`:242`), `selection` (`:245`), `applyOptions` (`:252`).
