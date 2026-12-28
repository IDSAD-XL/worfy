# 564: Assistant видит все подключённые Jira

Type: task
Status: done 2026-12-28T21:11Z
PR: #3633
Blocked by: 533
Source: ответ владельца 2026-12-28 на вопрос 6: «если у нас две джиры (например две работы), то у ассистента должен быть доступ к обеим, но это конечно же должно настраиваться»

Кто: агент. Глубина review — `high`. Номера строк — по main `26bbada51`. Ticket 533 меняет ту же проверку: ветка идёт от неё.

## Что делаем

Проверка Jira у Assistant берёт один connector, первый подключённый (`src/main/assistant/sources/connector-check.ts:106`), и просит «the Jira site» в единственном числе. Вторая работа человека для Assistant не существует.

1. **Все сайты.** Проверяются все подключённые connector-ы Jira, а в каждом — все сайты, которые он отдаёт. У каждого сайта своя отметка «проверено до»: сбой одного не задерживает и не теряет другой.
2. **Настройка.** Settings → Assistant, строка Jira: список сайтов с выключателем у каждого, по умолчанию все включены. Новый сайт появляется включённым, Assistant один раз говорит о нём. Выключенный не спрашивается и не тратит лимит.
3. **Имена.** Пункт несёт свой сайт, и одинаковые ключи (`ST-1` на двух сайтах) — два разных пункта. Имя сайта показано в Chat и Summary, только когда включённых сайтов больше одного. Прежние пункты без сайта остаются за сайтом, который проверялся до правки; второй раз о них не рассказывают.
4. **Чат Assistant** ищет во всех включённых сайтах. Вопрос без сайта — ответ по всем с именем сайта; запись в Jira без ясного сайта — сначала вопрос человеку.
5. **Расход.** Предел turn-ов — на сайт. Сайты спрашиваются по очереди; общий дневной лимит прежний.
6. **Project** и его Open epics остаются за одной Jira: у одной работы один сайт. Если у Project включены две Integration-ы Atlassian, а Start work ещё не было, человек выбирает сайт сам; сейчас `link.ts:450` молча берёт первую. Выбор виден в настройках Project-а. После Start work сайт меняется по прежним правилам (`link.ts:572`).

## Готово, когда

- [x] Два connector-а, один connector с двумя сайтами, один ждёт входа: test на каждый; пункты обоих рассказаны по разу.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs --repeats 9 test/unit/assistant-jira-sites.test.ts` exit 0 · mac - · 96618edcd7d3ec20245ba86afeef28ba7eba80c2
  - evidence: test-run pass · `node scripts/vitest-electron.mjs --repeats 9 test/unit/assistant-jira-sites.test.ts` exit 0 · mac - · fd34efe39dc5be448e7a0838c23d63704298b6ef
  - evidence: test-run pass · `node scripts/vitest-electron.mjs --repeats 9 test/unit/assistant-jira-sites.test.ts` exit 0 · mac - · 94904aee2380b0b91211f50d28c0ef3ddcce7647
  - evidence: review pass · PR #3619 · - - · c0573a821aece46f840f9fd326237a815eafda3e
- [x] Сбой одного сайта: второй проверен, пропущенное первого приходит после починки; test.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs --repeats 9 test/unit/assistant-jira-sites.test.ts` exit 0 · mac - · 96618edcd7d3ec20245ba86afeef28ba7eba80c2
  - evidence: test-run pass · `node scripts/vitest-electron.mjs --repeats 9 test/unit/assistant-jira-sites.test.ts` exit 0 · mac - · fd34efe39dc5be448e7a0838c23d63704298b6ef
  - evidence: test-run pass · `node scripts/vitest-electron.mjs --repeats 9 test/unit/assistant-jira-sites.test.ts` exit 0 · mac - · 94904aee2380b0b91211f50d28c0ef3ddcce7647
  - evidence: review pass · PR #3619 · - - · c0573a821aece46f840f9fd326237a815eafda3e
- [x] Одинаковый ключ на двух сайтах — два пункта; старые записи без сайта не рассказаны повторно; test.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs --repeats 9 test/unit/assistant-jira-sites.test.ts` exit 0 · mac - · 96618edcd7d3ec20245ba86afeef28ba7eba80c2
  - evidence: test-run pass · `node scripts/vitest-electron.mjs --repeats 9 test/unit/assistant-jira-sites.test.ts` exit 0 · mac - · fd34efe39dc5be448e7a0838c23d63704298b6ef
  - evidence: test-run pass · `node scripts/vitest-electron.mjs --repeats 9 test/unit/assistant-jira-sites.test.ts` exit 0 · mac - · 94904aee2380b0b91211f50d28c0ef3ddcce7647
  - evidence: review pass · PR #3619 · - - · c0573a821aece46f840f9fd326237a815eafda3e
- [x] Выключенный сайт не получает запросов; включённый снова не присылает всё за время паузы, а начинает с последних суток; test.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs --repeats 9 test/unit/assistant-jira-sites.test.ts` exit 0 · mac - · 96618edcd7d3ec20245ba86afeef28ba7eba80c2
  - evidence: test-run pass · `node scripts/vitest-electron.mjs --repeats 9 test/unit/assistant-jira-sites.test.ts` exit 0 · mac - · fd34efe39dc5be448e7a0838c23d63704298b6ef
  - evidence: test-run pass · `node scripts/vitest-electron.mjs --repeats 9 test/unit/assistant-jira-sites.test.ts` exit 0 · mac - · 94904aee2380b0b91211f50d28c0ef3ddcce7647
  - evidence: review pass · PR #3619 · - - · c0573a821aece46f840f9fd326237a815eafda3e
