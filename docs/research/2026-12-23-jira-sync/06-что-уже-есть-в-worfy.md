# Что в worfy уже есть для jira-sync

Чтение кода и документов worfy на коммите `9d4c335aa` (origin/main), 2026-12-23. Не запускались ни tests, ни build, ни
вызовы Jira; вычислена только одна чистая функция правил следов (раздел 8). Утверждение без пометки опирается на `path:line`. Моё заключение помечено «вывод».
«Harness» — папка `harness/` со скриптами и skills, которые ведут работу. «Main» — главный процесс приложения worfy.

## Коротко

1. **Кода синхронизации с Jira нет.** Есть три куска рядом: Integration `atlassian` (Session получает tools MCP-сервера
   Atlassian), часовая проверка Jira у Assistant-а через connector claude.ai и PR inbox как готовый образец.
2. **Строку `Jira: ABC-123` в шапку Ticket-а можно добавить без поломки.** `epic-status` её пропустит, `bin/ticket`
   сохранит, приложение не увидит. Чтобы показать ключ, нужно расширить JSON `epic-status` и схему приложения.
3. **Шапку пишет только `bin/ticket`.** Приложению писать её запрещено в обоих режимах. Нужна новая команда этого скрипта.
4. **Main может технически вызвать tool Integration-а, но такого кода и публичного метода нет.** `callTool` закрыт.
5. **REST-клиента Jira нет.** OAuth-вход выдан для MCP-сервера. Повторно использовать для REST можно разве что Basic token.
6. **Свой HTTP-клиент Jira в main владелец раньше отклонил** (ADR-0114, для Assistant-а). Нужен новый ADR, а не тихий обход.
7. **Запись наружу имеет строгий образец**: щелчок человека, ровно показанный текст, один POST, поиск уже отправленного
   вместо повтора (ADR-0105, ADR-0112). Запись по заранее принятому правилу похожа на Accept у Schedule (ADR-0118).
8. **Прогноза до появления Ticket-ов нет.** Epic forecast считает долю недельных Limits по Wave-ам. Оценка Jira epic-а
   «размер, срок, цена» до нарезки — новая функция; сырые данные для неё есть.
9. **Стадии «research → estimate» перед spec-ом нет.** Ближе всего Product Session с картой темы и Ticket-ы `Type: research`.
10. **Silent mode не запрещает ключ Jira в ветке.** Но если папку Epic-а назвать `abc-123`, проверка следов откажет
    обычному commit-у команды `ABC-123: fix login`.
11. **Write tools Jira сейчас ничто не останавливает** в Session с `bypassPermissions` (это режим по умолчанию).
    Единственный тормоз — фильтр Tools у Integration-а. Guard hook вызовы MCP не видит.
12. **Две инструкции Harness спорят.** `to-tickets` умеет публиковать в «настоящий tracker», а `TICKETS.md` говорит, что
    другого tracker-а нет.

## 1. Epic и Ticket в файлах

### 1.1. Из чего состоит модель

| Понятие | Где живёт | Источник |
|---|---|---|
| Epic | Папка `<tickets root>/<epic>/`; «not the same as a product epic» | `harness/bin/TICKETS.md:15-17` |
| Ticket | Файл `issues/NN-slug.md`; ключ — пара (epic, номер), slug в ключ не входит | `harness/bin/TICKETS.md:8-13` |
| Wave | Не хранится, считается по `Blocked by:` | `CONTEXT.md:95` |
| Stage | Не хранится, считается по файлам, git и GitHub | `src/shared/workflow/pipeline.ts:1-12` |
| Spec Epic-а | `spec.md` в папке Epic-а, со своей шапкой `Status:`, `Critic:`, `Source:` | `harness/bin/epic-status:529-546`, `src/shared/workflow/epic-materials.ts:46` |

Важное следствие (вывод): Jira epic и Epic worfy — разные вещи уже по определению. Один Jira epic может дать несколько
Epic-ов worfy, и наоборот. Связь стоит хранить списком, а не парой «один к одному».

### 1.2. Строки шапки Ticket-а

Формат описан в `harness/bin/TICKETS.md:19-84`, случай нескольких репозиториев — там же, `:95-148`.

| Строка | Смысл | Кто пишет |
|---|---|---|
| `Status: open\|claimed\|blocked\|done <время>` | Состояние | только `bin/ticket` |
| `Blocked reason:` | Почему заблокирован | `bin/ticket` |
| `Waits: owner\|team\|agent\|<machine>` | Кого ждёт | `bin/ticket` |
| `Question:` и `Options:`, либо `Action:` | Что спросить у владельца или попросить сделать | `bin/ticket` |
| `PR: #N` или `PR: <repo>#N` | PR; может повторяться | `bin/ticket` |
| `Release: <repo> tag <tag>` или `package <name>@<version>` | Релиз, которого ждут потребители | `bin/ticket` |
| `Branch:` | Ветка | `bin/ticket claim --branch` |
| `Repo:` | Репозиторий из Profile; может повторяться | автор Ticket-а; `claim` сохраняет |
| `Blocked by:` | Номера блокирующих Ticket-ов | автор Ticket-а (`/worfy:to-tickets`) |
| `Type:`, `Source:`, `Who:`, `Roles:` | Вид, откуда взялся, исполнители | автор; `Roles:` не читает ни один скрипт (`TICKETS.md:79-82`) |

`Source:` уже имеет один видимый эффект: Details в Needs you показывает первую http-ссылку этой строки
(`src/renderer/project-panel/needs-you.ts:118-119`). Ссылка на Jira issue в `Source:` заработает там без изменений кода (вывод).

### 1.3. Что будет с неизвестной строкой `Jira: ABC-123`

