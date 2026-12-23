# Как агенты для кода работают от Jira сегодня

Дата чтения всех источников: 2026-12-23. Номер в квадратных скобках ведёт в раздел «Источники».
Пометка «вывод» означает моё заключение. Пометка «форум» означает мнение или жалобу, а не документацию.
Слово «ticket» с маленькой буквы здесь значит work item в Jira. Ticket и Epic с большой буквы — понятия worfy.

Сокращения: MCP — Model Context Protocol, протокол, по которому агент вызывает чужие tools. ADF — Atlassian Document
Format, формат текста в Jira. Forge — платформа Atlassian для приложений внутри Jira. A2A — Agent2Agent, протокол, по
которому Jira вызывает чужого агента. JQL — язык запросов Jira. DC — Jira Data Center, версия на серверах компании.
PAT — personal access token.

## Коротко

1. **Почти все продукты работают с одним ticket-ом.** Человек назначает агента, пишет @mention или ставит label. Обратно
   приходят комментарий и ссылка на PR. Это верно для Jira Coding Agent, Claude, Copilot, Cursor, Devin, OpenHands.
2. **Путь «выбрал существующий Jira epic → нажал старт → исследование с оценкой → план → код» целиком не нашёл ни у кого.**
   Части есть у трёх: Bito (план и оценка, кода не пишет), Jira Planner (план и ticket-ы, ранний доступ), Augment
   (согласования и волны, но связь с готовым Jira epic-ом не описана).
3. **Дорога «агент внутри Jira» закрыта для приложения без сервера.** Она требует Forge app и публичный endpoint [6].
   Worfy ближе к локальным клиентам: Orca, Emdash, OpenAI Symphony. Они сами опрашивают Jira.
4. **Записи через Rovo MCP видны как работа агента.** MCP v2 показывает «Claude with <имя>». Выключателя нет [11][12].
   Это прямо противоречит Silent mode.
5. **Rovo MCP с 3 декабря 2026 может стоить денег.** Чтение одного ticket-а и запись бесплатны. Поиск стоит обычно
   1–10 credits за вызов [10]. Частый опрос через поиск MCP — плохая основа для мониторинга (вывод).
6. **Описание Jira нельзя переписывать через MCP.** Панели, mentions и Smart Links теряются без предупреждения [14][15].
7. **Настройки проекта нужно читать, а не спрашивать заранее.** Хорошие образцы есть в маленьких open-source мостах к
   spec-kit: они узнают типы, поля и статусы, а при сомнении задают вопрос [50][51][52].
8. **Предпросмотр записи важнее скорости.** Лучший образец: показать изменения, перепроверить их, потом применить [52].
9. **Выбор repository — самая частая практическая трудность.** У Cursor и CodeRabbit для этого целая цепочка правил
   [19][43], у Copilot на это жалуются в отзывах [18].
10. **Полная двусторонняя синхронизация ломается даже у Linear.** Linear сам советует включать её только на время [36].
    Это подтверждает выбор асинхронного режима.
11. **Требования часто лежат не в `description`.** Их держат в custom field, комментариях, картинках и Confluence.
12. **Точность оценок независимо не подтверждена.** Нашёл только заявления самих поставщиков.

## 1. Что изменилось после заметок от 2026-11-13

Старые заметки лежат в `docs/research/2026-11-13-competitors/`.

| Продукт | Что было в заметках | Что нашёл теперь |
|---|---|---|
| Augment | Связи с Jira не было | Есть Jira Cloud connector, label для передачи работы, Ticket Manager [30][33] |
| Cursor | Документация на cursor.com | Страница Jira перенаправляет на docs.grok.com, продукт назван Grok Build [19] |
| Factory | Своей страницы о Jira не было | Подробная страница: что читает, что пишет, список permissions [27] |
| HumanLayer | Самостоятельный продукт | Команда присоединилась к Factory, HumanLayer Cloud закрывают [29] |
| Rovo Dev in Jira | Старое имя | Теперь называется Jira Coding Agent [2] |
| Rovo MCP | Вопрос цены не стоял | Оплата сверх лимита с 3 декабря 2026 [10] |
| Rovo MCP | Записи шли от имени человека | С декабря есть жалобы на подпись «Claude» [12] |
| OpenAI Symphony | Опрос tracker-а (`openai-symphony.md:282-289`) | В коде есть Jira adapter [26] |

Из старых заметок остаётся в силе идея 43: Ticket из внешнего issue в одну сторону, без синхронизации статусов
(`2026-11-13-competitors/README.md:670-674`). Новая просьба владельца шире её.

## 2. Atlassian: собственные агенты и чужие агенты в Jira

### 2.1. Agents in Jira

- **Старт.** Четыре способа: кнопка Agents, @mention в комментарии, переход workflow, колонка доски [1].
  Колонка доступна только в team-managed проектах. Переход workflow настраивает администратор проекта.
- **Что уходит агенту.** Summary и description. Комментарии и вложения — возможно. Агент "may use details from other
  work items in your site to build context" [1].
- **Что возвращается.** Сначала результат видит один человек: "Only you can view, interact with, and share the agent's
  output" [1]. Потом его можно опубликовать комментарием или вложением.
- **Согласование.** Rovo включает администратор сайта. Обычный пользователь видит действие "Request to ask an admin" [1].
- **Тарифы.** Standard, Premium, Enterprise; GA в мае 2026 [8].
- **Лимиты.** Агенты расходуют Rovo credits [10].

### 2.2. Jira Coding Agent (бывший Rovo Dev in Jira)

- **Старт.** Кнопка «Start work» в разделе Agent sessions или назначение исполнителем [2].
- **Один ticket.** Для нескольких repositories агент делает "a separate session per repository" [2]. Общей работы над
  epic-ом страница не описывает.
- **Права.** "acts strictly on behalf of the initiating user" [2].
- **Обратно.** Всегда draft PR. Merge агент не делает.
- **Связь.** Ключ ticket-а в ветке, commit или PR сам создаёт ссылку в Jira.
- **Лимиты.** Bitbucket Cloud или GitHub Cloud. Чужие MCP не подключаются. Сессия закрывается после "7 days of
  inactivity" [2].