- [x] Project с двумя Integration-ами спрашивает сайт один раз и помнит его; test.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs --repeats 9 test/contract/jira-project-site.test.ts` exit 0 · mac - · 96618edcd7d3ec20245ba86afeef28ba7eba80c2
  - evidence: test-run pass · `node scripts/vitest-electron.mjs --repeats 9 test/contract/jira-project-site.test.ts` exit 0 · mac - · 94904aee2380b0b91211f50d28c0ef3ddcce7647
  - evidence: review pass · PR #3619 · - - · c0573a821aece46f840f9fd326237a815eafda3e
- [x] Снимки Settings и выбора у Project-а в обеих темах; элементы — свои (`theme/Select.tsx`, `theme/kit/`).
  - evidence: review pass · PR #3619 · - - · c0573a821aece46f840f9fd326237a815eafda3e
- [ ] `docs/features/assistant.md`, `integrations.md`, русские страницы. CI PR-а зелёный.

## Где в коде

- `src/main/assistant/sources/jira.ts:46`, `connector-check.ts:106`, `src/main/assistant/**/intro.ts:75`
- `src/main/jira/link.ts:375,429,450,560,572`, `store.ts:42,244`, `src/shared/ipc/jira.ts`, `src/renderer/jira/`
- test-ы: `test/unit/assistant-jira-recipe.test.ts`, `assistant-source-check.test.ts`, `test/contract/jira-link.test.ts`, `jira-open-epics.test.ts`

## Итог

Assistant проверяет каждый сайт Jira каждого подключённого connector-а claude.ai, а Project с двумя Jira один раз спрашивает, какая его.
Запрос к `qmd` до правки нашёл ADR-0114 (п. 6: источники читаются только через connectors), ADR-0127 (Project читает Jira через Integration)
и ADR-0128 (где лежит текст Jira): решение им не противоречит.

**Assistant.**

- Состояние сайтов лежит в `assistant/jira-sites.json`: адрес, выключатель, отметка «проверено до», неудачи подряд. Сайт — его cloud id.
- Сайт — отдельный платный вызов со своим `since`. Вызов, который называет чужой `cloudId` или адрес, отклоняет hook; пункт со ссылкой на чужой сайт отбрасывается.
- Список сайтов берётся из ответа tool-а, а не из слов модели. Для незнакомого connector-а это один маленький вызов.
- Сайт считается прочитанным, только когда удался поиск задач человека и вход ведёт на него; иначе отметка стоит, а причина видна в Settings.
  Если сайт отдаёт и другой connector, он спрашивается сразу. Сайт, который не отдаёт никто, остаётся в списке с выключателем.
- Отметку до обновления получает первый подключённый connector; решает файл на диске, а не то, что уже прочитано в память.
  Пока все connector-ы выключены, файл не пишется.
- Проверка неудачна, только когда не прочитан ни один сайт. После трёх неудач подряд реже спрашивается только этот сайт.
- id пункта — `jira:<cloudId>:<id>`. Пункт с прежним id того же сайта остаётся собой, второй раз о нём не рассказано.
- Имя сайта («Jira · example.atlassian.net») есть в разделе, Chat, Summary и у другой Machine пары, когда worfy знает больше одного сайта
  или собственный сайт пункта выключен: открытый пункт переживает выключатель, и голый `ST-1` указал бы на чужую компанию. Это шире, чем
  сказано в п. 3 «Что делаем» (решено на review). Masking действует на имя сайта так же, как на текст пункта.
- Чат знает список сайтов и их выключатели; вызов connector-а Jira к выключенному сайту отклоняет hook, а пока
  какой-то выключен — и вызов, который не называет включённого. Вопрос перед записью без ясного сайта — правило в `harness/hooks/rules/assistant-chat.md`, не запрет в коде.
- Отказ действует и для собственного MCP server-а человека с `jira` или `atlassian` в имени; на server с другим именем worfy не смотрит.

**Project.**

- Состояние `choose-site`: включено несколько Integration-ов Jira and Confluence или вход ведёт на несколько сайтов, а In work ничего нет. До ответа ни один epic не читается.
- Выбор спрашивает вид Jira; строка «Jira site» в Project settings → Integrations показывает его и меняет. Пока epic In work, другой сайт не принимается (`checkSite`).
- Смена сайта кончает идущие чтения и забывает прочитанное: у двух сайтов бывает epic с одним номером. Слова поиска стираются, также когда
  вопрос «чья это Jira» появился или сменилась Integration без выбранного сайта. Поиск несёт Jira, для которой набран (`place`): main не
  отдаёт слова другой, даже если окно о смене ещё не знает.
- Адрес issue по-прежнему сам называет сайт, когда Integration одна.

**Решено без владельца.**

- Новый сайт проверяется с суток до того, как найден.
- Когда выключены все сайты connector-а, сам connector не спрашивается, и новый сайт в нём не найдётся.
- Выключатели принадлежат Machine: при переходе Assistant-а на другую Machine пары они не переезжают.
- Карточка чата для выбора сайта показывает имя сайта и Integration, а не их id.

**Не проверено.** Настоящий connector с двумя сайтами и настоящая Jira: вызовов не было. Форма списка сайтов взята из записанного
ответа и из открытого API Atlassian; незнакомая форма — явная неудача проверки. E2E и собранное приложение не запускались. Снимки
сняты с экранов, отрисованных test-ами, в обеих темах.
