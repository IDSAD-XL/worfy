# Code story — worfy-jira 18: Остатки списка открытых epic-ов: отказ списка и список чужого сайта

Kind: pr · Epic: worfy-jira · Ticket: 18 · PR: - · Language: ru

## 1. Что было не так

Слева список открытых epic-ов говорил, что вход в Jira истёк, а справа оставалось состояние до отказа. И ещё: список прочитан на сайте A, первый «Start work»
сделан на сайте B, а слева так и стояли epic-и сайта A. Кроме того, review Ticket-а 17 (список открытых epic-ов) оставило четыре правила без test-а.

- Требование: [Что делаем](../issues/18-leftovers-open-epics.md#что-делаем)

## 2. Правая сторона узнаёт об отказе списка

Code: `src/renderer/jira/JiraView.tsx:248-251` · key lines: 250

```tsx
            onEnded={(state) => {
              // That read may have ended the pause, and a failure with a cause may have started one. The others are about the list alone.
              if (paused.current || state.kind === 'no-integration' || (state.kind === 'failed' && state.cause !== undefined)) void refresh()
            }}
```

- Что делает: когда чтение списка кончилось, экран справа перечитывается с диска в трёх случаях: на нём стоит прежняя пауза, Integration выключена, или у отказа есть причина (вход истёк, tool закрыт, Jira не отвечает).
- Почему здесь: файл назван в Ticket-е. Паузу main уже записал к этому моменту, поэтому хватает `jira.list`: он читает диск и Jira не вызывает.
- Без него: слева стоит «Sign in to Jira», а справа всё выглядит исправным до следующего фокуса окна.
- Требование: [Что делаем](../issues/18-leftovers-open-epics.md#что-делаем)
- Риски и пробелы test-ов: отказ без причины (Jira отклонила поиск, вход видит несколько сайтов) паузы не ставит и остаётся только в группе. Main в этих test-ах подменён.

## 3. Список другого сайта уходит сразу

Code: `src/renderer/jira/OpenEpics.tsx:61-70` · key lines: 65, 66, 67, 68

```tsx
  if (wasStarted !== started) {
    setWasStarted(started)
    if (started && list !== undefined) {
      const { state, next, rows } = list
      const begun = [...(opened === null ? [] : [opened]), ...rows].find(({ id, key }) => inWork.some((each) => each.id === id && each.key === key))
      const elsewhere = begun !== undefined && rows.some((row) => siteOf(row) !== siteOf(begun))
      if (elsewhere) setList(undefined)
      if (elsewhere || begun === undefined || (state.kind === 'failed' ? next === null : rows.length === 0)) setChosen((before) => before + 1)
    }
  }
```

- Что делает: при первом «Start work» находит начатый epic: справа или среди строк списка, по id и ключу. Его адрес — это сайт Project-а. Есть строка другого сайта — строки убраны, список читается заново. Сайт неизвестен — читается заново, но строки стоят до ответа. Заново читается и упавший список, которому неоткуда продолжать, и пустой.
- Почему здесь: файл назван в Ticket-е. Сайт Project-а выбирает первый «Start work»; у строки In work адреса нет, а у открытого epic-а и у строки списка он есть.
- Без него: epic-и сайта A стоят под работой на сайте B, пока человек не нажмёт «Refresh».
- Требование: [Что делаем](../issues/18-leftovers-open-epics.md#что-делаем)
- Риски и пробелы test-ов: если работу начали в другом окне над epic-ом, которого в списке нет, сайт неизвестен: хороший список читается лишний раз, а при сбое остаются прежние строки. Сайт, который выбрало включение поля до «Start work», список не перечитывает.

## 4. Что сознательно не меняли

- Код main не тронут: для правил `openEpics` и паузы не хватало только test-ов.
- Отказ вызова, сделанного справа, со своим «Try again» список не заменяет.
- Упавший список, у которого есть следующая страница, на том же сайте не перечитывается: «Try again» идёт с места остановки.

## 5. Как проверено

- Два test-файла с `--repeats 9` — exit 0, 69 test-ов. Прежние test-ы этих файлов не менялись.
- 16 файлов test-ов Jira и link-access и `test-timeout-scale.test.ts` — exit 0, 542 test-а.
- 20 mutants, все красные, среди них четыре из review.
- `pnpm typecheck`, eslint изменённых файлов, `check-feature-docs.mjs` — exit 0.
- Не запускались: полный `pnpm test`, gate fast, e2e и Windows.

## Проверить себя

1. Поиск списка отклонён без причины, а справа ничего не стояло. Перечитает ли экран правую сторону?
   - Ответ: нет. Такой отказ касается только списка и паузы не ставит, поэтому о нём говорит одна группа.
   - Строки: `src/renderer/jira/JiraView.tsx:248-251`
2. Почему сайт сравнивается только при первом «Start work», а не при каждом открытии epic-а?
   - Ответ: сайт Project-а выбирает первый «Start work». Открытый для просмотра epic другого сайта ничего не выбирает, и список из-за него пропадать не должен.
   - Строки: `src/renderer/jira/OpenEpics.tsx:61-70`
