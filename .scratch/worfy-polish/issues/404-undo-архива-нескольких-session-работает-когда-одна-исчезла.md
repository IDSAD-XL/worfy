# 404 — Undo архива нескольких Session работает, когда одной из них уже нет

Type: task
Status: done 2026-12-24T19:35Z
PR: #3405
Branch: worfy-polish/404
Blocked by: 395
Source: review 395 (2026-12-24): то же, что 395 исправил для движения группы

Кто: агент. Глубина review — `low`.

## Что происходит

Человек архивировал несколько Session вместе. Одна из них с тех пор исчезла (её убрал агент, другое окно или уборка). Undo и redo отказывают целиком: `archive` и `restore` в
`src/renderer/canvas/history.ts` ведут себя так, как `moveMany` до тикета 395. Toast отказа называет Node его id, а не названием.

## Что делаем

- Undo и redo `archive` и `restore` действуют на те Session, которые есть, как `moveMany` после 395. Не осталось ни одной — шаг уходит из истории с toast-ом.
- Toast называет Session её названием; если его нет, говорит «a Node that is gone», без id.

## Готово, когда

- [x] Test-ы на undo и redo обоих действий с одной исчезнувшей и со всеми исчезнувшими, красные без исправления.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/unit/history.test.ts test/unit/screen-channel.test.tsx --repeats 9` exit 0 · mac - · 0db6ab34f361f293ed4589a73a7715aadb5789a3
- [x] Прежние test-ы истории Canvas зелёные, mutant-ы красные. `docs/features/canvas.md` говорит то же, что код.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs <344 test files of the Canvas, the Layout and the Sessions>` exit 0, 15 mutants red, `pnpm lint` exit 0 · mac - · 0db6ab34f361f293ed4589a73a7715aadb5789a3
- [ ] CI PR-а зелёный.
  - evidence: review pass · PR #3402 · - - · 01de3a0eb60025b3ba79f22d7fb5edf55415cd35

## Где в коде

- `src/renderer/canvas/history.ts`
- `src/renderer/canvas/useLayout.ts`, `src/renderer/claude-home/useClaudeHome.ts` (название Session; добавлено по ходу работы)
- `docs/features/canvas.md`

## Итог

- **Одно правило для всех шагов.** `sendMoves` тикета 395 стал `sendLeft`: undo и redo любой записанной операции (`move`, `moveMany`, `archive`, `restore`, `hide`…)
  идут без Node-ов, которых в Layout нет. Отдельного пути для archive и restore нет.
- **Restore нескольких.** Undo снова архивирует оставшиеся Session в их batch-ах и ставит на прежние места, redo возвращает их. Раньше redo отказывал целиком,
  а undo останавливался на перемещении, а то и на первом batch-е, если исчезли все его Session.
- **Restore all.** В окне это жест из отдельных операций, по одной на Session. Часть жеста, чей Node исчез, теперь пропускается, а не выбрасывает весь шаг.
  То же верно для любого жеста из нескольких частей.
- **Не осталось ни одной.** Шаг уходит, main ничего не получает, toast «Undo did not finish: the Nodes it changed are no longer on the Canvas». Undo archive раньше
  в этом случае молча считался выполненным. Слово «moved» тикета 395 стало «changed»: текст один на все шаги.
- **Название вместо id.** Отказ main называет Session так, как её Node: «“Fix the login” is pinned to the screen; …». Node без названия назван своим видом
  («“Image”»): он на месте, и «a Node that is gone» о нём было бы неправдой. Эти слова остались для Node-а, которого в Layout нет.

Что в ticket-е оказалось не так:

- Undo archive с одной исчезнувшей Session работал и до правки (`stillInBatch`).
- Redo archive в приложении тоже: `archiveFromScreen` в main сам отбрасывает исчезнувшие Node-ы. Отказывал только голый `LayoutStore`, как в test-ах.
  Настоящие дефекты: restore в обе стороны, молчаливый undo archive без Session и id в toast-е.

Что стоит знать:

- Шаг удаления в Trash идёт своим каналом (`trash.put`, `trash.restore`): его отказ по-прежнему показывает слова main с id Node-а.
- Undo archive, в котором осталась хоть одна Session, возвращает Browser-ы и той, которой уже нет: так было и до правки (прочитано в коде, test-а нет).

Прежний test «a grouped undo runs every part even when one part is refused» и test «stops at the first operation main refuses» отказывали исчезнувшим Node-ом; теперь
отказ в них другой (pin и отказ main), смысл прежний. 15 mutant-ов, все красные. gate fast не запускался: полный run делает CI.
