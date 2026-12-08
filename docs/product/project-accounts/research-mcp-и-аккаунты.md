# MCP и аккаунты: что Session получает сегодня и что меняется со сменой Vendor account — research

- **Дата:** 2026-12-08. Код worfy — `origin/main` `3efd012f3`. Agent SDK 0.3.332 с Claude Code 2.1.332 (бинарь
  платформенного пакета отвечает `2.1.332 (Claude Code)`). Codex — ветка `main` `openai/codex` на 2026-12-08.
- **Ticket:** [11](issues/11-mcp-и-аккаунты-сегодня.md), карта — [map.md](map.md); исследование, не решение. Не
  повторяю заметки [01](research-claude-code-папка-входа-и-resume.md) (папка входа Claude Code),
  [02](research-где-worfy-считает-папку-claude-одной.md) (где worfy считает папку одной) и
  [03](research-codex-папка-входа.md) (папка входа Codex).
- **Коротко.** Integration-ы worfy уже дают две Jira в одной Session, и их вход не зависит от папки аккаунта. Серверы
  Claude Code держат OAuth-вход в той же записи Keychain (или `.credentials.json`), что и вход Claude, — раздел
  `mcpOAuth`; при другой `CLAUDE_CONFIG_DIR` нужен новый вход в каждый. Connector-ы claude.ai идут за аккаунтом
  claude.ai. Codex на macOS делит OAuth-вход MCP между всеми папками. Slack пускает только зарегистрированный Slack app.
- **Как проверено.** Код worfy — `git show "origin/main:<путь>"`. Документация — через curl, цитаты дословные. Типы
  SDK — `sdk.d.ts` 0.3.332; хранение входов — поиск строк в бинаре `claude` пакета
  `@anthropic-ai/claude-agent-sdk-darwin-arm64@0.3.332`, minified-код дан как есть. Часть Slack и prior art нашёл
  агент-помощник; чего я не перепроверил curl-ом, помечено «чтение помощника». 0 вызовов GitHub API; `claude` и
  `codex` — только `--version`; Keychain, `.credentials.json`, `auth.json`, `~/.claude.json` не читались.

## Факты

### 1. Integration-ы worfy сегодня

- **Готовность.** Ticket-ы 01–10 Epic-а `worfy-integrations` — `done` 2026-11-20…22. Ticket 11, приёмка владельцем, —
  `blocked` с 2026-11-22, `Waits: owner` (строки `Status:` в `.scratch/worfy-integrations/issues/`). Код в main и
  test-ы есть, живая проверка не пройдена, в том числе пункт «обе Jira в одной Session, каждая со своими данными»
  (`issues/11-приёмка-владельцем.md:47-48`).
- **Где лежит.** Список Machine — `<WORFY_DATA_DIR>/integrations/integrations.json`, секреты — `secrets.json` (0600 в
  0700), ключи `<id>:access`, `:refresh`, `:client`, `:env:<NAME>` (`src/main/integrations/store.ts:5-12`).
  Включение — поле `integrations` в `<Project data folder>/settings.json`: `{ id, enabled, tools, autopilot }`
  (`src/shared/integrations/types.ts:83-91`; `src/main/projects/settings.ts:96`). В папку Claude Code и в
  `CODEX_HOME` Integration ничего не пишет: «Ни Profile, ни репозиторий Project-а, ни `~/.claude.json`, `.mcp.json`,
  `config.toml` Codex Integration-ы не трогают» (`docs/adr/0111-integrations-mcp-servers-worfy-runs.md:54-55`).
- **Claude.** Integration — SDK-сервер proxy в процессе worfy, в `mcpServers` Session; список `mcp.allowed` Profile-а и
  policy tier её не режут. Тип `http` не используется: «whose headers would carry the service's token into
  `--mcp-config`» (`src/main/vendors/claude/options.ts:42-44`, `:1016-1020`; `query.ts:26-29`).
