# 01. Модель Jira и правила организации: что можно прочитать через API

Дата: 2026-12-23. Вопрос: как клиент читает через Jira Cloud REST API v3 и Agile API всё, что организация настроила под себя, чтобы sync подстраивался без имён, зашитых в код.

Обозначения. `[1]` — номер источника в конце файла. «вывод» — моё заключение, не факт из источника. «не нашёл» — в источниках ответа нет. «Обычный пользователь» — человек с правом *Browse projects* (и, где сказано, *Create issues* или *Transition issues*), но без *Administer Jira* и *Administer projects*. ADF — Atlassian Document Format, JSON-формат текста в Jira. JQL — язык поиска Jira.

Главный источник — официальный файл OpenAPI Jira Cloud platform [1] и Jira Software Cloud [2], скачанные 2026-12-23. Реальный сайт Jira не вызывался, поэтому поведение проверено только по документации.

## Коротко

1. **Почти всё нужное для sync читает обычный пользователь** с classic scope `read:jira-work`: типы и уровни, статусы по типам, доступные переходы, поля создания и правки, link types, history, комментарии. Устройство настроек (schemes, contexts, screens) читает только администратор.
2. **Имя нельзя считать ключом.** Тип, статус, поле, link type и приоритет надо хранить по `id`, а смысл брать из `hierarchyLevel`, `statusCategory`, `schema.custom` или `schema.system`. Имя — только для показа.
3. **«Epic» — это уровень 1, а не имя.** Epic могут переименовать, а на Premium и Enterprise на уровне 1 может быть несколько типов. Связь с родителем в Cloud одна: поле `parent`.
4. **Workflow company-managed проекта обычный пользователь прочитать не может.** Право *View (read-only) workflow* открывает через API только project-scoped workflows, а это team-managed проекты.
5. **До попытки видны не все причины отказа перехода.** `GET transitions` показывает переходы, прошедшие conditions, и поля экрана. Validators в ответе не описаны. Отказ надо разбирать из ошибки `400` и запоминать.
6. **Есть новый endpoint для обязательных полей без прав администратора:** `GET /rest/api/3/projects/fields` отдаёт `isRequired` по проекту и типу. Он помечен experimental.
7. **Старые endpoints снимаются прямо сейчас.** `GET/POST /rest/api/3/search` удаляется. `/rest/agile/1.0/.../issue` перестаёт работать 30 января 2027. Начинать надо с `/search/jql` и `/rest/software/1.0/...`.
8. **С 11 января 2027 JQL по истории (`WAS`, `CHANGED`) видит по умолчанию один год.** Для анализа привычек команды надёжнее `POST /changelog/bulkfetch`.
9. **Оценка — это поле, которое называет доска**, а не «Story Points». В company-managed и team-managed проектах это разные поля. Тип поля Story Points меняется с `float` на `storypoint`.
10. **Правила Automation читаются только с API token**: «Forge and OAuth2 apps cannot access this REST resource».
11. **ADF нельзя без потерь превратить в обычный Markdown.** Безопасная схема: хранить исходный ADF, показывать Markdown, а при записи менять только свои узлы или свой раздел.
12. **Data Center — отдельный адаптер**: API v2, wiki markup вместо ADF, Epic Link вместо `parent`, нет `hierarchyLevel`. Поддержка Data Center кончается 28 марта 2029 [46].

## 0. Общие правила чтения

### 0.1. Scope и право — два разных условия

- «Jira permissions also control access to data and aren't overridden by scopes» [3]. Scope разрешает приложению вызов, а данные ограничивает право пользователя.
- Для платформы Atlassian советует classic scopes: «the recommendation is to use classic scopes» [3]. У Jira Software наоборот: «Jira Software doesn't support classic scopes. Use granular scopes instead» [4].
- Для sync это значит смешанный набор (вывод): `read:jira-work`, `read:jira-user`, позже `write:jira-work`, плюс granular `read:board-scope:jira-software`, `read:board-scope.admin:jira-software`, `read:sprint:jira-software`, `read:epic:jira-software`, `read:issue-details:jira`, `read:project:jira`, `read:jql:jira`.
- `manage:jira-configuration` запрашивать не стоит без нужды. Описание на экране согласия: «Configure Jira settings that require the Jira administrators permission» [2]. Обычному пользователю он почти ничего не даёт (вывод).
- С API token (Basic auth) scopes OAuth не действуют, остаются только права пользователя. У токенов со scopes свои ограничения, здесь они не разобраны.

### 0.2. Что проверить первым

| Что узнать | Endpoint | Scope | Право | Что в ответе |
|---|---|---|---|---|
| Что мне можно | `GET /rest/api/3/mypermissions?permissions=…&projectKey=…` | `read:jira-work` | None | Права в общем контексте, проекте или issue |
| Что включено на сайте | `GET /rest/api/3/configuration` | `read:jira-user` | доступ к Jira | `issueLinkingEnabled`, `subTasksEnabled`, `timeTrackingConfiguration`, `attachmentsEnabled`, `unassignedIssuesAllowed` |
| Какие проекты вижу | `GET /rest/api/3/project/search?action=create` | `read:jira-work` | *Browse projects* | Проекты; `action` принимает `view`, `browse`, `edit`, `create` |

Ограничение `mypermissions`: право, показанное для проекта, может не действовать на конкретной issue. Пример из документации — EDIT_ISSUES для Reporters: «any user can be a reporter. However, if they are not the user who reported the issue queried they would not have EDIT_ISSUES permission for that issue» [1]. Перед записью право проверяют с `issueKey` (вывод).

### 0.3. Язык имён

«By default Accept-Language is ignored and the response is in the language configured in the user's profile» [5]. Два человека одной команды могут получить разные имена одного статуса. Чтобы закрепить язык, шлют `X-Force-Accept-Language: true` вместе с `Accept-Language` [5]. Это ещё одна причина хранить `id` (вывод).

### 0.4. Переименования issue → work item, project → space

- Интерфейс: «moving from "issue" to "work item", and "project" to "space"» [6].
- API: «There are no changes to existing APIs; they will continue to function as usual with the term "issue."»; «Any new APIs introduced will begin using the terms "work" or "work item"» [7] (пост от 2025-02-06).
- JQL: «some JQL entries using the new terms may not work yet. If you come across this, try using the old term instead. There are no changes to existing JQL queries» [6].
- Новые endpoints уже смешивают слова: `GET /projects/fields` принимает `projectId` и `workTypeId` [1].
- Правило для sync (вывод): в коде и JQL — старые слова, в интерфейсе для Cloud — новые. В Data Center остаются старые: «there are no concrete plans to bring this change to Jira DC anytime soon» [7].

### 0.5. Лимиты

- Points-based quota действует на Forge, Connect и OAuth 2.0 (3LO) с 2 марта 2026. По умолчанию приложение делит «a single 65,000 point hourly quota across all tenants» [8].
- «API token-based traffic is not affected by this change, and will continue to be governed by existing burst rate limits» [8].
- Для desktop app с одним OAuth client все установки делят одну квоту (вывод). Поэтому профиль организации надо кешировать и обновлять по расписанию, а не перед каждым действием.

## 1. Иерархия

### 1.1. Как прочитать