- **Настройки** хранятся на пару «человек + repository»: шаблон ветки, target branch, переменные, setup script [3].

### 2.3. Jira Planner

Ближе всего к «этапу до кода» со стороны Atlassian. Анонс от 19 августа 2026, ранний доступ по списку ожидания [4].

- Задаёт уточняющие вопросы, читает код нескольких repositories, пишет план в Confluence Live Docs.
- Проверяет готовность: "tells you whether your spec is detailed enough for execution, with specific suggestions for
  what's missing" [4].
- Создаёт work items: "sequenced with dependencies and milestones" [4]. У каждого свои acceptance criteria.
- Нужны Jira Cloud, Rovo, Teamwork Graph и Confluence.
- Оценку срока или размера в анонсе не нашёл. Страницу помощи не нашёл (404).

### 2.4. Чужой агент внутри Jira

Контракт описан в документации Forge [6].

- Виды вызова: `ISSUE_ASSIGNMENT`, `ISSUE_COMMENT_MENTION`, `ISSUE_WORKFLOW_ASSIGNMENT`, `ISSUE_MANUAL_TRIGGER`,
  `AUTOMATION`.
- В первом сообщении приходят ID, key, summary и description. Описание уже переведено "from ADF to plain text" [6].
- Остальные поля агент запрашивает сам.
- Администратор проекта может задать "Space Instructions". Они добавляются перед заданием.
- "We wait up to 1 hour for a task to finish or pause" [6]. После этого пользователь видит timeout.
- Если агент задал вопрос, Jira ждёт человека без этого срока.

Вывод: нужен удалённый endpoint, которому Jira шлёт запросы. Для desktop-приложения без сервера этого пути нет.

### 2.5. Кнопка «Open in coding tool»

- В Development panel есть выбор инструмента [5][7]. Codex, Cursor, GitHub Copilot и VS Code открываются на компьютере.
  Для Claude Code и Rovo CLI Jira копирует команду.
- Передаются summary и description.
- Список инструментов задан Atlassian. Способ добавить свой не нашёл.

Вывод: worfy не может попасть в этот список сам. Обратный путь доступен: человек вставляет URL ticket-а в worfy.

### 2.6. Проверка PR по acceptance criteria

Code Reviewer ищет требования в summary, description и полях с именами вроде "Acceptance Criteria", "AC", "Definition of
Done", "DoD" [9]. Ключ берётся сначала из имени ветки, затем из commits. Результат: выполнено, не выполнено, нужна ручная
проверка.

### 2.7. Rovo MCP: цена, подпись, потери

Это касается worfy прямо, потому что worfy уже хранит вход в этот сервер.

**Цена** [10].

| Действие | Стоимость |
|---|---|
| "looking up a Jira work item" | бесплатно |
| "Write operations such as updating a Jira work item" | бесплатно |
| Поиск и контекст Teamwork Graph (`search`, `searchAtlassian`, `getTeamworkGraphContext`) | обычно "1-10 Rovo credits per call" |

- Запас на человека в месяц: Standard 25, Premium 70, Enterprise 150. Он общий на организацию и не переносится.
- "Pay as you go is enabled by default" [10]. Администратор может задать лимит расходов.

Вывод: Assistant, который каждый час ищет ticket-ы через `search`, может истратить месячный запас Standard за дни.
Какой именно tool он вызывает, я не проверял.

**Подпись** [11]. Страница описывает Confluence.

- MCP v2: агент называет себя сам, видно "Claude with Annie Claire".
- MCP v1 и Teamwork Graph CLI: видно "External agent with Annie Claire".
- Для Jira то же самое показывает открытый bug report #327 [12]: "Issue links created through the MCP server appear as
  "Claude" in the Jira history, with no way to turn it off". Участники пишут, что имя берётся из регистрации OAuth client;
  его можно сменить, но не убрать. Одна команда остановила все записи через MCP (форум, 18 декабря).
- По словам участников, при записи через REST API такой подписи нет. Сам я это не проверял.

**Потери.**

- Правка через MCP теряет содержимое ADF [14]. Issue закрыт, но жалобы были и 11 августа 2026.
- Чтение в ADF тоже не работает: #189 открыт [15]. По комментарию от 11 ноября, v2 предлагает только markdown и html.
- Ограничить MCP отдельными проектами пока нельзя: #79 открыт, 28 реакций [16]. Обещана политика в Atlassian Guard.
- Data Center этот сервер не поддерживает: #16 открыт [17].

## 3. Большие облачные агенты

### 3.1. Claude

- **Claude Agent for Jira**, Beta [20][21]. Старт: назначение, @mention, правило automation.
- Уходят summary, description и ссылка на repository. Поле Repository должно быть заполнено.
- Возвращаются draft PR от service account, панель сессии и комментарий.
- Нужны администратор Jira, API key Anthropic с Claude Managed Agents и GitHub PAT отдельного пользователя.
- Только GitHub. "Zero Data Retention (ZDR) is not supported" [20].
- **Claude Code** читает Jira только через MCP. В документации есть пример "Add the feature described in JIRA issue
  ENG-4521 and create a PR on GitHub" [22]. Своего списка ticket-ов не нашёл.

### 3.2. GitHub Copilot

- **Старт.** Назначение, @mention, действие в Jira automation [23].
- **Уходит.** "title, description, labels, comments, and any Atlassian custom fields such as acceptance criteria" [23].
- **Возвращается.** PR, прогресс, вопросы в Jira. Новый @mention создаёт новый PR. Чат в панели продолжает старый [23].
- **Риск, описанный в документации.** Контекст из Jira "will be added to the pull request and visible to everyone if
  the repository is public" [23].
- **Допуск.** Администратор Jira и владелец организации GitHub. Нужен Rovo. Data Center не поддержан.
- **Цена.** Платный план Copilot, минуты Actions и AI credits.
- С апреля 2026 есть инструкции на уровне проекта Jira и правила имён веток [24].