| Кто читает или пишет | Поведение | Источник |
|---|---|---|
| `epic-status` | Строка не подошла ни под один ключ → `if (!m) return`. Ошибки нет, в JSON её тоже нет | `harness/bin/epic-status:367-379` |
| `bin/ticket` | Переписывает только `Status` и группу `Blocked reason, Waits, Question, Options, Action, PR, Release`. Остальное сохраняет | `harness/bin/ticket:416`, `:500-520` |
| Приложение | Читает формат только через `epic-status --json`. Незнакомые ключи JSON отбрасывает | `src/main/workflow/reader.ts:1-22`, `src/shared/workflow/types.ts:129-134` |
| Правка в Epic overview | Любую правку шапки отклоняет с причиной `header` | `src/shared/workflow/section-edit.ts:57-70`, `:136-139` |

Ловушка: строка, вставленная между `Options:` и её пунктами `- …`, обрывает список вариантов
(`harness/bin/epic-status:355-359`). Строку `Jira:` надо ставить до `Status:` или после всей группы (вывод).

Чтобы ключ дошёл до экрана, нужны четыре правки (вывод):

1. `harness/bin/ticket` — команда записи, например `ticket jira <epic> <NN> <KEY>`; сейчас такой команды нет.
2. `harness/bin/epic-status` — поле в JSON только у Ticket-ов, где строка есть. Образец — `asksJson`/`multiJson`, `:511-523`.
3. `src/shared/workflow/types.ts` — поле `.optional()`. Старый Harness и старый worfy на Linked machine его не пришлют;
   правило записано в `:59-62`.
4. `harness/bin/TICKETS.md` — описание строки, плюс tests в `harness/bin/tests`.

Для связи на уровне Epic-а естественна строка в шапке `spec.md` (вывод): шапку вида `Key: value` там уже разбирают
(`src/shared/workflow/epic-materials.ts:151-153`). Но `spec.md` появляется поздно. Связь «Jira epic взят в research»
возникает раньше, и для неё нужно другое место: карта темы Product Session либо файл состояния worfy.

### 1.4. Статус, Stage и что можно сопоставить с Jira

Ticket хранит четыре статуса. Stage подробнее, их двенадцать видов: `queued, implementing, ci, agent-review,
human-review, check, release, gate-merge, awaiting-merge, deploy, closing, done` (`src/shared/workflow/pipeline.ts:18`).
Pipeline настраивается в Profile: порядок, подпись, `stuck_after`, `environment` (`:42-53`, правила `:64-82`).

| Stage | Когда пройдена (`docs/features/workflow.md:357-606`) | Чем полезна для Jira (вывод) |
|---|---|---|
| `human-review` | GitHub дал `APPROVED` | Кандидат на «In Review» |
| `release` | Есть tag или package из строки `Release:` | Кандидат на «Ready for release», `fixVersion` |
| `awaiting-merge` | Только merge или статус `done` | PR ждёт человека команды |
| `deploy` | По правилам Pipeline | Кандидат на «Done», если команда так считает |

Выводы:

- Сопоставлять с Jira надо **Stage**, а не статус из четырёх слов: `claimed` покрывает и работу, и review, и ожидание merge.
- Stage вычисляется. «Событие смены Stage» придётся получать сравнением двух чтений. Для Waits это уже делает
  `src/main/workflow/waits-notify.ts`.
- Правила Pipeline есть в двух копиях, `src/shared/workflow/pipeline.ts` и `harness/lib/pipeline.cjs`; их равенство держит
  `test/contract/pipeline-rules-agree.test.ts`. Новое поле Stage (например, статус Jira) меняет обе.

### 1.5. Ветка → Ticket

Ветка вида `<одно слово>/<цифры>[-slug]` читается как Ticket (`src/shared/workflow/ticket-ref.ts:25`, `:32-37`).
Ветка команды `ABC-123/45` или `feature/123-login` тоже подойдёт под это выражение, а `feature/ABC-123-login` — нет.
Вывод: ключ Jira из ветки надо читать отдельной функцией и только для проектов Jira, привязанных к Project-у.

## 2. Кто что может писать

| Решение | Что разрешает | Источник |
|---|---|---|
| ADR-0002 | Источник правды — файлы. worfy меняет статус только инструментами workflow. Своя база Epic-ов отклонена | `docs/adr/0002-worfy-is-a-view-over-the-workflow.md:5`, `:9` |
| Amendment 2026-11-09 | Ответ в PR по щелчку Send | `:14-16` |
| Amendment 2026-11-21 | Отправка review по щелчку Submit review | `:17-20` |
| Amendment 2026-12-08 | Правка текста в Epic overview, только Silent mode; шапку пишет только `bin/ticket` | `:21-27` |
| ADR-0005 | Опись всего, что worfy хранит сам. Каждый новый файл добавляет Amendment | `docs/adr/0005-worfy-own-state-inventory.md:5-7`, `:15-120` |

Асинхронный режим из brief-а совпадает с ADR-0002: Jira — внешний участник, файлы worfy остаются правдой (вывод).
Живое зеркало спорило бы с ним. Прошлое исследование уже предлагало импорт из Jira «только в одну сторону, без
синхронизации статусов (иначе спор с ADR-0002…)» (`docs/research/2026-11-13-competitors/README.md:670-671`, идея
`worfy-issue-intake`).

### 2.1. Образец публикации по щелчку

