# 05 — Watcher документов остаётся, пока у Project-а есть подписчик

Type: task
Status: claimed 2026-12-13T07:00Z
Blocked by: —
Source: [spec.md](../spec.md), раздел «Выжившие — MED», находка M2

Кто: агент. Глубина review — `low`.

## Что происходит

На коммите `1d8ef591b` один `DocsHub` (`src/main/docs/watch.ts:992`) держит по одному watcher-у документов на Project и
список его подписчиков (окна и сам main: `src/main/ipc/docs.ts:144`, `:168`, `:203`). `open` (`:1012`) добавляет
подписчика, `close` (`:1146`) убирает его. `:1149` — `if (project.subscribers.size === 0)`: только когда ушёл последний
подписчик, Project выходит из `open_` и watcher закрывается.

Выживший mutant: `size === 0` → `size <= 1` (`:1149`). Test-ы остаются зелёными: ни один test не закрывает одного
из двух подписчиков. Test-ы `DocsHub.hold` закрывают единственного (`test/contract/docs-hub-hold.test.ts:81`), `docs.close`
в `test/contract/docs.test.ts:333` — тоже. Test-ы docs watcher-а на настоящей папке на базовом прогоне были flaky, и
прогон судил mutant-ы этого файла без них (spec.md, «Заметки прогона»). С таким кодом
watcher закрывается, когда остаётся один подписчик: второе окно перестаёт получать обновления документов (HANDOFF Node,
список ADR).

## Что делаем

Добавить test в `test/contract/docs-hub-hold.test.ts`, новым блоком (файл уже строит `hub` на временной папке, `:28`):

1. `hub.open('p', root, { id: 1, send })`, `hub.open('p', root, { id: 2, send })`, `hub.close('p', 1)` → `true`,
   `hub.projects` равно `['p']`, watcher не закрыт. Потом `hub.close('p', 2)` → `hub.projects` равно `[]`, watcher закрыт
   один раз.

Test не зависит от событий файлов и от времени fseventsd: он проверяет только учёт `open`/`close`. Закрытие watcher-а
видно через `vi.spyOn(DocsWatcher.prototype, 'close')` или через `vi.spyOn(DocsWatcher, 'start')`, который отдаёт
watcher-заглушку со своим `close`; ни один `writeFileSync` и ни одно ожидание события в test-е не нужны.

Если test покажет, что код и сейчас неверен, код исправляется в том же PR, и это записывается в «Итог».

## Готово, когда

- [ ] Новый test в `test/contract/docs-hub-hold.test.ts`: с mutant-ом «`size === 0` → `size <= 1`»
      (`src/main/docs/watch.ts:1149`) он красный, без mutant-а — зелёный. Исполнитель ставит mutant в своём worktree,
      запускает test (`node scripts/vitest-electron.mjs test/contract/docs-hub-hold.test.ts`), снимает mutant
      (`git checkout -- src/main/docs/watch.ts`) и записывает оба exit code как evidence.
- [ ] Ни один существующий test не изменён; остальные test-ы файла зелёные.
- [ ] `pnpm lint`, `pnpm typecheck` — exit 0; `ci-ok` зелёный на head PR.

## Тесты

- `test/contract/docs-hub-hold.test.ts` — критерий 1 (extend: новый блок; `hub`, `:28`)

## Где в коде

- `src/main/docs/watch.ts` — `DocsHub` (`:992`), `open` (`:1012`), `close` (`:1146`), последний подписчик (`:1149`), `projects` (`:1162`).
- `src/main/ipc/docs.ts` — подписчики main (`:144`, `:168`) и окна (`:203`).
- `test/contract/docs-hub-hold.test.ts` — `beforeEach` (`:28`), test последнего подписчика (`:81`).