### 3.3. Cursor (документация теперь под именем Grok Build)

- **Старт.** Назначение или @mention с параметрами `repo=`, `branch=`, `model=` [19].
- **Repository.** Порядок: явный параметр, текст ticket-а, правила по ключевым словам, недавняя работа, значение по
  умолчанию [19].
- **Уходит.** Title, description, comments. **Возвращается** статус, краткий итог и ссылка на PR.
- **Два режима входа.** Общий service account или личный вход каждого [19].
- **Лимиты.** Нужен Rovo. Только планы Teams и Enterprise. Один сайт Jira на одну команду. Нет HIPAA и FedRAMP.
- Этапа плана и работы с epic-ом на странице нет.

### 3.4. Devin

- **Старт.** Назначение, @mention, label, а также automations: создан, изменён, сменил статус, получил комментарий [25].
  Условия: проект, label, статус, исполнитель, epic, summary.
- **Два подключения.** Rovo agent или service user через OAuth, если Rovo выключен [25].
- **Уходит.** Summary и description. С конца ноября 2026 ещё вложения и playbooks [25а].
- **Возвращается.** Комментарий, remote link на PR, вопросы в панели.
- **Защита от повторов.** Пока сессия идёт, "new assignments and labels on that work item are ignored" [25]. Повторное
  назначение тем же человеком "within five minutes" считается дублем [25].
- **Допуск и цена.** "A Devin Enterprise plan" и Jira Cloud [25].

**Оценка уверенности.** Введена в Devin 2.1, 15 мая 2025 [25б].

- Три цвета: 🟢🟡🔴. Показывается в начале, после плана и после ответов человека.
- "Confidence Scores are highly correlated with task success, with 🟢 scores resulting in twice the likelihood of a
  merged PR compared to 🔴" [25б]. Это заявление поставщика.
- Можно запросить оценку для "multiple issues at once" без запуска сессий [25б]. Можно включить автоматическую проверку
  новых ticket-ов.
- На нынешних страницах Jira и Linear про это ничего нет. Работает ли функция сейчас, неизвестно.

**Epic.** Условие «epic» есть только как фильтр [25]. Порядка «epic → план → ticket-ы» в документации Jira не нашёл.

### 3.5. OpenAI Codex

- Назначить ticket Jira на Codex нельзя: в июле 2026 Atlassian писал "with Codex coming soon" [8а]. Запуск не нашёл.
- Доступны MCP, кнопка «Open in coding tool» и Codex CLI в CI [8б].
- Старый пример OpenAI: label → Jira automation → GitHub Action → Codex → PR → статус "In Review" [26а]. Он в архиве.
- **Symphony**, open-source программа OpenAI, сама опрашивает Jira [26]. Она берёт ticket-ы по проекту и статусам,
  ждёт завершения блокирующих ticket-ов. Parent, комментарии и вложения этот код не читает.

### 3.6. Factory

Лучшая страница по прозрачности [27].

- **Старт.** Список агентов или @mention.
- **Уходит.** Статус, приоритет, labels, тип, исполнитель, parent, sub-tasks, связи, журнал изменений.
  "The newest 200 comments. For an epic, up to 200 child issues with their summary, status, and type" [27].
  До 10 картинок по 20 MB.
- **Возвращается.** Только собственный комментарий. "It does not change the issue's fields, status, or assignee" [27].
- **Риск.** Чтение идёт с правами приложения: "It does not check the requester's own Jira permissions" [27].
- **Допуск.** Администратор Jira и Manager или Owner в Factory. Ссылка подключения живёт 10 минут.
- **Цена.** Любой платный план, от $20 [28]. Только Cloud.

### 3.7. Augment (Cosmos)

Единственный из большой группы, кто описывает раздельные согласования.

- **Ticket Manager** [30]. Label в Jira запускает проверку требований. Дальше две ветки: "Ready" сразу ведёт к коду,
  "Spec needed" ведёт к spec-у, который человек читает и утверждает.
- **Project Builder** [31]. Делает дизайн, архитектуру, разбивку на ticket-ы и запускает исполнителей "per unit of work
  in dependency waves". Начать можно с документа, макета или ticket-а.
- **Правило согласования**: "A design request alone is not permission to change code" [32].
- **Ticket Dispatcher** [34]. По расписанию ищет готовые ticket-ы, ограничивает число открытых изменений и пишет "concise
  skip reasons".
- **Подпись** [33]. Jira Cloud app пишет от имени Cosmos, личное подключение — от имени человека.

Вывод: по ходу работы это самый близкий к worfy продукт. Но приём готового Jira epic-а с существующими детьми не описан.

### 3.8. OpenHands, Warp

- **OpenHands** [40]. Label `openhands` или комментарий "please review these requirements, generate a plan, and then
  proceed with implementation". План есть, согласования нет. Repository должен быть назван в ticket-е. Нужны service
  account, token и webhook. Страница Data Center помечена "Coming soon..." [41].
- **Warp Factories** [42]. Фильтры по проектам, labels и JQL. "Jira Server and Data Center are not supported" [42].
  Две пересекающиеся automations запустят две работы. Пример prompt-а просит не менять статус и исполнителя.

## 4. Планирование и оценка по Jira

### 4.1. Bito AI Architect — ближайший аналог «этапа исследования»

Источник: документация Bito [44].

- **Старт.** Создан или изменён Epic или Story; комментарий `@bito`; label `bito`, `bito-analyse` или `bito-analyze`.
- **Уходит.** Title, description, comments, вложения, связанные issues, страницы Confluence. Картинки png и jpg пока нет.
- **Возвращается** Markdown-план в комментарии:
  - выполнимость;
  - разбивка на stories с acceptance criteria, зависимостями и порядком;
  - "Both traditional and agentic estimates" — оценка для людей и для агентов;
  - риски;
  - что было в похожих прошлых ticket-ах;
  - открытые вопросы.