- **Codex.** В `config` у `thread/start` — ключ `mcp_servers.<имя>` с `url` `http://127.0.0.1:<порт>/mcp/<имя>` и
  `bearer_token_env_var: WORFY_MCP_TOKEN` (`src/main/vendors/codex/mcp.ts:476-477`, `:321-322`;
  `src/main/mcp/http-server.ts:287`): «One key per server, not the whole `mcp_servers` table: the user's own servers
  stay as they are». Свой OAuth Codex не нужен (`codex/mcp.ts:30-38`). Integration с именем сервера из `config.toml`
  заменяет его в Session; имена worfy читает из `config.toml` папки `codexHomeOf()` (`:40-45`, `:546-548`).
- **Две Integration-ы одного сервиса в одной Session — да, по устройству.** Имя сервера — slug метки: латиница, цифры
  и `-`, не длиннее 24 символов; при совпадении — `-2`, `-3` (`src/main/integrations/proxy.ts:48-49`, `:66-110`).
  «Jira — client A» становится `jira-client-a`, tools — `mcp__jira-client-a__<tool>` (`proxy.ts:57-58`). Описание
  каждого tool-а начинается с метки: «[Jira — client A] …», «so an agent with two accounts of one service tells them
  apart» (`proxy.ts:14-18`). Имена серверов Claude Code из последнего ответа MCP inventory Integration не берёт; те
  же имена отдаются и Codex (`proxy.ts:89-95`; `query.ts:141`; `codex/mcp.ts:557`).
- **Чем это проверено.** Spike на stub-е: два SDK-сервера на одном адресе — оба `connected`, каждый со своим token-ом,
  «Склейки по адресу нет» (`.scratch/worfy-integrations/spike-integrations.md:44-55`). Codex — contract test «two
  Integrations on one address of the service are two names, each answering with its own data»
  (`test/contract/integrations-codex.test.ts:255`). Два живых site-а Atlassian не сравнивались (`spike…:250-253`).
- **Вход.** OAuth 2.1 с PKCE и Dynamic Client Registration (DCR, регистрация клиента на лету) в окне worfy с cookie
  partition `persist:integration-<id>`: «two Integrations on one address register two clients and keep two sets of
  tokens» (`src/main/integrations/auth/oauth.ts:1-15`). Аккаунт после OAuth неизвестен: `{ account: null, site:
  null }` (`oauth.ts:619`). Две Integration-ы различает только метка.
- **Включения «во всех Project-ах» нет.** Канал `integrations.setEnabled` берёт `projectId`
  (`src/shared/ipc/integrations.ts:54-61`); новая запись включена только в Project-е, откуда её добавили
  (`types.ts:93-96`); другой Project берёт её строкой «Use in this Project» без второго входа
  (`src/renderer/integrations/AddIntegrationDialog.tsx:1-4`, `:61-65`). Settings → Integrations — список Machine, где
  что используется, Sign in/out, Remove, Clean up, без включения (`src/renderer/settings/IntegrationsSection.tsx:1-9`).
  Привязки к Vendor account в модели нет (`types.ts:53-91`).
- **Autopilot.** Флажок `autopilot` («Available to Autopilot») у записи Project-а (`types.ts:88-89`). Session без
  человека получает только такие Integration-ы (`proxy.ts:710-730`). Окна входа без человека нет (ADR-0111, п. 7).
- **«Add as integration»** у строки группы «From Claude Code» узнаёт сервис по имени сервера (адреса у строки нет) и
  открывает Add integration этого сервиса; вход — новый, в worfy, вход Claude Code или claude.ai не переносится;
  `mcp.allowed` не меняется (`src/renderer/integrations/ClaudeServers.tsx:8-12`, `:191-198`; `model.ts:105-110`).

### 2. Серверы внутри папки Claude Code

