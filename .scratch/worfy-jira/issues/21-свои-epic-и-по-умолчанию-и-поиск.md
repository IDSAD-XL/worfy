# 21: Open epics — по умолчанию только свои, поиск по всем

Type: task
Status: done 2026-12-28T07:15Z
PR: #3589
Blocked by: 19
Source: слова владельца 2026-12-28 о виде Jira на настоящем сайте: «для джиры нужно показывать по дефолту только тикеты которые на юзера assigned, опционально поиск можно делать по всем»

Кто: агент. Глубина review — `medium`. Снимки экрана смотрит Orchestrator.

## Что получает человек

В большой Jira слева стоит короткий список того, что назначено на человека, а не все открытые epic-и сайта. Чужой epic находится поиском.

## Что строить

1. **«Mine» и «All»** — переключатель у заголовка Open epics, по умолчанию Mine. Выбор живёт, пока открыто окно; после перезапуска снова Mine.
2. **Mine** — открытые epic-и, где человек исполнитель (`assignee`), и открытые epic-и, в которых на него назначена хотя бы одна незакрытая задача: сам epic часто ничей. Автор и наблюдатель больше не считаются своими.
   - Два запроса: `assignee = currentUser() AND statusCategory != Done AND parent IS NOT EMPTY` с полем `parent`, потом `hierarchyLevel = 1 AND statusCategory != Done AND (assignee = currentUser() OR key in ("…"))`. Ключи проверяет `jiraKeySchema`; несуществующий ключ запрос не ломает. Подзадача указывает на story, а не на epic: её epic не ищем, это сказать в документации. Предел страниц у первого запроса назвать словами на экране, если он достигнут.
   - На строке видно, почему она здесь, если epic ничей или чужой: «2 of your issues».
3. **All** — все открытые epic-и сайта, новые сверху, страницами, как сейчас вторая часть списка.
4. **Поиск.** Поле «Key or link» становится «Key, link or words». Ключ и адрес работают как раньше. Слова ищут среди всех открытых epic-ов сайта по названию, что бы ни стояло в переключателе: Enter или «Search»; результат стоит на месте списка под заголовком «Found: “…”», «Clear» или Esc возвращает прежний список. Каждое слово — отдельное условие `summary ~ "слово*"`, соединены AND.
   - В JQL уходит текст человека: каждое слово в кавычках, `\` и `"` экранированы, знаки синтаксиса поиска (`+ - & | ! ( ) { } [ ] ^ ~ * ? :`) убраны, управляющие знаки отвергнуты, длина и число слов ограничены. Ничто из ответа Jira, кроме проверенных ключей, в JQL не идёт.
   - Сам по себе, без Enter, поиск не идёт: очередь вызовов общая с epic-ом, который открывают.
5. **Пусто.** Mine без строк: «No open epic has work assigned to you.» и кнопка «Show all». Поиск без строк говорит, что искали.
6. Refresh, Show more, ошибка с «Try again», смена Integration или сайта, In work без повтора — как в Ticket-е 17, для каждого из трёх списков; старый ответ не встаёт поверх нового выбора.
7. Документация: `docs/features/` (страница Jira) и русская.

Не здесь: фильтр по Project-у Jira, спринту и доске; поиск по тексту задач; запись выбора на диск.

## Проверено на тестовом сайте 2026-12-28

`parent` приходит при `view: "full"` и `fields: ["parent"]` как `{ key, fields: { summary, status, issuetype.name } }`, без `hierarchyLevel`; `key in ("ST-1", "GONE-99")` отвечает одной строкой без ошибки; `summary ~ "expo*" AND summary ~ "report*"` находит «Export of reports…».

## Где в коде

- `src/main/jira/open-epics.ts`, `src/main/jira/client.ts` (`epics`), `src/main/jira/link.ts` (`openEpics`)
- `src/shared/jira/open-epics.ts`, `src/shared/ipc/jira.ts`
- `src/renderer/jira/OpenEpics.tsx`, `src/renderer/jira/JiraView.tsx` (поле), `src/renderer/jira/jira.css`
- `test/fixtures/jira/` — ответ с `parent`

## Готово, когда

