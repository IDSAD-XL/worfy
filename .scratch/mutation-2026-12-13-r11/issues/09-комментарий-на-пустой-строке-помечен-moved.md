# 09 — комментарий review на пустой строке после нового head помечен `moved`, а не переезжает

Type: task
Status: done 2026-12-13T09:41Z
PR: #3039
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
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/unit/pr-review-draft-format.test.ts` with mutant S18-M4 (file === null) exit 1, without it exit 0 · mac - · d8fabe8571e7c5a621822036681030515b39edd9
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/unit/pr-review-draft-format.test.ts` with mutant (anchor.text.trim() === 'x') exit 1, without it exit 0 · mac - · d8fabe8571e7c5a621822036681030515b39edd9
- [ ] Ни один существующий test не изменён; остальные test-ы файла зелёные.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/unit/pr-review-draft-format.test.ts test/contract/harness-pr-review-draft.test.ts test/contract/pr-review-agent.test.ts test/contract/pr-review-submit.test.ts test/contract/pr-review-draft.test.ts` exit 0 (99 passed; the diff only adds one test) · mac - · d8fabe8571e7c5a621822036681030515b39edd9
- [ ] `pnpm lint`, `pnpm typecheck` — exit 0; `ci-ok` зелёный на head PR.

## Тесты

- `test/unit/pr-review-draft-format.test.ts` — критерий 1 (extend: блок «finding the lines again after a new head», `:176`; образец `:220`)

## Где в коде

- `src/main/github/pr-review-draft.ts` — `reanchor` (`:181`), пустой anchor не ищет места (`:196`), отметка `moved` (`:197`–`:199`).
- `test/unit/pr-review-draft-format.test.ts` — `agentDraft` (`:53`), блок `:176`, test-образец `:220`.

## Итог

- Новый test `a comment on an empty line is not moved to another empty line: it stays in place, marked moved` в
  `test/unit/pr-review-draft-format.test.ts:234-242`, в блоке «finding the lines again after a new head», сразу после
  test-а-образца: комментарий на строке 3 `a.ts` с пустым anchor-ом, в новой версии файла пустая строка 5; после
  `reanchor` комментарий остаётся на строке 3 с `moved: true`.
- Код верен и сейчас: правки в `src/main/github/pr-review-draft.ts` нет. Существующие test-ы не тронуты; файл — 21 passed,
  с четырьмя contract test-ами модуля — 99 passed.
- Mutant S18-M4 (`file === null || anchor.text.trim() === ''` → `file === null`, `pr-review-draft.ts:196`) — exit 1,
  красный только новый test. Второй mutant (`anchor.text.trim() === ''` → `anchor.text.trim() === 'x'`) — exit 1, тоже
  красный только новый test. Mutant `.trim() === ''` → `=== ''` (anchor из одних пробелов) новый test не ловит: Ticket
  берёт только пустой anchor.
- `pnpm typecheck` — exit 0, `pnpm lint` — exit 0. `ci-ok` на head PR ждёт orchestrator.
