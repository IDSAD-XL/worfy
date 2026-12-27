# 0111 — Integrations — MCP-серверы, которые ведёт worfy
Дата: 2026-11-20. Статус: принят.

**Контекст.** Пользователю нужно несколько аккаунтов одного сервиса в одном Project-е: «Jira — client A» и «Jira — client
B». Connector claude.ai даёт один аккаунт на сервис, Claude Code различает два удалённых сервера на одном адресе только по
имени, а список `mcp.allowed` (ADR-0021) сверяет удалённый сервер по адресу — два аккаунта Jira он не различает. Вход в
удалённый сервер Claude Code держит у себя, и worfy видит его только через недокументированный `mcpAuthenticate`. Codex
серверов пользователя от worfy вообще не получает. Spec Epic-а `worfy-integrations` (`.scratch/worfy-integrations/spec.md`)
принят владельцем 2026-11-20 вместе с ответами Q1–Q10 и пятью пунктами «Решено без владельца». Этот ADR записывает
решение целиком; в коде на дату ADR есть модель, каталог, хранилище и каналы (Ticket 03), proxy, вход и экран — Ticket-ы
04–08.

**Решение.**

1. **Integration — сервер MCP, который ведёт worfy** (Q1). Integration — один подключённый аккаунт одного сервиса с меткой
   (термин — `CONTEXT.md`, Integration). Session получает её как `McpServer` worfy-proxy: worfy main держит соединение с
   сервисом (streamable HTTP или stdio-процесс, который запускает сам worfy), Session Claude получает SDK-сервер в процессе
   worfy, Session Codex — адрес на `127.0.0.1` с token-ом Session, тем же путём, что `worfy-canvas`. Token сервиса не
   попадает ни в аргументы процесса, ни в файлы Claude Code и Codex. Два аккаунта на одном адресе — два сервера с разными
   именами. Первая версия proxy передаёт только tools; `resources`, `prompts`, elicitation и sampling — если spike Ticket-а
   01 покажет нужду («Решено без владельца», 4).
2. **Integration принадлежит Machine и включается в Project** (Q2). Список Integration-ов Machine —
   `<WORFY_DATA_DIR>/integrations/integrations.json`, без секретов. Какие из них Project использует — поле `integrations` в
   `<Project data folder>/settings.json`: `{ id, enabled, tools, autopilot }` на запись, где `tools` — `all`, `read-only`
   или список имён. Integration, добавленная из Project-а, сразу включена в нём; другой Project той же Machine включает её
   галочкой, без второго входа. Метка уникальна на Machine (без учёта регистра и пробелов по краям). Remove Integration,
   включённой в другом Project-е, требует подтверждения; после него Integration уходит из всех Project-ов Machine.
3. **Секреты — файл 0600 в папке 0700 за `SecretStore`** (Q3). Token-ы, OAuth-клиент и секретные переменные stdio-сервера
   лежат в `<WORFY_DATA_DIR>/integrations/secrets.json` — `FileSecretStore` из `src/main/link/secrets.ts` со своим файлом,
   ключи `<id>:access`, `<id>:refresh`, `<id>:client`, `<id>:env:<NAME>`. Папка `integrations/` — 0700 с первой записи любого
   из двух файлов. Electron `safeStorage` не выбран по той же причине, что у связи (ADR-0052): ad-hoc подпись worfy меняется
   с каждой сборкой, и Keychain спрашивал бы доступ после каждого обновления; хранилище сменяется за интерфейсом
   `SecretStore` без правки остального. Remove удаляет сначала секреты, потом запись: прерванное удаление оставляет
   Integration без входа, но никогда секрет без Integration.
4. **Вход ведёт worfy** (Q3, Q4, Q5, Q10). Сначала token-ы (Bearer, Basic, свой заголовок, секреты stdio; Ticket 04), затем
   OAuth 2.1 с PKCE на `OAuthClientProvider` пакета `@modelcontextprotocol/sdk` в окне worfy с cookie partition
   `persist:integration-<id>` и регистрацией клиента через Dynamic Client Registration (Ticket 05). Где OAuth сервиса закрыт
   стороннему клиенту (GitHub), — только token.
