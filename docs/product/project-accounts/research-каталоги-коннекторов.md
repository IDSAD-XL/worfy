# Каталоги коннекторов: откуда worfy может брать серверы MCP для «Add» — research

- **Дата:** 2026-12-08. Код worfy — `origin/main` `3efd012f3`: каталог Integration-ов — данные в
  `src/shared/integrations/catalogue.ts` (ADR-0111, п. 5): Jira and Confluence, Linear, Notion, Sentry, GitHub, Figma
  и Custom server. Строка каталога несёт адрес, способы входа, scope-ы, подсказку про token и `mayRefuse`.
- **Ticket:** [12](issues/12-каталоги-коннекторов.md) темы `project-accounts`; карта — [map.md](map.md). Статус:
  исследование, не решение.
- **Коротко.** «Claude Marketplace» — официальное имя страницы claude.com/marketplace (GA 2026-09-23). Её connector-ы —
  это Anthropic Directory на claude.ai. Публичного API у неё нет, а «Add» там кладёт connector в аккаунт claude.ai.
  Машиночитаемы и открыты другие каталоги: marketplace-ы plugin-ов (JSON в Git), официальный MCP Registry (REST, CC0,
  preview) и каталог plugin-ов Codex `openai/plugins`.
- **Как проверено.** Документация — curl по `.md`-версиям, цитаты дословные; помеченное «WebFetch» — пересказ, слова
  могут отличаться. Числа посчитаны 2026-12-08: Claude Marketplace — по данным внутри HTML, marketplace-файлы — с
  raw.githubusercontent.com по SHA, MCP Registry — по API. 2 вызова GitHub API (`git/trees`). `claude` — только
  `--version` (2.1.333); Codex не запускался, строки бинаря 0.166.0 из `node_modules` worfy прочитаны `strings`.

## Факты

### 1. Каталог connector-ов claude.ai (Anthropic Directory) и Claude Marketplace

- «The Connectors Directory is a catalog of MCP servers that work across all Claude products: claude.ai, Claude
  Desktop, Claude Mobile, Claude Code, and Cowork.» «Verification isn't a security audit.» «Anyone on a paid Claude
  plan can submit»; «No domain-ownership proof (DNS or `.well-known`) is required.» ([directory][dir]). После
  автоматической проверки новый сервер «by default» попадает в каталог «as a Community connector» ([verification][ver]).
  Каталог открыт 2025-07-14 ([анонс][dirnews]). «The Anthropic Directory is independent of the open MCP Registry» ([dvc][dvc]).
- Claude Marketplace: «The Claude Marketplace brings connectors and plugins, Claude-powered agents and products, and
  service partners into one place», «more than 2,000 connectors and plugins», дата «Sep 23, 2026» ([changelog][cmchg],
  WebFetch). `https://claude.com/connectors` отвечает 308 на `https://claude.com/marketplace/connectors-plugins`
  (title «Connectors and plugins | Claude Marketplace»). Кнопки connector-а ведут на `https://claude.ai/directory/<uuid>`.
- Публичного API каталога нет. В индексах claude.com/docs и platform.claude.com нет API для списка или добавления
  connector-ов; у организации есть только статистика `GET /v1/organizations/analytics/connectors` («Get per-connector
  usage») ([platform][plat]). `https://claude.ai/directory` отвечает curl-у 403.
- Данные всё же есть в HTML страницы Marketplace (поток Next.js), формат нигде не описан. Поля записи: `title`, `slug`,
  `oneLiner`, `serverUrl`, `author`, `type` (`remote`/`local`), `categories`, `worksWith`, `verifiedTier`,
  `directoryUrl`, `popularityScore`, `addedAt`. На 2026-12-08 — 1298 записей: 1160 `remote`, 132 `local`, 6 без `type`.
  У 1097 есть `serverUrl`; 11 из них — на `*.claude.com`, например `https://microsoft365.mcp.claude.com/mcp`, ещё 2 —
  адреса вендоров для Anthropic (`anthropic.mcp.creditkarma.com`, `mcp-anthropic.yelp.com`).
  `verifiedTier` — `partner` (1281) или `anthropic` (10), у 7 поля нет. Полей о способе входа нет. Страница connector-а
  перечисляет и имена tools.