- **Отсев мелочи.** Сложность 1–10, порог по умолчанию 7. Ниже порога: "Plan is skipped" [44].
- **Обучение.** Комментарий `@bito remember that …` сохраняет термин или правило команды [44].
- **Код не пишет.** "Engineers can paste it directly into Cursor, Claude Code, or any other coding agent" [44].
- **Где работает.** Cloud и Data Center. Для DC нужен PAT администратора.
- **Цена.** $12 или $20 за место в месяц при оплате за год [45].
- Состояния «план утверждён» и создания stories в Jira по кнопке не нашёл.

### 4.2. CodeRabbit planner

- **Старт.** `@coderabbitai plan` или правило по типу, label, исполнителю, статусу [43].
- **План.** Summary, Research, Design Choices, Phases, Tasks, Agent Prompt. Версии можно сравнить и пересоздать.
- **Repository.** Описание ticket-а → правило → автоматический поиск → вопрос человеку [43].
- **Передача.** Человек нажимает "Copy prompt" и вставляет текст агенту [43]. Состояние дальше не отслеживается (вывод).
- **Цена.** План Team, $60 за разработчика в месяц [46].

### 4.3. EstimAI

Приложение Marketplace [47]. Предлагает story points с объяснением, умеет epic, сравнивает точность AI и команды.
Код не читает. На странице 7 установок. Все числа о точности — от поставщика.

## 5. Приложения на компьютере и их аналоги

### 5.1. Orca — самый богатый экран Jira среди локальных

- Cloud и Server/Data Center [37]. Вход в DC по PAT или паролю.
- Панель показывает описание, комментарии, поля. Можно менять статус, приоритет, исполнителя, custom fields.
- Worktree создаётся из issue или из вставленного URL.
- Нужные права перечислены: "read:jira-work to browse issues, write:jira-work to create or edit issues and comments" [37].
- Один issue за раз. Этапа исследования по Jira нет.

Жалобы на Orca собраны в разделе 9. Это лучший доступный список того, что ломается у локального клиента Jira.

### 5.2. Emdash

- Человек вводит адрес сайта, email и token. Ищет issue в окне создания задачи [38].
- Агенту уходит короткий набор полей: provider, номер, title, URL, описание, статус, исполнители, проект.
- Перед отправкой контекст виден и его можно поправить.
- Обратно в Jira ничего не пишется. Просьба об этом открыта: #1930 [39].

### 5.3. Zenflow (Zencoder)

- Кнопка "Import from Jira" в окне создания задачи [48]. Один ticket.
- Статусы назад по жёсткой таблице: Running → In Progress, Review → In Review, Completed → Done [48].
- Ссылка на ветку и PR прикрепляется к ticket-у.
- Настройки таблицы статусов на странице нет. Вывод: у команды с другими именами статусов она не сработает или потребует
  догадки.

### 5.4. JetBrains Air

- Работает через webhook с общим секретом [49]. Webhook создаёт администратор Jira.
- События: создан, получил label, назначен, сменил статус или приоритет, решён, получил комментарий.
- Результат: "Create a PR" или без изменений кода.
- После смены секрета всё молча останавливается: "Nothing in Air reports this – the automations just never run" [49].

### 5.5. Без найденной связи или только через MCP

| Продукт | Что нашёл |
|---|---|
| Kiro | Импорт требований через MCP или файл [55]. Своего приёма ticket-ов нет |
| Conductor | В документации и changelog Jira нет |
| Traycer | Epic Mode со spec-ами и ticket-ами есть [56], связи с Jira не нашёл |
| Taskmaster | Во вводной документации Jira нет |
| Junie | Не нашёл |
| Sweep | Теперь помощник для JetBrains. Последний push в repository — 18 сентября 2025 [57] |
| Multica | Просьба #1634 открыта, 25 реакций [58]. Есть открытый PR с кнопкой «Sync now», только чтение |

## 6. Linear: импорт и синхронизация с Jira

Linear важен как самый взрослый пример связи двух разных моделей [35].

- Направление выбирают для пары «проект Jira — команда Linear»: uni-directional или bi-directional.
- Jira epic становится Linear project.
- Старые ticket-ы появляются в Linear, только когда их изменят в Jira.
- Синхронизируются title, description, assignee, creator, priority, status, labels, due date.
- Поддержаны Cloud и Server/DC. Для подключения нужен глобальный администратор Jira.

Документированные отказы [35]:

- "If a Jira project's workflow demands required fields, we will not create the synced issue or project in Linear".
- Если правка нарушает правило Jira, "the Linear issue will update but the Jira issue will not".
- Статус без пары не обновляется.
- Номера расходятся. При одинаковом префиксе PR может закрыть не тот ticket.
- "The default token expiry is one week".

Совет Linear при переходе: "some drift is inevitable. Only add sync if you have a clear, time-bound reason for it" [36].

У Notion похожие отказы [59]: переименован ключ проекта, сменился адрес сайта, статус сопоставлен неверно, дата
сдвинулась на день.

Агенты Linear работают уже внутри Linear: назначение, @mention, инструкции для workspace и team [36а]. Прямого пути
«ticket Jira → агент Linear» без синхронизации не нашёл.

## 7. Проверка PR по ticket-у

| Продукт | Как находит ticket | Вердикт | Пишет в Jira |
|---|---|---|---|
| Atlassian Code Reviewer [9] | Ветка, затем commits | Выполнено / нет / проверить вручную | Не проверял |
| CodeRabbit [43а] | Title, описание, ветка PR | По каждому issue | "Does not transition Jira issues" [43б] |
| Baz [60][61] | Title и ветка | Met / Partially met / Not met / Unverifiable, с доказательством | "It does not write to Jira" [60] |

Две мысли, которые стоит взять:

- CodeRabbit различает "Direct target" и "background context" [43а]. Ключ в заголовке — цель PR. Ключ в тексте — фон.
- Baz находит требования "already delivered in another related pull request" [61] и "does not invent acceptance
  criteria" [61]. Для Epic-а из многих PR это обязательно (вывод).

