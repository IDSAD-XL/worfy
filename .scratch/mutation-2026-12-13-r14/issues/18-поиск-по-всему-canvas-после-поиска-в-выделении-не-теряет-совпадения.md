# 18 — поиск по всему Canvas после поиска в выделении не теряет совпадения

Type: task
Status: done 2026-12-21T02:47Z
PR: #3193
Blocked by: —
Source: [spec.md](../spec.md), раздел «Выжившие — MED», находка S27-M12

Кто: агент. Глубина review — `low`.

## Что происходит

На коммите `d2e77091b` индекс поиска Canvas (`src/renderer/find/search-index.ts`) ускоряет набор запроса: если запрос
только вырос и больше ничего не изменилось, он ищет только среди документов, совпавших в прошлый раз. «Ничего не
изменилось» включает ту же область поиска: `this.last.scope === scope &&` (`:250`, всё условие `:246`–`:252`, кандидаты
`:253`).

Выживший mutant S27-M12: `this.last.scope === scope &&` удалено. После поиска в выделении тот же (или удлинённый) запрос
по всему Canvas берёт кандидатов выделения и теряет совпадения вне его: ⌘F говорит «1 of 1», хотя совпадений два.

## Что делаем

Добавить test в `test/unit/search-index.test.ts`, блок «order of matches, the selection and stepping» (`:171`). Документы
строит `doc` (`:91`).

1. Индекс с документами `doc('a1', 'a', 'a pear')` и `doc('b1', 'b', 'a pear')`.
2. `search('pear', { scope: new Set(['a']) })` → одно совпадение (Node `a`).
3. `search('pear')` (без области) → два совпадения (Node `a` и `b`).

С mutant-ом на шаге 3 одно совпадение.

Если test покажет, что код и сейчас неверен, код исправляется в том же PR, и это записывается в «Итог».

## Готово, когда

- [ ] Новый test в `test/unit/search-index.test.ts`: с mutant-ом «удалено `this.last.scope === scope &&`»
      (`src/renderer/find/search-index.ts:250`) красный, без mutant-а — зелёный. Исполнитель ставит mutant в своём
      worktree, запускает test (`node scripts/vitest-electron.mjs test/unit/search-index.test.ts`), снимает mutant
      (`git checkout -- src/renderer/find/search-index.ts`) и записывает оба exit code как evidence.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/unit/search-index.test.ts` exit 1 with mutant S27-M12 (scope check removed), exit 0 without it · mac - · cb4247b46c577e0aa97e0de3d8415aaae6bff98a
- [ ] Ни один существующий test не изменён; остальные test-ы файла, `test/unit/palette-groups.test.tsx` и
      `test/unit/palette-commands.test.tsx` зелёные.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/unit/search-index.test.ts test/unit/palette-groups.test.tsx test/unit/palette-commands.test.tsx` exit 0, 101 tests · mac - · cb4247b46c577e0aa97e0de3d8415aaae6bff98a
- [ ] `pnpm lint`, `pnpm typecheck` — exit 0; `ci-ok` зелёный на head PR.

## Тесты

- `test/unit/search-index.test.ts` — критерий 1 (extend: блок «order of matches, the selection and stepping», `:171`; `doc` `:91`)
- `test/unit/palette-groups.test.tsx`, `test/unit/palette-commands.test.tsx` — критерий 2 (без изменений)

## Где в коде

- `src/renderer/find/search-index.ts` — сужение по прошлому запросу (`:246`–`:252`, область `:250`), кандидаты (`:253`).
- `test/unit/search-index.test.ts` — `doc` (`:91`), блок «find index» (`:93`), блок `:171`.

## Итог

- Новый test «finds matches outside the selection again when the same query runs over the whole Canvas» в
  `test/unit/search-index.test.ts:205`–`:212`, последним в блоке «order of matches, the selection and stepping»: поиск
  `pear` в области `{a}` даёт одно совпадение (Node `a`), тот же запрос без области — два (Node `a` и `b`).
- Код верен и сейчас: правки в `src/renderer/find/search-index.ts` нет. Существующие test-ы не тронуты; три файла
  (`search-index`, `palette-groups`, `palette-commands`) — 101 passed, exit 0.
- Mutant S27-M12 (`this.last.scope === scope &&` удалено, `search-index.ts:250`) — exit 1: test получает 1 вместо 2.
  Без mutant-а — exit 0.
- Ещё один mutant сверх Ticket-а, тоже красный (exit 1): `(scope === undefined || this.last.scope === scope) &&` —
  сужение разрешено, когда новый поиск идёт по всему Canvas.
- `pnpm typecheck` и `pnpm lint` — exit 0.
