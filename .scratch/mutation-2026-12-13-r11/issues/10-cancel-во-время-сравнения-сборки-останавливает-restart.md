# 10 — Cancel во время сравнения сборки с GitHub останавливает Restart

Type: task
Status: claimed 2026-12-13T12:18Z
Blocked by: —
Source: [spec.md](../spec.md), раздел «Выжившие — MED», находка S18-M5

Кто: агент. Глубина review — `low`.

## Что происходит

На коммите `7aa0b65d9` «Restart now» и взведённый «Restart when idle» ставят готовую сборку через `installNow`
(`src/main/update/restart.ts:355`). Он запоминает поколение (`generation`, растёт при каждом Cancel) и проверяет его
после каждого ожидания: после чтения окружения (`:360`) и после сравнения с GitHub «впереди ли сборка запущенного
коммита» (`aheadOfRunning`, `:374`, запрос — `:380`): `if (generation !== this.generation) return { outcome: 'cancelled' }`
(`:363`). Только потом запускается helper, и worfy выходит (`:364`).

Выживший mutant S18-M5: вторая проверка (`:363`) удалена. Cancel, нажатый, пока идёт сравнение с GitHub, не действует:
worfy запускает helper и выходит. Test «a cancel while the restart is asked for stops it»
(`test/contract/update-restart.test.ts:382`) держит только чтение окружения (`env`), а сравнение в test-ах отвечает
сразу (`aheadClient`, `:77`; `answering`, `:536`).

## Что делаем

Добавить test в `test/contract/update-restart.test.ts`, блок «Restart now» (`:151`), рядом с `:382` и по его образцу.

1. `readyBuild()` (`:113`); `const compare = deferred<…>()` (`deferred`, `:126`);
   `restarts(new FakeIdle(true), { client: { compare: () => compare.promise } })` (`restarts`, `:91`).
2. `const answer = subject.restart('now')`; дождаться, пока сравнение спрошено; `await subject.restart('cancel')` →
   `{ outcome: 'cancelled' }`.
3. `compare.resolve({ ok: true, value: { status: 'ahead', files: ['src/main/x.ts'], commits: [] } })`.
4. `await answer` равно `{ outcome: 'cancelled' }`, `spawned` пуст, `quit` не вызван.

С mutant-ом ответ — `{ outcome: 'quitting' }`, helper запущен.

Пересечение: открытый Ticket `mutation-2026-12-13-r7/04` (Restart отказывает, пока Update выключен) тоже дописывает test в
этот файл, в блок «The service» (`:797`). Кто приземляется вторым, делает rebase.

Если test покажет, что код и сейчас неверен, код исправляется в том же PR, и это записывается в «Итог».

## Готово, когда

- [ ] Новый test в `test/contract/update-restart.test.ts`: с mutant-ом «вторая
      `if (generation !== this.generation) return { outcome: 'cancelled' }` удалена» (`src/main/update/restart.ts:363`)
      красный, без mutant-а — зелёный. Исполнитель ставит mutant в своём worktree, запускает test
      (`node scripts/vitest-electron.mjs test/contract/update-restart.test.ts`), снимает mutant
      (`git checkout -- src/main/update/restart.ts`) и записывает оба exit code как evidence.
- [ ] Ни один существующий test не изменён; остальные test-ы файла зелёные.
- [ ] `pnpm lint`, `pnpm typecheck` — exit 0; `ci-ok` зелёный на head PR.

## Тесты

- `test/contract/update-restart.test.ts` — критерий 1 (extend: блок «Restart now», `:151`; образец `:382`; `restarts`, `:91`; `deferred`, `:126`)

## Где в коде

- `src/main/update/restart.ts` — `installNow` (`:355`, проверки поколения на `:360` и `:363`), `aheadOfRunning` (`:374`, сравнение на `:380`).
- `test/contract/update-restart.test.ts` — `aheadClient` (`:77`), `restarts` (`:91`), `readyBuild` (`:113`), `deferred` (`:126`), test Cancel (`:382`).