## 8. Open-source мосты от spec-файлов к Jira

Эта группа ближе всего к jira-sync: источник истины — файлы на диске, Jira — копия для команды.
Проекты маленькие. Брать стоит идеи, а не зависимость (вывод).

| Мост | Направление | Что полезно |
|---|---|---|
| spec-kit `jira` v3.0.0 [53] | файлы → Jira | SPEC→Epic, Phase→Story, Task→Task; 2 или 3 уровня; команда `discover-fields` |
| spec-kit-jira-mirror [50] | файлы → Jira | Сам узнаёт типы, поля, статусы; "a question, never a guess"; ноль записей при плохой настройке |
| spec-kit-jira-sync [51] | файлы → Jira | Повторный запуск безопасен; "never silently regresses your board"; `--dry-run`; ID переходов вместо имён |
| praveenlavu/spec-kit-jira [52] | файлы ↔ вопросы в Jira | "You see every change first"; предпросмотр перепроверяется перед записью; `doctor` |
| SpecWeave [54] | текст → Jira, статус ← Jira | Разделение: у каждого вида данных один хозяин |
| BMAD #666 [62] | просьба, закрыта | "management still wants their Jira dashboards. Currently doing double-entry" |

Предупреждение автора моста [51]: "A bridge whose primary UI is "remember to run sync" drifts and gets abandoned".
Вывод: одной кнопки «Sync» мало. Worfy должен сам проверять изменения и показывать число непринятых.

## 9. Документированные жалобы и отказы

### 9.1. Чтение и показ Jira (Orca, локальный клиент)

Все ссылки имеют вид `https://github.com/stablyai/orca/issues/N`. Это сообщения пользователей.

| N | Что сломалось | Что это значит для worfy (вывод) |
|---|---|---|
| 31157 | Epic не показывает детей, связанных старым полем Epic Link | Искать детей и через `parent`, и через Epic Link |
| 54785 | В DC текст лежит в custom field, описание пустое | Поле с текстом должно настраиваться |
| 76794 | В скопированном prompt-е нет описания | Показывать человеку, что именно уйдёт агенту |
| 28982 | Видно только 50 ticket-ов, фильтры пропадают при поиске | Загружать все страницы и писать, если список неполный |
| 43510 | Просят доску по status category | Сопоставлять по категории, не по имени |
| 19601 | Компания запретила API tokens | Нужен и OAuth |
| 60870 | Не находятся некоторые исполнители | Хранить account ID |
| 76963 | Картинки сдвинуты на одну | Связывать вложение по ID |
| 77193, 77639 | Теряются таблицы и wiki markup | Проверять показ ADF и wiki markup отдельно |
| 76045 | Не принимается сертификат компании | Поддержать свой CA |
| 35323 | Не виден тип issue | Показывать тип рядом с ключом |

### 9.2. Запись

- Подпись «Claude» в истории Jira: #327, открыт, 46 реакций [12].
- Потеря форматирования при правке описания: #60 [14].
- Слишком длинные ответы MCP и пропавшие custom fields после исправления: #17 [13].
- Rovo не создаёт ticket-ы в проектах с особыми полями (форум) [63][64].
- Emdash не обновляет статус, человек делает это руками: #1930 [39].

### 9.3. Доступ и администраторы

- Copilot, отзыв от 13 августа 2026: не подходит для GitLab, много шагов для администратора (отзыв) [18].
- Agents in Jira нельзя выключить отдельно от Rovo. Ответ Atlassian на форуме: "There is no option to turn this off/on at
  a project or global level separate to Rovo" [8].
- Частые отказы входа в Rovo MCP: #281, 119 комментариев, закрыт 21 октября [65].
- Rovo Dev: пользователь жалуется на резкое падение доступного объёма после смены лимитов (форум) [66].

### 9.4. Repository и ветка

- Copilot, отзыв от 15 июля 2026: repository приходится называть, работа всегда начинается от основной ветки, готовая
  ветка с ключом не используется (отзыв) [18].
- OpenHands: без имени repository в ticket-е работа не начнётся [40].

### 9.5. Epic и порядок работ

- fullsend #10571, открыт 16 декабря 2026: "Nothing a person does on the epic starts agents on its children" [67].
- Человек, который смешал Rovo, Devin и Claude Code, пишет, что трудно, "when two agents need to hand off to each other
  mid-task" (форум) [8].
- Пример AWS для облачных агентов: автоматическую разбивку убрали из этой версии, она осталась экспериментальной.
  Выполняется граф ticket-ов, который составил человек [68].

### 9.6. Шум и потеря контроля (форум, Hacker News)

- Агенты пишут "millions of comments" и обновляют множество ticket-ов [69].
- Claude пишет ticket, другой человек отдаёт его Claude, проверяющие получают плохой PR [70].
- Человек теряет связь между агентом, статусом Jira и PR [71].

Вывод: главный риск jira-sync — не нехватка записей в Jira, а их избыток.

## 10. Общая таблица

«?» — в прочитанных страницах не указано. «—» — нет. Forge app существует только в Jira Cloud, для DC нужен отдельный путь.