- **Scope-ы** (code.claude.com/docs/en/mcp, «MCP installation scopes»): «| User | All your projects | No |
  `~/.claude.json` |»; local — «in `~/.claude.json` under that project's path»; project — `.mcp.json` в корне
  репозитория. С `CLAUDE_CONFIG_DIR` `.claude.json` лежит в этой папке (заметка 01; worfy читает так же —
  `src/main/vendors/claude/project-mcp.ts:106-111`). Выключение в `/mcp` Claude Code «records your choice per project
  in `~/.claude.json`» (там же, «Disable a server without removing it»).
- **Порядок.** Local > Project > User > plugin > connector. «Claude Code matches duplicates across the three scopes by
  name. It matches plugins and connectors by endpoint» (там же, «Scope hierarchy and precedence»).
- **Plugin-ы.** Серверы из `.mcp.json` в корне plugin-а или из `plugin.json`, стартуют, когда plugin включён (там же,
  «Plugin-provided MCP servers»). Сами plugin-ы стоят в папке аккаунта (заметка 01). Опции plugin-а:
  «Non-sensitive values are saved under `pluginConfigs` in the user's `settings.json`. Sensitive values go to the
  platform's secure credential store instead.» (code.claude.com/docs/en/plugins-reference).
- **Connector-ы claude.ai** (docs/en/mcp, «Use MCP servers from claude.ai» и соседние разделы):
  - «If you've logged into Claude Code with a claude.ai account, MCP servers you've added in claude.ai, known as
    connectors, are automatically available in Claude Code»; вход в сервис — «Complete any required authentication
    steps in claude.ai.»; на Team и Enterprise «an Owner can add servers for the organization». Для Agent SDK
    «Claude Code fetches them from claude.ai».
  - «Connectors from claude.ai are fetched only when your active authentication method is a claude.ai subscription
    login» — не при `ANTHROPIC_API_KEY`, `apiKeyHelper`, Bedrock или `CLAUDE_CODE_OAUTH_TOKEN` из `setup-token`.
  - Выключатели: `disableClaudeAiConnectors` («any-source-true semantics») и `ENABLE_CLAUDEAI_MCP_SERVERS=false`,
    «which has the same effect for the current shell session»; по одному — `deniedMcpServers` (`"claude.ai Slack"`).
  - `claude mcp add --web` (v2.1.330+): «The connector lives on your claude.ai account, so your Claude Code
    configuration doesn't change.»; «Use the same account and organization on claude.ai that Claude Code is signed
    in to.»
- **SDK.** Connector — `type: 'claudeai-proxy'` с `url` и `id` (`sdk.d.ts:1284-1291`); у статуса сервера `scope` и
  `source`, среди значений `claudeai` (`sdk.d.ts:1390-1396`). `strictMcpConfig` отбрасывает «project `.mcp.json`, user
  settings, plugins» (`sdk.d.ts:2512-2518`). `disableClaudeAiConnectors` выключает и connector-ы, и явный
  `claudeai-proxy` (`sdk.d.ts:7863-7865`).
- **OAuth-вход MCP-сервера, документация.** «Authentication tokens are stored securely and refreshed automatically».
  «Claude Code stores OAuth sign-ins per endpoint, so when you authenticate the definition that loads in one project,
  you still need to sign in separately in a project where a different definition loads.» Секрет `--client-secret`
  «is stored securely in your system keychain (macOS) or a credentials file, not in your config». Удаление сервера
  «also deletes the OAuth tokens and client registration it stored» (все — docs/en/mcp).
- **Вход Claude** — запись Keychain по папке: «a session with a different `CLAUDE_CONFIG_DIR` reads a different
  entry» (docs/en/authentication, «Credential management»; имя записи — заметка 01).