- Условия. Directory Terms (2026-03-16) обязывают тех, кто публикует; про чтение каталога третьими лицами в них ничего
  нет ([terms][dterms], WebFetch). Consumer Terms (effective Oct 8, 2025): нельзя «To crawl, scrape, or otherwise
  harvest data or information from our Services other than as permitted under these Terms». «Services» включают «any
  associated apps, software, and websites» ([consumer terms][ct]).
- Стороннее приложение добавляет connector в аккаунт claude.ai человека только его руками:
  - ссылка `https://claude.ai/customize/connectors?modal=add-custom-connector&connectorName=NAME&connectorUrl=ENCODED_URL`:
    «Install links only prefill the form. They don't bypass review by the user, and they don't grant your server any
    permissions the user hasn't confirmed.» Для каталога — `https://claude.ai/directory/connectors/SLUG`
    ([directory vs custom][dvc]);
  - `claude mcp add --web <name> <url>`: «This requires a claude.ai login and Claude Code v2.1.330 or later on a Pro,
    Max, or Ultra plan» (Team/Enterprise — v2.1.332); «The connector lives on your claude.ai account, so your Claude Code
    configuration doesn't change.» Закончить надо на claude.ai: «Click Connect» и вход в сервис ([mcp][mcp]).
- До Claude Code: «If you've logged into Claude Code with a claude.ai account, MCP servers you've added in claude.ai,
  known as connectors, are automatically available in Claude Code». Но «Connectors from claude.ai are fetched only when
  your active authentication method is a claude.ai subscription login»: не при `ANTHROPIC_API_KEY`,
  `ANTHROPIC_AUTH_TOKEN`, `apiKeyHelper`, Bedrock, Google Cloud, Anthropic profile и `CLAUDE_CODE_OAUTH_TOKEN` от
  `claude setup-token`. «Agent SDK sessions» получают их так же. Выключатели: `disableClaudeAiConnectors`,
  `ENABLE_CLAUDEAI_MCP_SERVERS=false` ([mcp][mcp]).
- Вход в connector держит claude.ai. У connector-ов каталога бывают «Anthropic-held client credentials» ([directory vs
  custom][dvc]). «Some Anthropic-hosted connectors, such as Microsoft 365, Gmail, and Google Calendar, don't support
  local OAuth from Claude Code because the upstream identity provider only accepts the redirect URL that claude.ai
  registered.» ([mcp][mcp]).

### 2. Marketplace-ы plugin-ов Claude Code

- Формат: `.claude-plugin/marketplace.json`; «The file requires a `name`, an `owner`, and a `plugins` array»
  ([create marketplace][cm]). Запись plugin-а: `name`, `source` (путь, `github`, `url`, `git-subdir`, `npm`,
  `archive`, `command`), `description`, `version`, `category`, `tags` ([marketplace reference][mr]).
- Сервер MCP plugin-а: «Declare it in `.mcp.json` at the plugin root, in the same shape as a project `.mcp.json`»;
  «The `mcpServers` manifest key takes an inline server map, a path to a JSON file, or an array of those.» Token
  plugin спрашивает через `userConfig` с `"sensitive": true`, значение лежит «in secure storage» ([components][comp]).
- Marketplace-ы Anthropic ([anthropic marketplaces][am]):
  - `claude-plugins-official` — `https://github.com/anthropics/claude-plugins-official`. «Claude Code adds it the
    first time you start an interactive terminal session». В нём «Plugins Anthropic maintains, plus plugins from
    partners and other authors».
  - `claude-community` — `https://github.com/anthropics/claude-plugins-community`, «Third-party plugins that their
    authors submitted to Anthropic», добавляется вручную.
  - Тематические: `anthropics/skills` (`anthropic-agent-skills`, 5 plugin-ов), `anthropics/knowledge-work-plugins`
    (123), `anthropics/financial-services-plugins` (`claude-for-financial-services`, 19), `anthropics/claude-for-legal`
    (13), `anthropics/life-sciences` (4). `claude-code-plugins` в `anthropics/claude-code` — deprecated.
  - «Anthropic's directory is separate from these marketplaces.» Plugin из каталога claude.ai доходит до Claude Code
    через account sync как `<name>@synced`, с v2.1.273 и только при входе аккаунтом claude.ai ([loading][load]).