- [ ] Contract test: Mine — свой epic и ничей epic со своей задачей; epic, где человек только автор или наблюдатель, не стоит; закрытых нет.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/contract/jira-open-epics.test.ts --repeats 9` exit 0 · mac - · 916ec6edf5888a0bbed010b7dc294b6bc0737ff8
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/contract/jira-open-epics.test.ts --repeats 9` exit 0 · mac - · ab167a26e17eb0a570f3fcd9db6a5f04fb9e714e
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/contract/jira-open-epics.test.ts --repeats 9` exit 0 · mac - · 12dbb1a378aabc1f90720fbdc45811d9dafe5458
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/contract/jira-open-epics.test.ts --repeats 9` exit 0 · mac - · cb8d4b73f5db961af14acf7408e8aef62086ae46
  - evidence: review pass · PR #3570 · - - · 7e6258360c19cfde203882105805b4e21e7c3f9d
- [ ] Contract test: слова с кавычкой, `\`, скобкой, `OR`, кириллицей уходят одним безопасным запросом; tools — только из списка чтения.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/contract/jira-open-epics.test.ts --repeats 9` exit 0 · mac - · 916ec6edf5888a0bbed010b7dc294b6bc0737ff8
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/contract/jira-open-epics.test.ts --repeats 9` exit 0 · mac - · ab167a26e17eb0a570f3fcd9db6a5f04fb9e714e
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/contract/jira-open-epics.test.ts --repeats 9` exit 0 · mac - · 12dbb1a378aabc1f90720fbdc45811d9dafe5458
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/contract/jira-open-epics.test.ts --repeats 9` exit 0 · mac - · cb8d4b73f5db961af14acf7408e8aef62086ae46
  - evidence: review pass · PR #3570 · - - · 7e6258360c19cfde203882105805b4e21e7c3f9d
- [ ] Component test: переключатель, поиск и Clear, пустой Mine с «Show all», ошибка в каждом списке, старый ответ после переключения; клавиатура.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/unit/jira-open-epics-view.test.tsx --repeats 9` exit 0 · mac - · 916ec6edf5888a0bbed010b7dc294b6bc0737ff8
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/unit/jira-open-epics-view.test.tsx --repeats 5` exit 0 · mac - · ab167a26e17eb0a570f3fcd9db6a5f04fb9e714e
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/unit/jira-open-epics-view.test.tsx --repeats 9` exit 0 · mac - · 12dbb1a378aabc1f90720fbdc45811d9dafe5458
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/unit/jira-open-epics-view.test.tsx --repeats 9` exit 0 · mac - · cb8d4b73f5db961af14acf7408e8aef62086ae46
  - evidence: review pass · PR #3570 · - - · 7e6258360c19cfde203882105805b4e21e7c3f9d
- [ ] Ключ и адрес в том же поле открывают epic, как раньше; test.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/unit/jira-open-epics-view.test.tsx --repeats 9` exit 0 · mac - · 916ec6edf5888a0bbed010b7dc294b6bc0737ff8
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/unit/jira-open-epics-view.test.tsx --repeats 5` exit 0 · mac - · ab167a26e17eb0a570f3fcd9db6a5f04fb9e714e
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/unit/jira-open-epics-view.test.tsx --repeats 9` exit 0 · mac - · 12dbb1a378aabc1f90720fbdc45811d9dafe5458
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/unit/jira-open-epics-view.test.tsx --repeats 9` exit 0 · mac - · cb8d4b73f5db961af14acf7408e8aef62086ae46
  - evidence: review pass · PR #3570 · - - · 7e6258360c19cfde203882105805b4e21e7c3f9d
- [ ] Снимки в обеих темах: Mine, All, найденное, пусто; узкая левая колонка.
  - evidence: review pass · PR #3570 · - - · 7e6258360c19cfde203882105805b4e21e7c3f9d
- [ ] CI PR-а зелёный.

## Итог

Слева в виде Jira стоит **Mine**: открытые epic-и человека и те, в которых на него назначена хотя бы одна открытая задача. **All** показывает все открытые epic-и сайта.
Слова в поле «Key, link or words» ищут среди всех открытых по названию; «Clear» или Esc возвращает прежний список. Ключ и адрес работают как раньше.

**Решения, которых в Ticket-е не было**

- **Кавычка и `\` разделяют слова, как и остальные знаки.** Ticket просил их экранировать. Экранированная кавычка безопасна, но `"export` с кавычкой внутри слова, скорее
  всего, ничего бы не нашёл: на сайте это не проверено. Поэтому слово — это буквы, цифры и `.`, `_`, `'` внутри него. Экранирование осталось в том месте, где составляется
  JQL: оно не верит словам, которые получило.
