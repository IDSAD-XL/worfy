# 12 — Раскладка Epic-а: цикл рядом с неразобранным blocker-ом в «Needs attention», зазор над y = 0

Type: task
Status: done 2026-12-13T08:51Z
PR: #3027
Blocked by: —
Source: [spec.md](../spec.md), раздел «Выжившие — MED», находки M1 и M2

Кто: агент. Глубина review — `low`.

## Что происходит

На коммите `76a5016f1` `src/renderer/canvas/epic-layout.ts` раскладывает Ticket-ы Epic-а по колонкам Level и ставит
рамки Epic-ов на Canvas:

- `:187` — `own`: Ticket-ы со своим дефектом (строку «Blocked by» не разобрать, blocker вне Epic-а).
- `:198` — `deps`: рёбра графа идут только между Ticket-ами без своего дефекта (`&& !own.has(blocker)`); цикл среди
  них ищет `ticketLevels` (`src/shared/workflow/waves.ts:153`), и Ticket-ы цикла уходят в «Needs attention: blocking
  cycle».
- `:486` — `frameColumnX` (с `:484`): полоса рамок ищет x, где от y = 0 до `bottom` нет ни одного Node ближе
  `FRAME_GAP` (48, `:32`) с любой стороны, в том числе сверху (`-FRAME_GAP < node.y + node.h`).

Два выживших mutant-а, test-ы остаются зелёными:

- M1 — убрано `&& !own.has(blocker)` (`:198`). Ticket цикла, у которого есть ещё blocker с неразобранной строкой,
  получает ребро на Ticket вне графа; `ownProblem` (`src/shared/workflow/waves.ts:143`) называет это
  `missing-blocker` раньше, чем `cycle`, и раскладка ставит Ticket в Level 1. Человек не видит цикл и думает, что
  Ticket готов к работе. Test «Needs attention» (`test/unit/epic-layout.test.ts:347`) берёт цикл без такого blocker-а.
- M2 — `-FRAME_GAP < node.y + node.h` → `0 < node.y + node.h` (`:486`): Node, который кончается чуть выше y = 0,
  не мешает полосе, и первая рамка Epic-а встаёт к нему вплотную.

## Что делаем

Добавить test-ы в `test/unit/epic-layout.test.ts`:

1. Рядом с test-ом «Needs attention» (`:347`): `epicColumns` (`:242`) на Ticket-ах 1 (blocked by 2, 3), 2 (blocked by 1),
   3 (`blockedParsed: false`). У Ticket-а 1 attention `{ kind: 'cycle', … }`, он в колонке «Needs attention».
2. Новый блок `describe('frameColumnX')`: `frameColumnX(300, 500, [{ x: 0, y: -30, w: 100, h: 25 }])` больше 0.

Если test покажет, что код и сейчас неверен, код исправляется в том же PR, и это записывается в «Итог».

## Готово, когда

- [ ] Новые test-ы в `test/unit/epic-layout.test.ts` убивают каждый свой mutant: «убрать `&& !own.has(blocker)`»
      (`src/renderer/canvas/epic-layout.ts:198`) и «`-FRAME_GAP <` → `0 <`» (`:486`). Исполнитель ставит каждый
      mutant отдельно в своём worktree, запускает файл (`node scripts/vitest-electron.mjs test/unit/epic-layout.test.ts`),
      снимает mutant (`git checkout`) и записывает exit code каждого из двух прогонов с mutant-ом и прогона без
      mutant-а как evidence.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/unit/epic-layout.test.ts` exit 1 with mutant M1 (drop && !own.has(blocker)), exit 1 with mutant M2 (-FRAME_GAP < to 0 <), exit 0 without mutants · mac - · b2d06e1a42a04569a4a5627a2b9e65d16abbfdbf
- [ ] Ни один существующий test не изменён; остальные test-ы файла зелёные.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/unit/epic-layout.test.ts` exit 0 (50 passed; diff only adds tests) · mac - · b2d06e1a42a04569a4a5627a2b9e65d16abbfdbf
- [ ] `pnpm lint`, `pnpm typecheck` — exit 0; `ci-ok` зелёный на head PR.

## Тесты

- `test/unit/epic-layout.test.ts` — критерии 1 и 2 (extend: рядом с test-ом «Needs attention», `:347`, и новый блок `frameColumnX`)

## Где в коде

- `src/renderer/canvas/epic-layout.ts` — `FRAME_GAP` (`:32`), `own` (`:187`), `deps` (`:198`), `epicColumns` (`:242`), `frameColumnX` (`:484`, `:486`).
- `src/shared/workflow/waves.ts` — `ownProblem` (`:143`), `ticketLevels` (`:153`).
- `test/unit/epic-layout.test.ts` — test «Needs attention» (`:347`).

## Итог

- Оба test-а легли в `test/unit/epic-layout.test.ts`; существующие test-ы не тронуты, `src/` не менялся.
- Test 1 (`:366`, рядом с test-ом «Needs attention»): `epicColumns` на Ticket-ах 1 (blocked by 2, 3), 2 (blocked by 1),
  3 (строка «Blocked by» не разобрана). Ticket 1 получает attention `{ kind: 'cycle', cycle: [1, 2] }`, колонка одна —
  «Needs attention: 1,2,3».
- Test 2 (`:458`, новый блок `describe('frameColumnX')`): Node `{ x: 0, y: -30, w: 100, h: 25 }` кончается на y = -5;
  полоса ширины 300 до `bottom` 500 встаёт на x = 100 + `FRAME_GAP`, а не на 0. Точное значение строже, чем «больше 0»
  из раздела «Что делаем».
- Mutant M1 (убрано `&& !own.has(blocker)`, `epic-layout.ts:198`): exit 1, красный test 1 (Ticket 1 уходит в Level 1).
  Mutant M2 (`-FRAME_GAP <` → `0 <`, `epic-layout.ts:486`): exit 1, красный test 2. Без mutant-ов — exit 0, 50 test-ов.
- Код и сейчас верен: оба test-а зелёные на базе.