| Правило | ADR-0105 (ответ в PR) | ADR-0112 (review) |
|---|---|---|
| Кто запускает | Человек: Send или Send all после диалога со всеми текстами (`:26-27`) | Человек: Submit review |
| Что уходит | Ровно показанный текст; `review-draft-lint` проверяет его снова (`:28-30`) | То же; находка — ни одного запроса (`:27-29`) |
| Сколько записей | Закрытый список; один POST на черновик, без автоповтора (`:31-34`) | Один POST (`:36`) |
| Устарело | Перечитать нить перед повтором (`:53-54`) | Head сдвинулся — отказ (`:30-31`) |
| Ответа нет | Черновик остаётся | Отметка `submitting`; перед повтором поиск уже отправленного (`:41-56`) |
| Модель | Не публикует (`:35-36`) | Не публикует |
| Linked machine | Канал `local` (`:26-27`) | — |
| Чужие тексты | Только в памяти (`:37-40`) | — |
| Аккаунт | `github.account` Profile-а | То же, без запасного входа (`:57-58`) |

Код: `src/main/github/pr-reply-send.ts`, `src/main/github/pr-review-submit.ts`; test
`test/contract/pr-review-submit.test.ts`.

### 2.2. Какое решение нужно для записи в Jira

Brief допускает запись, «что разрешил человек или правило». Для щелчка образец готов. Для правила ближайший образец —
Accept у Schedule: отпечаток текста, Project-а, Vendor-а и модели сверяется перед каждым запуском
(`docs/adr/0118-schedules.md:31-33`). Имя и расписание согласия не снимают; смена содержания снимает.

Предложение (вывод), три уровня записи:

| Уровень | Что | Согласие |
|---|---|---|
| 0 | Только чтение | Связь Project-а с Jira |
| 1 | Комментарий, transition, поле, новый issue | Щелчок по показанной порции |
| 2 | Закрытый список обратимых действий, например «Stage `human-review` → статус X» | Правило с Accept и отпечатком: сайт, проект, тип issue, Stage, целевой статус, аккаунт |

Свободный текст, написанный моделью, на уровень 2 не ставить: отпечаток правила его не покрывает (вывод).

## 3. Integrations

### 3.1. Что есть

| Вопрос | Ответ | Источник |
|---|---|---|
| Что такое Integration | MCP-сервер, к которому подключается worfy; Session-ы идут через proxy. Передаются только tools | `docs/adr/0111-integrations-mcp-servers-worfy-runs.md:15-21` |
| Где живёт | На Machine; включается по Project-ам | `:22-27` |
| Atlassian | Строка каталога `atlassian`, `https://mcp.atlassian.com/v2/mcp`, вход `oauth`, `basic`, `bearer` | `src/shared/integrations/catalogue.ts:55-71` |
| Сайты | «One site per sign-in: add one Integration per site» | `:62` |
| Несколько аккаунтов | Да: «Jira — client A» и «Jira — client B»; доступ по аккаунтам Vendor-а | ADR-0111`:4-6`; `docs/features/integrations.md:122-153` |
| Secrets | Файл 0600 в папке 0700 за `SecretStore` | ADR-0111`:28-34` |
| Autopilot | Только Integrations с отметкой «Available to Autopilot»; по умолчанию выключено; окно входа не открывает | `docs/features/integrations.md:197-203`; `src/shared/integrations/types.ts:128-140` |
| Linked machine | Token через link не идёт никогда | `docs/features/integrations.md:213-220` |
| worfy закрыт | Tools не работают | ADR-0111`:62-66` |
| Ограничение прав | Фильтр Tools: All, Read only (по `readOnlyHint` сервера), список имён | `src/main/integrations/proxy.ts:137-142` |

### 3.2. Может ли main сам вызвать tool

**Технически да, но готового пути нет.** `callTool` — private (`src/main/integrations/proxy.ts:404`). Публичный
`sessionServer(entry)` возвращает сервер, чьи tools имеют `.call(args)` (`:339-359`). Сейчас его берут только запуск
Session-ов Claude Code (`src/main/vendors/claude/query.ts:156`) и Codex (`src/main/vendors/codex/mcp.ts:588`).
`src/main/ipc/integrations.ts:531` только перечисляет tools. Вызова tool самим main не нашёл.

Чего proxy не даст как источник данных (вывод по коду):

- Ошибка возвращается текстом для модели с `isError: true` (`:404-431`). Синхронизации нужен вид ошибки, а не фраза.
- Обработки 429 и `Retry-After` в proxy не нашёл. В `auth/tokens.ts:208` 429 учтён лишь при проверке token-а.
- Предел одного вызова — 10 минут (`:195`). Для фонового чтения нужен свой, короче.
- Имена и форма ответов tools принадлежат серверу Atlassian и могут меняться. Нужны схема ответа и понятный отказ.

### 3.3. Чего не хватает для прямого REST

| Нужно | Сейчас | Заключение |
|---|---|---|
| HTTP-клиент Jira | Нет | Писать |
| Заголовок входа | `connectionHeaders(store, id)` собирает его из сохранённого secret (`src/main/integrations/auth/tokens.ts:88-93`) | Для Basic годится (вывод). Подходит ли bearer, решает раздел о доступе |
| OAuth для REST | Token запрошен с `resource` MCP-сервера (`src/main/integrations/auth/oauth.ts:1-32`) | Считать непригодным для REST, пока не доказано иное (вывод) |
| Адрес сайта | После OAuth строка «names no account and no site» (`docs/features/integrations.md:126-128`) | Хранить сайт и его id отдельно |
| Scopes | `scopes: []` в каталоге | Спрашивать отдельно чтение и запись |
| Квота | Нет для Jira | Взять подход `src/main/github/inbox.ts` |
| Скрытие token-а в текстах ошибок | `scrubServiceText` (`auth/tokens.ts:119-127`) | Готово |

### 3.4. Решение владельца, которое надо пересмотреть явно