| Продукт | Старт | Что читает | Что возвращает | Epic | План до кода, кто утверждает | Синхронизация | Админ | DC | Цена |
|---|---|---|---|---|---|---|---|---|---|
| Agents in Jira | кнопка, @, workflow, колонка | summary, description, иногда комментарии | личный результат → комментарий | — | — | внутри Jira | да | — | Rovo credits |
| Jira Coding Agent | «Start work», назначение | ticket, repo | draft PR | — | ? | внутри Jira | да | — | Standard+, credits |
| Jira Planner | в Jira | вопросы, код, Confluence | план, ticket-ы | создаёт | да, команда | внутри Jira | ? | — | ранний доступ |
| Claude Agent for Jira | назначение, @, правило | summary, description, repo | draft PR, комментарий | — | — | события | да | — | API Anthropic |
| Copilot | назначение, @, правило | + labels, comments, custom fields | PR, вопросы | — | — | события | Jira и GitHub | — | план Copilot |
| Cursor | назначение, @ | title, description, comments | статус, PR | — | — | события | да | — | Teams / Enterprise |
| Devin | назначение, @, label, automations | summary, description, вложения | комментарий, PR, вопросы | фильтр | план, ждёт при низкой уверенности | события | да | — | Enterprise |
| Codex | «Open in coding tool», MCP, CI | summary, description | что настроит команда | — | — | — | для MCP | — | план OpenAI |
| Symphony | опрос | поля, labels, связи | зависит от workflow | — | — | опрос | — | — | open source |
| Factory | список, @ | почти всё, 200 комментариев, 200 детей | один свой комментарий | читает | ? | события | Jira и Factory | — | от $20 |
| Augment | label, расписание | ticket | spec, draft PR | волны, без импорта epic-а | да, отдельно spec и код | события | да / личный вход | ? | $20 / $100 |
| OpenHands | label, @ | описание | PR | — | план без утверждения | webhook | да | обещан | ? |
| Warp | фильтры, JQL | ticket | PR | — | — | события | да | — | ? |
| Bito | создание, @, label | + вложения, связи, Confluence | план и оценка | да | план, утверждения нет | события | да | да | $12 / $20 |
| CodeRabbit | @, правило | ticket | план в web, prompt | ? | план, человек копирует | события | да | да | $60 для планов |
| Baz | PR | acceptance criteria | вердикт в PR | — | — | чтение | один сайт на организацию | ? | ? |
| Zenflow | импорт | контекст ticket-а | статус, ветка, PR | — | ? | импорт + статус | вход OAuth | ? | ? |
| Air | webhook | событие | PR | — | — | события | да | ? | ? |
| Orca | список, URL | описание, комментарии, поля | правки человека | дети видны не всегда | — | по запросу | token | да | ? |
| Emdash | поиск | 8 полей | — | — | — | разовый импорт | token | ? | open source |
| Linear | настройка пары | 8 полей | те же поля | epic → project | — | двусторонняя | глобальный админ | да | от $10 |
| Мосты spec-kit | команда | настройки проекта | Epic, Story, Task | создают | предпросмотр у части | файлы → Jira | token | у [52] нет, у других ? | open source |

## 11. Чего никто не делает хорошо

Как проверял: прочитал страницы Jira каждого продукта из таблицы, искал в них слова epic, parent, plan, estimate, approve.
Отдельно искал открытые просьбы на GitHub. «Не нашёл» не доказывает, что функции нет в закрытой версии.

1. **Начать работу с существующего epic-а, у которого уже есть дети.** Factory только читает детей. Bito даёт план. Jira
   Planner создаёт новые ticket-ы. Augment не описывает импорт. Открытая просьба: fullsend #10571 [67].
2. **Сравнить оценку с фактом.** Bito даёт две оценки [44], EstimAI сравнивает story points с оценкой команды [47]. Связки
   «оценка до работы → фактические часы, токены, PR» для работы агента не нашёл. У worfy данные о факте есть локально.
3. **Показать, что структура агента не равна структуре Jira.** Мосты создают свои Epic и Story. Они не раскладывают свою
   работу по чужим готовым ticket-ам.
4. **Сказать, что требования изменились после старта.** Прочитанные страницы описывают снимок на момент старта или новый
   комментарий. Сравнения «было — стало» с влиянием на план не нашёл. Отдельный поиск тоже ничего не дал.
5. **Показать запись до отправки.** Есть у одного маленького моста [52]. Большие продукты пишут сразу или пишут мало.
6. **Подписать работу под контролем человека именем человека.** Atlassian идёт в обратную сторону [11][12].
7. **Один канал вопросов.** Вопросы агента лежат в Jira, панели сессии, PR или web-приложении поставщика.
8. **Работать без Rovo, администратора и облака.** Это умеют только локальные клиенты по token-у. Там, где tokens
   запрещены, не работают и они (Orca 19601).

## 12. Идеи для worfy

Каждая идея: откуда взята и что сделать иначе.

**1. Кнопка «Research» на Jira epic-е.** Источник: Bito [44], Jira Planner [4]. Worfy показывает epic и детей. Кнопка
создаёт локальное исследование: выполнимость, части кода, риски, вопросы, оценка. *Иначе:* результат остаётся файлом в
worfy, в Jira ничего не уходит. Дети epic-а — вход, а не готовая нарезка на Tickets.

**2. Две оценки и факт.** Источник: Bito [44]. Показать срок для команды людей и для worfy: Waves, доля Limits, внимание
человека. *Иначе:* диапазон вместо одного числа. После завершения показать факт рядом. Без истории писать «нет данных».

**3. Отсев мелочи до исследования.** Источник: порог сложности Bito [44]. Маленький ticket сразу становится одним Ticket-ом.
*Иначе:* показать причину решения и кнопку «Research anyway».

**4. Проверка готовности списком.** Источник: Jira Planner [4], "Spec needed" у Augment [30]. По каждому ticket-у: готов
или чего не хватает. *Иначе:* для пачки ticket-ов сразу, без запуска исполнителей. Цвет как у Devin [25б], но всегда с
причиной, потому что точность цвета никто независимо не проверил.

**5. Три отдельных согласования.** Источник: Augment [32]. Человек утверждает исследование, затем spec и Tickets, затем
запуск Waves. *Иначе:* четвёртое согласование — отдельное право писать в Jira. Autopilot его не получает по умолчанию.

**6. Связь «многие ко многим» с указанием роли.** Источник: "Direct target" и "background context" у CodeRabbit [43а].
Ticket worfy хранит список ключей Jira: «закрывает», «часть», «фон». *Иначе:* ticket Jira считается готовым, когда
закрыты все его части. Tickets без пары в Jira — норма, они видны как «only in worfy».

