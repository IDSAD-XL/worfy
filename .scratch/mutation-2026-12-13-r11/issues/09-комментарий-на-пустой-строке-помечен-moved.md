# 09 — комментарий review на пустой строке после нового head помечен `moved`, а не переезжает

Type: task
Status: claimed 2026-12-13T09:31Z
Blocked by: —
Source: [spec.md](../spec.md), раздел «Выжившие — MED», находка S18-M4

Кто: агент. Глубина review — `low`.

## Что происходит

На коммите `7aa0b65d9` черновик review PR хранит у каждого комментария anchor — текст строк, на которых он стоит. Когда у
PR появляется новый head, `reanchor` (`src/main/github/pr-review-draft.ts:181`) ищет этот текст в новой версии файла и
переносит комментарий на ближайшее место; если места нет, комментарий остаётся на прежней строке с отметкой `moved`
(`:197`–`:199`), и человек видит, что его надо проверить. Пустой anchor места не ищет:
`const places = file === null || anchor.text.trim() === '' ? [] : …` (`:196`) — пустых строк в файле много, и любая
из них была бы случайным выбором.

Выживший mutant S18-M4: `file === null`. Комментарий, написанный на пустой строке, после нового head молча переезжает
на ближайшую пустую строку без отметки `moved` и уходит на GitHub на строку, которую человек не выбирал. Test-ы блока
«finding the lines again after a new head» (`test/unit/pr-review-draft-format.test.ts:176`) берут только непустые
anchor-ы.

## Что делаем

Добавить test в `test/unit/pr-review-draft-format.test.ts`, блок «finding the lines again after a new head» (`:176`), по
образцу test-а на `:220` («a range that would run past the end of the file stays in place, marked moved») (черновик через `newReviewDraft`, комментарий и anchor через `push`).

1. Черновик с комментарием `{ path: 'a.ts', side: 'RIGHT', line: 3, body: 'x' }` и anchor `{ text: '', by: 'person' }`.
2. `reanchor(draft, NEXT, (path) => (path === 'a.ts' ? 'x\na\nb\nc\n\nd' : null))` — в новой версии пустая строка 5.
3. `after.anchors[0].moved` равно `true`, `after.payload.comments[0].line` равно `3`.

С mutant-ом комментарий уходит на строку 5, `moved` нет.

Если test покажет, что код и сейчас неверен, код исправляется в том же PR, и это записывается в «Итог».

## Готово, когда

- [ ] Новый test в `test/unit/pr-review-draft-format.test.ts`: с mutant-ом «`file === null || anchor.text.trim() === ''`
      → `file === null`» (`src/main/github/pr-review-draft.ts:196`) красный, без mutant-а — зелёный. Исполнитель ставит
      mutant в своём worktree, запускает test (`node scripts/vitest-electron.mjs test/unit/pr-review-draft-format.test.ts`),
      снимает mutant (`git checkout -- src/main/github/pr-review-draft.ts`) и записывает оба exit code как evidence.
- [ ] Ни один существующий test не изменён; остальные test-ы файла зелёные.
- [ ] `pnpm lint`, `pnpm typecheck` — exit 0; `ci-ok` зелёный на head PR.

## Тесты

- `test/unit/pr-review-draft-format.test.ts` — критерий 1 (extend: блок «finding the lines again after a new head», `:176`; образец `:220`)

## Где в коде

- `src/main/github/pr-review-draft.ts` — `reanchor` (`:181`), пустой anchor не ищет места (`:196`), отметка `moved` (`:197`–`:199`).
- `test/unit/pr-review-draft-format.test.ts` — `agentDraft` (`:53`), блок `:176`, test-образец `:220`.