- Подсчёт `claude-plugins-official` по SHA `c089d18a` (2026-12-08): 316 plugin-ов. 55 лежат в самом репозитории,
  99 `git-subdir` и 161 `url` — в чужих репозиториях GitHub, все с зафиксированным `sha`; 1 `command`. Сервер MCP есть
  у 170 (`.mcp.json` или `mcpServers` в `plugin.json`; в самих записях marketplace `mcpServers` нет ни у одного):
  - 117 имеют хотя бы один удалённый сервер (`http` — 136 серверов, `streamable-http` — 6, `sse` — 1, без `type` — 3);
    52 — только stdio (`npx`, `uvx`, `docker`, `bun`, `node`); у 1 `type: "url"`.
  - У 10 из 117 адрес — шаблон, пустая строка или localhost: `${DD_MCP_DOMAIN:-not-setup}`, `${JFROG_URL}/mcp`,
    `${user_config.server_url}`, `https://pigment.app/api/mcp/public/{your-mcp-id}`, `http://localhost:9009/mcp`.
  - 8 шлют заголовок `Authorization`; у github: `"Authorization": "Bearer ${GITHUB_PERSONAL_ACCESS_TOKEN}"`.
    5 задают поле `oauth`; у slack: `"clientId": "1601185624273.8899143856786", "callbackPort": 3118`. Остальные — только
    `type` и `url`, вход OAuth сервер объявляет сам.
  - Все шесть адресов каталога worfy есть среди них: Atlassian `https://mcp.atlassian.com/v2/mcp`, Linear, Notion,
    Sentry (с `?utm_source=plugin`), GitHub, Figma (с заголовком `X-Figma-Plugin-Bundle`).
- `claude-plugins-community` (`HEAD`, 2026-12-08): 2280 plugin-ов (1876 `url`, 397 `git-subdir`, 7 в репозитории).
  Выборка каждого 10-го (228): сервер MCP у 65, удалённый с https-адресом у 23, только stdio у 39.
- Установка ([cli reference][cli]): `claude plugin marketplace add <source>` (`owner/repo`, git URL, URL файла
  `marketplace.json`, локальный путь) пишет источник в settings, по умолчанию `--scope user`. `claude plugin install
  <plugin>@<marketplace> [--scope user|project|local] [--config KEY=VALUE]` «never prompts for `userConfig` values»
  ([components][comp]).
- Куда: корень plugin-ов — «`~/.claude/plugins` unless you set `CLAUDE_CODE_PLUGIN_CACHE_DIR`», там
  `known_marketplaces.json`, `installed_plugins.json`, `cache/<marketplace>/<plugin>/<version>/`, `synced/`
  ([loading][load]). `CLAUDE_CONFIG_DIR`: «All settings, session history, and plugins are stored under this path»
  ([env vars][env]) — у каждой папки аккаунта свои marketplace-ы и plugin-ы. Сервер называется `plugin:<plugin>:<server>`.

### 3. Официальный MCP Registry (registry.modelcontextprotocol.io)

- Статус: «The MCP Registry is currently in preview. Breaking changes or data resets may occur before general
  availability.» ([about][rabout]). README: «2025-09-08 update: The registry has launched in preview», «2025-10-24
  update: The Registry API has entered an API freeze (v0.1)»; более поздних записей о статусе нет ([README][rreadme]).
- Для кого: «The MCP Registry is not intended to be directly consumed by host applications. Instead, host applications
  should consume other MCP registries, such as downstream marketplaces» ([about][rabout]). Aggregator-ы читают его «on a
  regular but infrequent basis (e.g., once per hour)»; «does not provide uptime or data durability guarantees» ([aggregators][ragg]).
- API без входа, только чтение: `GET /v0.1/servers` (cursor, `limit` до 100, `updated_since`, `version=latest`),
  `GET /v0.1/servers/{serverName}/versions`, `GET /v0.1/servers/{serverName}/versions/{version}` ([aggregators][ragg]).
- Поля (`server.schema.json` от 2025-12-11): `name`, `title`, `description`, `version`, `websiteUrl`, `repository`,
  `icons`, `packages[]` (`registryType`, `identifier`, `transport`, `environmentVariables[]`…) и `remotes[]`: `type`
  (`streamable-http` или `sse`), `url` с `{variables}`, `headers[]` с `isRequired`/`isSecret`. Полей OAuth в схеме нет.
  В `_meta` — `status` (`active`/`deprecated`/`deleted`), `publishedAt`, `updatedAt`, `isLatest` ([schema][rschema]).
