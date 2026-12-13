# 01 — Claude Code, запущенный в terminal, не считается брошенным процессом worfy: test на `previous()`

Type: task
Status: claimed 2026-12-13T01:12Z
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
- [ ] Ни один существующий test не изменён; остальные test-ы файла зелёные.
- [ ] `pnpm lint`, `pnpm typecheck` — exit 0; `ci-ok` зелёный на head PR.

## Тесты

- `test/contract/vendor-account-homes.test.ts` — критерии 1 и 2 (extend: новый `it` рядом с test-ом continuation, `:187`)

## Где в коде

- `src/main/agent/app-orchestrators.ts` — `previous()` (`:301`), `ours` (`:314`), `kill` (`:327`), `run` (`:277`).
- `src/main/agent/continuity.ts` — `parentState` (`:178`), `processListing` (`:878`).
- `test/contract/vendor-account-homes.test.ts` — живая запись `entrypoint: 'cli'` (`:100`), `restartCheckParts` (`:188`).
