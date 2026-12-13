# 06 — То же изменение после чистого состояния снова уходит в Save

Type: task
Status: done 2026-12-13T13:03Z
PR: #3086
Blocked by: —
Source: [spec.md](../spec.md), раздел «Выжившие — MED», находка S16-M3

Кто: агент. Глубина review — `low`.

## Что происходит

На коммите `171ecb27b` сигнал Save Product Session (`SaveSignal.once`, `src/main/product/save-signal.ts:467`) кладёт
в очередь Orchestrator-а сообщение «сохрани изменения под `docs/product`». Чтобы два сигнала подряд без новых правок
не слали два сообщения, он помнит fingerprint последних отправленных файлов (`this.sent`): тот же fingerprint — ответ
`already` (`:482`). Когда изменений нет, ответ `nothing`, и память сбрасывается (`this.sent.delete(projectId)`, `:478`).

Выживший mutant S16-M3: `this.sent.delete(projectId)` удалено. После Save, чистого состояния (правку сохранили или
сняли) и того же изменения снова Save отвечает `already` и ничего не шлёт: изменение не сохраняется, хотя человек
нажал Save. Test «two signals in a row without new changes make one message; a new edit makes the next one»
(`test/contract/product-save-signal.test.ts:145`) после первой правки делает вторую, другую, и чистого состояния между
ними нет.

## Что делаем

Добавить test в `test/contract/product-save-signal.test.ts`, блок «the save signal» (`:121`), рядом с `:145` и по его
образцу (`signal`, `:88`).

1. Правка `docs/product/roadmap/map.md` (текст C) → `signal` даёт `sent`, в очереди одно сообщение.
2. Файл возвращён к версии commit-а (`git checkout -- docs/product/roadmap/map.md` в репозитории test-а) → `nothing`.
3. Та же правка C снова → `sent`, в очереди два сообщения.
4. `onlyReads(gitCalls)` — как в соседних test-ах.

С mutant-ом на шаге 3 ответ `already`, в очереди одно сообщение.

Если test покажет, что код и сейчас неверен, код исправляется в том же PR, и это записывается в «Итог».

## Готово, когда

- [ ] Новый test в `test/contract/product-save-signal.test.ts`: с mutant-ом «`this.sent.delete(projectId)` удалено»
      (`src/main/product/save-signal.ts:478`) красный, без mutant-а — зелёный. Исполнитель ставит mutant в своём
      worktree, запускает test (`node scripts/vitest-electron.mjs test/contract/product-save-signal.test.ts`), снимает
      mutant (`git checkout -- src/main/product/save-signal.ts`) и записывает оба exit code как evidence.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/contract/product-save-signal.test.ts` exit 0 without the mutant; with S16-M3 (this.sent.delete(projectId) removed) exit 1, expected already to be sent · mac - · e3f31a20bb60d343d94af8108dec2857ad2e6894
- [ ] Ни один существующий test не изменён; остальные test-ы файла зелёные.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/contract/product-save-signal.test.ts` exit 0, 60 passed, existing tests unchanged · mac - · e3f31a20bb60d343d94af8108dec2857ad2e6894
- [ ] `pnpm lint`, `pnpm typecheck` — exit 0; `ci-ok` зелёный на head PR.

## Тесты

- `test/contract/product-save-signal.test.ts` — критерий 1 (extend: блок «the save signal», `:121`; образец `:145`; `signal`, `:88`)

## Где в коде

- `src/main/product/save-signal.ts` — `once` (`:467`), сброс памяти при `nothing` (`:478`), ответ `already` (`:482`).
- `test/contract/product-save-signal.test.ts` — `signal` (`:88`), `onlyReads` (`:111`), test двух сигналов (`:145`).

## Итог

- Код верен: правки в `src/main/product/save-signal.ts` нет, PR добавляет только test.
- Новый test `test/contract/product-save-signal.test.ts:159-173`: правка C → `sent`; файл возвращён `git checkout --` → `nothing`; та же правка C снова → `sent`, в очереди два сообщения; git только читает.
- Mutant S16-M3 (`this.sent.delete(projectId)` удалено, `save-signal.ts:478`) — exit 1: `expected 'already' to be 'sent'`. Mutant «память сбрасывается под чужим ключом» — тоже exit 1. Без mutant-ов весь файл — exit 0, 60 test-ов.
- `pnpm typecheck` — exit 0; `pnpm lint` — exit 0. `ci-ok` на head PR не ждали: его ждёт Orchestrator.
