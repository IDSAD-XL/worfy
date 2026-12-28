# Code story — worfy-jira 19: Остатки экрана разбора: повторённый вопрос, прежний ответ, пустой epic

Kind: pr · Epic: worfy-jira · Ticket: 19 · PR: - · Language: ru

## 1. Что было не так

После «Research again» вопрос, который модель вернула без id, стоял на экране дважды. Рядом с вопросом Reader-а мог стоять ответ на другой вопрос. Когда Masking стала строже или
story ушла из epic-а, ответ человека переставал считаться. Ещё два текста экрана противоречили тому, что есть, а три правила держались без test-а.

- Требование: [Что делаем](../issues/19-leftovers-decide-screen.md#что-делаем)

## 2. Вопрос узнаётся по словам

Code: `src/shared/jira/scoping.ts:306-313` · key lines: 306, 311

```ts
  const repeated = asks.map((ask) => before?.questions.find((each) => each.flagged !== true && each.text === ask.text && sameTexts(each.about.filter((story) => inEpic.has(story)), ask.about) && sameTexts(wordsOf(each), wordsOf(ask)))?.id)
  const questions = asks.flatMap(({ named, ...ask }, at): ScopingQuestion[] => {
    const same = repeated[at]
    // The model gave it twice.
    if (same !== undefined && repeated.indexOf(same) !== at) return []
    const id = idOf(same ?? (repeated.includes(named) ? undefined : named))
    return [{ id, ...ask, ...own(id) }]
  })
```

- Что делает: сравнивает текст, оставшиеся в epic-е story и варианты с прежними вопросами. Совпало всё — вопрос получает прежний id, а второй такой же отбрасывается.
- Почему здесь: файл назван в Ticket-е. Id вопросам даёт эта функция, и ответы хранятся под ними.
- Без него: прежний вопрос с ответом остаётся, рядом встаёт такой же новый, и story из ответа попадает в план дважды.
- Требование: [Что делаем](../issues/19-leftovers-decide-screen.md#что-делаем)
- Риски и пробелы test-ов: если модель изменила слова и не дала id, это новый вопрос. Как часто так бывает, не измерено.

## 3. Прежние ответы Reader-а

Code: `src/shared/jira/plan-state.ts:80-85` · key lines: 83

```ts
export function earlierAnswers(decisions: Decisions, question: ScopingQuestion, questions: readonly ScopingQuestion[]): GivenAnswer[] {
  if (answerTo(decisions, question) !== null) return []
  return decisions.answers.filter(
    (each) => (each.question === question.id || (question.flagged === true && each.flagged === true && sameTexts(each.about, question.about))) && !questions.some((other) => countsFor(each, other)),
  )
}
```

- Что делает: у открытого вопроса Reader-а собирает ответы на все его вопросы об этой же story, кроме тех, что ещё считаются. У остальных вопросов — только ответ под своим id.
- Почему здесь: файл назван в Ticket-е. Reader не возвращает id, поэтому который вопрос стал которым, узнать нельзя.
- Без него: рядом с перефразированным вопросом стоит ответ на исчезнувший.
- Требование: [Что делаем](../issues/19-leftovers-decide-screen.md#что-делаем)
- Риски и пробелы test-ов: у ответа, сохранённого до этой правки, нет отметки `flagged`, и он виден только у вопроса со своим id.

## 4. Ответы проходят ту же Masking

Code: `src/main/jira/research.ts:202-213` · key lines: 202, 205, 213

```ts
  const mask = (held: Decisions) => masker.masked(store, id, { made, asked: last?.questions ?? [], told: partsOf(decisions), held: partsOf(held) }, RESEARCH_FIELDS, check)
  let held = decisions
  let masked = await mask(held)
  for (let now = store.decisions(id); now.revision !== held.revision; now = store.decisions(id)) {
    held = now
    masked = await mask(held)
  }
  same()
  const next = withAnswers(masked.made.research, masked.asked, wholeOf(masked.told), wholeOf(masked.held))
  const scoping: JiraScoping = { ...masked.made, research: next.research }
  const changed = JSON.stringify(next.decisions) !== JSON.stringify(held)
  store.saveScoping(id, base, scoping, scopingText(base.epic, scoping), changed ? { ...next.decisions, revision: held.revision + 1 } : undefined)
```

- Что делает: маскирует вместе новый разбор, прежние вопросы, ответы, которые знала модель, и ответы этой минуты. Пришёл ответ за время Masking — всё повторяется. Изменившиеся ответы пишутся одним шагом с разбором.
- Почему здесь: Ticket просит сравнивать ответ с текстами после той же Masking, а результат пишется в этом месте.
- Без него: текст варианта уже скрыт, а в ответе он прежний, поэтому вопрос со всем, что сделал ответ, исчезает.
- Требование: [Что делаем](../issues/19-leftovers-decide-screen.md#что-делаем)
- Риски и пробелы test-ов: до следующего «Research again» в `answers.json` лежат тексты по прежним настройкам.

## 5. Story ушла, ответ остался

Code: `src/shared/jira/plan-state.ts:134-137` · key lines: 136

```ts
  const still = (about: readonly string[]): string[] => about.filter((key) => keys.has(key))
  // One of the Reader's own is about one story, and goes with it.
  const cut = (by: Decisions): Decisions => ({ ...by, answers: by.answers.map((each) => (last.some((question) => question.flagged !== true && countsFor(each, question)) ? { ...each, about: still(each.about) } : each)) })
  const [told, decisions] = [cut(toldThen), cut(held)]
```

- Что делает: у ответа, который считался для прошлого Research, убирает story, которых в epic-е больше нет. Остальные ответы не трогает.
- Почему здесь: файл назван в Ticket-е; само правило дано в брифе и записано в «Итоге».
- Без него: вопрос открывается снова, хотя изменился не он, а состав epic-а.
- Требование: [Итог](../issues/19-leftovers-decide-screen.md#итог)
- Риски и пробелы test-ов: story, которая вернулась в epic, снова открывает вопрос: ответ давали без неё.

## 6. Возвращаются только неудержанные свои слова

Code: `src/renderer/jira/useDecisions.ts:55-57` · key lines: 55

```ts
    const own = queue.current.flatMap((change) => (change.do === 'answer' ? change.answers.flatMap(({ question, answer }) => (answer.kind === 'other' ? [question] : [])) : []))
    setQueue([])
    setNotKept({ failure, changes, lost, own })
```

- Что делает: запоминает вопросы, у которых отклонён именно свой ответ. Только их текст возвращается в поле.
- Почему здесь: файл назван среди `src/renderer/jira/`; об отказе знает этот hook.
- Без него: после отклонённого выбора варианта сохранённый свой ответ снова подписан «Not saved yet».
- Требование: [Что делаем](../issues/19-leftovers-decide-screen.md#что-делаем)
- Риски и пробелы test-ов: main в test-е экрана подменён.

## 7. Что сознательно не меняли

- Prompt и схема повторного Research прежние.
- Номер вопроса Reader-а по-прежнему выбирается по story: угадать пару точнее нечем, поэтому показаны все ответы.
- На русской странице исправлены только названные тексты и строка над ними.

## 8. Как проверено

- Пять изменённых файлов test-ов с `--repeats 9` — exit 0, 144 test-а.
- Все test-ы Jira, `link-access`, `canvas-zoom` и пять общих проверок — exit 0, 844 test-а в 29 файлах.
- 37 mutant-ов: 36 красных, один равнозначный, он назван в «Итоге».
- `pnpm typecheck`, eslint изменённых файлов, `check-feature-docs.mjs` — exit 0.
- Не запускались: полный `pnpm test`, gate fast, e2e и Windows.

## Проверить себя

1. Модель сузила вопрос с трёх story до двух, а в следующий раз третья ушла из epic-а. Станет ли прежний ответ снова считаться?
   - Ответ: нет. Story убираются только у ответа, который считался до этого Research, а этот уже не считался.
   - Строки: `src/shared/jira/plan-state.ts:134-137`
2. Зачем после Masking ещё раз читать номер ответов?
   - Ответ: Masking идёт с паузами, и человек может ответить за это время. Его ответ должен пройти ту же Masking, иначе он не совпадёт с вопросом.
   - Строки: `src/main/jira/research.ts:202-213`
3. Модель вернула вопрос слово в слово, но с id другого вопроса. Чей ответ он получит?
   - Ответ: свой прежний. Слова решают раньше id, а чужой id остаётся тому, кому был дан.
   - Строки: `src/shared/jira/scoping.ts:306-313`
