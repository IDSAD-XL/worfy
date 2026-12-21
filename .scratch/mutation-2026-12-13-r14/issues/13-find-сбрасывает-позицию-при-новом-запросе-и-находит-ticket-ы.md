# 13 — ⌘F на Canvas сбрасывает позицию при новом запросе и находит заголовки Ticket-ов

Type: task
Status: done 2026-12-21T02:47Z
PR: #3193
Blocked by: —
Source: [spec.md](../spec.md), раздел «Выжившие — MED», находки S27-M1 и S27-M2

Кто: агент. Глубина review — `low`.

## Что происходит

На коммите `d2e77091b` строка поиска ⌘F на Canvas (`src/renderer/find/CanvasFind.tsx`) ищет по Node, transcript-ам
Session, Epic-ам и Ticket-ам. Документы для поиска собирает `findDocs` (`:302`), Epic-и и Ticket-ы — из модели Workflow
(`useWorkflow`, `:291`): `tickets: model?.error === null ? model.tickets : []` (`:305`). Правка запроса сбрасывает
текущую позицию: `onChange` поля зовёт `setCurrent(-1)` (`:398`), и счётчик показывает число совпадений, а не «N of M»
(`find-count`, `:407`).

Выжившие mutant-ы:

- S27-M1: `setCurrent(-1)` удалён из `onChange`. После правки запроса строка держит старую позицию («1 of 1», рамка на
  Node прошлого совпадения), и Enter пропускает первое совпадение нового запроса.
- S27-M2: `tickets: []`. ⌘F никогда не находит заголовки Ticket-ов.

`test/unit/canvas-find-transcripts.test.tsx` правит запрос и сразу жмёт Enter (helper `found`, `:58`), а `useWorkflow` не
подменяет — модели Workflow в нём нет.

## Что делаем

Добавить test-ы в `test/unit/canvas-find-transcripts.test.tsx`, блок «⌘F over the live transcripts» (`:28`), с той же
отрисовкой, что test `:45`.

1. S27-M1. Найти `pear` с Enter (как `found('pear')`, `:63`: «1 of 1», `node-a`), затем `fireEvent.change` поля на `plum`
   без Enter → `find-count` — «1 match», `data-current-node` у `canvas-find` пуст. С mutant-ом «1 of 1» и `node-b`.
2. S27-M2. Подменить `useWorkflow` (`src/renderer/workflow/useWorkflow.ts:134`) через `vi.hoisted`-значение, которое по
   умолчанию отвечает как сейчас (без модели) — тогда test `:45` не меняется. В новом test-е — модель
   `{ error: null, epics: [{ epic: 'e', title: null }], tickets: [{ epic: 'e', num: 7, title: 'Pear ticket' }] }` (поля —
   по типу модели); ввести `pear ticket`, Enter → «1 of 1», `data-current-field` у `canvas-find` — `ticket`. С mutant-ом
   «No matches».

Если test покажет, что код и сейчас неверен, код исправляется в том же PR, и это записывается в «Итог».

## Готово, когда

- [ ] Новые test-ы в `test/unit/canvas-find-transcripts.test.tsx`: каждый красный со своим mutant-ом и зелёный без
      него — S27-M1 «`setCurrent(-1)` удалён из `onChange`» (`src/renderer/find/CanvasFind.tsx:398`), S27-M2 «`tickets: []`»
      (`:305`). Исполнитель ставит каждый mutant отдельно в своём worktree, запускает test-ы
      (`node scripts/vitest-electron.mjs test/unit/canvas-find-transcripts.test.tsx`), снимает mutant
      (`git checkout -- src/renderer/find/CanvasFind.tsx`) и записывает exit code с mutant-ом и без как evidence.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/unit/canvas-find-transcripts.test.tsx` exit 1 with S27-M1 (setCurrent(-1) removed from onChange), exit 1 with S27-M2 (tickets: []), exit 0 without a mutant · mac - · 0c6c68fb572882370d4e692240c878262cee1048
- [ ] Test-ы проходят через поле поиска и счётчик, которые видит человек; ни один существующий test не изменён (test
      `:45` даёт тот же ответ); остальные test-ы файла и `test/unit/palette-new-browser.test.tsx` зелёные.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/unit/canvas-find-transcripts.test.tsx test/unit/palette-new-browser.test.tsx` exit 0 (6 tests) · mac - · 0c6c68fb572882370d4e692240c878262cee1048
- [ ] `pnpm lint`, `pnpm typecheck` — exit 0; `ci-ok` зелёный на head PR.
  - evidence: test-run pass · `pnpm lint` exit 0, `pnpm typecheck` exit 0 · mac - · 0c6c68fb572882370d4e692240c878262cee1048

## Тесты

- `test/unit/canvas-find-transcripts.test.tsx` — критерии 1 и 2 (extend: блок «⌘F over the live transcripts», `:28`; образец `:45`, `found` `:58`)
- `test/unit/palette-new-browser.test.tsx` — критерий 2 (без изменений)

## Где в коде

- `src/renderer/find/CanvasFind.tsx` — `useWorkflow` (`:291`), `findDocs` (`:302`, Ticket-ы `:305`), `onChange` (`:396`–`:399`), `find-count` (`:407`).
- `src/renderer/workflow/useWorkflow.ts` — `useWorkflow` (`:134`).
- `test/unit/canvas-find-transcripts.test.tsx` — подмены (`:11`–`:24`), блок `:28`, test `:45`, `found` (`:58`).

## Итог

- Подмена `useWorkflow` в `test/unit/canvas-find-transcripts.test.tsx:13-18`: значение из `vi.hoisted`, по умолчанию
  без модели (как до ответа main); `afterEach` возвращает его. Test про transcript-ы не изменён и даёт тот же ответ.
- Новый test `:93`: `pear` с Enter → «1 of 1», `node-a`; затем `plum` без Enter → «1 match», `data-current-node` пуст.
- Новый test `:104`: модель с Ticket-ом `e/07 Pear ticket`, запрос `pear ticket` с Enter → «1 of 1»,
  `data-current-field` — `ticket`.
- Mutant-ы: S27-M1 (`setCurrent(-1)` удалён из `onChange`) — exit 1, красный только test `:93`; S27-M2 (`tickets: []`) —
  exit 1, красный только test `:104`; третий, `field: 'node'` у Ticket-а в `findDocs` (`search-index.ts`) — exit 1,
  test `:104`. Без mutant-ов файл и `test/unit/palette-new-browser.test.tsx` — exit 0, 6 test-ов.
- Код верен, правки кода нет. Story — `../stories/13-find-сбрасывает-позицию-при-новом-запросе-и-находит-ticket-ы.md`.
