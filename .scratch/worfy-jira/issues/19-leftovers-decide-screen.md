# 19: Остатки экрана разбора: повторённый вопрос, прежний ответ, пустой epic

Type: task
Status: open
Blocked by: 09
Source: review Ticket-а 09, раунд 2, 2026-12-28 (PR #3552, head `e4099f05e`)

Кто: агент. Глубина review — `medium`. Номера строк — по этому head.

## Что получает человек

После «Research again» ни один вопрос не стоит дважды, рядом с вопросом виден именно его прежний ответ, а тексты экрана не противоречат друг другу.

## Что делаем

1. **Вопрос без id** (`src/shared/jira/plan-state.ts:129-132`). Модель вернула прежний вопрос слово в слово, но с `id: null`: на экране он стоит дважды, а после
   второго ответа новая story попадает в план два раза. Те же текст, story и варианты — это прежний вопрос.
2. **Прежний ответ на вопрос Reader-а** (`src/shared/jira/scoping.ts:278`). У story было два таких вопроса, один исчез, другой перефразирован: рядом с ним показан ответ
   на исчезнувший. Показывать прежние ответы всех вопросов этой story.
3. **Masking стала строже** (`src/shared/jira/plan-state.ts:132`). Она изменила текст выбранного варианта, и вопрос с его действиями исчез без слов. Сравнивать
   ответ с текстами после той же Masking.
4. **Epic без story** (`src/renderer/jira/StoryBoard.tsx:18`). «Can start» говорит «Every story is left out of the plan», а «Left out» — «Everything is in the plan».
   Нужен свой текст для нуля story.
5. **Свой ответ после отказа** (`src/renderer/jira/Questions.tsx:39`). Свой ответ сохранён, потом отклонён выбор варианта: в поле снова стоит прежний текст с «Not saved
   yet». Возвращать текст, только если отклонён сам свой ответ.
6. **Три правила без test-а:** нет toast-а, когда отказ виден на экране (`src/renderer/jira/useDecisions.ts:59`); `onBlur` в `StoryBoard`; `pressed.current` в `TriagePart`.

## Готово, когда

- [ ] Contract test или unit test на пункты 1–3, component test на 4 и 5; каждый красный без исправления.
- [ ] Test на каждое правило пункта 6.
- [ ] `docs/features/` говорит то же, что код; `node scripts/check-feature-docs.mjs` — exit 0.
- [ ] CI PR-а зелёный.

## Где в коде

- `src/shared/jira/plan-state.ts`, `src/shared/jira/scoping.ts`, `src/renderer/jira/`
- `test/unit/jira-scoping-screen.test.tsx`, test-ы `plan-state` и `scoping`
