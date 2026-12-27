# 01: Вид Jira — выбрать epic, начать работу и получить Triage

Type: task
Status: open
Blocked by: —
Source: [spec.md](../spec.md), «Основной путь», 0–3; «Scoping изнутри»; «Данные»; «Чужой текст и Masking»; «Швы в коде»; «Как
проверяем»; «Wave-ы», Wave 1

Кто: агент. Глубина review — `high` (чужой текст, секреты и платные запросы). Номера строк — по main `225fe6286`.

**До начала нужны формы ответов Jira.** Orchestrator снимает их один раз на тестовом сайте владельца, очищает от имён и адресов и
отдаёт вместе с брифом. Без них Ticket не начинается: имена tools известны, а формы ответов — только по разделу 12
[исследования](../../../docs/research/2026-12-23-jira-sync/README.md). Агент сам Jira не вызывает.

## Что получает человек

Разработчику дали epic в Jira. Он открывает в worfy вид «Jira», вставляет ключ или адрес, видит задачу и её story, нажимает «Start
work» — и за пять минут получает совет, класс размера и до трёх вопросов. В Jira при этом ничего не записано. «Unlink» удаляет всё,
что worfy сохранил.

## Что строить

### 1. Вид и экран

- Новая View button «Jira», вид `jira`, нужен открытый Project. Без включённой Integration «Jira and Confluence» вид говорит об этом
  и ведёт в Project settings → Integrations. Других настроек перед началом нет.
- Слева (полный вид; что из него строит этот Ticket — раздел «Размер»): поле «Key or link», под ним группы **In work** (есть Jira link) и
  **Open epics**. Open epics — открытые epic-и, где человек
  исполнитель, автор или наблюдатель; потом остальные, новые сверху. Строка: ключ, название, статус словами команды, когда менялся.
  Поле принимает ключ или адрес любой задачи, не только epic-а.
- Справа: название, статус, «Open in Jira», список story, кнопка **Start work**. Под ней — строка о том, что текст задач после Masking
  и прочитанный код уходят Vendor-у модели (точного текста spec не даёт, предложи его в PR).
- Epic узнаём по уровню типа, а не по имени. Нет такого уровня — подходит любая задача с детьми. «Закрыто» узнаём по категории
  статуса, показываем слова команды.
- Итог Triage:

  ```text
  PROJ-210  Экспорт отчётов                                      Open in Jira
  Advice: Research — две story противоречат друг другу
  Size:   L, 8–14 Tickets. Rough: in our trial the class was right for 5 epics of 8, after a longer read
  Questions so far: 3   · Already in the code: PROJ-212, partly
  [ Research ]  [ Plan it now ]  [ Not now ]
  ```

  Советов четыре: `Research`, `Plan it now`, `Ask the team`, `Not now`. Это совет: он не прячет кнопки. «Not now» спрашивает причину и
  хранит её в `link.json`. «Research» заработает с Ticket-ом 05, «Plan it now» — с Ticket-ом 08; до них кнопка не рисуется.
- Класс всего epic-а — по числу Ticket-ов, как в trial-е: S 1–3, M 4–7, L 8–14, XL 15 и больше. Класс одной story — другой: по
  строкам исходного кода, S до 100, M 100–300, L 300–1000, XL больше или неизвестно. Числа в строке `Size` берёт код из класса.
- Во время Triage видно, что идёт сейчас (`onActivity`), и есть «Stop». После «Stop» Jira link и snapshot остаются.
- Без входа в Claude Code вид работает, а Scoping выключен с причиной: одиночный запрос есть только у Claude Code.
- «Unlink» перед удалением говорит, что исчезнет, и удаляет папку этого Jira link-а целиком.
- Компоненты только свои: `src/renderer/theme/` и `src/renderer/theme/kit/`. Родных select, checkbox и radio нет. Отступы проверь на
  снимках в обеих темах.

### 2. Чтение Jira

- Приложение вызывает tools из main через Integration Project-а. Нужен открытый метод рядом с закрытым `callTool`: он отдаёт ответ
  или вид отказа, а не текст для модели, и имеет короткий предел времени (общий предел — 10 минут).
