# 06 — Новый mount Canvas не повторяет старый Re-pack

Type: task
Status: done 2026-12-13T08:51Z
PR: #3027
Branch: mutation-2026-12-13-r6/06
Blocked by: —
Source: [spec.md](../spec.md), раздел «Выжившие — MED», находка M7

Кто: агент. Глубина review — `low`.

## Что происходит

На коммите `b6e5df1a4` команда палитры Re-pack зовёт `requestRepack` (`src/renderer/canvas/sources/epics.ts:335`). Он
кладёт в store запрос с растущим номером `seq`. Canvas выполняет запрос через `useRepackRequests` (`:340`), его
вызывает меню Canvas (`src/renderer/canvas/overlays/CanvasMenu.tsx:49`). Номер последнего выполненного запроса лежит в
`handled`. Он начинается с номера, который уже лежит в store на момент mount-а (`:342`), так что новый mount старый
запрос не повторяет: `:344` — `request.seq <= handled.current` → выход.

Выживший mutant: `<=` → `<` на `:344`. Test-ы остаются зелёными: test Re-pack
(`test/unit/palette-commands.test.tsx:321`) монтирует hook до запроса (`:331`) и проверяет только новые запросы. С
таким кодом каждый новый mount Canvas (переход в Canvas, смена Project-а) заново выполняет последний Re-pack, и рамки
Epic-ов двигаются без команды.

## Что делаем

Добавить test в `test/unit/palette-commands.test.tsx`, в блок `palette commands` (`:85`), рядом с test-ом `:321`:
`requestRepack('p1')` (добавить в импорт из `src/renderer/canvas/sources/epics`, `:12`), потом
`renderHook(() => useRepackRequests('p1', fresh))` с `fresh = vi.fn(() => Promise.resolve())` → `fresh` не вызван. Затем
ещё один `requestRepack('p1')` → `fresh` вызван один раз.

Если test покажет, что код и сейчас неверен, код исправляется в том же PR, и это записывается в «Итог».

## Готово, когда

- [ ] Новый test в `test/unit/palette-commands.test.tsx`: с mutant-ом «`request.seq <= handled.current` →
      `request.seq < handled.current`» (`src/renderer/canvas/sources/epics.ts:344`) он красный, без mutant-а —
      зелёный. Исполнитель ставит mutant в своём worktree, запускает test
      (`node scripts/vitest-electron.mjs test/unit/palette-commands.test.tsx`), снимает mutant
      (`git checkout -- src/renderer/canvas/sources/epics.ts`) и записывает оба exit code как evidence.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/unit/palette-commands.test.tsx` exit 1 with mutant M7 (epics.ts:344 <= to <), exit 0 without it · mac - · f8f017a3fd4c2381be8dc01bdee6655769d60413
- [ ] Ни один существующий test не изменён; остальные test-ы файла зелёные.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/unit/palette-commands.test.tsx` exit 0, 64 passed; diff adds one test and one import name only · mac - · f8f017a3fd4c2381be8dc01bdee6655769d60413
- [ ] `pnpm lint`, `pnpm typecheck` — exit 0; `ci-ok` зелёный на head PR.

## Тесты

- `test/unit/palette-commands.test.tsx` — критерии 1 и 2 (extend: блок `palette commands`, `:85`; рядом с `:321`; импорт `:12`)

## Где в коде

- `src/renderer/canvas/sources/epics.ts` — `requestRepack` (`:335`), `useRepackRequests` (`:340`), `handled` (`:342`), граница (`:344`).
- `src/renderer/canvas/overlays/CanvasMenu.tsx` — вызов `useRepackRequests` (`:49`).
- `test/unit/palette-commands.test.tsx` — импорт (`:12`), блок (`:85`), test Re-pack (`:321`), mount hook-а (`:331`).

## Итог

Только test, код не менялся: новый test показал, что код сейчас верен. В `test/unit/palette-commands.test.tsx` (`:342`)
добавлен test «a Canvas mounted after a Re-pack request does not run that old request again, only the next one»:
`requestRepack('p1')`, потом mount `useRepackRequests('p1', fresh)` — `fresh` не вызван; ещё один `requestRepack('p1')` —
`fresh` вызван ровно один раз. В импорт из `src/renderer/canvas/sources/epics` добавлен `requestRepack`; существующие
test-ы не тронуты.

Mutant-ы (`node scripts/vitest-electron.mjs test/unit/palette-commands.test.tsx`, каждый снят `git checkout`):
- M7: `request.seq <= handled.current` → `<` (`epics.ts:344`) — exit 1, падает новый test, 63 остальных зелёные.
- `handled` начинается с `0`, а не с `seq` из store (`epics.ts:342`) — exit 1.
- проверка `request.seq` убрана из условия выхода (`epics.ts:344`) — exit 1.
- без mutant-а — exit 0, 64 test-а.

`pnpm typecheck` — exit 0, `pnpm lint` — exit 0. Gate не запускался (на этом Mac он зависает, по брифу); `ci-ok`
проверяет Orchestrator.