- Доверие: namespace проверяется через GitHub, DNS или HTTP, но «It does **not** verify that you control the remote
  URL» ([remote servers][rremote]). Сканирование кода оставлено package registry и aggregator-ам ([about][rabout]).
- Условия ([terms][rtos], effective 2025-09-02): данные — CC0 1.0; «The Registry is provided "as is"»; ссылаться можно
  так: «This data comes from the Official MCP Registry».
- Размер на 2026-12-08 (`version=latest`, полный обход по cursor): 86 123 сервера (1 280 `deprecated`), 52 468 namespace.
  `remotes` у 60 028 (`streamable-http` — 59 282, `sse` — 1 148); заголовки с `isSecret` — у 10 205, `{variables}` в
  адресе — у 547. `packages` у 31 272 (npm — 21 695, PyPI — 6 334). Последняя версия 59 118 серверов вышла в 2026-Q4.
- GitHub MCP Registry: `https://github.com/mcp`, запущен 2025-09-16 ([changelog][ghchg]). Его данные отдаёт
  `https://api.mcp.github.com/v0.1/servers` в той же форме v0.1. В документации GitHub этот адрес не найден; найден
  перебором. На 2026-12-08 — 1141 сервер, 904 с `remotes` (892 `streamable-http`, 22 `sse`), 416 с `packages`. Для
  своего registry в политике Copilot GitHub требует «follow the v0.1 MCP registry specification» ([GitHub docs][ghdocs],
  WebFetch).

### 4. Codex

- «Plugins bundle capabilities into reusable workflows in ChatGPT and Codex. They can include skills and MCP servers.
  Both products use one universal plugin directory». В Codex CLI — `/plugins` ([codex plugins][cxp]); API у этого
  каталога в документации нет. Свой marketplace: `$REPO_ROOT/.agents/plugins/marketplace.json`,
  `~/.agents/plugins/marketplace.json` или `codex plugin marketplace add owner/repo` ([build plugins][oab]). В
  `config.toml`: «OpenAI-curated Git catalogs, including the API-key catalog, must also match the allowlist» ([cxcfg][cxcfg]).
- Публичный каталог есть: `https://github.com/openai/plugins`, файл `.agents/plugins/marketplace.json`, `"name":
  "openai-curated"`, `"displayName": "Codex official"`, 65 plugin-ов (SHA `981b02c0`). В бинаре Codex 0.166.0 есть
  строки `https://github.com/openai/plugins.git`, `.tmp/plugins` и `/backend-api/plugins/export/curated`.
- Из 62 plugin-ов в самом репозитории сервер MCP описан у 25: 22 `http` с адресом, 3 stdio. Заголовков нет ни у
  одного, `oauth_resource` — у 3. В репозитории 36 папок plugin-ов с `.app.json`: там только id приложения ChatGPT,
  например `"id": "asdk_app_69a089a326dc8191b32a3f2553f5be2c"` у linear. Такой connector живёт в аккаунте ChatGPT.

## Выводы (inferences — не проверено на практике)

1. Под «Claude marketplace» владелец, вероятно, имеет в виду Claude Marketplace на claude.com: так страница и
   называется. Подтвердить в Ticket 14.
2. Claude Marketplace / Anthropic Directory не годится для «Add → Integration worfy». Официально его не прочесть:
   формат данных в HTML не описан, а Consumer Terms запрещают scraping. «Add» там — connector в аккаунте claude.ai: вход
   держит Anthropic, один аккаунт на сервис, только Claude и только при входе подпиской claude.ai; Codex не получит
   ничего. worfy может дать лишь отдельное действие «Add to claude.ai» (install link или `claude mcp add --web`), и
   человек заканчивает в браузере. Connector-ы на хостах Anthropic (Microsoft 365, Gmail, Google Calendar)
   Integration-ом не станут.
3. Marketplace-ы plugin-ов подходят как источник строк каталога: JSON в Git по SHA, адреса выложили сами вендоры.
   Около 107 plugin-ов `claude-plugins-official` дают постоянный https-адрес и transport. Этого хватает, когда сервер
   объявляет OAuth (DCR или CIMD) или принимает token в заголовке. Не хватает при шаблоне адреса (адрес вводит человек,
   как в Custom server), при чужом `oauth.clientId` и для stdio. Ставить сам plugin (`claude plugin install`) — только
   Claude и запись в папку аккаунта Claude Code, против ADR-0111, п. 9.
