# 06 — Новый mount Canvas не повторяет старый Re-pack

Type: task
Status: claimed 2026-12-13T06:33Z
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
- [ ] Ни один существующий test не изменён; остальные test-ы файла зелёные.
- [ ] `pnpm lint`, `pnpm typecheck` — exit 0; `ci-ok` зелёный на head PR.

## Тесты

- `test/unit/palette-commands.test.tsx` — критерии 1 и 2 (extend: блок `palette commands`, `:85`; рядом с `:321`; импорт `:12`)

## Где в коде

- `src/renderer/canvas/sources/epics.ts` — `requestRepack` (`:335`), `useRepackRequests` (`:340`), `handled` (`:342`), граница (`:344`).
- `src/renderer/canvas/overlays/CanvasMenu.tsx` — вызов `useRepackRequests` (`:49`).
- `test/unit/palette-commands.test.tsx` — импорт (`:12`), блок (`:85`), test Re-pack (`:321`), mount hook-а (`:331`).
