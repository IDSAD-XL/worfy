# 18 — поиск по всему Canvas после поиска в выделении не теряет совпадения

Type: task
Status: claimed 2026-12-13T13:02Z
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
- [ ] Ни один существующий test не изменён; остальные test-ы файла, `test/unit/palette-groups.test.tsx` и
      `test/unit/palette-commands.test.tsx` зелёные.
- [ ] `pnpm lint`, `pnpm typecheck` — exit 0; `ci-ok` зелёный на head PR.

## Тесты

- `test/unit/search-index.test.ts` — критерий 1 (extend: блок «order of matches, the selection and stepping», `:171`; `doc` `:91`)
- `test/unit/palette-groups.test.tsx`, `test/unit/palette-commands.test.tsx` — критерий 2 (без изменений)

## Где в коде

- `src/renderer/find/search-index.ts` — сужение по прошлому запросу (`:246`–`:252`, область `:250`), кандидаты (`:253`).
- `test/unit/search-index.test.ts` — `doc` (`:91`), блок «find index» (`:93`), блок `:171`.
