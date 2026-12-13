# 05 — Watcher документов остаётся, пока у Project-а есть подписчик

Type: task
Status: done 2026-12-13T08:51Z
PR: #3027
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
  - evidence: test-run pass · mutant size === 0 -> size <= 1 at src/main/docs/watch.ts:1149: `node scripts/vitest-electron.mjs test/contract/docs-hub-hold.test.ts` exit 1 (new test red); mutant removed: same command exit 0 · mac - · 2ba55b5baee19e3ed1d698e251292a3569294497
- [ ] Ни один существующий test не изменён; остальные test-ы файла зелёные.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/contract/docs-hub-hold.test.ts` exit 0 (6 of 6 tests); the diff only appends a new describe block · mac - · 2ba55b5baee19e3ed1d698e251292a3569294497
- [ ] `pnpm lint`, `pnpm typecheck` — exit 0; `ci-ok` зелёный на head PR.

## Тесты

- `test/contract/docs-hub-hold.test.ts` — критерий 1 (extend: новый блок; `hub`, `:28`)

## Где в коде

- `src/main/docs/watch.ts` — `DocsHub` (`:992`), `open` (`:1012`), `close` (`:1146`), последний подписчик (`:1149`), `projects` (`:1162`).
- `src/main/ipc/docs.ts` — подписчики main (`:144`, `:168`) и окна (`:203`).
- `test/contract/docs-hub-hold.test.ts` — `beforeEach` (`:28`), test последнего подписчика (`:81`).

## Итог

- Код верен: новый test зелёный на текущем `src/main/docs/watch.ts`, правки кода нет.
- Новый блок `DocsHub.close: the watch stays while a subscriber is left` в `test/contract/docs-hub-hold.test.ts` (`:122`):
  два `open` Project-а `p` с подписчиками 1 и 2 над watcher-заглушкой (`vi.spyOn(DocsWatcher, 'start')`, `:126`);
  `close` первого — `hub.projects` равно `['p']`, `close` watcher-а не вызван; `close` второго — `hub.projects` пуст,
  `close` вызван один раз. Событий файлов и ожиданий по времени в test-е нет.
- Mutant M2 (`size === 0` → `size <= 1`, `watch.ts:1149`): новый test красный, exit 1; без mutant-а — 6 из 6, exit 0.
- Ещё два mutant-а, оба красные (exit 1): убрано закрытие watcher-а на `:1151`; второй `open` не добавляет подписчика
  (`if (fresh) project.subscribers.set(…)`, `:1052`) — его ловит и прежний test двух hold-ов.
- Существующие test-ы не тронуты.