ADR-0114 выбирал, как читать Slack и Jira для Assistant-а (`docs/adr/0114-assistant-app-session.md:168-175`):

- А, «свой HTTP-клиент в main: API token Jira…» — «владелец отклонил: много ручных шагов».
- В, connectors claude.ai через вызов модели — выбран.
- Г, MCP-клиент в main — не выбран.

После этого появились Integrations, где вход уже один на Machine. Довод «много ручных шагов» для Jira ослаб (вывод).
Но решение действует, и новый ADR должен назвать его и сказать, что изменилось.

## 4. Часовая проверка Jira у Assistant-а

| Свойство | Значение | Источник |
|---|---|---|
| Путь | Schedule проверок → вызов Haiku с одним connector-ом claude.ai → items → attention core | `src/main/assistant/sources/connector-check.ts:72-127` |
| Tools | Только чтение: `atlassianUserInfo`, `getAccessibleAtlassianResources`, `searchJiraIssuesUsingJql`, `getJiraIssue` | `src/main/assistant/sources/jira.ts:18` |
| Что ищет | Issues, где человек assignee, reporter или watcher, и упоминания в комментариях | `jira.ts:50-77` |
| Частота | 1 час; от 5 минут до суток; вне рабочих часов спит | `docs/features/assistant.md:357-368`; `src/shared/assistant/schedule/settings.ts:27` |
| Окно | С последнего успеха, с нахлёстом 5 минут; первый раз — сутки | `jira.ts:25`; `connector-check.ts:30` |
| Пределы вызова | До 5 чтений issue, до 8 turns, 8192 output tokens, до 20 000 tokens описаний tools, до 30 items | `jira.ts:34`; `src/main/vendors/claude/connector-check.ts:53-64`; `src/shared/assistant/source-items.ts:13` |
| Неудачи | После 3 подряд интервал удваивается, до суток | `src/main/assistant/schedule/scheduler.ts:59` |
| Хранит | Items 14 дней, расход 8 дней, отметки времени | `docs/adr/0005-worfy-own-state-inventory.md:80-92` |
| Цена | Пишется в учёт расхода Assistant-а; измеренного числа в документах не нашёл | `connector-check.ts:109` |

Может ли sync заменить её (вывод):

- **Да, для Project-ов со связью с Jira.** Чтение без модели бесплатно по Limits и повторяемо. Оно может отдавать items в
  тот же attention core с теми же id `<KEY>#comment-…`, `<KEY>#change-…`, `<KEY>#created`: повторы тогда отсеются.
- **Нет, для остальных.** У человека без Integration остаётся путь через claude.ai.
- Срочность сейчас решает модель («asks the user for something today», `docs/features/assistant.md:375-379`). Sync даст
  факты; смысл текста всё равно оценивает модель, но только на новых комментариях.
- Обе проверки одновременно дадут двойные items, если id не совпадут. Нужно правило: один источник на сайт.

## 5. Опросы и хранилища, которые стоит повторить

| Образец | Что взять | Источник |
|---|---|---|
| PR inbox reader | Поиск раз в 5 минут, подробности только у изменившихся; удвоение паузы до 30 минут; ниже 10 % квоты — стоп до `resetAt`; чтение при открытии не чаще 30 с; повторы 502/503/504 с уменьшением страницы | `src/main/github/inbox.ts:1-75` |
| PR tracker | Цикл 60 с, удвоение до 32 минут, предел поисков за чтение | `src/main/github/prs.ts:1-48` |
| Чтение для Ticket path | Бюджет 30 вызовов `gh` за 5 минут | `docs/features/workflow.md`, «Reading and the GitHub quota» |
| Состояние «что видел» | Только id, sha, время; чужих текстов нет | `src/main/projects/pr-inbox-state.ts`; ADR-0005`:46-50` |
| Сохранённые поиски | `pr-searches.json` — образец для сохранённых JQL | ADR-0005`:61-66` |
| JSON-файл | Схема zod, временный файл и rename, повреждённый файл откладывается | `src/main/storage/json-file.ts:1-15` |
| Журнал только на дозапись | Строка одним `appendFile`; обрыв последней строки учтён | `src/main/autopilot/journal.ts:1-8` |
| Журнал действий | `assistant/journal.json`, 14 дней | `src/main/assistant/actions/journal.ts`; ADR-0005`:110-117` |
| Расписание | ±10 %, предел 10 минут, один запуск после сна | `src/main/assistant/schedule/scheduler.ts:1-65` |
| Состояние связи | Отдельно «нет связи» и «пауза после ошибок» | `src/main/github/github-health.ts` |

Хранилище jira-sync, первый вариант (вывод), всё в `<Project data folder>/jira/`:

| Файл | Содержит | Тексты чужих людей |
|---|---|---|
| `binding.json` | Integration, сайт, проекты, JQL, правила сопоставления | Нет |
| `cursor.json` | До какого времени прочитано, нахлёст, паузы | Нет |
| `snapshot.json` | Ключ, id, статус, время, hash полей на прошлом обмене | Нет: hash вместо текста |
| `outbox.jsonl` | Предложено, показано, отправлено, подтверждено или неизвестно | Только наш исходящий текст |

Снимок с hash показывает «поле изменилось», но не «было → стало». Если нужен показ старого текста, его надо хранить:
это отдельное решение о чужих словах на диске, потому что PR inbox держит их только в памяти.

## 6. Как работа начинается сейчас

### 6.1. Путь