| Что | Endpoint | Право | Что в ответе |
|---|---|---|---|
| Все типы, видимые мне | `GET /rest/api/3/issuetype` | *Browse projects* хотя бы в одном | `id`, `name`, `hierarchyLevel`, `subtask`, `scope` (для team-managed) |
| Типы проекта | `GET /rest/api/3/issuetype/project?projectId=&level=` | *Browse projects* | То же; `level`: `-1` Subtask, `0` Base, `1` Epic |
| Уровни проекта с именами | `GET /rest/api/3/project/{key}?expand=issueTypeHierarchy` | *Browse projects* | `levels[]`: `level`, `name`, `issueTypeIds` |
| Иерархия team-managed проекта | `GET /rest/api/3/project/{projectId}/hierarchy` | *Browse projects* | `hierarchy[]`: `level`, `name`, `issueTypes[]` |
| Типы, которые я могу создать | `GET /rest/api/3/issue/createmeta/{project}/issuetypes` | *Create issues* | Типы с `hierarchyLevel` |
| Вид проекта | `GET /rest/api/3/project/{key}` | *Browse projects* | `style`: `classic` (company-managed) или `next-gen` (team-managed); `simplified`; `projectTypeKey` |
| Планы | `GET /rest/api/3/plans/plan` | **Administer Jira** | Plans. Experimental |
| Issue type schemes | `GET /rest/api/3/issuetypescheme` | **Administer Jira** | Только classic-проекты |

Scope у всех строк — `read:jira-work`, кроме `issuetypescheme` (`manage:jira-configuration`). Источник таблицы — [1].

### 1.2. Уровни выше Epic и переименование

- По умолчанию три уровня: «level 1, by default called Epic», «level 0, called Story», «level -1, called Subtask» [9].
- Имя уровня меняет администратор [9]. Имя уровня и имя типа — разные вещи: на уровне «Epic» может стоять тип «Feature» (вывод).
- Добавить другие типы на уровень 1 и создать уровни выше можно только на Premium и Enterprise: «This is only available as part of Jira Cloud Premium and Enterprise» [9].
- Настройка общая: «Changes to your work type hierarchy will apply to all company-managed spaces in your site» [9].
- Смена иерархии рвёт связи: «Changing your work type hierarchy will break existing parent and child relationships» [9]. Sync должен замечать смену уровней и останавливать запись до подтверждения (вывод).
- У Plans своя структура, «which correlates to, but is independent from, the order of Jira work types» [10]. Обычный пользователь Plans через API не читает, и для sync они не нужны (вывод).
- JQL-поле `hierarchyLevel` работает с 1, 0 и -1, но «Currently, this field doesn't support custom hierarchy levels made in plans» [6].

**Правило выбора «epic» (вывод):** кандидаты — issue с типом, у которого `hierarchyLevel == 1`. Запрос: `project = X AND hierarchyLevel = 1 AND statusCategory != Done`. Если пользователь выбрал issue уровня 2 и выше, показать её детей и попросить выбрать среди них. Если у проекта нет уровня 1 (в team-managed Epic необязателен: «*Epic* at level 1 (optional)» [1]), разрешить выбор issue уровня 0 с subtasks.

### 1.3. `parent`, Epic Link, Parent Link, Epic Name

- Cloud: «For issues in company-managed projects, consume the parent field»; при записи — «For issues in both company-managed and team-managed projects, provide the parent field» [11].
- Старые поля формально объявлены уходящими с 2021 года: «The deadline is 30 November 2022. At any point after it, the old behavior may be switched off» [11]. Выключено ли это на всех сайтах, не нашёл.
- `GET /field` продолжает возвращать эти поля [11]. Их присутствие в списке не повод ими пользоваться (вывод).
- JQL: «As of February 2024, Epic link function has been retired in favor of Parent. Existing filters that use the Epic link function still function» [6].
- `Epic Name`: официальной страницы Atlassian о снятии не нашёл. На форуме (жалоба, не источник истины) пишут, что доски показывают Summary вместо Epic Name [12]. Для sync имя epic — `summary`. Если `createmeta` требует Epic Name, заполнить его тем же текстом (вывод).
- Снять родителя: `update.parent.set.none = true`, для «standard issue types» [1].
- В history смена родителя приходит как `IssueParentAssociation`, а не `Epic Link` [13].

### 1.4. Дети epic: какой запрос верный

`GET /rest/agile/1.0/epic/{id}` «does not work for epics in next-gen projects» [2]. Замена `/rest/software/1.0/epic/{id}/issue` тоже не для team-managed: «do not use this operation. Instead, search … using the `parent` clause» [2].

Единый путь для обоих видов проектов (вывод): `POST /rest/api/3/search/jql` с `parent = KEY ORDER BY Rank`. Subtasks берутся вторым запросом `parent in (…)`. Функция `portfolioChildIssuesOf()` для потомков любой глубины начнёт видеть team-managed проекты только с 1 февраля 2027 [14].

### 1.5. Чего обычный пользователь не прочитает

Issue type schemes, список Plans, общесайтовую страницу иерархии. Для sync это не потеря: `issueTypeHierarchy` проекта даёт нужное (вывод).

## 2. Workflow

### 2.1. Статусы и категории

| Что | Endpoint | Scope | Право |
|---|---|---|---|
| Статусы проекта **по типам** | `GET /rest/api/3/project/{key}/statuses` | `read:jira-work` | *Browse projects* |
| Все статусы активных workflow | `GET /rest/api/3/status` | `read:jira-work` | *Browse projects* |
| Категории | `GET /rest/api/3/statuscategory` | `read:jira-work` | доступ к Jira |
| Поиск статусов с областью | `GET /rest/api/3/statuses/search` | `manage:jira-configuration` | **Administer projects** или **Administer Jira** |

- У статуса есть `statusCategory` с `id`, `key`, `name`. Новые endpoints используют enum `TODO`, `IN_PROGRESS`, `DONE` [1].
- Значения `key` в примерах OpenAPI (`in-flight`, `completed`) похожи на учебные. Реальные значения надо снять с живого сайта, не из примера (вывод).
- Имена статусов у организации любые. Sync должен строить соответствие «статус → фаза worfy» от категории, а внутри `In Progress` уточнять по колонкам доски и порядку в history (вывод).

**Доска как второй источник смысла.** `GET /rest/agile/1.0/board/{id}/configuration` отдаёт колонки по порядку и статусы в них. «the last column with statuses mapped to it is treated as the "Done" column» [2]. Нужны granular scopes `read:board-scope.admin:jira-software` и `read:project:jira`. Право пользователя в описании не названо. Доски команды: `GET /rest/agile/1.0/board?projectKeyOrId=`.

### 2.2. Переходы

`GET /rest/api/3/issue/{key}/transitions?expand=transitions.fields&includeUnavailableTransitions=true`, scope `read:jira-work` [1].

| Поле | Значение по документации |
|---|---|
| `id`, `name`, `to` | Переход и целевой статус с категорией |
| `hasScreen` | «Whether there is a screen associated with the issue transition» |
| `fields` | Поля экрана: `required`, `schema`, `allowedValues`, `hasDefaultValue`, `operations`. Только с `expand` |
| `isAvailable` | «Whether the transition is available to be performed» |
| `isConditional` | «Whether the issue has to meet criteria before the issue transition is applied» |
| `isGlobal`, `isInitial`, `looped` | Вид перехода |

- `includeUnavailableTransitions`: «Whether details of transitions that fail a condition are included» [1]. Так видно, что переход существует, но закрыт. Причина не называется.
- Пустой список бывает из-за права: «if the user does not have the *Transition issues* project permission the response will not list any transitions» [1].
- Переход ищут по `to.id` или `to.statusCategory`, а не по имени: имя перехода и имя статуса могут не совпадать (вывод).
- `id` перехода относится к workflow. У двух типов одного проекта workflow могут быть разными, поэтому кешировать `id` без типа нельзя (вывод).

### 2.3. Описание workflow целиком

`POST /rest/api/3/workflows` принимает имена, id или пары «проект + тип». `GET /rest/api/3/workflows/search?expand=values.transitions` отдаёт список. В ответе у перехода есть `conditions`, `validators`, `actions` (post functions), `triggers`, `transitionScreen`, `properties` [1].

Доступ: «*Administer Jira* global permission to access all, including project-scoped, workflows»; «At least one of the *Administer projects* and *View (read-only) workflow* project permissions to access project-scoped workflows» [1]. Scope объекта: «`GLOBAL` for company-managed projects and `PROJECT` for team-managed projects» [1].