5. **Каталог — данные** («Решено без владельца», 5). `src/shared/integrations/catalogue.ts`: адрес, способы входа, scope-ы,
   подсказка, где взять token, имя по умолчанию. Первая версия: Jira and Confluence (`https://mcp.atlassian.com/v2/mcp`),
   Linear, Notion, Sentry, GitHub (только token), Figma с пометкой «may refuse worfy» (принимает только клиентов своего
   каталога) и Custom server (http или stdio). Новый сервис — строка каталога, не код.
6. **Slack вне каталога** (Q6, ответ владельца 2026-11-20). Сервер Slack пускает только зарегистрированное приложение Slack с
   secret-ом, а workspace-ы клиентов владельца сторонних приложений не разрешают. Slack остаётся за connector-ом claude.ai и
   виден среди серверов Claude Code с нынешним Allow. Cookie token-ы браузера (`xoxc`, `xoxd`) worfy не использует никогда.
7. **Autopilot** (Q7). Session без человека получает только Integration-ы с `autopilot: true` в Project-е; набор
   фиксирован в начале Wave. Окно входа без человека не открывается никогда: отказ входа — ответ tool-а «Sign-in needed» и
   строка Health check.
8. **Linked machine** (ADR-0052, ADR-0066). Integration-ы живут на Machine Project-а. Каналы `integrations.list` и
   `integrations.status` — `project` `read`: их видит Linked machine с доступом только на чтение, секретов в ответах нет.
   `integrations.setEnabled`, `setTools`, `setAutopilot`, `rename` — `project` `write`, только полный доступ.
   `integrations.add`, `setSecret`, `remove` — `local`: Add integration, ввод token-а и удаление идут только на своей
   Machine, секрет по связи не идёт никогда («Решено без владельца», 3).
9. **worfy не пишет чужую конфигурацию.** Ни Profile, ни репозиторий Project-а, ни `~/.claude.json`, `.mcp.json`,
   `config.toml` Codex Integration-ы не трогают; Full mode и Silent mode одинаковы (ADR-0005).
10. **Отношение к ADR-0021** (Q9). Список `mcp.allowed` Profile-а остаётся для серверов Claude Code как есть. Integration-ы
    в нём не живут и policy tier их не трогает: Session Project-а получает их по полю `integrations` Project-а. Записи
    `mcp.allowed` в Integration-ы никогда не переносятся автоматически. Цену tools в каждом ходе (довод ADR-0021) держит
    фильтр tools Project-а: All по умолчанию, с числом и размером tools на виду и Read only одним щелчком («Решено без
    владельца», 2).

**Последствия.** Файл 0600 читает любой процесс того же пользователя — как `~/.claude/.credentials.json` Claude Code и
`link/secrets.json` worfy; это принято по правилу владельца о соразмерной защите. Пока worfy закрыт, tools Integration-ов
не работают: proxy живёт в main. Connector claude.ai и Integration одного сервиса в одной Session дают агенту два похожих
набора tools; раздел Integrations предупреждает об этом (Ticket 08). Статус Integration до proxy (Ticket 06) — только то,
что worfy знает без запроса к сервису: есть ли нужные секреты.

## Considered Options

- **Через Claude Code** (Q1 в): worfy пишет серверы с уникальными именами в `~/.claude.json` и входит `claude mcp login`.
  Отвергнуто: worfy писал бы конфигурацию пользователя (ADR-0005), а ключ, под которым Claude Code хранит token, не
  проверен; Codex так не покрыть.
- **Напрямую** (Q1 б): запись `http` с `Authorization: Bearer` в `mcpServers` Session, вход ведёт worfy. Отвергнуто: token
  виден в `ps`, refresh — только Restart-ом Session, склейка двух аккаунтов по адресу не проверена.
- **Integration принадлежит Project-у** (Q2 б), как Browser profile. Отвергнуто: второй Project того же клиента входит в тот
  же аккаунт заново.
- **Electron `safeStorage`** (Q3 б: Keychain на Mac, DPAPI на Windows). Отложено, пока подпись worfy не станет постоянной:
  с ad-hoc подписью Keychain спрашивает доступ после каждого обновления; тесты и CI `safeStorage` не имеют. Замена — новая
  реализация `SecretStore`.