| Шаг | Чем делается | Результат |
|---|---|---|
| Идея | Product Session, только Claude Code и `opus` (`docs/features/product-session.md:9-60`) | Карта темы `docs/product/<topic>/`, в Silent mode — в Workflow folder |
| Факты | Ticket-ы карты `Type: research\|prototype\|grilling\|task` (`harness/bin/TICKETS.md:488-545`), skill `worfy:research` | Файлы темы |
| Черновик | Product Session | `drafts/<epic>.md` |
| Возражения | `worfy:critic` | `docs/product/critic/<epic>-<date>.md`, строка `Critic:` |
| Принятие | Владелец; Orchestrator переносит черновик | `<tickets root>/<epic>/spec.md` |
| Нарезка | `/worfy:to-tickets` | `issues/NN-*.md`, таблица Waves |
| Прогноз | Autopilot, окно Start | Доля недели (6.3) |
| Работа | `/worfy:epic-wave`, Autopilot | PR-ы, Evidence |

Стадии Epic-а в интерфейсе: `/to-spec`, `/wayfinder`, `/to-tickets`, `/implement`, `closed`
(`harness/bin/epic-status:658,682`; `src/shared/workflow/epic-overview.ts:52`). Стадии research или estimate нет.

### 6.2. Куда встаёт «Jira epic → research → estimate → spec»

Место — **между выбором в виде Jira и `spec.md`**, до появления папки Epic-а (вывод):

1. Кнопка «Start work on it» в виде Jira запускает Session с action template. Шаблоны и подстановки описаны в
   `src/shared/projects/action-templates.ts:13`; запуск — `src/main/actions/launch.ts`. Нужна подстановка `{jira}`: такой нет.
2. Main кладёт снимок Jira epic-а в папку темы Product Session. Агент читает файл и не нуждается в write tools Jira.
3. Skill `/worfy:jira-research` пишет `research.md`: что просят, что есть в коде, неясности, риски, вопросы команде.
4. Он же пишет `estimate.md`: разбивка, диапазон, на каких прошлых Epic-ах основан.
5. Человек решает: взять, спросить в Jira, отложить. Вопросы в Jira идут через порцию на отправку (раздел 2).
6. Дальше обычный путь: черновик → critic → принятие → `spec.md` со строкой `Jira:` → `/worfy:to-tickets`.

| Где запускать research | За | Против |
|---|---|---|
| Product Session | Карта, черновики, critic и папка уже есть | Только `opus` и только Claude Code; рассчитана на диалог |
| Обычная Session со skill-ом | Любой Vendor; можно запустить несколько | Нужен новый вид результата |
| Schedule | Ночная оценка новых epic-ов | Без человека: только чтение и строгие границы |

Рекомендация (вывод): обычная Session со skill-ом, результат в формате темы. Тогда Product Session может продолжить ту же тему.

Противоречие, которое надо снять: `harness/skills/to-tickets/SKILL.md:63` предлагает публикацию в «A real issue tracker
(GitHub, Linear, …)», а `harness/bin/TICKETS.md:494-497` говорит «there is no other tracker». Без правки агент с write
tools Jira может сам создать issues в обход порции на отправку (вывод).

### 6.3. Данные для оценки

| Данные | Что дают | Предел | Источник |
|---|---|---|---|
| Epic forecast | Доля 7-дневных Limits на Ticket, p10–p90 по последним 10 Wave-ам | Нужно ≥ 5 измерений и Ticket-ы с номерами Wave; не деньги; все Ticket-ы весят одинаково | `docs/features/run-planning.md:118-178`; `src/shared/autopilot/forecast.ts` |
| Длительность Wave | p90 по последним 10 Wave-ам | Не срок до релиза команды | `src/shared/autopilot/wave-duration.ts:12-20`, `:73-76` |
| Limits ledger | Tokens и доля недели по Ticket-ам, ролям, раундам, моделям | Считает на запрос, ничего не хранит; Codex без доли | `docs/features/limits-ledger.md` |
| Ticket path | Время в каждой Stage, возвраты | Только этот Project | `src/main/flight-recorder/ticket-path-reader.ts` |
| Журналы run-ов | Сырые события | Только эта Machine | `src/main/autopilot/journal.ts` |

Чего нет (вывод): размера Ticket-а как признака, связи «оценка → факт», прогноза по одному описанию. Минимальная честная
оценка — сначала черновая нарезка на N Ticket-ов, затем N × прошлые распределения, с отдельной строкой «ожидание людей»
из Ticket path. Story points нельзя выводить из доли Limits: это разные единицы.

## 7. Места в интерфейсе

| Место | Сейчас | Что нужно для Jira | Источник |
|---|---|---|---|
| Views | Десять значений `ShellView`, реестр кнопок с badge и командой | Вид `jira` | `src/renderer/shell/views.tsx:1-6`, `:41-60`, `:140` |
| Sidebar | Секции Epics, Pull requests, Pipeline и другие | Секция Jira с группами | `src/renderer/shell/sidebar/*Section.tsx` |
| Command palette | Команды View и действий | «Jira», «Start work on Jira epic…» | `src/renderer/palette/commands.ts` |
| Project panel, Needs you | Цель Ask вида `view` — закрытый список `pull-requests, acceptance, schedules` | Новое значение и новый kind | `src/shared/asks/asks.ts:84-87`, `:453`, `:487` |
| Epic overview | Вкладки Overview, Spec, Tickets, Materials, Work; сеть не спрашивает (ADR-0123`:36-38`) | Chip с ключом из файла; живой статус — только из кеша sync | `src/renderer/epic-overview/` |
| Epic frame на Canvas | Рамка Epic-а с меню | Chip с ключом, «Open in Jira» | `docs/features/epic-frames.md:7-88` |
| Project settings | Вкладки `general` и `integrations` | Вкладка или раздел Jira | `src/renderer/shell/ProjectSettings.tsx:168`, `:276-280` |
| Notifications | Таблица событий; слов комментария в тексте нет | Назначили, спросили, конфликт порции | `docs/features/notifications.md:11-59` |