- **OAuth-вход MCP-сервера, бинарь 2.1.332.** Это раздел той же записи, что и вход Claude:
  - карта разделов записи (для переноса в overflow Keychain): `{claudeAiOauth:"login",designOauth:"accountGrant",…,
    mcpOAuth:"grows",mcpOAuthClientConfig:"grows",pluginSecrets:"grows",mcpXaaIdp:"grows",…}`;
  - чтение входа сервера: `async function x4(e){if(e===void 0)return(await Io().readAsync())?.mcpOAuth;…}`, где
    `Io()` — хранилище из модуля с суффиксом `-credentials` и `CLAUDE_SECURESTORAGE_CONFIG_DIR`;
  - ключ: ``function nu(e,r){let i=_({type:r.type,url:r.url,headers:r.headers||{}}),n=Z("sha256").update(i).digest("hex").substring(0,16);return`${e}|${n}`}``
    — то есть `<имя сервера>|<16 hex SHA-256 от type, url, headers>`. Это закрывает непроверенный факт 2г spec-а
    Integration-ов (`.scratch/worfy-integrations/spec.md`).
- **Scope `project` для сравнения.** `.mcp.json` общий через репозиторий, а вход — в `mcpOAuth` записи папки, под
  которой идёт Session. Approval в Agent SDK не нужен: «In `claude -p` runs, Agent SDK sessions … it loads
  project-scoped servers without asking» (docs/en/mcp, «Project scope»).

### 3. Codex

- Серверы — `[mcp_servers.<id>]` в `config.toml` своей `CODEX_HOME` (заметка 03). `mcp_oauth_credentials_store` —
  «auto | file | keyring», «Preferred store for MCP OAuth credentials» (developers.openai.com/codex/config-reference).
- Ветка `main` 2026-12-08, `codex-rs/rmcp-client/src/oauth.rs`: service `"Codex MCP Credentials"` (`:105`); запасной
  файл — «CODEX_HOME/.credentials.json» (`:17`, `:1017`). Ключ `compute_store_key` — `<имя>|<SHA-256 от {type, url,
  headers: {}}>`; папку в ключ добавляют только серверам `ema-idp:`, с комментарием «The OS keyring is shared across
  homes.» (`:1238-1265`). Совпадает с тем, что Ticket 03 нашёл на 0.166.0.
- У Codex есть свои connector-ы: `features.apps` — «Enable app (connector) integrations (stable; on by default)»,
  `apps.<id>.enabled` — «Enable or disable a specific app/connector by id» (config-reference).

### 4. Как worfy показывает серверы Claude Code

- **`mcp.allowed`** — поле Profile-а Project-а (`src/main/workflow/profile.ts:555-575`). Profile лежит в
  `$HARNESS_HOME/projects/<name>/`, по умолчанию `~/.claude/worfy-harness` (`harness/bin/profile:23`, `:111`), не в
  папке аккаунта. В Session список идёт policy tier-ом `allowedMcpServers` (`options.ts:17-30`, `:978-992`);
  удалённые серверы и connector-ы — записью `serverUrl` по адресу из inventory (ADR-0021, поправка 2026-11-13).
- **MCP inventory** — служебный query Claude Code без сообщений (`src/main/vendors/claude/mcp-inventory.ts:1-21`) на
  `agentEnv()`, то есть на аккаунте по умолчанию (`query.ts:562-571`); local-серверы worfy берёт из `.claude.json`
  папки этого env (`project-mcp.ts:106-111`). Ответ — в памяти по Project-у, аккаунта в ключе нет
  (`mcp-inventory.ts:98-124`); его имена — «занятые» для Integration-ов (`:80-96`).
- **Группа «From Claude Code»** (Project settings → Integrations): имена списка и строки последней Session Project-а
  на этой Machine; Allow пишет `mcp.allowed`, как Edit profile (`ClaudeServers.tsx:1-6`, `:64-78`, `:161-165`). Если
  рядом разрешён connector или сервер того же сервиса, что и включённая Integration, строка предупреждает о двух
  наборах tools (`:177-181`, `:201-209`). Источники строк: `claudeai`, `user` (сюда же `local` и `dynamic`),
  `project`, `worfy` (сюда же `sdk` и `plugin`), `integration` (`src/shared/agent/mcp-status.ts:24`, `:59-70`).
