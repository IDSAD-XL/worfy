# 17 — последняя выбранная строка Code story подсвечена

Type: task
Status: done 2026-12-23T00:30Z
PR: #3300
Blocked by: —
Source: [spec.md](../spec.md), раздел «Выжившие — MED», находка S27-M11

Кто: агент. Глубина review — `low`.

## Что происходит

На коммите `d2e77091b` код шага Code story (рассказа о коде по шагам) рисует `Markdown` (`src/renderer/markdown/Markdown.tsx`):
строки, выбранные для вопроса о них, получают `data-selected="true"` (`:256`). Выбранной считается строка от
`selected.from` до `selected.to` включительно:
`const chosen = … && number >= selected.from && number <= selected.to` (`:249`).

Выживший mutant S27-M11: `number <= selected.to` → `number < selected.to`. Последняя выбранная строка не подсвечена, а
выделение в одну строку не видно вовсе: человек не видит, о каких строках спрашивает. Test «opens the field after the
selected lines…» (`test/unit/line-question.test.tsx:128`) выбирает строки 11–12, но проверяет подсветку только у 11
(`:135`).

## Что делаем

Добавить test в `test/unit/line-question.test.tsx`, блок «a question about lines of a Code story» (`:127`). Helper-ы:
`atCodeStep` (`:76`), `selectLines` (`:83`).

1. `const code = await atCodeStep()`; `selectLines(code, 11, 12)`; дождаться поля «Вопрос о строках 11–12».
2. У `[data-line="11"]` и `[data-line="12"]` в `story-view` `data-selected` — `true`, у `[data-line="13"]` атрибута нет.
3. Выделение одной строки: `selectLines(code, 14, 14)` в новом рисунке → у `[data-line="14"]` `data-selected` — `true`.

С mutant-ом у строки 12 (и у 14 на шаге 3) атрибута нет.

Если test покажет, что код и сейчас неверен, код исправляется в том же PR, и это записывается в «Итог».

## Готово, когда

- [ ] Новый test в `test/unit/line-question.test.tsx`: с mutant-ом «`number <= selected.to` → `number < selected.to`»
      (`src/renderer/markdown/Markdown.tsx:249`) красный, без mutant-а — зелёный. Исполнитель ставит mutant в своём
      worktree, запускает test (`node scripts/vitest-electron.mjs test/unit/line-question.test.tsx`), снимает mutant
      (`git checkout -- src/renderer/markdown/Markdown.tsx`) и записывает оба exit code как evidence.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/unit/line-question.test.tsx` with the mutant exit 1, only the new test red; without it exit 0, 20 passed · mac - · 3cffd3fbe08f499bd59b9dd5c60497cca35b5a3e
- [ ] Test выделяет строки, как мышь, и читает подсветку на экране; ни один существующий test не изменён; остальные
      test-ы файла, `test/unit/story-view.test.tsx` и `test/unit/markdown.test.tsx` зелёные.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/unit/line-question.test.tsx test/unit/story-view.test.tsx test/unit/markdown.test.tsx` 116 passed; only a new test added · mac - · 3cffd3fbe08f499bd59b9dd5c60497cca35b5a3e
- [ ] `pnpm lint`, `pnpm typecheck` — exit 0; `ci-ok` зелёный на head PR.
  - evidence: review pass · PR #3297 · - - · 591a234b9e9b768eee6abbf4bc7a7bdb79850d3c

## Тесты

- `test/unit/line-question.test.tsx` — критерии 1 и 2 (extend: блок «a question about lines of a Code story», `:127`; образец `:128`)
- `test/unit/story-view.test.tsx`, `test/unit/markdown.test.tsx` — критерий 2 (без изменений)

## Где в коде

- `src/renderer/markdown/Markdown.tsx` — `chosen` (`:249`), `data-selected` (`:256`).
- `test/unit/line-question.test.tsx` — `atCodeStep` (`:76`), `selectLines` (`:83`), блок `:127`, образец `:128` (подсветка строки 11 на `:135`).

## Итог

Новый test «shows every line asked about as selected, the last one too, and a single line» в
`test/unit/line-question.test.tsx`: после выделения 11–12 подсвечены ровно строки 11 и 12, после выделения одной
строки 14 — ровно она. С mutant-ом S27-M11 красный только он. Код верен и сейчас, правки в `src/` нет.