### 7.1. PR inbox как модель

Взять (`docs/features/pr-inbox.md:13-60`): две панели; группы по тому, чей ход; группу решает main; снимок и отметки
«новое»; чтение доступно по `project`/`read`, а черновики и Send — `local` (`src/shared/ipc/pr-inbox.ts:206-332`).

Группы вида Jira (вывод):

| Группа | Что в ней |
|---|---|
| New for this Project | Подходит под JQL и ещё не разобрано |
| Changed in Jira | Связано с Epic-ом или Ticket-ом, и что-то изменилось |
| Ready to send | Порция наших изменений ждёт щелчка |
| Conflict | Поменялось с обеих сторон |
| In work | Связано, расхождений нет |

Отличие от PR inbox: главное действие здесь — разбор порции, а не ответ. Нужен экран «было в Jira → у нас → что сделать».

## 8. Silent mode

Silent mode — режим по умолчанию: файлы workflow лежат вне репозитория, следов работы агентов в нём нет
(`docs/adr/0042-*.md:52-75`). Ветка названа по смыслу изменения, например `fix/lot-withdraw-button`.

Что считается следом (`harness/lib/workflow-traces.cjs:83-104`): `<epic>/NN`, имя Epic-а, `ADR-NNNN`, `Ticket N`, путь
Workflow folder, `.scratch`, `HANDOFF`, подпись Claude.

Я вычислил эти правила (`traceRules`) на примерах для Project-а, где папка Epic-а названа `abc-123`:

| Текст | Результат |
|---|---|
| `XYZ-7: fix` — ключ не совпадает с именем Epic-а | Чисто |
| `feature/ABC-123-login` | Чисто: после ключа идёт дефис, это не отдельное слово |
| `feature/ABC-123` | Отказ: `epic name` |
| `ABC-123: fix login` | Отказ: `epic name`; регистр не важен |
| `ABC-123/45` | Отказ: `epic/NN` и `epic name` |
| `ADR-1234: fix` — проект Jira с ключом `ADR`, четыре цифры | Отказ: `ADR number`, при любом имени Epic-а |
| `TICKET-12: fix` — проект Jira с ключом `TICKET` | Отказ: `ticket number`, при любом имени Epic-а |

Вывод: папку Epic-а нельзя называть ключом Jira. Ключ хранится строкой, имя остаётся смысловым.

Чего не хватает:

- **Настройки имени.** `tickets.branch` в Silent mode — `null` (`harness/profiles/README.md:183`), skill задаёт
  `<kind>/<what-the-change-does>` (`harness/skills/ship-ticket/step-2-silent-branch.md`). Подстановки ключа Jira нет.
  Поля для правила commit или заголовка PR не нашёл. Командам, у которых ключ обязателен, это нужно прежде всей синхронизации.
- **Проверки исходящего в Jira.** Guard смотрит shell и правки файлов, но не MCP
  (`harness/hooks/hooks.json:178`). Комментарий в Jira через tool может унести имя Epic-а или номер Ticket-а.
  Исходящие тексты sync надо проверять теми же правилами, как ответы в PR.
- **Согласия команды.** Сам факт автоматических комментариев виден коллегам. В Silent mode уровень 2 из раздела 2.2
  должен быть выключен по умолчанию.

## 9. Безопасность

| Тема | Сейчас | Следствие для Jira |
|---|---|---|
| Режим новой Session | `bypassPermissions` (`src/shared/agent/settings.ts:57`); без человека — всегда (`src/main/agent/session-settings.ts:102`) | Write tool Integration-а выполнится без вопроса |
| Политика ADR-0098 | Незнакомый tool, включая MCP, → `park` (`src/main/agent/auto-approve/policy.ts:317`) | Действует, только когда Claude Code вообще спрашивает |
| Guard hook | Не видит MCP (`harness/hooks/hooks.json:178`) | Не защита |
| Фильтр Tools | Read only или список | Единственный рабочий тормоз; для Jira предлагать Read only по умолчанию |
| Codex | `approval_mode` на tool есть только у worfy-canvas (`src/main/vendors/codex/mcp.ts:365-376`) | Нужно и для Integrations |
| Masking | Закрывает текст, который даёт worfy; не то, что агент читает сам (`docs/features/masking.md:185-212`) | Снимок epic-а, вставленный main-ом в сообщение, маскируется. Ответ MCP и файл — нет |
| Чужой текст | В проверках помечен как данные (`src/main/assistant/sources/jira.ts:75`) | Нужна та же рамка в skill-е research |
| Личные данные | Проверка ловит e-mail, UUID, token, host (`harness/lib/privacy.cjs`) | id сайта Jira — UUID; в файлах репозитория она на нём сработает |

Главный риск (вывод): описание issue может написать посторонний, например через форму поддержки. Если тот же агент
читает этот текст и имеет write tools, Bash и `bypassPermissions`, инструкция из issue может выполниться. Поэтому:

1. Session для research получает Jira только на чтение, а лучше готовый снимок файлом.
2. Запись делает main, по щелчку или принятому правилу. Агент создаёт только черновик.
3. Без человека Jira доступна только на чтение.
4. Исходящий текст проходит три проверки: следы, личные данные, token-ы.

## 10. Ограничения