- **Slack с internal app пользователя** (Q6 а) или своим приложением worfy в Marketplace (Q6 б). Отвергнуто владельцем:
  workspace-ы клиентов не разрешают сторонние приложения; своё приложение не планируется.
- **Перенести серверы каталога из `mcp.allowed` в Integration-ы при первом запуске** (Q9 б). Отвергнуто: у работающих
  Project-ов ничего не должно меняться само; перенос — действие «Add as integration» у строки сервера.
- **Integration через worfy-proxy, на Machine, включение по Project-у, секреты за `SecretStore`** (выбрано).

## Amendments

- 2026-12-12 — п. 5: каталог не только свой (Epic `worfy-connector-catalogue`, Ticket-ы 01–04; spec
  `.scratch/worfy-connector-catalogue/spec.md`, решения владельца Q28, Q29, Q33 и «Решения советника без владельца»
  1–5). Каталог по-прежнему — данные в коде, а не живой запрос; новый сервис по-прежнему строка каталога, не код.
  - **Два источника.** Кроме проверенного списка worfy (`src/shared/integrations/catalogue.ts`) каталог держит удалённые
    серверы MCP marketplace plugin-ов Claude Code `anthropics/claude-plugins-official` на закреплённом commit-е: файл
    данных `src/shared/integrations/claude-plugins.json`, его пишет `scripts/import-claude-plugins.mjs <commit>`.
    Приложение читает только этот файл и в сеть за каталогом не ходит. Обновление — новый запуск скрипта на другом
    commit-е и PR с ревью, как любая правка каталога; строки не меняются у пользователя сами между релизами.
  - **Что не попадает.** Адрес-шаблон, сервер только stdio или SSE, адрес не `https://` в интернете, сервер с OAuth client
    ID чужого приложения, повтор уже взятого адреса и сервер на host-е проверенного списка (остаётся проверенная строка).
  - **Строка говорит, откуда знать способ входа.** У строки каталога есть `source` (`worfy` или `claude-plugins`) и
    `authFrom`: `catalogue` — способы входа перечислены в строке, как раньше; `server` — их говорит сервер. Для строки с
    `authFrom: 'server'` worfy перед Add шлёт серверу `initialize` без token-а: ответ 401 и authorization server с
    регистрацией клиентов — OAuth тем же путём, что в п. 4; без регистрации клиентов — token с причиной на виду, как
    пометка Figma; любой другой ответ — token. Публичный сервер без входа тоже получает поле token-а: способа «без входа»
    у такой строки нет. После Add Integration хранит `oauth` или `bearer` и дальше от источника строки не зависит.
  - **Источник виден, атрибуция.** Строка из plugin-ов помечена «from Claude plugins». Имя и описание берутся из
    `marketplace.json` без правок, адрес сервера — из собственных файлов plugin-а (`.mcp.json` или `mcpServers` в
    `.claude-plugin/plugin.json`); у строки есть ссылка на plugin. Строка показывает и адрес — это строит Ticket 05:
    сейчас окно Add integration адреса не показывает. Лицензия репозитория (Apache-2.0) и `NOTICE` с commit-ом —
    в `build/claude-plugins-official/`, сборка кладёт их в ресурсы приложения.
  - MCP Registry и список plugin-ов OpenAI в каталог не входят (Q29; spec, «Не в этом Epic-е»).
- 2026-12-13 — п. 5, поправка 2026-12-12, «Строка говорит, откуда знать способ входа» (Epic `worfy-connector-catalogue`,
  Ticket 06; решение владельца 2026-12-13, grill 2026-12-12, Q4): публичный сервер получает способ «No sign-in», а не
  поле token-а. Сервер строки с `authFrom: 'server'`, который на `initialize` без token-а отвечает 2xx с JSON-RPC
  результатом (`result` с `protocolVersion`, в JSON или в потоке событий), добавляется со способом `none`: без поля
  token-а и без окна OAuth. Redirect (его worfy не проходит), ответ 200, который не ответ MCP (страница HTML, страница
  входа), и JSON-RPC ошибка — по-прежнему token; 401 — как раньше. После Add Integration хранит `oauth`, `bearer` или
  `none`. Строки проверенного списка worfy не меняются: их способы входа записаны в каталоге.