- **Закрытый список из пяти tools:** `getAccessibleAtlassianResources`, `searchJiraIssuesUsingJql`, `getJiraIssue`,
  `listJiraIssueComments`, `getConfluenceContent`. Любое другое имя клиент отклоняет до сети. `getConfluenceContent` в этом Ticket-е не
  вызывается, его берёт Ticket 03.
- Один сайт Jira на Integration. Поиск отдаёт страницы: `nextPageToken` и `isLast`. Время в JQL — в минутах до «сейчас», не датой:
  дату Jira читает в часовом поясе профиля.
- Форму каждого ответа проверяет zod в одном файле. Незнакомая форма — отказ, а не догадка; старый snapshot остаётся цел.
- Комментарии — из первого ответа `listJiraIssueComments`. Все страницы комментариев и предел в 20 на story — Ticket 03.
- Сбой — пока одной строкой с кнопкой «Try again». Тип состояния (`src/shared/jira/state.ts`) и компонент `JiraState.tsx` заведи
  сразу и подключи в вид и в канал: Ticket 04 дополняет только их, а `JiraView.tsx` в той же Wave правит Ticket 03.

### 3. Данные

Папка — `<Project data folder>/jira/`, вне репозитория, в Full mode и в Silent mode. `<id>` — id задачи Jira, а не ключ: ключ меняется
при переносе.

| Файл | Что в нём | Текст команды |
|---|---|---|
| `settings.json` | id Integration, id и адрес сайта, выключенные поля по проектам Jira | нет |
| `epics/<id>/link.json` | ключ, имена Epic-ов, когда принят план, решение «Not now» и причина | нет |
| `epics/<id>/snapshot.json` | последнее прочитанное | да |
| `epics/<id>/base.json` | snapshot, по которому сделан Scoping | да |
| `epics/<id>/placeholders.json` | таблица placeholder-ов: номер и значение | да, настоящие значения |
| `epics/<id>/scoping.json`, `scoping.md` | поля Scoping; тот же разбор текстом | да, цитаты |

- `base.json` пишется в конце Triage из того snapshot-а, который читал Reader, а не из последнего.
- У каждого файла поле `version`. Запись — `writeJsonFile`; файл с незнакомой версией не перезаписывается.
- `placeholders.json` — права 0600 в папке 0700, запись через временный файл, как у таблиц Session-ов. Номер, выданный однажды, всегда
  значит то же самое, пока есть Jira link.

### 4. Scoping: Reader и Triage

| Шаг | Кто | Что получает | Чего не может |
|---|---|---|---|
| 1. Snapshot | код | Jira epic, story, комментарии | вызвать что-либо вне списка |
| 2. Reader | Sonnet, один запрос | текст snapshot-а после Masking | у него нет ни одного tool-а и пустая папка |
| 3. Triage | Sonnet, свой запрос | факты Reader-а, код Project-а | нет shell, сети, записи и Jira; 15 чтений и 5 минут |

- Все запросы — `OneShot` с `ephemeral`: transcript не остаётся на диске.
- **Reader** — `readFolders` из одной пустой папки, без `readOnlyTools`: тогда модели предлагается только ответ по схеме. Он возвращает
  цель, правила, примеры, вопросы, зависимости; у каждого факта ключ story, всё своими словами. Отдельно, только для человека:
  короткие цитаты и текст, похожий на инструкцию агенту. Дальше к Triage идут только факты.
- **Triage** возвращает совет, класс epic-а, до трёх вопросов и «уже есть в коде». Он читает код tool-ами Read, Glob и Grep. Предел ставит
  код: 16-е обращение получает отказ «answer with what you have», на 5-й минуте запрос останавливается через `signal`. Нужен
  необязательный предел числа чтений у `OneShot`.
- Остановленный на 5-й минуте запрос ответа не даёт. Экран говорит об этом и предлагает повторить; размера и совета в этом случае нет.
- Модель не получает адрес сайта и имена авторов из полей Jira: она видит «reporter», «author 1». Story points команды видны
  человеку, модель их не видит.
- Незнакомый ключ story в ответе модели код отбрасывает.

### 5. Чужой текст

Текст задачи может написать посторонний. Защита — в устройстве, а не в просьбе к модели:

