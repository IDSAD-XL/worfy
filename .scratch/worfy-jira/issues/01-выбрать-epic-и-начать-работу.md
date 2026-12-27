# 01: Вид Jira — открыть epic по ключу, начать работу, увидеть story

Type: task
Status: claimed 2026-12-27T09:53Z
Branch: worfy-jira/01
Blocked by: —
Source: [spec.md](../spec.md), «Основной путь», 0–2; «Данные»; «Швы в коде»; «Как проверяем»; «Решения Orchestrator-а»; «Wave-ы», Wave 1

Кто: агент. Глубина review — `high` (чужой текст на диске, список tools чтения). Номера строк — по main `225fe6286`.

**До начала нужны формы ответов Jira.** Orchestrator снимает их один раз на тестовом сайте владельца, очищает от имён и адресов и кладёт в папку,
которую называет бриф. Без них Ticket не начинается: имена tools известны, а формы ответов — только по разделу 12
[исследования](../../../docs/research/2026-12-23-jira-sync/README.md). Агент сам Jira не вызывает.

## Что получает человек

Разработчику дали epic в Jira. Он открывает в worfy вид «Jira», вставляет ключ или адрес, видит задачу и её story и нажимает «Start work». Epic
остаётся в группе In work и после перезапуска. В Jira при этом ничего не записано. «Unlink» удаляет всё, что worfy сохранил.

**К модели в этом Ticket-е не уходит ничего.** Совет, класс и вопросы даёт Ticket 15.

## Что строить

### 1. Вид и экран

- Новая View button «Jira», вид `jira`, нужен открытый Project. Место по умолчанию — зона `rail`, после Pull requests.
- Без включённой Integration «Jira and Confluence» вид говорит об этом и ведёт в Project settings → Integrations. Других настроек перед началом нет.
- **Слева** поле «Key or link», под ним группа **In work**: Jira link-и этого Project-а из `link.json`, без запроса к Jira. Строка: ключ, название,
  статус словами команды, когда менялся. Поле принимает ключ или адрес любой задачи, не только epic-а. Группу Open epics добавит Ticket 03.
- **Справа** название, статус, «Open in Jira», список story, кнопка **Start work**. После неё — тот же список story и «Unlink». О Triage экран не
  говорит, и кнопок Ticket-ов 15, 05 и 08 нет: кнопка появляется с тем Ticket-ом, который заставляет её работать.
- Epic узнаём по уровню типа, а не по имени. Нет такого уровня — подходит любая задача с детьми. «Закрыто» узнаём по категории статуса, показываем
  слова команды.
- «Unlink» перед удалением говорит, что исчезнет, и удаляет папку этого Jira link-а целиком.
- Компоненты только свои: `src/renderer/theme/` и `src/renderer/theme/kit/`. Родных select, checkbox и radio нет. Отступы проверь на снимках в обеих темах.

### 2. Чтение Jira

- Приложение вызывает tools из main через Integration Project-а. Нужен открытый метод рядом с закрытым `callTool`: он отдаёт ответ или вид отказа, а не
  текст для модели, и имеет короткий предел времени (общий предел — 10 минут).
- **Закрытый список из пяти tools:** `getAccessibleAtlassianResources`, `searchJiraIssuesUsingJql`, `getJiraIssue`, `listJiraIssueComments`,
  `getConfluenceContent`. Любое другое имя клиент отклоняет до сети. `getConfluenceContent` здесь не вызывается, его берёт Ticket 03.
- Один сайт Jira на Integration. Поиск отдаёт страницы: `nextPageToken` и `isLast`. Время в JQL — в минутах до «сейчас», не датой: дату Jira читает в
  часовом поясе профиля.
- Форму каждого ответа проверяет zod в одном файле. Незнакомая форма — отказ, а не догадка; старый snapshot остаётся цел.
- Комментарии — из первого ответа `listJiraIssueComments`. Остальные страницы — Ticket 03.
- Сбой — пока одной строкой с кнопкой «Try again».

### 3. Данные

Папка — `<Project data folder>/jira/`, вне репозитория, в Full mode и в Silent mode. `<id>` — id задачи Jira, а не ключ: ключ меняется при переносе.

| Файл | Что в нём | Текст команды | Кто пишет |
|---|---|---|---|
| `settings.json` | id Integration, id и адрес сайта, выключенные поля по проектам Jira, необязательная отметка «Read only уже поставлен» | нет | 01, поля — 03, отметку — 04 |
| `epics/<id>/link.json` | ключ, название для In work, имена Epic-ов, время «Plan it», решение «Not now» и причина | только название | 01, 15, 08 |
| `epics/<id>/snapshot.json` | последнее прочитанное | да | 01, 03 |

- Чтение и запись файлов — `src/main/jira/store.ts`; остальные файлы папки (`base.json`, `placeholders.json`, `scoping.json`) добавляют в него Ticket-ы 15,
  05, 09 и 08.
- У каждого файла поле `version`. Запись — `writeJsonFile`; файл с незнакомой версией не перезаписывается.
- **Удаление Project-а из worfy удаляет `jira/`.** Сейчас `remove` оставляет папку данных, кроме картинок Card. Папку, которую Windows держит
  открытой, удаляет следующая попытка; Project из списка уходит в любом случае.