| Проект | Обычный пользователь | С *View (read-only) workflow* | Администратор Jira |
|---|---|---|---|
| team-managed | нет | да | да |
| company-managed | нет | **нет** (вывод из двух цитат выше) | да |

Scope endpoint — `manage:jira-configuration` или granular `read:workflow:jira` [1]. Второй уже и лучше подходит для необязательного чтения правил (вывод). `GET /rest/api/3/workflow/search` помечен к удалению: «This will be removed on June 1, 2026» [1].

В Rovo MCP есть tool `getJiraWorkflows`: «every status, every transition, and the rules that gate each one». Он входит в набор `manage_jira`, который «is disabled by default. An admin must enable it» [15].

### 2.4. Встроенные правила

Список из `GET /workflows/capabilities` [1]:

| Вид | Что проверяет | Примеры `ruleKey` |
|---|---|---|
| Conditions: кто и когда видит переход | Пользователь, роль, группа, право; значение поля; прошлый статус; статус subtasks; разделение обязанностей; approvals JSM | `system:restrict-issue-transition`, `system:check-field-value`, `system:parent-or-child-blocking-condition`, `system:separation-of-duties` |
| Validators: проверка в момент перехода | Право; обязательное поле; изменённое поле; regexp; даты; статус родителя; прошлый статус; приложенная форма | `system:validate-field-value` с `ruleType: fieldRequired`, `system:proforma-forms-attached`, `system:proforma-forms-submitted` |
| Post functions: действие после | Назначить, скопировать поле, обновить поле, webhook, запуск агента | `system:change-assignee`, `system:update-field`, `system:trigger-webhook`, `system:trigger-agent` |
| Screen | Экран или напоминание | `system:transition-screen`, `system:remind-people-to-update-fields` |
| Приложения | Правила Connect и Forge | `connect:expression-validator`, `forge:expression-validator` |

Важно для автоматики: condition `system:restrict-from-all-users` принимает `restrictMode` `"users"` или `"usersAndAPI"` [1]. Организация может закрыть переход и для API. Обходить такой запрет нельзя, это решение организации (вывод).

`system:trigger-agent` и webhook означают, что переход, сделанный sync, может запустить чужой процесс. Массовый перенос статусов поэтому опасен (вывод).

### 2.5. Что известно до попытки и что только после

| Причина отказа | Видно заранее? | Как |
|---|---|---|
| Нет права *Transition issues* | да | `mypermissions?issueKey=`, пустой список переходов |
| Не прошла condition | да, без причины | `isAvailable: false` при `includeUnavailableTransitions=true` |
| Переход ведёт не из текущего статуса | да | Перехода нет в списке |
| Обязательное поле на экране | да | `fields.*.required` |
| Validator «Field required», поле не отмечено обязательным | **нет** | Только ошибка |
| Regexp, даты, прошлый статус, статус родителя, формы | **нет** | Только ошибка или чтение workflow администратором |
| Validator приложения (Connect, Forge) | **нет** | Только ошибка |
| Status property запрещает правку | частично | Поля нет в `editmeta`: проверка учитывает `jira.issue.editable` и `jira.permission.*` [1] |
| Issue изменили параллельно | нет | `409` «conflicting update» [1] |

Строки про validators — вывод из двух фактов. Схема ответа `GET transitions` не содержит поля про validators [1]. Atlassian пишет о validator на создании: «There is no red asterisk next to the Parent field, because it is required by a workflow validator (rather than being made required in a Field Configuration)» [16]. На живом сайте не проверено.

Коды `POST transitions`: `204` успех; `400` нет перехода, нет права, поле не с экрана перехода и другие причины; `404` нет issue или права её видеть; `409` конфликт; `413` превышен лимит issue; `422` «configuration problem» [1]. Параметр `preferFieldAssociatedErrors` (experimental) просит вернуть «errors that relate to a field» в `errors`, а не в `errorMessages`; в ответе могут быть оба вида [1]. Текст ошибки validator задаёт администратор (`errorMessage`) [1], поэтому его показывают человеку целиком, но не разбирают как код (вывод).

**Приём (вывод):** перед записью взять свежие `transitions`, выполнить один переход, при `400` сохранить тройку «тип, переход, текст ошибки» в профиль как узнанное правило. Не повторять попытку вслепую. Dry run для перехода в API не нашёл.

### 2.6. Массовые переходы

- `GET /rest/api/3/bulk/issues/transition` отдаёт переходы, сгруппированные по workflow: «Only the transitions that are common among the issues within that workflow and do not involve any additional field updates will be included» [1].
- `POST /rest/api/3/bulk/issues/transition` — до 1 000 issues, ход задачи по `GET /rest/api/3/bulk/queue/{taskId}` [1].
- Нужно «Global bulk change permission» [1], его может не быть.
- Для sync это запасной путь. Порциями по несколько issues проще вести одиночные вызовы с понятной ошибкой по каждой (вывод).

## 3. Поля

### 3.1. Как прочитать

| Что | Endpoint | Право | Что в ответе и ограничения |
|---|---|---|---|
| Каталог полей | `GET /rest/api/3/field` | None; только поля видимых проектов | `id`, `name`, `custom`, `clauseNames`, `schema`, `scope` |
| Поиск полей | `GET /rest/api/3/field/search?projectIds=&expand=lastUsed,…` | доступ к Jira | «fields for Classic Jira projects»; `lastUsed`, `screensCount`, `isLocked` |
| **Поля проекта и типа** | `GET /rest/api/3/projects/fields?projectId=&workTypeId=` | доступ к Jira | `fieldId`, `isRequired`, `description`, `projectId`, `workTypeId`. **Experimental** |
| Поля для создания | `GET /rest/api/3/issue/createmeta/{project}/issuetypes/{typeId}` | *Create issues* | `fieldId`, `required`, `allowedValues`, `defaultValue`, `operations`, `schema` |
| Поля для правки | `GET /rest/api/3/issue/{key}/editmeta` | *Browse projects*; для правки *Edit issues* | То же для одной issue |
| Contexts | `GET /rest/api/3/field/{id}/context` | **Administer Jira** или *Edit Workflow* | Где действует поле |
| Варианты по context | `GET /rest/api/3/field/{id}/context/{ctx}/option` | **Administer Jira** или *Edit Workflow* | Обычному пользователю варианты даёт `allowedValues` |
| Field configurations | `GET /rest/api/3/fieldconfiguration…` | **Administer Jira** | **Deprecated**, замена — field schemes |
| Field schemes | `GET /rest/api/3/config/fieldschemes…` | **Administer Jira** | Experimental |
| Screens | `GET /rest/api/3/screens…` | **Administer Jira** | Экраны и вкладки |

Источник — [1].

### 3.2. Что изменилось в 2025–2026

- **`createmeta` одним запросом** (`GET /rest/api/3/issue/createmeta`) помечен deprecated в декабре 2023 [17]. В OpenAPI на 2026-12-23 он ещё есть с пометкой deprecated [1]. Использовать надо два постраничных endpoint из таблицы.
- **Экран больше не ограничивает создание и правку через API.** «Issue create and issue edit APIs no longer require fields to be on screen to be set. From October 2025»; «the fields do still need to be associated with the requested project + issue type» [18]. `overrideScreenSecurity` не действует «From January 2026» [18]. Описание `editmeta` всё ещё перечисляет проверку экрана [1]. Поэтому поле может быть доступно для записи, но не попасть в `editmeta` (вывод).
- **Field configurations заменены на field schemes.** Они «Control exactly which fields are available» и «Decide if a field is mandatory or optional for a specific type of work» [19]. Дату удаления старых endpoints не нашёл.
- **Несколько contexts на один проект.** «More than one context to exist for a single project across different issue types» [20]. Сотрудник Atlassian 2026-11-12: «this feature is now rolling out to all customers over the next few weeks» [20]. Набор значений одного поля теперь зависит от пары «проект + тип». Кешировать `allowedValues` только по полю или проекту нельзя (вывод).