- 2026-12-24 — п. 4 и п. 8: вход открывается в браузере человека, окно worfy — второй путь (Epic `worfy-polish`,
  Ticket-ы 364 и 376; сообщение владельца 2026-12-24, меняет ответ Q4 (а) spec-а `worfy-integrations`). Google просит в
  окне worfy passkey и висит, а в браузере по умолчанию у человека уже есть входы, пароли и passkey.
  - **Два пути.** Sign in и Re-sign in открывают браузер по умолчанию на Machine Project-а. Окно worfy с partition
    `persist:integration-<id>` остаётся для второго аккаунта того же сервиса и для сервиса, который не возвращает
    браузер на этот компьютер: «Use a worfy window» и «Sign in in a worfy window». На Integration идёт один вход;
    второй запрос того же пути присоединяется к нему, другой путь, Cancel и Sign out его завершают.
  - **Возврат из браузера** (RFC 8252) — listener на `127.0.0.1`: один ответ со своим `state`, PKCE, закрыт сразу после
    ответа, Cancel, выбора другого пути, Sign out и через 10 минут; этот срок — на весь вход, с открытием браузера и
    обменом кода. Поздний и чужой ответ ничего не меняет. Страница возврата говорит словами worfy, без кода, token-а и
    текста сервиса. Код, verifier и `state` вырезаны из текста ошибки, даже если сервис повторил в ней запрос, а сама
    ошибка сервиса в журнал не передаётся. Адрес страницы входа называет сервис, поэтому открывается только `https://` (`http://` — только на этом компьютере).
  - **Адрес с портом в регистрации клиента.** RFC 8252 разрешает любой порт, но сравнивают ли так Atlassian, Linear и
    другие, не проверено. Поэтому worfy регистрирует адрес окна и адрес listener-а с портом и слушает потом тот же
    порт; если он занят или клиента зарегистрировало окно, регистрируется другой клиент. Цена — ещё одна регистрация у
    сервиса в этих двух случаях.
  - **Linked machine.** `integrations.signInFollow` — `project` `read`: чем кончился идущий вход, нового не начинает.
    `integrations.signInOpenAgain` и `integrations.signInCancel` — `project` `write`, как `integrations.signIn`. Срок
    ответа связи (30 секунд) не меняется: экран спрашивает о том же входе снова. Списки статусов называют идущий вход
    (`signingIn`). Экран, чей вход завершил другой экран выбором другого пути, следит за новым. `integrations.signIn` без `via` по-прежнему открывает окно: так его зовут старые сборки по связи.
- 2026-12-27 — п. 1 и п. 10: у Integration появляется второй потребитель, сам main (Epic `worfy-jira`, Ticket 02;
  [ADR-0127](0127-main-reads-jira-through-an-integration.md); spec `.scratch/worfy-jira/spec.md`, решения владельца 3 и 10).
  До сих пор tools Integration вызывали только Session-ы.
  - **main читает Jira** через Integration «Jira and Confluence» Project-а, тем же соединением и входом, без модели. Он может вызвать
    только пять tools чтения, список задан в коде. Фильтр tools Project-а на это чтение не действует: он по-прежнему про Session-ы.
    Остальные Integration-ы main сам не вызывает.
  - **Первый «Start work» в Project-е ставит этой Integration «Read only» для Session-ов**, если там стояло «All». Это исключение из
    «All по умолчанию» (п. 10): в Async сам worfy в Jira не пишет никогда, и агент не должен писать туда незаметно. Экран
    говорит об этом строкой. Свой список имён tools не меняется. Переводится один раз: «All», возвращённое человеком, worfy
    больше не трогает, а вид напоминает, что агент может писать в Jira. Jira link-и, созданные до Ticket-а 04, получают «Read only» при первом запуске новой
    версии.
  - Вход, секреты, Machine и каналы `integrations.*` не меняются.