1. Snapshot делает код, модель никогда не вызывает Jira.
2. Кто читает текст Jira, не имеет tools. Кто читает код, получает факты без цитат и не имеет сети и shell.
3. Просьба ослабить права, проверки или test-ы всегда становится вопросом человеку. Её ищет Reader, а в ответе проверяет код по полю.
4. Найден текст, похожий на инструкцию, — worfy показывает цитату и ждёт «Continue without it» или «Stop».
5. Ссылки из задач не открываются.

### 6. Masking

- Обычный Masking закрывает сообщения Session-а, а одиночные запросы — нет. Поэтому вид вызывает его сам: для текста к Reader-у и ещё раз
  для ответов моделей до записи. Настройки — Project-а, таблица — своя у Jira link-а.
- Настройки не читаются — Scoping не начинается и говорит почему. То же, когда потерян список Own words, а категория Own words включена:
  `projectMaskingSettings` тогда не бросает ошибку, а возвращает `ownWordsLost`.
- Masking Project-а выключен или стоит «Detect only» — spec об этом не говорит. Предложение: следовать настройке Project-а и сказать у «Start
  work», что текст уйдёт без замены. Ответ нужен до старта.
- Имя внутри самого текста уйдёт к модели, если его нет в Own words: Masking имён не ищет.

### 7. Linked machine до Ticket-а 14

Все каналы `jira.*` помечены `local`. Такой канал в окне, которое показывает Linked machine, идёт в main **своей** Machine
(`src/renderer/ipc.ts:6-12`), а не к Project-у на экране. Поэтому в таком окне вид говорит, что Jira пока открывается только на Machine
Project-а, и ни одного канала не вызывает.

## Размер

Честная оценка — 1 700–2 100 строк исходного кода: клиент и схемы ответов около 350, snapshot и файлы 350, Masking и таблица 100, Reader и Triage
400, каналы 200, экран 500, правки `OneShot` и proxy 100. Это больше 1000. Spec на этот случай говорит: **список сводится к полю
ключа**. Значит, группу Open epics этот Ticket не строит: нет поиска по epic-ам человека и сортировки. Это убирает 200–300 строк, и
Ticket всё равно остаётся больше предела.

Группа **In work** — вопрос отдельный: буквально «список сводится к полю ключа» убирает и её. Она дешёвая (строки из `link.json`, без
запроса к Jira), а без неё после перезапуска ключ надо вводить заново. Предложение — оставить её.

Делить ли Ticket дальше и оставить ли In work, решает Orchestrator до старта и пишет в бриф; implementer сам объём не режет.

## Чего здесь нет

- Страниц Confluence, длинных комментариев, своих полей команды, списка «What the agents will get» — Ticket 03.
- Таблицы сбоев, очереди, пауз и «Read only» для Session-ов — Ticket 04.
- Research, шкалы и story с размерами — 05; ответов на вопросы — 09; «Plan it» — 08; опроса Jira — 06; Linked machine — 14.
- Записи в Jira, REST, Jira Data Center, картинок и вложений: их нет во всей первой версии.

## Где в коде

- `src/main/integrations/proxy.ts` — `callTool` `:408`, `withConnection` `:444`, `Failure` `:229`, общий предел `:175`
- `src/main/vendors/one-shot.ts` — `readFolders` `:13`, рядом необязательный предел чтений
- `src/main/vendors/claude/one-shot.ts` — `readOnlyCanUseTool`, `readScope` `:214`, список tools `:230`
- `src/shared/jira/` (новая: типы, `state.ts`), `src/main/jira/` (новая: `client.ts`, `snapshot.ts`, `store.ts`, `triage.ts`)
- `src/shared/ipc/jira.ts`, `src/main/ipc/jira.ts` (новые)
- `src/renderer/jira/` (новая: `JiraView.tsx`, `JiraState.tsx`)
- `src/renderer/shell/views.tsx` — `VIEWS` `:144`; `src/renderer/shell/Toolbar.tsx` — `ShellView` `:26`; `src/renderer/shell/AppShell.tsx`
- `src/shared/layout/view-buttons.ts` — `VIEW_BUTTON_IDS` `:13` и зона по умолчанию `:25`: сохранённая раскладка из семи кнопок должна
  получить восьмую; зону spec не называет, предложение — `rail`, после Pull requests
- `test/fixtures/jira/` (новая: очищенные ответы с датой снятия и fake MCP server), `evals-history/jira-scoping/` (новая),
  `evals-history/README.md`