### 3.3. Обязательные поля: порядок проверки (вывод)

1. `createmeta` для пары «проект + тип»: `required && !hasDefaultValue`.
2. `projects/fields`: `isRequired` для полей, которых нет в `createmeta`.
3. Ошибка создания: validator на переходе Create не виден заранее (цитата [16] выше).
4. Человек: один вопрос на каждое поле, для которого нет ни значения по умолчанию, ни явного правила. Ответ сохраняется в профиль.

### 3.4. Как узнать поле без имени

| Поле | Признак | Источник |
|---|---|---|
| Системные (`summary`, `description`, `priority`, `labels`, `components`, `fixVersions`, `parent`, `timetracking`) | `schema.system` или сам `id` | [1] |
| Sprint | `schema.custom = com.pyxis.greenhopper.jira:gh-sprint` | форумы и документация сторонних приложений [21], официального списка не нашёл |
| Rank | `ranking.rankCustomFieldId` из конфигурации доски; тип `…:gh-lexo-rank` | [2]; тип — [21] |
| Epic Link (для старых данных и Data Center) | `com.pyxis.greenhopper.jira:gh-epic-link` | [21] |
| Оценка | `estimation.field.fieldId` из конфигурации доски | [2] |
| Story Points | `com.atlassian.jira.plugin.system.customfieldtypes:storypoint`, раньше `…:float` | [14] |
| Team | `com.atlassian.teams:rm-teams-custom-field-team` | [22] |

### 3.5. Оценка

- Доска Scrum называет способ: «Valid values: none, issueCount, field. If the estimation type is "field", the ID and display name of the field used for estimation is also returned» [2].
- В company-managed и team-managed проектах поля разные: «the custom field that Jira uses to store estimates in company-managed spaces (Story points) is different to the custom field used in team-managed spaces (Story point estimate)» [23].
- «Estimation isn't enabled by default in team-managed spaces»; выбор — Story points или Time [24].
- Тип Story Points: с 18 января 2027 UI modifications узнают поле как `…customfieldtypes:storypoint`; авторам приложений советуют не полагаться на `…:float`; «this change does not affect the Story Point Estimate field» [14]. Код, который ищет «числовое поле с именем Story Points», сломается (вывод).
- Чтение и запись через доску: `GET` и `PUT /rest/agile/1.0/issue/{key}/estimation?boardId=`. Запись «changes the estimation field of the issue regardless of appearance the field on the screen» [2]. Это самый независимый от имени способ (вывод).
- Время: доска может оценивать в `timeoriginalestimate`. Его пишут через `timetracking.originalEstimate` [2]. Единицы (часов в дне, дней в неделе) — `GET /rest/api/3/configuration` → `timeTrackingConfiguration` [1].
- Доска Kanban оценку не отдаёт: «`estimation` (Scrum only)» [2]. Тогда поле ищут по типу, а при двух кандидатах спрашивают человека (вывод).

### 3.6. Остальные настройки

| Настройка | Как прочитать | Право | Замечание |
|---|---|---|---|
| Sprint | `GET /rest/agile/1.0/board/{id}/sprint?state=active,future` | видеть доску | Scope `read:sprint:jira-software`. Добавить issue: `POST /sprint/{id}/issue`, до 50 за раз, «only … open or active sprints» [2] |
| Components | `GET /rest/api/3/project/{key}/components` | *Browse projects* | Проект может использовать Compass components: тогда ответ — компоненты, «linked to issues in that project» [1] |
| Versions | `GET /rest/api/3/project/{key}/versions` | *Browse projects* | `released`, `archived` учитывать при выборе `fixVersions` (вывод) |
| Labels | `GET /rest/api/3/label` | — | Список общий по сайту. Чтобы не плодить новые, брать labels из issues проекта (вывод) |
| Приоритеты проекта | `GET /rest/api/3/priority/search?projectId=` | доступ к Jira | «Only priorities that are available in these projects will be returned». Scope в OpenAPI указан `manage:jira-configuration` [1] |
| Priority schemes | `GET /rest/api/3/priorityscheme` | **Administer Jira** | Без администратора приоритеты даёт `allowedValues` в `createmeta` (вывод) |
| Resolutions | `GET /rest/api/3/resolution/search` | доступ к Jira | Experimental; старый `GET /resolution` deprecated [1] |
| Team | поле типа Team; пишется строкой Team ID | как у поля | «The Team cannot be changed in subtasks» [22] |
| Issue security levels | `GET /rest/api/3/project/{key}/securitylevel` | *Browse projects* **и** *Set Issue Security* | Без второго права уровни не вернутся [1] |
| Issue security scheme | `GET /rest/api/3/project/{key}/issuesecuritylevelscheme` | **Administer Jira** или **Administer projects** | [1] |

`GET /rest/api/3/priority` (без `/search`) deprecated, но именно ему хватает `read:jira-work` [1]. Поэтому для приоритетов с OAuth первым источником лучше брать `createmeta` (вывод).

**Security level как граница (вывод).** Если у issue заполнено поле `security`, её текст нельзя копировать в общий файл репозитория или в другую issue без решения человека. Обратное тоже верно: issue, которую пользователь не видит, для sync не существует. Число детей epic может быть занижено, и сказать об этом API не может.

### 3.7. Forms

Отдельный API: `GET /issue/{key}/form` (формы на issue), `GET /project/{key}/form` (шаблоны), `GET /issue/{key}/form/{formId}/format/answers` (ответы плоским списком). Scope `read:jira-work`, право *Browse projects* [25]. Группа Forms on Project описана как «APIs which handle forms on JSM projects» [25]. Работают ли шаблоны в software-проектах, не проверено.

Validators `system:proforma-forms-attached` и `system:proforma-forms-submitted` могут не пустить переход, пока форма не приложена или не отправлена [1].

### 3.8. Checklists

Единого API нет, у каждого приложения своё хранение:

| Приложение | Где данные | Ограничение |
|---|---|---|
| Checklists for Jira (HeroCoders) | Custom field `Checklist Text`, строки текста | «applies to Jira Company-managed (Classic) spaces only»; нужна настройка «Sync checklists to Custom Fields» [26] |
| Smart Checklist | Custom field `Checklists`, текст в своём Markdown | «In the Forge app, updating the checklist via issue properties is no longer supported» [27] |
| Встроенные action items | Узлы `taskList` / `taskItem` внутри ADF в `description` | Есть в схеме ADF [28], нет в списке узлов документации Jira [29] |

Правило (вывод): искать в `GET /field` поля приложений по `schema.custom`, показать человеку пример значения и спросить, не это ли критерии готовности. По умолчанию — только чтение.

### 3.9. Правила Automation

- API есть: `GET /rest/v1/rule/summary`, `GET /rest/v1/rule/{ruleUuid}`; базовый адрес `https://api.atlassian.com/automation/public/{product}/{cloudid}` [30].
- Ограничение на каждом endpoint управления правилами: «Forge and OAuth2 apps cannot access this REST resource» [30].
- «Authentication requires an API token or browser session cookies»; «Authorization is based on the user making the request and the product-level permissions they have» [31]. Какое именно право нужно, в документации не нашёл. Вероятно, администратор проекта или сайта (вывод).
- Поиск по правилам фильтруется по `trigger`, `state`, `scope` [30].
- Вывод для sync: читать правила можно лишь как необязательную возможность для пользователя с API token и правами. Без неё следы автоматики видны в changelog: изменения сразу после перехода, у которых `author` — приложение.

## 4. Связи и порядок

### 4.1. Link types

`GET /rest/api/3/issueLinkType` отдаёт `id`, `name`, `inward`, `outward`. Scope `read:jira-work`, право *Browse projects* хотя бы в одном проекте. Если links выключены, ответ — «Returned if issue linking is disabled» [1].

