# 04 — Restart отказывает, пока Update выключен

Type: task
Status: done 2026-12-21T02:47Z
PR: #3193
Blocked by: —
Source: [spec.md](../spec.md), раздел «Выжившие — MED», находка M1

Кто: агент. Глубина review — `low`.

## Что происходит

На коммите `1d8ef591b` запрос окна `update.restart` (`src/shared/ipc/update.ts:221`, handler —
`src/main/ipc/update.ts:518`) идёт в `UpdateService.restart` (`:122`). `:124` —
`if (!this.options.enabled || restarts === undefined) return Promise.resolve(OFF)`: в копии, где Update выключен
(`updateEnabled`, `src/main/update/stable-copy.ts:59`: не Stable copy и нет `WORFY_UPDATE=1`), перезапуск отказывает.
`appUpdate()` строит `Restarts` всегда (`src/main/ipc/update.ts:423`), так что в такой копии отказ даёт только
`!this.options.enabled`.

Выживший mutant: `!this.options.enabled ||` убрано (`:124`). Test-ы остаются зелёными: test
`off, refuses a restart and a roll back` (`test/contract/update-restart.test.ts:805`) строит выключенный сервис без
`restarts`, и отказ даёт `restarts === undefined`. С таким кодом UI кнопку прячет, но запрос `update.restart` доходит до `Restarts`, и
копия с выключенным Update (например, dev-запуск) может уйти в перезапуск для Update.

## Что делаем

Добавить test в `test/contract/update-restart.test.ts`, в блок `The service` (`:797`): `new UpdateService({ enabled: false, …, restarts })`,
где `restarts` — stub с `restart: vi.fn()`, `rollback: vi.fn()`, `pending: false` (приведение к `Restarts`). `restart('now')`
→ `{ outcome: 'refused', reason: 'Update is off in this copy of worfy' }`, `restarts.restart` не вызван. То же для
`rollback` (`:131`) — та же проверка на `:133`, она этим mutant-ом не задета, но test фиксирует обе.

Если test покажет, что код и сейчас неверен, код исправляется в том же PR, и это записывается в «Итог».

## Готово, когда

- [ ] Новый test в `test/contract/update-restart.test.ts`: с mutant-ом «убрано `!this.options.enabled ||`»
      (`src/main/ipc/update.ts:124`) он красный, без mutant-а — зелёный. Исполнитель ставит mutant в своём worktree,
      запускает test (`node scripts/vitest-electron.mjs test/contract/update-restart.test.ts`), снимает mutant
      (`git checkout -- src/main/ipc/update.ts`) и записывает оба exit code как evidence.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/contract/update-restart.test.ts` exit 1 with the mutant (enabled check dropped in restart), exit 0 without it · mac - · 714287f6db2b21eb72a60319b3fd33c6f9705dd9
- [ ] Ни один существующий test не изменён; остальные test-ы файла зелёные.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/contract/update-restart.test.ts` exit 0, 53 passed 1 skipped, no existing test changed · mac - · 714287f6db2b21eb72a60319b3fd33c6f9705dd9
- [ ] `pnpm lint`, `pnpm typecheck` — exit 0; `ci-ok` зелёный на head PR.
  - evidence: test-run pass · `pnpm lint` exit 0, `pnpm typecheck` exit 0 · mac - · 714287f6db2b21eb72a60319b3fd33c6f9705dd9

## Тесты

- `test/contract/update-restart.test.ts` — критерий 1 (extend: блок `The service`, `:797`)

## Где в коде

- `src/main/ipc/update.ts` — `restart` (`:122`), проверка `enabled` (`:124`), `rollback` (`:131`), `Restarts` в `appUpdate` (`:423`).
- `test/contract/update-restart.test.ts` — блок `The service` (`:797`), test выключенного сервиса (`:805`).

## Итог

- Код верен: новый test зелёный на текущем `src/main/ipc/update.ts`, правки кода нет.
- Один test в `test/contract/update-restart.test.ts` (`:813`), в блоке `The service` сразу за test-ом выключенного
  сервиса: `UpdateService` с `enabled: false` и stub-ом `Restarts` отказывает в `restart('now')` и в roll back, stub-ы
  `restart` и `rollback` не вызваны. Существующие test-ы не тронуты.
- Mutant M1 (в `restart` убрано `!this.options.enabled ||`, `update.ts:124`): новый test красный, exit 1; без него —
  53 passed, 1 skipped, exit 0.
- Второй mutant: то же в `rollback` (`update.ts:133`) — новый test красный, exit 1.
- `pnpm typecheck`, `pnpm lint` — exit 0. Gate fast не запускался (бриф: на этом Mac он зависает); `ci-ok` ждёт
  Orchestrator.