### 4. Места, которые нужны следующей Wave

Ticket-ы 15 и 04 идут одновременно и не делят файлов. Поэтому заведи здесь:

- `src/shared/jira/state.ts` — тип состояния вида, и `src/renderer/jira/JiraState.tsx`, который его рисует. Оба подключены в канал и в `JiraView.tsx`.
  Дополняет их только Ticket 04.
- `src/main/jira/link.ts` — Start work, Unlink и сбор состояния вида. Правит его только Ticket 04 («Read only» при первом Start work).
- `src/main/ipc/jira.ts` вызывает `link.ts`; сюда Ticket 15 добавляет запуск Triage после Start work. `JiraView.tsx`, `src/shared/ipc/jira.ts` и `store.ts` правит
  тоже он.

### 5. Linked machine до Ticket-а 14

Все каналы `jira.*` помечены `local`. Такой канал в окне, которое показывает Linked machine, идёт в main **своей** Machine
(`src/renderer/ipc.ts:6-12`), а не к Project-у на экране. Поэтому в таком окне вид закрыт: говорит, что Jira пока открывается только на Machine Project-а, и ни
одного канала не вызывает.

## Размер

Оценка — 900–1050 строк исходного кода: клиент и схемы 300, snapshot, файлы и link 300, каналы 150, экран 230, метод proxy и View button 60. Если план
выходит заметно больше 1000, скажи Orchestrator-у до кода; сам объём не режь.

## Чего здесь нет

- Запросов к модели, Masking, Triage, `base.json` — Ticket 15. Открытие epic-а не обещает разбора.
- Группы Open epics, страниц Confluence, всех комментариев, своих полей команды — Ticket 03.
- Таблицы сбоев, очереди, пауз и «Read only» — Ticket 04. Опроса — 06. Linked machine — 14.
- Записи в Jira, REST, Jira Data Center, картинок и вложений: их нет во всей первой версии.

## Где в коде

- `src/main/integrations/proxy.ts` — `callTool` `:408`, `withConnection` `:444`, `Failure` `:229`, общий предел `:175`
- `src/shared/jira/` (новая: типы, `state.ts`), `src/main/jira/` (новая: `client.ts`, `snapshot.ts`, `store.ts`, `link.ts`)
- `src/shared/ipc/jira.ts`, `src/main/ipc/jira.ts` (новые)
- `src/renderer/jira/` (новая: `JiraView.tsx`, `JiraState.tsx`)
- `src/renderer/shell/views.tsx` — `VIEWS` `:144`; `src/renderer/shell/Toolbar.tsx` — `ShellView` `:26`; `src/renderer/shell/AppShell.tsx`
- `src/shared/layout/view-buttons.ts` — `VIEW_BUTTON_IDS` `:13`, `DEFAULT_VIEW_BUTTONS` `:25`: сохранённая раскладка из семи кнопок должна получить восьмую
- `src/main/projects/store.ts` — `remove` `:337`
- `test/fixtures/jira/` (новая: очищенные ответы с датой снятия и fake MCP server)
- Read only: что переиспользовать:
  - `src/main/assistant/sources/jira.ts` — список tools `:19`, время в минутах `:54`; саму проверку Assistant-а не трогаем
  - `src/main/storage/json-file.ts:152` — `writeJsonFile`
  - `test/fixtures/integrations/service-stub.ts` — вход, отзыв token-а, забытая сессия, ответ с заданным HTTP status

## Готово, когда

Каждый test красный без своего изменения; в «Итог» — какой mutant это показал.

- [ ] Contract test на fake MCP server: путь «ключ → Start work → Unlink» не вызвал ни одного tool-а вне списка чтения; чужое имя клиент
      отклоняет до сети; ни одного запроса к модели нет.
- [ ] Contract test: Start work сохранил link и snapshot; после перезапуска epic стоит в In work, и для этой строки Jira не вызвана.
- [ ] Contract test: Unlink удаляет папку Jira link-а целиком, соседний link цел; удаление Project-а удаляет `jira/`.
- [ ] Contract test: в репозиторий Project-а ничего не записано (ADR-0005); незнакомая форма ответа не трогает старый snapshot; файл с незнакомой
      версией не перезаписан.
- [ ] Unit test: адрес задачи и ключ разбираются одинаково; epic узнаётся по уровню, «закрыто» — по категории.
- [ ] Unit test раскладки: по умолчанию Jira стоит в `rail` после Pull requests; сохранённая раскладка из семи кнопок получает восьмую.
- [ ] Component test: вид без Integration, в окне Linked machine, In work, story после Start work, перечень перед Unlink; кнопок Triage, Research и
      Plan нет; снимки в обеих темах посмотрены.
- [ ] `test/unit/link-access.test.ts`: каждый канал `jira.*` помечен `local`.
- [ ] e2e: открыть epic по ключу и нажать Start work (fake MCP server). Triage добавит Ticket 15, изменение — Ticket 06.
- [ ] Замер разбора большого ответа Jira: главный поток не занят дольше p99 50 мс (ADR-0116); иначе разбор уходит в worker.
- [ ] `pnpm lint`, `pnpm typecheck`, `pnpm test` — exit 0; `ci-ok` зелёный на head PR.