- **Sign in сервера Claude Code** — недокументированный `mcpAuthenticate` SDK (`src/main/vendors/claude/mcp.ts:27-33`).
- **Проверки Assistant-а** (Check Slack и Jira) идут через connector-ы claude.ai: «worfy holds no token of Slack or
  Jira» (`src/main/vendors/claude/connector-check.ts:1-8`). Env — `agentEnv()` (`:358-368`).

### 5. Slack, 2026-12-08

- docs.slack.dev/ai/slack-mcp-server (даты на странице нет): «We do not support SSE-based connections or Dynamic
  Client Registration at this time.»; «MCP clients must be backed by a registered Slack app with a fixed app ID and
  hardcode that app ID.»; «Only apps published in the Slack Marketplace and internal apps can use MCP at this time;
  unlisted apps are prohibited from using MCP.»; «Slack supports confidential OAuth for MCP clients. You'll need to
  use your app's `client_id` and `client_secret` for Slack OAuth.»; «Looking to use desktop clients? PKCE support is
  now available!»
- docs.slack.dev/authentication/using-pkce: «Enabling PKCE marks your app as a public client, which is is a one-way
  operation.»; при обмене кода клиент «should not include `client_secret` in the parameters».
- Живые metadata `mcp.slack.com/.well-known/oauth-authorization-server` без входа: `token_endpoint`
  `https://slack.com/api/oauth.v2.user.access`, `token_endpoint_auth_methods_supported: ["client_secret_post"]`, без
  `registration_endpoint`. Нового против факта 7 spec-а (2026-11-20): `authorization_grant_profiles_supported:
  ["urn:ietf:params:oauth:grant-profile:id-jag"]` и grant `jwt-bearer` — вход через корпоративный identity provider,
  «requires org level app installs» (чтение помощника, страница `oauth.v2.user.access`).
- Без своего app — только партнёрские клиенты: «choose from our partner apps» (slack.com/help/articles/48855576908307:
  ChatGPT, Claude, Cursor, Notion, Perplexity и ещё девять). Фразы про DCR и registered app есть во всех снимках
  Wayback с 2026-10-19 по 2026-12-05 (чтение помощника).

### 6. Prior art (optional)

- claude.ai: «If you see “You already have a connector with this URL” or “Your organization already has a connector
  with this URL,” that URL has already been added.» (support.claude.com/en/articles/11175166, обновлена 2026-12-06).
  Microsoft 365: «You can connect one Microsoft account at a time.» (…/15183774, 2026-12-03).
- VS Code 1.101 (2025-06-12): для серверов со входом GitHub или Entra «You can also manage which account that server
  should use»; у серверов с DCR — только состояние входа и Sign out (code.visualstudio.com/updates/v1_101; второе —
  чтение помощника). Cursor и Claude Desktop не смотрел.

## Выводы (inference — мои, не из источников)

1. **Три желания владельца и Integration-ы.**
   - Несколько входов в один сервис в одной Session — уже есть (код, test-ы, spike на stub-е), живьём не принято. Не
     покрыты Slack (п. 7) и сервисы, закрытые стороннему клиенту (Figma «may refuse»); proxy передаёт только tools.
   - Вход переживает смену аккаунта Project-а — для Integration да: вход в `<WORFY_DATA_DIR>`, сервер Session даёт
     worfy при любой `CLAUDE_CONFIG_DIR` и `CODEX_HOME`. Для серверов Claude Code и connector-ов claude.ai — нет (п. 2).
   - Настройка на Project есть: галочка, фильтр tools, Autopilot. «Глобально» нет ни «во всех Project-ах», ни
     привязки Integration к Vendor account.
2. **Что меняется при смене аккаунта Project-а (Claude Code), по источникам.**
   - Scope `user`, `local`, plugin-ы: конфигурация в другой папке (новая пуста), вход OAuth — в другой записи
     Keychain: добавить сервер и войти заново. Scope `project`: конфигурация та же, но вход тоже новый. Sensitive
     опции plugin-ов (`pluginSecrets`) и регистрации клиентов (`mcpOAuthClientConfig`) — заново.
   - Connector-ы claude.ai: приходит набор другого аккаунта и его организации, со входами, сделанными в claude.ai.
     Это та граница, которую хочет владелец: рабочие connector-ы — только под рабочим аккаунтом.
   - Integration-ы: не меняется ничего.
