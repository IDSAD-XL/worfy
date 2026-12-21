# 11 — перенос Harness предлагает объединить `gate/state` и `worktree-sessions`, которые уже есть в Harness home

Type: task
Status: done 2026-12-21T02:47Z
PR: #3193
Branch: mutation-2026-12-13-r13/11
Blocked by: —
Source: [spec.md](../spec.md), раздел «Выжившие — MED», находка S21-M3

Кто: агент. Глубина review — `low`.

## Что происходит

На коммите `cbfce7c84` форма переноса старого Harness из Claude home (`~/.claude`) в Harness home строит план в
`buildPlan` (`src/main/harness/migrate/plan.ts:330`). Состояние машины — три строки (`:500`–`:504`): Gate registry
(`merge: false`), Gate markers `gate/state` и worktree locks `worktree-sessions` (`merge: true`). Строка, чья цель уже
есть в Harness home, считается занятой и предлагает только Keep, но для папок с `merge: true` цель не мешает:
`const taken = !state.merge && existsSync(join(harnessHome, state.to))` (`:507`). Тогда строка предлагает
`['remove', 'keep']` (`:305`) с note «files already in the target stay as they are» (`:514`).

Выживший mutant S21-M3: `!state.merge &&` удалено. Когда `<harnessHome>/gate/state` или `worktree-sessions` уже есть —
а это вероятно, если plugin уже запускал gate, — форма предлагает для Gate markers и worktree locks только Keep
(«… is already there»), и они остаются в `~/.claude`. Test-ы плана (`test/contract/harness-migrate.test.ts:191`)
строят план для пустого Harness home.

## Что делаем

Добавить test в `test/contract/harness-migrate.test.ts`, блок «the plan of the form» (`:115`). Sandbox (временные
Claude home и Harness home) и `plan()` — из `test/contract/harness-migrate-harness.ts` (`plan`, `:242`; `harnessHome`
sandbox-а, `:134`).

1. В Claude home есть `gate/state/` и `worktree-sessions/` (как в фикстуре test-а `:191`); в Harness home заранее
   создать `gate/state/` и `worktree-sessions/`.
2. `const view = plan()`.
3. Строки `state:gate-state` и `state:worktree-sessions` — `choices` `['remove', 'keep']`, note
   «files already in the target stay as they are».

С mutant-ом `choices` — `['keep']`, note «… is already there».

Пересечение: открытый Ticket `mutation-2026-12-13-r11/11` и его открытый PR #3038 дописывают test в этот же файл,
блок «the move» (`:318`), про другой mutant (`apply.ts`). Кто приземляется вторым, делает rebase.

Если test покажет, что код и сейчас неверен, код исправляется в том же PR, и это записывается в «Итог».

## Готово, когда

- [ ] Новый test в `test/contract/harness-migrate.test.ts`: с mutant-ом «`const taken = !state.merge && existsSync(…)`
      → `const taken = existsSync(…)`» (`src/main/harness/migrate/plan.ts:507`) красный, без mutant-а — зелёный.
      Исполнитель ставит mutant в своём worktree, запускает test
      (`node scripts/vitest-electron.mjs test/contract/harness-migrate.test.ts`), снимает mutant
      (`git checkout -- src/main/harness/migrate/plan.ts`) и записывает оба exit code как evidence.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/contract/harness-migrate.test.ts` exit 1 with mutant S21-M3 (plan.ts taken without !state.merge), exit 0 without it (56 of 56) · mac - · 9e86c74612b2a44088edcd051856f870afcccec3
- [ ] Ни один существующий test не изменён (и `harness-migrate-harness.ts` тоже); остальные test-ы файла зелёные.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/contract/harness-migrate.test.ts` exit 0, 56 of 56; diff adds one test, harness-migrate-harness.ts untouched · mac - · 9e86c74612b2a44088edcd051856f870afcccec3
- [ ] `pnpm lint`, `pnpm typecheck` — exit 0; `ci-ok` зелёный на head PR.
  - evidence: test-run pass · `pnpm lint` exit 0, `pnpm typecheck` exit 0 (ci-ok on the PR head is the orchestrator check) · mac - · 9e86c74612b2a44088edcd051856f870afcccec3

## Тесты

- `test/contract/harness-migrate.test.ts` — критерий 1 (extend: блок «the plan of the form», `:115`; строки состояния — `:191`)

## Где в коде

- `src/main/harness/migrate/plan.ts` — `choices` строки (`:305`), `buildPlan` (`:330`), строки состояния (`:500`–`:504`), `taken` (`:507`), note (`:514`).
- `test/contract/harness-migrate.test.ts` — блок «the plan of the form» (`:115`), строки состояния (`:191`), блок «the move» (`:318`).
- `test/contract/harness-migrate-harness.ts` — sandbox (`:134`), `plan` (`:242`).

## Итог

- Новый test в `test/contract/harness-migrate.test.ts`, блок «the plan of the form», последним (`:317`): в Harness
  home sandbox-а заранее созданы `gate/state/`, `worktree-sessions/` и `gate/config.json`. Строки
  `state:gate-state` и `state:worktree-sessions` — `choices` `['remove', 'keep']`, по умолчанию `remove`, note
  «files already in the target stay as they are»; строка `state:gate-config` — только `['keep']` с note
  «… is already there». Код верен, правки кода нет; существующие test-ы и `harness-migrate-harness.ts` не тронуты.
- Mutant-ы (каждый поставлен в worktree и снят `git checkout -- src/main/harness/migrate/plan.ts`), запуск
  `node scripts/vitest-electron.mjs test/contract/harness-migrate.test.ts -t "Gate markers and worktree locks"`:
  S21-M3 (`!state.merge &&` удалено) — exit 1, `choices` `['keep']`; ветка note `state.merge ? … : null` заменена
  на `null` — exit 1; `taken` всегда `false` (registry, который уже есть, снова предлагает Remove) — exit 1. Без
  mutant-ов весь файл — exit 0, 56 из 56.
- `pnpm typecheck`, `pnpm lint` — exit 0. Gate fast не запускался (бриф: на этом Mac он зависает); `ci-ok` ждёт
  Orchestrator.