| Ограничение | Что требует | Источник |
|---|---|---|
| Главный поток | p99 ≤ 50 мс, ни одного блока > 200 мс; тяжёлый разбор в worker; рассылка ≤ 1 раза в секунду на ключ | `docs/adr/0116-main-thread-budget.md:17-21`, `:69-73`; `test/contract/main-thread-budget.test.ts` |
| Каналы IPC | Отметка `link/project/desktop/local`, у `project` — `read/write` | `src/shared/ipc/channels.ts:28-52`; `test/contract/link-access.test.ts`, `linked-ipc.test.ts`, `main-ipc-wiring.test.ts` |
| Integrations | Есть contract tests и stub OAuth-сервера | `test/contract/integrations-*.test.ts`, `test/fixtures/integrations/oauth-stub.ts` |
| Windows | Скрипты через Node, без `#!`; пути с `\`; права файла secrets | ADR-0054, 0055, 0056, 0071 |
| Документ функции | `docs/features/jira.md`, перевод в `docs/features/ru/`, строка в README | ADR-0088; `test/unit/check-feature-docs.test.ts` |
| Guide | Тема с `en.json`, `ru.json`, `spec.ts`, `Scene.tsx`, `Flow.tsx` и запись в реестре | ADR-0090; `src/shared/guide/registry.ts`; `test/unit/guide-*.test.*` |
| Глоссарий | Новые термины в `CONTEXT.md` | `CONTEXT.md` |
| Harness | Язык-нейтральные skills, tests скриптов, запуск без установленного worfy | `harness/bin/tests` |
| `pnpm lint` | eslint, кириллица, документы функций, личные данные, evidence | `package.json`, script `lint` |

Для tests нужен stub Jira: страницы, 429, истёкший token, запрещённый transition, обрыв после записи. Его нет.

## 11. Что нужно jira-sync: есть, частично, нет

| Потребность | Состояние | Где |
|---|---|---|
| Вход, несколько сайтов и аккаунтов | есть для MCP | `src/main/integrations/`, `src/shared/integrations/` |
| Хранение secrets | есть | `SecretStore`, ADR-0111 |
| Вызов tool из main | частично: proxy есть, публичного метода нет | `src/main/integrations/proxy.ts:404` |
| REST-клиент | нет | новый `src/main/jira/client.ts` |
| Квота и паузы | частично: есть для GitHub | `src/main/github/inbox.ts` |
| Чтение настроек организации: поля, статусы, типы | нет | новый `src/main/jira/schema-reader.ts` |
| Связь Epic/Ticket ↔ issue | нет; файл её стерпит | `harness/bin/ticket`, `harness/bin/epic-status` |
| Сопоставление статусов | нет; Stage вычисляется | `src/shared/workflow/pipeline.ts` |
| Обнаружение изменений | частично: образец «видел» | `src/main/projects/pr-inbox-state.ts` |
| Очередь на отправку | частично: образец черновиков и `submitting` | `src/main/github/pr-review-submit.ts` |
| Запись по правилу | частично: образец Accept | `src/main/schedules/approval.ts` |
| Вид и группы | частично: образец | `src/renderer/pr-inbox/` |
| Needs you, notifications | частично: механизм есть, вида нет | `src/shared/asks/asks.ts`, `src/main/notify.ts` |
| Запуск research | частично: шаблоны действий | `src/shared/projects/action-templates.ts` |
| Оценка до Ticket-ов | нет | сырьё: `src/shared/autopilot/`, `src/main/usage/` |
| Ключ Jira в ветке, commit, PR | нет | `harness/profiles/README.md`, `ship-ticket` |
| Проверка исходящего текста | частично: правила есть, для Jira не вызваны | `harness/lib/workflow-traces.cjs`, `privacy.cjs` |
| Запрет write tools без человека | частично: фильтр Tools | `src/shared/integrations/types.ts:128-140` |
| Лента Assistant-у | частично: attention core | `src/main/assistant/sources/connector-check.ts` |

## 12. Какие решения (ADR) нужны

1. **Как main читает Jira**: через MCP proxy, REST или оба. Пересматривает варианты А и Г ADR-0114.
2. **Что main пишет в Jira и по какому согласию.** Закрытый список записей. Amendment ADR-0002.
3. **Где живёт связь**: строка `Jira:` в Ticket-е и `spec.md`, команда `bin/ticket`, поле `epic-status`.
4. **Кто прав при расхождении**: по полям, а не целиком. Рекомендация: статус и текст работы — worfy; приоритет, срок и
   assignee — Jira; спорное решает человек.
5. **Что хранится на диске**, и хранятся ли чужие тексты. Amendment ADR-0005.
6. **Сопоставление Stage → статус Jira** и что делать, если transition запрещён или требует поле.
7. **Silent mode**: ключ в ветке, commit и PR; имя папки Epic-а; проверка исходящих текстов.
8. **Write tools Integrations** в Session-ах с человеком и без. Дополняет ADR-0098 и ADR-0111.
9. **Стадия research и estimate**: место файлов, условия перехода к spec-у, единицы оценки.
10. **Проверка Jira у Assistant-а**: кто источник, когда есть sync. Amendment ADR-0114.
11. **Linked machine**: что видно на чтение, что доступно только на Machine Project-а.

Пункты 1–5 нужны до первого кода. Остальные можно принимать вместе с их модулем (вывод).

## 13. Пять самых рискованных изменений

| № | Изменение | Почему опасно | Чем снизить |
|---|---|---|---|
| 1 | Запись в Jira из main | Обрыв после записи даёт дубли; transition запускает автоматизацию и письма команде | Отметка перед отправкой, поиск уже отправленного, один запрос без автоповтора, сначала только щелчок |
| 2 | Недоверенный текст Jira у агента с `bypassPermissions` | Инструкция из issue может выполниться | Снимок файлом, Read only, запись только через main |
| 3 | Следы workflow в Jira и ложные отказы guard-а | Команда увидит имена Epic-ов; либо её обычная ветка не пройдёт | Те же правила для исходящего; папку не называть ключом |
| 4 | Изменение шапки Ticket-а и JSON `epic-status` | Две версии Harness и Linked machine читают один формат | Поле optional, запись только `bin/ticket`, test на старый JSON |
| 5 | MCP proxy как источник данных | Чужая форма ответов, нет обработки 429, большие ответы на главном потоке | Отдельный слой со схемами, свои пределы, разбор в worker, предел выборки |

## 14. Предлагаемая нарезка на модули

| Модуль | Пути (новые, если не сказано иное) | Зависит от |
|---|---|---|
| M0. Ключ Jira в именах | поле Profile, `harness/profiles/*`, `harness/skills/ship-ticket/*`, `harness/lib/workflow-traces.cjs` (правка) | — |
| M1. Связь | `harness/bin/ticket`, `harness/bin/epic-status`, `harness/bin/TICKETS.md`, `src/shared/workflow/types.ts` (правки) | — |
| M2. Доступ | `src/main/jira/client.ts`, `health.ts`; публичный вызов в `src/main/integrations/proxy.ts` (правка) | ADR 1 |
| M3. Модель организации | `src/shared/jira/types.ts`, `mapping.ts`; `src/main/jira/schema-reader.ts` | M2 |
| M4. Чтение порциями | `src/main/jira/reader.ts`, `cursor-store.ts`; `src/shared/jira/diff.ts` | M2, M3 |
| M5. Вид Jira | `src/shared/ipc/jira.ts`, `src/main/ipc/jira.ts`, `src/renderer/jira/`, sidebar, palette, Asks | M4 |
| M6. Research и estimate | `harness/skills/jira-research/`, шаблон действия, `src/shared/jira/estimate.ts` | M4; кнопка — M5 |
| M7. Отправка по щелчку | `src/main/jira/outbox.ts`, `send.ts`; `src/shared/jira/outgoing-lint.ts` | M1, M4, M5, ADR 2 |
| M8. Правила отправки | `src/main/jira/rules.ts`, по образцу `src/main/schedules/approval.ts` | M7 |
| M9. Лента Assistant-у | `src/main/assistant/sources/` (правка) | M4 |

Порядок (вывод): M0 и M1 полезны без сети и без спорных решений. M2–M6 дают главный сценарий из brief-а целиком на
чтении. M7 добавляет обмен. M8 стоит начинать, только когда M7 поработал и видно, какие отправки человек подтверждает
всегда одинаково.

## Чего не нашёл или не проверил

- **Не нашёл:** вызов tool Integration-а самим main; REST-клиент Jira; обработку 429 в proxy; поле Profile для ключа
  tracker-а, commit или заголовка PR; отдельное правило прав для write tools Integrations; измеренную цену проверки Jira.
- **Не проверил вживую:** имена и форму ответов tools Atlassian; Ticket `.scratch/worfy-assistant/issues/13-рецепт-jira.md`
  сам отмечает имена tools как «Не проверено вживую».
- **Не проверил:** принимает ли REST Jira token, выданный для MCP. Это вопрос раздела о доступе.
- **По чтению, без запуска:** поведение `epic-status` и `bin/ticket` на строке `Jira:`. Перед реализацией нужны tests.
- **Проверено вычислением одной функции, а не всего guard-а:** таблица следов в разделе 8.
- **Не читал целиком:** ADR-0118 и страницы `link.md`, `human-review.md`, `storage-and-diagnostics.md`, `results.md`:
  смотрел заголовки и нужные места.

## Источники

Все прочитаны 2026-12-23 в дереве `research-jira`, коммит `9d4c335aa`.

1. `CONTEXT.md` — глоссарий.
2. `harness/bin/TICKETS.md`, `harness/bin/ticket`, `harness/bin/epic-status` — формат и его скрипты.
3. `harness/profiles/README.md`, `harness/profiles/draft.schema.json` — Profile.
4. `harness/lib/workflow-traces.cjs`, `harness/lib/privacy.cjs`, `harness/bin/silent-check`, `harness/hooks/hooks.json`.
5. `harness/skills/`: `to-spec`, `to-tickets`, `wayfinder`, `epic-wave`, `ship-ticket`, `connect-project`.
6. ADR: 0002, 0005, 0042, 0098, 0105, 0111, 0112, 0114, 0116, 0118, 0123 в `docs/adr/`.
7. `docs/features/`: `workflow`, `integrations`, `assistant`, `projects`, `run-planning`, `limits-ledger`, `pr-inbox`,
   `product-session`, `epic-overview`, `epic-frames`, `project-panel`, `notifications`, `masking`; частично
   `link`, `human-review`, `storage-and-diagnostics`, `results`, `autopilot`.
8. `src/shared/workflow/`, `src/main/workflow/` — чтение Ticket-ов, Pipeline, Stage.
9. `src/shared/integrations/`, `src/main/integrations/` — каталог, proxy, вход.
10. `src/main/assistant/`, `src/main/vendors/claude/connector-check.ts` — проверка Jira.
11. `src/main/github/`, `src/main/storage/json-file.ts`, `src/main/autopilot/journal.ts`, `src/main/schedules/`.
12. `src/shared/autopilot/`, `src/main/usage/`, `src/main/flight-recorder/` — прогноз и расход.
13. `src/renderer/shell/`, `src/renderer/project-panel/`, `src/shared/asks/asks.ts`, `src/shared/ipc/`.
14. `src/shared/agent/settings.ts`, `src/main/agent/` — режимы и политика прав.
15. `docs/research/2026-11-13-competitors/README.md:670-671` — прошлая идея `worfy-issue-intake`.