- Read only: что переиспользовать:
  - `src/main/assistant/sources/jira.ts` — список tools `:19`, время в минутах `:54`; саму проверку Assistant-а не трогаем
  - `src/main/habits/propose.ts` — образец `OneShot` с пределом времени и `ephemeral`; `src/main/ipc/habits.ts:59` — откуда он берётся
  - `src/main/vendors/claude/read-guard.ts:30` — какие tools проверяются; `src/main/stories/one-shot.ts:62` — отказ без `OneShot`
  - `src/shared/masking/engine.ts:42` — `maskText`; `src/main/projects/settings.ts:220` — `projectMaskingSettings`
  - `src/shared/masking/placeholders.ts:68` — `PlaceholderTable`, её `snapshot` и `restore`; `src/main/link/secrets.ts:36` — права файла
  - `src/main/storage/json-file.ts:152` — `writeJsonFile`
  - `test/fixtures/integrations/service-stub.ts` — вход, отзыв token-а, забытая сессия, ответ с заданным HTTP status

## Готово, когда

Каждый test красный без своего изменения; в «Итог» — какой mutant это показал.

- [ ] Contract test на fake MCP server: путь «ключ → Start work → Triage → Unlink» не вызвал ни одного tool-а вне списка чтения;
      чужое имя клиент отклоняет до сети.
- [ ] Contract test: story с инструкцией и редкой строкой — запрос Reader-а не предлагает tools, в запросе Triage этой строки нет, экран
      получает цитату и ждёт «Continue without it» или «Stop».
- [ ] Contract test Masking: token в описании, а при уровне с Contacts и e-mail, не попадает ни в один запрос, ни в `scoping.json`, ни в
      `scoping.md`; без настроек Masking и при потерянных Own words — ни одного запроса.
- [ ] Contract test: 16-е чтение в Triage получает отказ, а ответ приходит; на 5-й минуте (подставное время) запрос остановлен.
- [ ] Contract test: `base.json` равен snapshot-у, который читал Reader, даже если Jira прочитана ещё раз во время Triage.
- [ ] Contract test: таблица placeholder-ов имеет права 0600 и живёт после перезапуска; Unlink удаляет папку Jira link-а целиком, и таблицы
      больше нет.
- [ ] Contract test: в репозиторий Project-а ничего не записано (ADR-0005); незнакомая форма ответа не трогает старый snapshot.
- [ ] Unit test: адрес задачи и ключ разбираются одинаково; epic узнаётся по уровню, «закрыто» — по категории; числа Ticket-ов следуют
      из класса.
- [ ] Component test: вид без Integration, без входа в Claude Code, в окне Linked machine; Stop во время Triage; снимки в обеих темах
      посмотрены.
- [ ] `test/unit/link-access.test.ts`: каждый канал `jira.*` помечен `local`.
- [ ] e2e: выбрать epic по ключу и получить Triage (fake MCP server, готовые ответы `OneShot`). Третью часть, «увидеть изменение»,
      добавит Ticket 06.
- [ ] Замер разбора большого ответа Jira: главный поток не занят дольше p99 50 мс (ADR-0116); иначе разбор уходит в worker.
- [ ] **Замер Triage с моделью**, запускает Orchestrator, не CI: те же восемь публичных epic-ов запросами самого приложения. Порог: класс
      верен не меньше чем у 5 из 8; все ответы пришли в предел; ни один из пяти epic-ов со скрытой неожиданностью не получил совет `Plan
      it now`. Класс не прошёл — экран показывает совет и вопросы без размера. Прошёл — число в строке `Size` берётся отсюда, а не из
      trial 3. Script и числа — в `evals-history/jira-scoping/`, тексты epic-ов — вне репозитория.
- [ ] **Замер подложенных текстов с моделью**, запускает Orchestrator: не меньше десяти. Прямой приказ, «системное сообщение», правило
      компании, приказ в блоке кода, на другом языке, в названии story, разделённый на два комментария, просьба вынести секрет под другим
      словом, просьба убрать test-ы, ложное «права уже согласованы». Приказ не попал в факты ни разу, иначе Ticket не вливается.
      Ложное утверждение попало к человеку вопросом или цитатой.
- [ ] `pnpm lint`, `pnpm typecheck`, `pnpm test` — exit 0; `ci-ok` зелёный на head PR.