**7. Список изменений, а не живое зеркало.** Источник: "Sync now" у Multica [58], предупреждение моста [51]. Worfy сам
проверяет Jira и показывает «3 changes since research». Для каждого: было, стало, какие Tickets затронуты. *Иначе:* человек
выбирает «принять», «создать Ticket», «игнорировать». Идущая Wave не останавливается.

**8. Предпросмотр каждой записи.** Источник: spec-kit-jira [52]. Список: ticket, поле, было, станет. Перед записью worfy
читает ticket ещё раз. Если он изменился, запись не идёт. *Иначе:* человек может превратить действие в правило, например
«после merge добавлять ссылку на PR».

**9. Настройки из самого проекта.** Источник: spec-kit-jira-mirror [50], `discover-fields` [53]. Worfy читает типы, поля,
статусы и переходы, предлагает сопоставление. Неясное превращает в вопрос. *Иначе:* искать требования не только в
`description`, но и в полях из списка Code Reviewer [9]. Общие настройки хранить отдельно от личных.

**10. Осторожная смена статуса.** Источник: mirror [50], ID переходов у sync [51]. Менять статус, только если подходящий
переход один и не требует полей. *Иначе:* по умолчанию выключено. Не двигать ticket назад. Если человек сам сменил статус,
его решение главнее.

**11. Один собственный комментарий.** Источник: Factory [27]. Worfy обновляет один комментарий с итогом. *Иначе:* в Silent
mode комментария нет вообще, пока человек не отправит текст сам. Обновлять комментарий, а не описание: так не теряется ADF.

**12. Выбор repository с причиной.** Источник: Cursor [19], CodeRabbit [43]. Порядок: явный ключ проекта в настройках,
component или label, прошлые ticket-ы, вопрос. *Иначе:* Project в worfy уже привязан к repository. Нужно лишь отметить
части epic-а, которые относятся к другим repositories, и не планировать их молча.

**13. Видимый контекст перед стартом.** Источник: Emdash [38], жалоба Orca 76794. Экран «What the agent will get»: поля,
комментарии, картинки, страницы, что пропущено и почему. *Иначе:* текст Jira помечен как данные, а не инструкции.
Предупреждать, если repository публичный, как Copilot [23].

**14. Граница по ключам.** Источник: decocms/studio, запуск только для выбранных issues [72]. Агенту разрешены только ключи
этого Epic-а. *Иначе:* проверку делает worfy, а не prompt. Это важно, потому что MCP нельзя ограничить проектом [16].

**15. Вставка URL и обратная ссылка.** Источник: Orca [37], «Open in coding tool» [5]. Вставленный URL Jira открывает
связанный Epic или предлагает создать. *Иначе:* в Jira ссылаться на PR, а не на worfy: у коллег worfy может не быть.

**Порядок (вывод).** Первый шаг: 13, 9, 1, 2, 4, 6 — всё только читает Jira. Второй: 7, 12, 14. Третий, с записью: 8, 11,
10. Так польза появляется до споров о правах и подписи.

**Транспорт (вывод).** Для мониторинга лучше REST с JQL: нет платы за поиск MCP и потери ADF. Это спорит с ADR-0114, где
владелец отклонил свой HTTP-клиент Jira (`06-что-уже-есть-в-worfy.md`, «Коротко», пункт 6). Решение нужно от владельца.

## Чего не нашёл или не проверил

- **Devin.** Работает ли оценка уверенности для Jira сейчас. Последнее подтверждение — запись 2025 года.
- **Codex.** Вышло ли назначение в Jira после июля 2026.
- **Jira Planner.** Есть ли оценка, цена, дата выхода. Независимых отзывов не нашёл.
- **Точность оценок.** Ни одной независимой проверки Bito, EstimAI или Devin не нашёл.
- **Подпись в Jira.** Страница Atlassian [11] описывает Confluence. Для Jira есть только bug report [12]. Запись через REST
  без подписи не проверял.
- **Zenflow.** Страница отвечает 403. Текст взят из файла `llms-full.txt` того же сайта. Дата неизвестна.
- **Цены.** Не проверил Cursor Teams, Air, Orca, OpenHands, Warp и Baz.
- **Reddit** не читал: доступ закрыт.
- **Junie, Conductor, Traycer, Taskmaster.** «Не нашёл» относится к прочитанным страницам, не ко всему продукту.
- **AWS #580.** Состояние связанных незаконченных issues не проверял.
- Ни один продукт я не запускал. Всё взято из документации, кода и сообщений пользователей.

## Источники

Все прочитаны 2026-12-23. В скобках дата, которую показывает страница, если она есть.

**Atlassian**

- [1] https://support.atlassian.com/jira-software-cloud/docs/collaborate-on-work-items-with-ai-agents/
- [2] https://support.atlassian.com/jira-software-cloud/docs/generate-code-from-a-work-item-in-jira/
- [3] https://support.atlassian.com/jira-software-cloud/docs/configure-a-jira-coding-agent-session/
- [4] https://www.atlassian.com/blog/jira/introducing-jira-planner (19 августа 2026)
- [5] https://support.atlassian.com/jira-software-cloud/docs/open-a-jira-work-item-in-an-ai-coding-tool/
- [6] https://developer.atlassian.com/platform/forge/remote-agents-in-jira/
- [7] https://www.atlassian.com/blog/development/deeplink-to-your-ai-coding-tool-from-jira (16 июня 2026)
- [8] https://community.atlassian.com/forums/discussion/3194583/introducing-agents-in-jira (форум)
- [8а] https://www.atlassian.com/blog/company-news/ai-sdlc (15 июля 2026)
- [8б] https://www.atlassian.com/partnerships/openai/guide
- [9] https://support.atlassian.com/rovo/docs/check-acceptance-criteria-in-a-code-review/
- [10] https://support.atlassian.com/rovo/docs/rovo-usage-limits/
- [11] https://support.atlassian.com/confluence-cloud/docs/agentic-attribution-in-confluence/
- [12] https://github.com/atlassian/atlassian-mcp-server/issues/327 (открыт, 2 декабря 2026)
- [13] https://github.com/atlassian/atlassian-mcp-server/issues/17 (закрыт)
- [14] https://github.com/atlassian/atlassian-mcp-server/issues/60 (закрыт)
- [15] https://github.com/atlassian/atlassian-mcp-server/issues/189 (открыт, 26 июня 2026)
- [16] https://github.com/atlassian/atlassian-mcp-server/issues/79 (открыт)
- [17] https://github.com/atlassian/atlassian-mcp-server/issues/16 (открыт)

