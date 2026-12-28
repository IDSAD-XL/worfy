# 19: Остатки экрана разбора: повторённый вопрос, прежний ответ, пустой epic

Type: task
Status: done 2026-12-28T07:15Z
PR: #3589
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
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/unit/jira-plan-state.test.ts test/unit/jira-scoping.test.ts test/unit/jira-scoping-screen.test.tsx test/unit/jira-triage-view.test.tsx test/contract/jira-decisions.test.ts --repeats 9` exit 0 · mac - · cdc766beb2f33906aebe170e33e6fa844b9e858e
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/unit/jira-plan-state.test.ts test/unit/jira-scoping.test.ts test/unit/jira-scoping-screen.test.tsx test/unit/jira-triage-view.test.tsx test/contract/jira-decisions.test.ts --repeats 9` exit 0 · mac - · 01c44381c70b1726a11115414c690d68c226c500
  - evidence: review pass · PR #3555 · - - · 7e6258360c19cfde203882105805b4e21e7c3f9d
- [ ] Test на каждое правило пункта 6.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/unit/jira-scoping-screen.test.tsx test/unit/jira-triage-view.test.tsx --repeats 9` exit 0 · mac - · cdc766beb2f33906aebe170e33e6fa844b9e858e
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/unit/jira-scoping-screen.test.tsx test/unit/jira-triage-view.test.tsx --repeats 9` exit 0 · mac - · 01c44381c70b1726a11115414c690d68c226c500
  - evidence: review pass · PR #3555 · - - · 7e6258360c19cfde203882105805b4e21e7c3f9d
- [ ] `docs/features/` говорит то же, что код; `node scripts/check-feature-docs.mjs` — exit 0.
  - evidence: test-run pass · `node scripts/check-feature-docs.mjs` exit 0 · mac - · cdc766beb2f33906aebe170e33e6fa844b9e858e
  - evidence: test-run pass · `node scripts/check-feature-docs.mjs` exit 0 · mac - · 01c44381c70b1726a11115414c690d68c226c500
  - evidence: review pass · PR #3555 · - - · 7e6258360c19cfde203882105805b4e21e7c3f9d
- [ ] CI PR-а зелёный.

## Где в коде

- `src/shared/jira/plan-state.ts`, `src/shared/jira/scoping.ts`, `src/renderer/jira/`
- `test/unit/jira-scoping-screen.test.tsx`, test-ы `plan-state` и `scoping`

## Итог

Все шесть пунктов подтвердились, и седьмой случай из брифа тоже: story ушла из epic-а, а её вопрос открывался снова. После «Research again» вопрос стоит один раз, ответ
держится, пока не изменился сам вопрос, а тексты экрана не противоречат друг другу.

**Решения, которых в Ticket-е не было**

- **Слова важнее id.** Те же текст, story и варианты — прежний вопрос, какой бы id модель ни дала: `null`, выдуманный или чужой. Два одинаковых вопроса в одном ответе
  становятся одним, и в первом Research тоже. Из двух одинаковых прежних остаётся тот, на который ответили последним. Прежний test «выдуманный id — новый вопрос» теперь берёт вопросы с другими словами.
- **Прежние ответы Reader-а.** Рядом с перефразированным вопросом стоят ответы на все его вопросы об этой story, у каждого — слова, на которые он дан. Ответ, который ещё
  считается у другого вопроса, не показан. Новый ответ на этот вопрос убирает прежние. В `answers.json` у таких ответов появилась отметка `flagged`; без неё ответ
  показан, как раньше, только у вопроса со своим id.
- **`answers.json` теперь пишет и «Research again»,** но лишь когда Masking изменила в нём текст или story ответа ушла из epic-а. Ticket 09 писал его только с экрана. Без
  записи окно снова сравнило бы старый текст с новым, и вопрос открылся бы. Файл ложится одним шагом с результатом, под следующим номером; не легло одно — остаётся всё
  прежнее. Заодно из файла уходит секрет, сохранённый при выключенной Masking: предел из Ticket-а 09 снят.
- **Story ушла.** Ответ, который до этого Research считался, считается дальше для оставшихся story, даже если не осталось ни одной: иначе из плана без слов пропала бы story,
  которую он добавил. Модель сама назвала другие story — вопрос открыт, и более поздний уход story его не закрывает.
- **Story ушла и вернулась.** Действия ответа над ушедшей story остаются в варианте и ничего не делают, пока её нет. Вернулась — ответ снова выводит её или ставит ждать, хотя
  модель повторила вопрос без этого. Модель слышит о действии, только пока story в epic-е. Поэтому вопрос с таким ответом остаётся на экране, даже если модель его не задала.
- **Ноль story.** Вместо трёх пустых колонок одна фраза: «Jira has no story in this epic. One that an answer adds comes here.» Второе предложение
  есть, только когда какой-то вариант добавляет story.
- **`pressed.current = null` в `TriagePart` удалено:** перед каждым изменением вида значение задаётся заново, строка ничего не решала. На остальное правило есть test-ы.

**Test-ы.** 53 mutant-а, красные 52. Один равнозначен: `pressed.current` перед `setAsking(false)` в `saveNotNow` сразу задаёт ещё раз `run`, до перерисовки.

**Русская страница.** Кроме двух названных текстов исправлена строка над ними: она говорила, что ответить пока нельзя. Остальной раздел Research там ещё старый.

**Известные пределы**

- Модель изменила слова и не вернула id — это новый вопрос. Если прежний ответ что-то делает в плане, стоят оба.
- Как часто модель возвращает прежние слова, не измерено.

**Не проверено.** Полный `pnpm test`, gate fast, e2e, Windows и настоящее приложение не запускались. Снимки трёх состояний сделаны со страницы экрана в обеих темах,
ширина 1240, 836 и 420.