3. **Перенести вход MCP между папками Claude Code, не перенося вход Claude, нельзя.** `claudeAiOauth` и `mcpOAuth` —
   разделы одной записи; `CLAUDE_SECURESTORAGE_CONFIG_DIR` (заметка 01) переключает запись целиком. Копировать
   `mcpOAuth` значило бы читать Keychain и писать хранилище Claude Code, а worfy чужое не пишет (ADR-0111, п. 9).
   «Без нового входа» для сервера Claude Code — только перевод в Integration: один вход в worfy на все аккаунты.
4. **Codex — наоборот.** На macOS OAuth-вход MCP по умолчанию общий для всех `CODEX_HOME`: ключ без папки. Вход
   переживает смену аккаунта, если в новом `config.toml` тот же сервер с тем же именем и адресом. Но так вход в
   рабочую Jira открыт и личной папке; разделяет `mcp_oauth_credentials_store = "file"` в каждой папке (заметка 03).
   Integration-ов это не касается: Codex получает их от worfy.
5. **Что в worfy придётся менять при аккаунте на Project.**
   - MCP inventory и проверки connector-ов идут под аккаунтом по умолчанию. Значит, строки «From Claude Code», адреса
     для `serverUrl` и «занятые» имена будут от чужого аккаунта. Кэш inventory нужен по паре (Project, аккаунт).
   - Имя сервера Integration зависит от «занятых» имён. У одной Integration под двумя аккаунтами могут выйти `jira` и
     `jira-2`; в продолженном разговоре сменятся имена tools.
   - `mcp.allowed` — по Project-у, а не по аккаунту. Имя user-сервера аккаунта A в аккаунте B ничего не значит.
     Запись `serverUrl` connector-а пропустит connector аккаунта B на том же адресе — это другой вход в сервис.
   - Assistant читает Slack и Jira через connector-ы аккаунта по умолчанию.
6. **Привязка Integration к аккаунтам** («рабочая Jira — только под рабочим аккаунтом») — новое поле: в модели его
   нет. Повод для неё: ответы tools Integration попадают в transcript папки аккаунта и в модель аккаунта Project-а.
7. **Slack.** ADR-0111, п. 6 по сути верен: стороннему клиенту нужен свой зарегистрированный Slack app (Marketplace
   или internal), DCR нет. Уточнение: secret больше не обязателен, PKCE делает app public client. Но app нужен всё
   равно, а оба пути с app владелец отверг 2026-11-20 (ADR-0111, Considered Options). Остаётся connector claude.ai:
   по spec-у (факт 1г, из issue) один workspace на аккаунт claude.ai, так что два Slack в одном Project-е не собрать.
8. **Prior art:** claude.ai — один connector на адрес, то есть одна Jira на аккаунт claude.ai; выбор аккаунта на
   сервер есть у VS Code, но только для входа через GitHub или Entra.

## Неизвестно

- Что Claude Code 2.1.332 делает с двумя записями одного scope на один адрес под разными именами. Факт 2в spec-а —
  из issue, не проверен. Ключ входа включает имя, так что token-ы были бы разные.
- Держит ли Claude Code в папке что-то о connector-ах (в карте разделов есть `mcpDiscoveryCacheKey`) и что видит
  Session новой папки до загрузки их списка.
- Откуда Codex берёт apps и connector-ы и идут ли они за аккаунтом ChatGPT.
- Примет ли token endpoint Slack обмен кода без secret для MCP: metadata объявляют только `client_secret_post`.
- Даёт ли Atlassian два одновременных входа одного человека на два site-а: в spike-е site-ы не сравнены.