- **Чей epic, видно по аккаунту.** Первый запрос просит кроме `parent` ещё `assignee`: это и есть аккаунт человека. «2 of your issues» стоит только у epic-а, который назначен
  не на него. Assignee в другой форме считается ничьим: строка тогда скажет лишнее, но epic не пропадёт.
- **Предел первого запроса — пять страниц по 100 задач,** новые сверху. Дальше группа пишет, сколько задач посмотрела, и отправляет в All.
- **«Show more» в Mine** продолжает второй запрос с теми же ключами: token страницы действует только для своего JQL. Ключи хранит окно, а main проверяет их ещё раз.
- **Выбор Mine / All один на окно,** для всех Project-ов. Найденное — у каждого Project-а своё.
- **Список не читается заново при каждом переключении.** Он читается, когда к нему перешли впервые, после повторного открытия вида, после настроек и по Refresh. Ответ, который
  пришёл после переключения, попадает в свой список.
- **Кнопка у поля** говорит «Open», когда в поле ключ или адрес, иначе «Search». Адрес не задачи по словам не ищется: поле говорит, что с ним не так.
- **Предел поиска** — 40 слов и 255 знаков: главное применение — вставить название целиком, а в Jira оно бывает до 255 знаков. Сначала было 10 слов и 200 знаков, и
  название из 12 слов получало отказ.

**После review, раунд 2**

- **Слова ищутся в трёх формах сразу:** `(summary ~ "w1* w2* w3*" OR summary ~ "w1 w2 w3*" OR summary ~ "w1 w2 w3")`, строчными буквами, а не каждое в своём условии, как
  написано в Ticket-е. Служебных слов («of», «to», «the») в индексе Jira нет: без звёздочки Jira пропускает их рядом с другими, а со звёздочкой такое слово не находит
  ничего. Orchestrator измерил это на тестовом сайте 2026-12-28; fake server ведёт себя так же.
- Emoji и цифра в рамке — не слова; слово начинается с буквы или цифры.
- Те же слова ещё раз, пока их ищут, второго чтения не начинают. После ответа Enter читает найденное заново, прежние строки стоят до нового ответа.
- Адрес без `https://` открывает свою задачу, в том числе адрес доски с `selectedIssue`. Адрес — это текст без пробелов, в котором перед первым `/` есть точка или порт.
  Остальное с `/` внутри ищется по словам: «Improve search/browse/filter».
- На тестовом сайте Orchestrator проверил и другие названия: с апострофом, «v2.0», «C++/Go», русское с «в», японское. Слово с апострофом и звёздочкой Jira не находит,
  без звёздочки находит по основе слова. Fake server ведёт себя так же.
- Новые test-ы: задача на двух страницах считается один раз; повторный token в первом запросе Mine — ошибка; кнопка у адреса — «Open».
- `spec.md` описывает новый список.

**Вне списка файлов:** `src/main/ipc/jira.ts` (новое поле `list`), `src/shared/jira/types.ts` (комментарии), `test/e2e/jira.spec.ts` (название поля).

**Mutant-ы:** в первом раунде 28, красных 27. Выжил один, лишнее условие в окне; условие убрано. Во втором раунде 12, все красные, первым — прежняя форма поиска. После первой проверки на сайте ещё 6, все красные. После второй 10: 9 красных, для десятого
(адрес с пробелом) добавлен test, и он тоже красный.

**Известные ограничения**

- Если среди слов есть служебное, недописанным может быть только последнее: «export of rep» находит «Export of reports», «exp of reports» — нет.
- Одни служебные слова (`of`, `the`) не находят ничего, ошибки нет. Группа предлагает целые слова и говорит, что короткие по одному не ищутся.
- «ё» и «е» для Jira разные буквы: «отчет» не находит «отчёт».
- Слово, похожее на ключ (`utf-8`), открывается как ключ. `utf 8` ищет слова.
- Epic подзадачи не ищется: в Mine он стоит, только если назначен на человека или в нём есть другая его задача.
- В самой узкой колонке (200 px) «Reading…» на время чтения занимает ещё одну строку.

**Не проверено**

- Настоящую Jira я не вызывал. Запросы Mine и поиск Orchestrator выполнил на тестовом сайте; `ORDER BY created DESC` у первого запроса, поле
  `assignee` с человеком и длинный список ключей там не проверены.
- Полный `pnpm test`, gate fast, e2e и Windows не запускались. Снимки сделаны из разметки без Electron.