4. MCP Registry — самый большой (60 тыс. серверов с адресом) и открытый (CC0, документированный API), но preview и
   «not intended to be directly consumed by host applications». Отбора нет, принадлежность адреса не проверяется.
   Годится для поиска «всего остального» с пометкой «unverified» через свой снимок, обновляемый не чаще раза в час, но
   не как основной список.
5. GitHub MCP Registry меньше (1141 сервер), но его API не документирован и условий к нему не найдено — опираться
   рискованно. Каталог Codex `openai/plugins` мал (22 адреса) и пересекается с каталогом worfy; id приложений ChatGPT
   worfy не помогут.
6. Что внешние источники дают сверх каталога worfy: вместо шести сервисов — сотни (marketplace-ы) или десятки тысяч
   (MCP Registry), и свежесть без релиза worfy. Чего не дают: способов входа, scope-ов, подсказок про token,
   `mayRefuse`. Поэтому Add с внешней строки должен пробовать OAuth по метаданным сервера, иначе token в заголовке.
7. Лучше всего требованию «Integration, вход у worfy, Claude и Codex» отвечает такое: каталог worfy остаётся
   проверенным списком, его пополняют строки из `claude-plugins-official` (и `openai/plugins`), отобранные по SHA.
   Поиск по MCP Registry — отдельный раздел с пометкой «unverified». Claude Marketplace — только ссылка наружу.

## Неизвестно

- Разрешит ли Anthropic стороннему приложению читать данные claude.com/marketplace; API нет, вопрос к Anthropic.
- Равен ли `verifiedTier: "partner"` метке Verified; Community в данных страницы не встречается.
- Точное число серверов MCP в `claude-community` — посчитана только выборка в 10 %.
- Пустит ли Slack вход worfy с `clientId` из plugin-а Slack и допустимо ли это — не проверялось.
- Грузят ли Session-ы Agent SDK в worfy plugin-ы `@synced` — зависит от `settingSources`; не проверялось.
- Дата GA MCP Registry и судьба v0.1 после GA — не объявлены.
- Есть ли API у единого каталога plugin-ов ChatGPT и Codex — в документации нет.

[dir]: https://claude.com/docs/connectors/directory
[dirnews]: https://www.anthropic.com/news/connectors-directory
[ver]: https://claude.com/docs/connectors/verification
[dvc]: https://claude.com/docs/connectors/building/directory-vs-custom
[cmchg]: https://claude.com/changelog/claude-marketplace
[plat]: https://platform.claude.com/docs/en/api/admin/analytics/connectors/list
[dterms]: https://support.claude.com/en/articles/13145338-anthropic-software-directory-terms
[ct]: https://www.anthropic.com/legal/consumer-terms
[mcp]: https://code.claude.com/docs/en/mcp
[cm]: https://code.claude.com/docs/en/plugins/create-marketplace
[mr]: https://code.claude.com/docs/en/plugins/marketplace-reference
[comp]: https://code.claude.com/docs/en/plugins/components
[am]: https://code.claude.com/docs/en/plugins/anthropic-marketplaces
[load]: https://code.claude.com/docs/en/plugins/loading
[cli]: https://code.claude.com/docs/en/plugins/cli-reference
[env]: https://code.claude.com/docs/en/env-vars
[rabout]: https://modelcontextprotocol.io/registry/about
[ragg]: https://modelcontextprotocol.io/registry/registry-aggregators
[rremote]: https://modelcontextprotocol.io/registry/remote-servers
[rtos]: https://modelcontextprotocol.io/registry/terms-of-service
[rschema]: https://static.modelcontextprotocol.io/schemas/2025-12-11/server.schema.json
[rreadme]: https://github.com/modelcontextprotocol/registry/blob/main/README.md
[ghchg]: https://github.blog/changelog/2025-09-16-github-mcp-registry-the-fastest-way-to-discover-ai-tools/
[ghdocs]: https://docs.github.com/en/enterprise-cloud@latest/copilot/how-tos/administer-copilot/manage-mcp-usage/configure-mcp-registry
[cxp]: https://developers.openai.com/codex/plugins
[oab]: https://developers.openai.com/plugins/build/plugins
[cxcfg]: https://developers.openai.com/codex/config-reference