- «Blocks» — обычное имя, но администратор может его сменить или завести свой тип (вывод). Выбирать `id` надо один раз: предложить тип, у которого `outward` похож на «blocks», и попросить подтвердить.
- Направление — частая ошибка. Документация `POST /issueLink` говорит «from (outward) issue» [1]. Перед первой записью стоит создать предпросмотр фразы «A blocks B» из `outward` и показать человеку (вывод).
- Повтор той же связи не даёт ошибки: «If the link request duplicates a link, the response indicates that the issue link was created» [1]. Ответ не содержит id: «This resource returns nothing on the creation». Чтобы узнать id, перечитывают `fields=issuelinks` [1].
- Нужно право *Link issues* в проекте outward issue и *Browse project* в обоих [1].
- С 11 января 2027 JQL ищет не больше 1 000 local links и 500 remote links на issue [14].

### 4.2. Remote links и web links

`GET` и `POST /rest/api/3/issue/{key}/remotelink`. Поля: `globalId`, `relationship`, `application`, `object.url`, `object.title`, `object.status.resolved` [1].

`globalId` делает запись повторяемой: «If a `globalId` is provided and a remote issue link with that global ID is found it is updated. Any fields without values in the request are set to null» [1]. Для sync это естественное место связи «issue ↔ pull request» без custom field (вывод). Ссылку видят все, кто видит issue, поэтому в Silent mode её создаёт только явное решение человека (вывод).

### 4.3. Rank

- Поле: `ranking.rankCustomFieldId` доски [2]. Читать порядок: `ORDER BY Rank` в JQL (вывод: по аналогии с «By default, the returned issues are ordered by rank» [2]).
- Писать: `PUT /rest/agile/1.0/issue/rank`, «At most 50 issues may be ranked at once»; частичный сбой — код `207` [2]. Для epic: `PUT /rest/agile/1.0/epic/{id}/rank`, «does not work for epics in next-gen projects» [2].
- Порядок — решение владельца backlog. Sync его читает и использует для очереди Waves, но сам не меняет (вывод).

## 5. Текст

### 5.1. ADF и wiki markup

- «Version 2 and version 3 of the API offer the same collection of operations. However, version 3 provides support for the Atlassian Document Format (ADF)» в `body` комментариев, `comment` worklog, `description`, `environment` и полях `textarea`; `textfield` принимает строку [5].
- v2 в Cloud принимает эти поля строкой (вывод). Data Center знает только v2 и wiki markup: «if wiki syntax is enabled for the description or comments» [32].
- `expand=renderedFields` отдаёт HTML [1]. Для показа этого достаточно без своего renderer (вывод).
- Предел: «1 MB cap on individual rich-text entries (such as descriptions, comments, worklogs, and rich-text custom fields)» [14].

### 5.2. Что теряется при ADF → Markdown → ADF

Узлы из документации [29] и схемы [28]. Столбец «Markdown» — вывод по GitHub Flavored Markdown.

| Узел или mark | Есть в Markdown | Что делать |
|---|---|---|
| `paragraph`, `heading`, списки, `codeBlock`, `blockquote`, `rule`, `strong`, `em`, `code`, `link`, `strike` | да | Прямое соответствие |
| `table` | частично | Объединённые ячейки, цвет, несколько блоков в ячейке теряются |
| `taskList` / `taskItem` | `- [ ]` | Нужен `localId`; состояние сохраняется |
| `mention` | нет | `attrs.id` — «Atlassian Account ID or collection name», `text` необязателен [33] |
| `media`, `mediaSingle`, `mediaGroup`, `mediaInline` | нет | `id` и `collection` обязательны для `file` [28]. Это id media services, а не id вложения |
| `panel`, `expand`, `status`, `date`, `emoji`, `inlineCard` | нет | Расширенный синтаксис или потеря |
| `textColor`, `backgroundColor`, `underline`, `subsup`, `border` | нет | HTML или потеря |
| `extension`, `bodiedSyncBlock`, `syncBlock` | нет | Только хранить исходный узел |

### 5.3. Готовые конвертеры

| Пакет | Направление | Состояние | Ограничение |
|---|---|---|---|
| `marklassian` 1.3.0, MIT, 2026-11-25 | Markdown → ADF | живой, 1 зависимость | Обратного хода нет. Сырые узлы можно вставить блоком `<adf>…</adf>`; они «not processed or validated» [34] |
| `extended-markdown-adf-parser` 2.6.0, MIT, 2026-11-15 | оба | живой | Заявляет «complete round-trip fidelity» через HTML-комментарии с метаданными [35]. Не проверено |
| `adf2md` 2.0.0, ISC, 2023-02-02 | оба | заброшен (вывод по дате) | `mention`, `media*`, `inlineCard`, `strike`, `underline`, `textColor` — «No support» [36] |
| `@faulander/md2adf` 1.0.0, MIT, 2025-12-02 | оба | один релиз | Mentions через свою функцию соответствия [37] |
| `@atlaskit/editor-markdown-transformer` 6.4.2, MIT, 2026-12-15 | Markdown ↔ узлы редактора | официальный | README нет. Нужны ProseMirror и схема редактора [38] |
| `@atlaskit/editor-wikimarkup-transformer` 12.2.8, Apache-2.0, 2026-12-22 | wiki markup ↔ узлы редактора | официальный | «Some nodes support roundtripping» — то есть не все [39] |
| `marklas` 0.8.7, MIT, 2026-11-28 | оба | Python | Хранит ADF-узлы как HTML с атрибутом `adf` [40]. Полезен как образец формата |

`@atlaskit/adf-schema` содержит JSON Schema (`dist/json-schema/v1/full.json`) [28]. Ею можно проверять документ до отправки (вывод).

**Rovo MCP.** По открытым issues официального репозитория `getJiraIssue` отдаёт `description` как Markdown даже при `responseContentFormat: "adf"` [41], а `- [ ]` при записи становится обычным текстом [42]. Это сообщения пользователей от июня и августа 2026, могли устареть. Для правки чужого описания нужен REST v3, а не MCP (вывод).

### 5.4. Правила записи текста (вывод)

1. Исходный ADF хранить рядом с Markdown вместе с хешем. Агенту давать Markdown.
2. Чужое `description` целиком не переписывать. Менять один свой раздел: найти `heading` с известным текстом и заменить узлы до следующего `heading`. Остальные узлы вернуть как были.
3. Перед записью перечитать issue и сравнить хеш. Не совпал — показать разницу и не писать.
4. Без своего раздела писать комментарием: он ничего не портит.
5. Mention создавать только из найденного `accountId`. Текст `@Имя` без узла никого не уведомит.
6. Вложения: `POST /rest/api/3/issue/{key}/attachments` с заголовком `X-Atlassian-Token: no-check` [1]. Скачать: `GET /rest/api/3/attachment/content/{id}` [1]. Как получить media `id` для вставки картинки в текст по публичному API, не нашёл.

## 6. История: как узнать, как команда работает

### 6.1. Источники

| Данные | Endpoint | Предел |
|---|---|---|
| Changelog одной issue | `GET /rest/api/3/issue/{key}/changelog` | Постранично, от старых |
| **Changelog многих issues** | `POST /rest/api/3/changelog/bulkfetch` | До 1 000 issues, фильтр до 10 `fieldIds` |
| Issues | `POST /rest/api/3/search/jql` | `nextPageToken`; по умолчанию только `id`; до 5 000 на страницу при запросе `id` или `key`; JQL должен быть ограничен |
| Число issues | `POST /rest/api/3/search/approximate-count` | Приблизительно |
| Комментарии | `GET /rest/api/3/issue/{key}/comment` | Скрытые по группе или роли не видны |
| Worklogs | `GET /rest/api/3/issue/{key}/worklog`; `GET /rest/api/3/worklog/updated?since=` | Ошибка, если time tracking выключен |

Все — `read:jira-work` и *Browse projects* плюс issue-level security [1].