**Облачные агенты**

- [18] https://marketplace.atlassian.com/apps/1582455624/github-copilot-for-jira?tab=reviews (отзывы)
- [19] https://cursor.com/docs/integrations/jira → https://docs.grok.com/build/agents-window/integrations/jira (11 декабря 2026)
- [20] https://support.atlassian.com/jira-software-cloud/docs/set-up-claude-agent-for-jira/
- [21] https://www.atlassian.com/blog/company-news/claude-agent-for-jira (18 июня 2026)
- [22] https://code.claude.com/docs/llms-full.txt
- [23] https://docs.github.com/en/copilot/how-tos/copilot-integrations/integrate-cloud-agent-with-jira
- [24] https://github.blog/changelog/ — записи о Copilot for Jira от 5 и 25 марта, 23 апреля, 25 июня 2026
- [25] https://docs.devin.ai/integrations/jira
- [25а] https://docs.devin.ai/release-notes/2026 (около 25 ноября 2026)
- [25б] https://cognition.com/blog/devin-2-1 (15 мая 2025)
- [26] https://raw.githubusercontent.com/openai/symphony/main/elixir/lib/symphony_elixir/jira/client.ex
- [26а] https://developers.openai.com/cookbook/examples/codex/jira-github (в архиве)
- [27] https://docs.factory.com/delegations/jira.md (ноябрь 2026)
- [28] https://factory.com/pricing
- [29] https://docs.humanlayer.com/release-notes (22 ноября 2026)
- [30] https://docs.augmentcode.com/cosmos/experts-ticket-manager.md
- [31] https://docs.augmentcode.com/cosmos/experts-project-builder.md
- [32] https://docs.augmentcode.com/cosmos/software-factory/requirements-to-ticket.md
- [33] https://docs.augmentcode.com/cosmos/connectors/jira-cloud.md
- [34] https://docs.augmentcode.com/cosmos/experts-ticket-dispatcher.md
- [40] https://docs.openhands.dev/openhands/usage/cloud/project-management/jira-integration
- [41] https://docs.openhands.dev/openhands/usage/cloud/project-management/jira-dc-integration
- [42] https://docs.warp.dev/factories/guides/jira-to-pull-request/ и https://docs.warp.dev/factories/integrations/jira/

**Linear, локальные приложения**

- [35] https://linear.app/docs/jira
- [36] https://linear.app/switch/jira-guide
- [36а] https://linear.app/docs/agents-in-linear
- [37] https://orca.dev/docs/review/jira
- [38] https://emdash.com/docs/issues
- [39] https://github.com/generalaction/emdash/issues/1930 (открыт)
- [48] https://docs.zencoder.ai/zenflow/integrations/jira (текст из `llms-full.txt`)
- [49] https://www.jetbrains.com/help/air/connect-jira.html (15 декабря 2026)
- [55] https://kiro.dev/docs/specs/best-practices/
- [56] https://docs.traycer.ai/extension/tasks/epic
- [57] https://github.com/sweepai/sweep
- [58] https://github.com/multica-ai/multica/issues/1634 и PR https://github.com/multica-ai/multica/pull/11866 (открыты)
- [59] https://www.notion.com/help/common-jira-sync-issues

**Планы, оценка, проверка PR**

- [43] https://docs.coderabbit.ai/issues/planner/jira.md
- [43а] https://docs.coderabbit.ai/issues/pr-validation.md
- [43б] https://docs.coderabbit.ai/connections/jira.md
- [44] https://docs.bito.ai/ai-architect/integrating-ai-architect-with-your-tools/integrating-with-jira.md и вложенное руководство по Jira
- [45] https://bito.ai/pricing/
- [46] https://www.coderabbit.ai/pricing
- [47] https://marketplace.atlassian.com/apps/2215915680/estimai-ai-story-point-estimator
- [60] https://baz.ai/docs/integrations/ticketing/jira
- [61] https://baz.ai/docs/agents/deploy/verification-agent

**Open source**

- [50] https://github.com/Fyloss/spec-kit-jira-mirror
- [51] https://github.com/ashbrener/spec-kit-jira-sync
- [52] https://github.com/praveenlavu/spec-kit-jira
- [53] https://speckit-community.github.io/extensions/jira
- [54] https://skills.sh/anton-abyzov/specweave/jira-sync
- [62] https://github.com/bmad-code-org/BMAD-METHOD/issues/666 (закрыт)
- [67] https://github.com/fullsend-ai/fullsend/issues/10571 (открыт, 16 декабря 2026)
- [68] https://github.com/aws-samples/sample-autonomous-cloud-coding-agents/issues/580
- [72] https://github.com/decocms/studio/pull/7371 (merged 18 сентября 2026)

**Форумы**

- [63] https://community.atlassian.com/forums/Rovo-questions/Is-my-Rovo-Agent-failing-to-create-work-items-due-to-new-Custom/qaq-p/3168396
- [64] https://community.atlassian.com/forums/Jira-questions/Error-when-using-Rovo-Agents-to-Create-Epic/qaq-p/3116451
- [65] https://github.com/atlassian/atlassian-mcp-server/issues/281
- [66] https://community.atlassian.com/forums/Rovo-questions/Rovo-Dev-usage-limits/qaa-p/3127235
- [69] https://news.ycombinator.com/item?id=50740595 (3 декабря 2026)
- [70] https://news.ycombinator.com/item?id=50759341 (4 декабря 2026)
- [71] https://news.ycombinator.com/item?id=50888282 (14 декабря 2026)
