# 01 — Claude Code, запущенный в terminal, не считается брошенным процессом worfy: test на `previous()`

Type: task
Status: done 2026-12-13T03:05Z
PR: #2914
Branch: mutation-2026-12-13-01
Blocked by: —
Source: [spec.md](../spec.md), раздел «Выжившие — HIGH», находка H1

Кто: агент. Глубина review — `medium` (test охраняет SIGKILL чужого процесса).

## Что происходит

На базовом коммите `9bd6ece6f` после перезапуска worfy проверяет, остался ли живой процесс Claude Code на Session,
которую worfy вёл до выхода:

- `src/main/agent/app-orchestrators.ts:301-318` — `previous()` в `restartCheckParts` (`:289`). Для каждого живого процесса
  на этой Session `parentState` (`src/main/agent/continuity.ts:178`) говорит, жив ли его родитель; список процессов даёт
  `processListing` (`continuity.ts:878`, `ps -axo pid=,ppid=` через `run`, `app-orchestrators.ts:277`).
- `:314` — `const ours = found.entrypoint === undefined || found.entrypoint === 'sdk-ts'`. Процесс другой программы
  (terminal, Claude desktop: `entrypoint: 'cli'`) никогда не «наш», поэтому `orphan` у него `false`.
- `:327` — `kill` шлёт SIGKILL процессу, который `previous()` назвал брошенным.

Выживший mutant: `ours` всегда `true` (`:314`). Test-ы остаются зелёными. С таким кодом Claude Code, который человек сам
запустил в terminal на той же Session и родитель которого ушёл (например, закрыто окно terminal-а), worfy примет за свой
брошенный процесс и убьёт. Человек теряет живую работу агента в terminal.

## Что делаем

Добавить test в `test/contract/vendor-account-homes.test.ts`. Файл уже зовёт `restartCheckParts()` (`:188`) и пишет
живую запись Session `entrypoint: 'cli'` (`:100`). Новый test:

1. Живая запись `entrypoint: 'cli'` на Session записи, список процессов, где родителя этого pid нет (`parentState`
   даёт `orphan`): `previous()` возвращает `{ pid, orphan: false }`.
2. Контрольный случай: та же запись с `entrypoint: 'sdk-ts'` даёт `orphan: true`. Без него первый пункт мог бы пройти
   и потому, что процесс вообще не `orphan`.

Список процессов подменяется в test-е (например, `vi.mock` модуля `continuity` с подменой только `processListing`
или подмена `node:child_process`); как именно — решает исполнитель. Если test покажет, что код и сейчас неверен,
код исправляется в том же PR, и это записывается в «Итог».

## Готово, когда

- [ ] Новый test в `test/contract/vendor-account-homes.test.ts`: с mutant-ом «`ours` всегда `true`»
      (`src/main/agent/app-orchestrators.ts:314`) он красный, без mutant-а — зелёный. Исполнитель ставит mutant в своём
      worktree, запускает test (`node scripts/vitest-electron.mjs test/contract/vendor-account-homes.test.ts`),
      снимает mutant (`git checkout`) и записывает оба exit code как evidence.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/contract/vendor-account-homes.test.ts` exit 1 with the mutant `const ours = true` (app-orchestrators.ts:314), exit 0 without it · mac - · dbc5377a474fc875e0820d37114a12dc4f96fcbd
  - evidence: review pass · PR #2914 · - - · 62e5a9ea0abfb5e500c0b01acd0393e3192d38c9
- [ ] Ни один существующий test не изменён; остальные test-ы файла зелёные.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/contract/vendor-account-homes.test.ts` exit 0, 7 of 7 passed; the diff adds one it and a mock of processListing only · mac - · dbc5377a474fc875e0820d37114a12dc4f96fcbd
  - evidence: review pass · PR #2914 · - - · 62e5a9ea0abfb5e500c0b01acd0393e3192d38c9
- [ ] `pnpm lint`, `pnpm typecheck` — exit 0; `ci-ok` зелёный на head PR.
  - evidence: ci-check pass · https://github.com/IDSAD-XL/worfy/actions/runs/49058258449/job/150907556846 · ci - · 62e5a9ea0abfb5e500c0b01acd0393e3192d38c9

## Тесты

- `test/contract/vendor-account-homes.test.ts` — критерии 1 и 2 (extend: новый `it` рядом с test-ом continuation, `:187`)

## Где в коде

- `src/main/agent/app-orchestrators.ts` — `previous()` (`:301`), `ours` (`:314`), `kill` (`:327`), `run` (`:277`).
- `src/main/agent/continuity.ts` — `parentState` (`:178`), `processListing` (`:878`).
- `test/contract/vendor-account-homes.test.ts` — живая запись `entrypoint: 'cli'` (`:100`), `restartCheckParts` (`:188`).

## Итог

- Код не менялся: test подтвердил, что `previous()` и сейчас верен — Claude Code с `entrypoint: 'cli'` без родителя
  получает `orphan: false`.
- Новый test `test/contract/vendor-account-homes.test.ts:202` подменяет список процессов: `vi.mock` модуля
  `continuity` заменяет только `processListing` (`:38-44`); пока `listing.text` равен `null`, работает настоящая
  функция, так что остальные test-ы файла идут как раньше. В подменённом списке процесс записи Session — сам
  процесс test-а — стоит с родителем pid 1 (на Windows — JSON формы `Win32_Process`), и `parentState` даёт `orphan`.
- Первый случай: запись `entrypoint: 'cli'` — `{ pid, orphan: false }`. Контрольный: та же запись с `entrypoint: 'sdk-ts'`
  — `{ pid, orphan: true }`. После test-а файл записи возвращается к `entrypoint: 'cli'`.
- Mutant «`ours` всегда `true`» (`src/main/agent/app-orchestrators.ts:314`) — test красный, exit 1. Mutant «`ours`
  только при `entrypoint === undefined`» (без `'sdk-ts'`) — красный контрольный случай, exit 1. Без mutant-ов — exit 0,
  7 test-ов файла.
- Ветка названа `mutation-2026-12-13-01`, а не `mutation-2026-12-13/01`: ветка Epic-а `mutation-2026-12-13` уже есть
  в origin, и git не создаёт рядом с ней ветку `mutation-2026-12-13/…`.