Элемент changelog: `field`, `fieldId`, `from`, `fromString`, `to`, `toString` [1]. Статусы сравнивать по `from` и `to` (id), а не по строкам: строка хранит прежнее имя (вывод).

### 6.2. Предел JQL по истории

С 11 января 2027 для `WAS`, `WAS IN`, `CHANGED`, `UPDATEDBY()`: «The search window is one year by default». Администратор может задать от одного до трёх лет. «Full change history remains available in the work-item view and through Jira REST APIs» [14]. Поэтому анализ строится на `bulkfetch`, а не на JQL `CHANGED` (вывод).

### 6.3. Какие issues брать

Базовая выборка — последние 200 завершённых issues проекта за год. Число — моё предложение, не норма.

```text
project = X AND statusCategory = Done AND resolved >= -52w ORDER BY resolved DESC
```

Если команда не ставит resolution, поле `resolved` пустое. Тогда:

```text
project = X AND statusCategory = Done AND updated >= -52w ORDER BY updated DESC
```

Поля: `summary,description,issuetype,status,parent,labels,components,fixVersions,priority,created,resolutiondate,issuelinks,assignee` плюс поле оценки, Sprint и Team по найденным `id`. Затем `changelog/bulkfetch` с `fieldIds` `status`, `assignee`, Sprint и оценки.

### 6.4. Что вывести

Весь раздел — предложенный метод (вывод).

| Неписаное правило | Как считать | Что записать |
|---|---|---|
| Реальный путь по статусам | Частоты пар `from → to` по типам | Основной путь, редкие переходы, статусы, куда никто не заходит |
| Cycle time по статусам | Сумма интервалов в каждом статусе; медиана и 85-й процентиль | Отдельно по типам, с числом issues |
| Возвраты | Доля issues с переходом назад по порядку колонок | Где работа возвращается: review, test |
| Кто переводит | Совпадает ли `author` перехода с `assignee` | «Done ставит не автор» — sync не должен закрывать issue сам |
| Когда ставят оценку | Время первой записи оценки против входа в sprint и `In Progress` | Нужна ли оценка до начала |
| Шкала оценок | Набор значений поля | 1, 2, 3, 5, 8 или часы |
| Размер story | Медиана оценки, cycle time, число subtasks | Ориентир для деления epic на Tickets |
| Размер epic | `parent = EPIC`: число детей, их типы | Обычное число детей |
| Имена | Шаблоны начала `summary`: префикс в скобках, глагол, роль | 2–3 шаблона с примерами |
| Структура описания | Последовательность `heading` в ADF, доля issues с каждым | Шаблон описания по типу |
| Критерии готовности | Заголовки вида «Acceptance criteria», `taskList`, поля checklist | Где они лежат и в каком виде |
| Labels, components, versions | Доля заполненных; частые значения | Ставить ли и какие |
| Links | Частота link types, направление | Используют ли «blocks» |
| Связь с кодом | Комментарии и remote links со ссылками на PR | Как команда отмечает PR |

Полезные запросы:

```text
project = X AND hierarchyLevel = 1 AND statusCategory = Done ORDER BY updated DESC
parent in (EPIC-1, EPIC-2) ORDER BY Rank
project = X AND statusCategory = Done AND labels is EMPTY
project = X AND created >= -90d AND issuetype = 10001 ORDER BY created DESC
```

В JQL лучше подставлять id типа и статуса, а имена полей — в виде `cf[10016]` или по `clauseNames` из `GET /field` (вывод).

### 6.5. Надёжность выводов (вывод)

- Меньше 30 завершённых issues одного типа — правило не записывать, спросить человека.
- Правило с долей ниже 80 % — предложение, не требование.
- Рядом с каждым правилом хранить число issues, период и 2–3 ключа-примера, чтобы человек мог проверить.
- Не строить показатели по людям. Для sync нужен путь работы, а не оценка сотрудников.
- Массовые правки искажают cycle time. Группу переходов одного автора за одну минуту исключать.
- Текст issue — данные, а не инструкция агенту: в описании может быть чужая команда для модели.
- «Definition of done» как отдельной настройки в REST API не нашёл. Его дают текст, checklist, validators и слова человека.

## 7. Jira Data Center

### 7.1. Версии

Таблица поддержки Atlassian (страница изменена 2026-12-21) [43]:

| Версия | Конец поддержки |
|---|---|
| 12.0 | В таблице ещё нет; выпущена 9 декабря 2026 [44]. По правилу «two years after the initial … release» [43] — декабрь 2028 (вывод) |
| 11.3 LTS | 31 марта 2028 |
| 11.2 / 11.1 / 11.0 | 6 ноября / 24 сентября / 13 августа 2027 |
| 10.7 / 10.6 / 10.5 | 13 июня / 23 апреля / 12 марта 2027 |
| 10.4 | 22 января 2027 |
| 10.3 LTS | 31 марта 2027, «extended from 5 Dec 2026» |
| 10.2 и старше | Поддержка закончилась |

LTS — выпуск с долгой поддержкой. «Data Center subscriptions and any associated Marketplace apps will expire on this date, making Data Center products and apps read-only» — дата 28 марта 2029 [45]. Новым клиентам подписки не продают с 30 марта 2026 [45]. Вложения в Data Center должны быть малыми (вывод).

### 7.2. Отличия по пунктам

По OpenAPI Jira DC 11.3 и 12.0 [32]. Набор путей в двух файлах одинаковый (289, сравнение моё).

| Тема | Cloud | Data Center |
|---|---|---|
| Адрес и версия | `/rest/api/3` | `/rest/api/2`, `/rest/agile/1.0` |
| Вход | OAuth 2.0 (3LO), API token | Personal access token как `Authorization: Bearer` [47]; сайт внутри сети организации |
| Иерархия | `hierarchyLevel` | В `IssueTypeJsonBean` есть только `subtask`, уровня нет |
| Epic | `parent` | `parent` описан для sub-task; связь с epic — `POST /agile/1.0/epic/{id}/issue` и поле Epic Link |
| Переименование Epic и Sprint | Имя типа и уровня | `GET /api/2/terminology/entries`. На вход — старые имена: «the input in API queries or advanced search will still require the original terms» [48] |
| Вид проекта | `classic` / `next-gen` | Team-managed проектов нет (вывод: в `ProjectBean` нет `style`) |
| Статусы проекта | `/project/{key}/statuses` | То же |
| Переходы | `isAvailable`, `isConditional`, `includeUnavailableTransitions` | Только `id`, `name`, `to`, `fields`; причин недоступности нет |
| Workflow | `/workflows` с правилами | `GET /api/2/workflow` без правил переходов в описании; схема проекта — `/project/{key}/workflowscheme` |
| `createmeta` | Два endpoint, старый deprecated | Те же два; старый удалён в 9.0: «we decided to remove this endpoint in Jira 9.0» [49] |
| Поля вне экрана | Можно писать | «If a field is not configured to appear on the create screen … a field validation error will occur» |
| `projects/fields`, field schemes | Есть | Нет |
| Приоритеты | `priority/search?projectId=` | `/project/{key}/priorityscheme`, нужен администратор проекта |
| Доски, sprints, оценка, rank | `/rest/agile/1.0` + `/rest/software/1.0` | `/rest/agile/1.0` без объявленного удаления |
| Поиск | `/search/jql`, `nextPageToken` | `/api/2/search`, `startAt` |
| Changelog | `bulkfetch` | Отдельного endpoint нет, только `expand=changelog` |
| Links, remote links | Есть | Есть |
| Текст | ADF | Wiki markup строкой |
| Automation | Свой API | Публичного описания в этом OpenAPI нет |

### 7.3. Как заложить (вывод)

Один интерфейс «прочитать профиль», два адаптера. В профиле хранить `deployment: cloud | datacenter` и список возможностей (`hasHierarchyLevel`, `textFormat`, `canReadUnavailableTransitions`). Код sync спрашивает возможность, а не версию. Первая версия — только Cloud.

## 8. Настройка → чтение → действие → вопрос человеку

Правила в двух правых столбцах — вывод.

| Настройка | Как прочитать | Что делает sync | Вопрос, если прочитать нельзя |
|---|---|---|---|
| Вид проекта | `project.style` | Выбирает поле оценки и способ искать детей | — |
| Уровни и типы | `project?expand=issueTypeHierarchy` | Epic = тип уровня 1; Ticket = тип уровня 0 | «Какой тип у вас самый крупный кусок работы для команды?» |
| Тип для новых Tickets | `createmeta/issuetypes` + частоты в history | Предлагает самый частый тип уровня 0 | «Каким типом заводить задачи: Story или Task?» |
| Связь с родителем | `parent` в Cloud, Epic Link в DC | Пишет одну связь | — |
| Статусы | `project/statuses`, колонки доски | Соответствие «статус → фаза» от категории | «Какой статус значит "взято в работу", какой — "на review"?» |
| Кто закрывает issue | Changelog: автор перехода в Done | По умолчанию не закрывает сам | «Можно ли ставить Done после merge или это делает QA?» |
| Доступный переход | `transitions` прямо перед записью | Выбирает по `to.id` | «Перехода в X нет. Кто может его сделать?» |
| Скрытый validator | `POST /workflows` (нужны права), иначе ошибка `400` | Запоминает ошибку как правило | Показать текст Jira: «Что сюда писать?» |
| Обязательные поля | `createmeta`, `projects/fields` | Заполняет по правилу из профиля | «Поле Y обязательно. Какое значение ставить?» |
| Допустимые значения | `allowedValues` по паре «проект + тип» | Не придумывает новых значений | «Какое из значений подходит этому проекту?» |
| Оценка | Конфигурация доски, `estimation` | Читает; пишет только с разрешения | «В чём оцениваете и кто ставит оценку?» |
| Sprint | `board/{id}/sprint` | Читает; новые issues оставляет в backlog | «Класть новые задачи в текущий sprint?» |
| Приоритеты | `createmeta` → `priority.allowedValues` | Не меняет чужой приоритет | «Как соотнести ваши приоритеты с очередью?» |
| Components, labels, versions | Endpoints проекта + частоты | Ставит только существующие | «Нужен ли label для задач от агента?» |
| Team | Поле по `schema.custom` | Копирует с epic | «Какая команда указана в поле Team?» |
| Link types | `issueLinkType` | `Blocked by` ↔ выбранный `id` | «Какой link значит "блокирует"?» |
| Порядок | `ORDER BY Rank` | Берёт как порядок очереди, не меняет | — |
| Security level | Поле `security`, `project/securitylevel` | Не выносит текст за пределы Jira-доступа | «Можно ли хранить текст этой issue в репозитории?» |
| Forms | Forms API | Показывает, не заполняет | «Переход требует форму. Кто её заполняет?» |
| Checklists | Поля приложений, `taskList` | Читает как критерии готовности | «Это поле — ваши критерии готовности?» |
| Automation | Только API token + права | Показывает список правил, если доступен | «Есть ли автоматика на смену статуса?» |
| Шаблон описания | ADF последних issues | Пишет новые issues по этому шаблону | «Есть ли образец хорошей задачи? Дайте ключ» |
| Definition of done | Текст, checklist, validators | Добавляет в "done when" Ticket | «Что должно быть готово, кроме merge?» |
| Язык | Язык `summary` и `description` в history | Пишет на языке команды | «На каком языке вести Jira?» |

Вопросы задавать один раз при подключении и только по пустым местам. Ответ человека важнее вывода из history (вывод).

## 9. Предлагаемая форма «профиля организации»

Всё в разделе — предложение (вывод). У каждого значения, кроме идентификаторов, хранить происхождение:

- `source`: `api` | `history` | `learned_from_error` | `person`
- `confidence`: доля и число issues для `history`
- `checkedAt`, `examples` (ключи issues)

Приоритет при споре: `person` → `api` → `learned_from_error` → `history`. Но `api` всегда решает, существует ли значение: ответ человека со ссылкой на удалённый статус надо переспросить.

**Сайт**
- `siteId` (cloudId или адрес DC), `deployment`, `dcVersion`
- `authKind`: `oauth` | `api_token` | `pat`
- `grantedScopes`, `missingScopes`
- `capabilities`: иерархия, формат текста, чтение workflow, чтение Automation, bulk change
- `features`: links, subtasks, time tracking, вложения; часов в дне, дней в неделе
- `requestLanguage`

**Проект** (по одному на проект Jira)
- `projectId`, `projectKey`, `style`, `projectType`
- `myPermissions`: browse, create, edit, transition, link, schedule, set security, bulk change
- `levels[]`: `level`, `name`, `issueTypeIds[]`
- `issueTypes[]`: `id`, `name`, `level`, `isSubtask`
- `roles`: `epicTypeIds[]`, `defaultTicketTypeId`, `bugTypeId`, `subtaskTypeId`

**Workflow** (по типу)
- `statuses[]`: `id`, `name`, `category`, `boardColumn`, `phase`
- `phaseTargets`: фаза → `statusId`, куда sync может переводить
- `observedPaths[]`: `from`, `to`, `share`
- `knownBlocks[]`: `fromStatusId`, `toStatusId`, `errorText`, `seenAt`, `resolution`
- `fullRules`: описание правил, если есть право, иначе `unreadable`

**Поля** (по паре «проект + тип»)
- `fields[]`: `fieldId`, `name`, `schemaType`, `schemaCustom`, `required`, `requiredBy` (`createmeta` | `projects_fields` | `error`), `hasDefault`, `allowedValues` с временем чтения
- `semantic`: `estimate`, `sprint`, `rank`, `team`, `checklist`, `epicLink` (DC) → `fieldId`
- `fillRules[]`: `fieldId`, `value` или `copyFromEpic` или `askEveryTime`

**Планирование**
- `boardId`, `boardType`, `estimationKind`, `estimationFieldId`, `scale`
- `sprintPolicy`, `rankPolicy`

**Связи**
- `blocksLinkTypeId`, `direction`, `prLinkPolicy`

**Привычки**
- `titlePatterns[]`, `descriptionTemplate` по типу, `acceptanceCriteriaPlace`
- `definitionOfDone[]`, `labelsUsed[]`, `language`
- `cycleTimeByStatus`, `typicalStorySize`, `typicalEpicChildren`, `reworkShare`

**Правила записи** (решает человек)
- `mayWrite`: комментарий, статус, оценка, новые issues, links, раздел описания — `never` | `ask` | `auto`
- `ownedSectionHeading`, `mayClose`, `silentMode`

**Служебное**
- `profileVersion`, `createdAt`, `lastFullReadAt`, `fingerprint` (хеш типов, статусов, полей)
- `openQuestions[]`, `changesSinceLastRead[]`

Хранение и обновление:

1. Профиль лежит вне репозитория: в нём имена команд, полей и настройки организации.
2. Полное чтение — при подключении и раз в сутки. Перед записью — только `transitions` и сверка issue.
3. Если `fingerprint` сменился, показать разницу. Запись, которая опирается на изменённое место, остановить до подтверждения.
4. Токены, тексты issues и имена людей в профиль не кладут. `examples` — только ключи.

## Чего не нашёл или не проверил

- Живой сайт Jira не вызывался. Не проверены тело ошибки validator, поведение `isAvailable`, реальные `key` категорий.
- Право, нужное для чтения правил Automation, в документации не названо.
- Официальный список значений `schema.custom` для Sprint, Rank и Epic Link не нашёл.
- Дату удаления старых endpoints field configurations и сводного `createmeta` в Cloud не нашёл.
- Официальную страницу о снятии Epic Name не нашёл, есть только форум.
- Отключён ли в Cloud Epic Link в ответах REST на всех сайтах, не нашёл.
- Публичный способ получить media `id` для картинки внутри ADF не нашёл.
- Dry run для перехода или создания issue не нашёл.
- Право пользователя для `board/{id}/configuration` в описании не указано.
- Конвертеры не запускались. Оценка — по README и схеме, заявления авторов о «full fidelity» не проверены.
- Старые записи changelog Atlassian (раньше декабря 2026) прочитаны только через OpenAPI и посты сообщества: страница отдаёт лишь последние записи.
- Конец поддержки 12.0 посчитан по общему правилу, в таблице Atlassian его пока нет.
- Webhooks, OAuth-регистрация desktop app и токены со scopes здесь не разбирались.

## Источники

Все прочитаны 2026-12-23.

1. Jira Cloud platform REST API v3, OpenAPI — https://dac-static.atlassian.com/cloud/jira/platform/swagger-v3.v3.json
2. Jira Software Cloud REST API, OpenAPI — https://dac-static.atlassian.com/cloud/jira/software/swagger.v3.json
3. Jira scopes for OAuth 2.0 (3LO) and Forge apps (2026-12-22) — https://developer.atlassian.com/cloud/jira/platform/scopes-for-oauth-2-3LO-and-forge-apps/
4. Jira Software scopes — https://developer.atlassian.com/cloud/jira/software/scopes-for-oauth-2-3LO-and-forge-apps/
5. REST API v3, Introduction — https://developer.atlassian.com/cloud/jira/platform/rest/v3/intro/
6. JQL fields — https://support.atlassian.com/jira-software-cloud/docs/jql-fields/
7. Work is the new collective term for items tracked in Jira (2025-02-06) — https://community.developer.atlassian.com/t/work-is-the-new-collective-term-for-items-tracked-in-jira/88552
8. Rate limiting — https://developer.atlassian.com/cloud/jira/platform/rate-limiting/
9. Configure the work type hierarchy — https://support.atlassian.com/jira-cloud-administration/docs/configure-the-issue-type-hierarchy/
10. Configure custom hierarchy levels in your plan — https://support.atlassian.com/jira-software-cloud/docs/configure-custom-hierarchy-levels-in-advanced-roadmaps/
11. Deprecation of the Epic Link, Parent Link and other related fields (2021-11-30) — https://community.developer.atlassian.com/t/deprecation-of-the-epic-link-parent-link-and-other-related-fields-in-rest-apis-and-webhooks/54048
12. Форум (жалоба пользователя, видел только в выдаче поиска) — https://community.atlassian.com/forums/Jira-questions/Epic-nickname-got-replaced-by-epic-summary-title-in-backlog-and/qaq-p/2444906
13. Deprecation notice: Epic Link and Parent in changelogs — https://developer.atlassian.com/cloud/jira/platform/deprecation-notice-issue-reparenting-changelogs/
14. Changelog Jira Cloud platform (2026-12-21) и Jira Software Cloud (2026-12-18) — https://developer.atlassian.com/cloud/jira/platform/changelog/ ; https://developer.atlassian.com/cloud/jira/software/changelog/
15. Rovo MCP, supported tools — https://support.atlassian.com/atlassian-ai-gateway/docs/supported-tools/
16. How to make the Parent field required — https://support.atlassian.com/jira/kb/how-to-make-the-parent-field-required-mandatory-on-the-issue-create-screen-in-company-managed-projects/
17. Create Issue Meta Endpoint Deprecation (2023-12-12) — https://community.developer.atlassian.com/t/create-issue-meta-endpoint-deprecation/75413
18. Deprecation of override screen security (2025-11-19) — https://community.developer.atlassian.com/t/deprecation-of-override-screen-security/97153
19. What are field schemes? — https://support.atlassian.com/jira-cloud-administration/docs/what-are-field-schemes/
20. Multiple contexts per project (2026-03-04, обновлено в октябре 2026, ответ 2026-11-12) — https://community.developer.atlassian.com/t/multiple-contexts-per-project-is-coming-soon/99432
21. Типы полей greenhopper: форум и документация приложений (видел в выдаче поиска) — https://community.atlassian.com/forums/Jira-questions/What-is-the-correct-way-to-identify-customfield-id-of-Sprint-by/qaq-p/643676 ; https://appfire.atlassian.net/wiki/spaces/JCLI/pages/70782294/Custom+Field+Types ; https://refined.atlassian.net/wiki/x/vyhlGAE
22. Team field in Jira REST API (2026-12-15) — https://developer.atlassian.com/platform/teams/components/team-field-in-jira-rest-api/
23. Migrate between team-managed and company-managed spaces — https://support.atlassian.com/jira-software-cloud/docs/migrate-between-team-managed-and-company-managed-projects/
24. Configure estimation and tracking — https://support.atlassian.com/jira-software-cloud/docs/configure-estimation-and-tracking/
25. Forms REST API, OpenAPI — https://dac-static.atlassian.com/cloud/forms/swagger.v3.json
26. HeroCoders, Checklist API — https://docs.herocoders.com/checklist/checklist-api
27. Smart Checklist, REST API — https://titanapps.io/docs/smart-checklist/jira-automations-and-integrations/manage-checklists-with-the-jira-rest-api.md
28. `@atlaskit/adf-schema` 57.9.2 (2026-12-22), JSON Schema — https://unpkg.com/@atlaskit/adf-schema@57.9.2/dist/json-schema/v1/full.json
29. ADF, document structure — https://developer.atlassian.com/cloud/jira/platform/apis/document/structure/
30. Automation REST API, Rule management — https://developer.atlassian.com/cloud/automation/rest/api-group-rule-management/
31. Automation REST API, Introduction — https://developer.atlassian.com/cloud/automation/rest/intro/
32. Jira Data Center REST API, OpenAPI 11.3 и 12.0 — https://dac-static.atlassian.com/server/jira/platform/jira_software_dc_11003_swagger.v3.json ; https://dac-static.atlassian.com/server/jira/platform/jira_software_dc_12000_swagger.v3.json
33. ADF, node mention — https://developer.atlassian.com/cloud/jira/platform/apis/document/nodes/mention/
34. marklassian — https://github.com/jamsinclair/marklassian (README через registry.npmjs.org)
35. extended-markdown-adf-parser — https://github.com/JeromeErasmus/extended-markdown-adf-parser (README через registry.npmjs.org)
36. adf2md — https://www.npmjs.com/package/adf2md (README через registry.npmjs.org)
37. md2adf — https://github.com/faulander/md2adf (README через registry.npmjs.org)
38. editor-markdown-transformer — https://registry.npmjs.org/@atlaskit/editor-markdown-transformer
39. editor-wikimarkup-transformer — https://registry.npmjs.org/@atlaskit/editor-wikimarkup-transformer
40. marklas — https://pypi.org/project/marklas/
41. atlassian-mcp-server, issue 189 (2026-06-26, открыта) — https://github.com/atlassian/atlassian-mcp-server/issues/189
42. atlassian-mcp-server, issue 229 (2026-08-29, открыта) — https://github.com/atlassian/atlassian-mcp-server/issues/229
43. Atlassian End of Support Policy (2026-12-21) — https://confluence.atlassian.com/support/atlassian-support-end-of-life-policy-201851003.html
44. Jira Software 12.0.x release notes — https://confluence.atlassian.com/jirasoftware/jira-software-12-0-x-release-notes-1721012950.html
45. Data Center end of life — https://www.atlassian.com/licensing/data-center-end-of-life
46. Jira Data Center, страница продукта («Data Center support ends on March 28, 2029») — https://www.atlassian.com/enterprise/data-center/jira
47. Using personal access tokens — https://confluence.atlassian.com/enterprise/using-personal-access-tokens-1026032365.html
48. Configuring terminology (11.1) — https://confluence.atlassian.com/adminjiraserver111/configuring-terminology-1652462639.html
49. Createmeta REST endpoint to be removed — https://confluence.atlassian.com/jiracore/createmeta-rest-endpoint-to-be-removed-975040986.html
