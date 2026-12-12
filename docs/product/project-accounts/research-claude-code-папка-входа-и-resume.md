# Claude Code: своя папка входа (`CLAUDE_CONFIG_DIR`) и `resume` под другим аккаунтом

- **Дата:** 2026-12-08, все источники прочитаны в этот день. **Статус:** исследование, не решение.
- **Вопрос:** [Ticket 01](issues/01-claude-code-своя-папка-входа.md) темы `project-accounts` ([карта](map.md),
  [бриф](brief.md)): что даёт папка `CLAUDE_CONFIG_DIR` на аккаунт и что Claude Code 2.1.336–2.1.339 делает с Session,
  которую продолжают под другим аккаунтом или организацией.
- **Как проверено.** Docs — страницы `code.claude.com/docs/en/<page>.md`. «CHANGELOG <версия>» —
  https://raw.githubusercontent.com/anthropics/claude-code/main/CHANGELOG.md. Версии, даты, размеры — JSON
  https://registry.npmjs.org/. Код — минифицированный JS из потока https в `grep -o`, без записи на диск: Agent SDK
  0.3.332 из `node_modules` (только чтение), 0.3.339 с https://cdn.jsdelivr.net/npm/@anthropic-ai/claude-agent-sdk@0.3.339/,
  старые `cli.js` пакета `@anthropic-ai/claude-code` с unpkg и jsDelivr. `claude` не запускался; Keychain, файлы входа
  и transcript-ы не читались. Отчёты пользователей (GitHub issues) и статьи помечены «(сторонний)».

## Факты

### 1. Что переносит `CLAUDE_CONFIG_DIR`

- «Override the configuration directory (default: `~/.claude`). All settings, session history, and plugins are stored
  under this path.», «Useful for running multiple accounts side by side», «Ignored in project and local settings». —
  https://code.claude.com/docs/en/env-vars. Рецепт: «give each account its own configuration directory» и «Each
  directory has its own settings, session history, and claude.ai login or API key.» —
  https://code.claude.com/docs/en/authentication, «Log in with multiple accounts» (адрес брифа `/docs/en/team`
  открывает эту же страницу).
- `.claude.json` — внутри папки: «If you set `CLAUDE_CONFIG_DIR`, every `~/.claude` path on this page lives under that
  directory instead. The same applies to `.claude.json`, which otherwise sits at `~/.claude.json`.» По той же странице
  в папке: `settings.json`, transcript-ы `projects/<project>/<session>.jsonl` и auto memory, `plugins/`,
  `shell-snapshots/`, `session-env/`, `file-history/`, `tasks/`, `history.jsonl`, `policy-limits.json`; `todos/` —
  «Legacy directories from older versions. No longer written.»; `.claude.json` — «App state, account details, UI
  toggles, personal MCP servers» (MCP scope `user`). — https://code.claude.com/docs/en/claude-directory
- Telemetry `user.id`: «Random anonymous identifier generated on first run and persisted in `~/.claude.json`» —
  https://code.claude.com/docs/en/monitoring-usage. IDE lock files: «Fixed IDE shell-integration lock files not
  respecting `CLAUDE_CONFIG_DIR`» — CHANGELOG 2.1.136. Agent view: «the supervisor uses that directory instead of
  `~/.claude` and runs as a separate instance with its own sessions» — https://code.claude.com/docs/en/agent-view
- Не разделяется: «Separate directories don't keep two Claude Console sign-ins without an API key apart, because Claude
  Code stores that kind of sign-in outside the configuration directory.» — https://code.claude.com/docs/en/authentication.
  Managed и project settings читаются «from locations that `CLAUDE_CONFIG_DIR` doesn't affect» —
  https://code.claude.com/docs/en/agent-sdk/session-storage
- При `CLAUDE_CODE_SUBPROCESS_ENV_SCRUB=1` переменная убирается из окружения Bash-команд, hook-ов и stdio MCP:
  «`CLAUDE_CONFIG_DIR` | Removes it». — https://code.claude.com/docs/en/env-vars

### 2. Где хранится вход и как он обновляется

- Docs: macOS — «the encrypted macOS Keychain», при отказе Keychain — `.credentials.json` (`0600`); Linux —
  `~/.claude/.credentials.json`; Windows — `%USERPROFILE%\.claude\.credentials.json`. С папкой: «Claude Code keeps the
  `.credentials.json` file under that directory instead, including the file the macOS fallback writes, and keys the
  macOS Keychain entry to that directory too, so a session with a different `CLAUDE_CONFIG_DIR` reads a different
  entry.» Имя записи и способ ключа docs не называют. — https://code.claude.com/docs/en/authentication#credential-management
- Код, Agent SDK 0.3.339 `sdk.mjs` (в 0.3.332 та же функция: `var OX="-credentials";function wX(e=""){let
  t=process.env.CLAUDE_SECURESTORAGE_CONFIG_DIR,…`):

```js
var ine="-credentials";function ane(e=""){let t=process.env.CLAUDE_SECURESTORAGE_CONFIG_DIR,n=t!==void 0?!t:!process.env.CLAUDE_CONFIG_DIR,r=t!==void 0?t.normalize("NFC"):Ft(),o=n?"":`-${hot("sha256").update(r).digest("hex").substring(0,8)}`;return`Claude Code${bH().OAUTH_FILE_SUFFIX}${e}${o}`}
function lne(){if(process.platform==="win32")return"claude-code-user";let e;try{e=process.env.USER||_ot().username}catch{e="claude-code-user"}if(!Sot.test(e))return"claude-code-user";return e}
;Ft=Ug(()=>(Ya()||Uoe(Moe(),".claude")).normalize("NFC"),Ya);
function Ya(){return process.env.CLAUDE_CONFIG_DIR}
```

  Чтение: имя — `Claude Code` + `OAUTH_FILE_SUFFIX` + `-credentials` + суффикс. Суффикс есть, только когда
  `CLAUDE_CONFIG_DIR` задан и не пуст: `-` и первые 8 hex sha256 от строки переменной как она есть (NFC, путь не
  приводится). Без переменной — `Claude Code-credentials`. Account записи — `$USER`, на win32 — `claude-code-user`.
  `CLAUDE_SECURESTORAGE_CONFIG_DIR` (в docs нет) подменяет строку для хэша.
- С какой версии — по `cli.js` пакета `@anthropic-ai/claude-code` (JS-бандл был в пакете до 2.1.112; с 2.1.113 пакет —
  обёртка над native-бинарниками). Первая строка — 1.0.7 (npm 2025-05-30), суффикса нет; вторая — 1.0.8 (2025-06-02):

```js
function iyA(){let A=`${b0}-credentials`;return{name:"keychain",read(){try{let B=BZ(`security find-generic-password -a $USER -w -s "${
.env.CLAUDE_CONFIG_DIR?"":`-${np9("sha256").update(B).digest("hex").substring(0,8)}`;return`${v0}${A}${I}`}function pyA(){let A=xl("-credentials");return{name:"keychain",
```

  Та же формула — в 1.0.10, 1.0.15, 1.0.30, 1.0.60, 1.0.68, 1.0.76, 1.0.91, 1.0.126, 2.0.15, 2.1.2, 2.1.112; её нет в
  0.2.106, 0.2.125, 1.0.0, 1.0.6. В CHANGELOG об этом нет ни строки; в 2.1.144 нет строк про Keychain и
  `CLAUDE_CONFIG_DIR`.
- (сторонний) #90527 (2.1.251): записи `Claude Code-credentials-<8 hex>` и «a legacy unsuffixed `Claude
  Code-credentials`» — https://github.com/anthropics/claude-code/issues/90527. #89993: «Moving or renaming a config dir
  silently orphans its credential.» — https://github.com/anthropics/claude-code/issues/89993
- Windows Credential Manager: docs называют только файл. В реестре переменных SDK 0.3.339 (`sdk.mjs`) есть
  `CLAUDE_CODE_FORCE_WINDOWS_CREDMAN` (в docs нет), `lne()` даёт account для win32, а SDK 0.3.332 с временной папкой
  на win32 держит secure storage на исходной: `It.CLAUDE_CONFIG_DIR=r,process.platform==="win32")It.CLAUDE_SECURESTORAGE_CONFIG_DIR=`.
  (сторонний) #103633 (2.1.302): с `CLAUDE_CODE_FORCE_WINDOWS_CREDMAN=1` `.credentials.json` удалён, вход перенесён в
  `Claude Code-credentials/claude-code-user`, перенос оборвался, вход потерян —
  https://github.com/anthropics/claude-code/issues/103633
- Обновление: lock лежит в папке — «Fixed leftover `.oauth_refresh.lock.owner.tmp.*` files piling up in the config
  directory» (CHANGELOG 2.1.325); «A refresh token works once, because the exchange replaces it.» (env-vars,
  `CLAUDE_CODE_OAUTH_REFRESH_TOKEN`); «Using Claude Code doesn't extend the login.» (authentication).
- Гонки процессов одной папки, CHANGELOG: 2.1.248 «Fixed being sent to the login screen when another Claude Code
  process held the token refresh lock while the session token had expired; the request now fails with a retryable
  error instead»; 2.1.285 «Fixed a rare auth failure when two sessions recover a login refresh lock left by a crashed
  process at the same time»; 2.1.326 «Fixed `/privacy-settings` saving your choice on the wrong account after signing
  in to a different account in another terminal»; 2.1.337 «Fixed a case of `claude auth login` losing the new sign-in
  after a slow token renewal». Похожие строки — 2.1.0, 2.1.118, 2.1.129, 2.1.301.

### 3. Changelog

- npm: 2.1.336 — 2026-12-03, 2.1.337 — 2026-12-04, 2.1.339 — 2026-12-07; 2.1.338 нет ни в npm, ни в CHANGELOG.
  dist-tags `@anthropic-ai/claude-code`: `stable` 2.1.332, `latest` 2.1.337, `next` 2.1.339; Agent SDK: `latest`
  0.3.337, `next` 0.3.339 (`claudeCodeVersion` 2.1.339).
- 2.1.339, дословно:
  - «Added a prompt in the terminal before a conversation continues on a different account or organization than it
    started on, with options to exit, change login or continue in a copy»
  - «Added a "don't ask again" choice to the "This session belongs to another account" dialog, and
    `CLAUDE_CODE_DISABLE_ACCOUNT_DIALOG=1` to turn the dialog off (anthropics/claude-code#113656)»
  - «Added Remote Control, `/background` and `/fork` to Code Mode»; ещё строка про Ctrl+C в `claude setup-token`.
  - «Changed the question about your organization's managed settings at startup to open on "No, exit Claude Code"»
- 2.1.337, дословно:
  - «Changed ← and `/background` to refuse a session that uses `CLAUDE_CODE_OAUTH_TOKEN` from your shell when your
    saved login belongs to another organization»
  - «Changed `←` to open agent view on the first press right after you empty the prompt or move through prompt
    history, instead of asking for a second press»
  - «Fixed signing in to an MCP server from VS Code, Claude Desktop or Remote Control deleting a still-working sign-in
    that another session had stored»; строка про `claude auth login` — в разделе 2.
  - «[VSCode] Fixed most cases of being signed out on Windows after reloading or closing a window or tab while the
    login was being renewed» (в 2.1.336 — та же строка для macOS и Linux)
- Не процитированы 18 строк об организациях «managed in Anthropic's Enterprise Admin Console» и несколько строк про
  экран входа VS Code, сертификат identity provider и plugin-ы, запрещённые организацией; ни одна не о смене аккаунта.
  Строк с `CLAUDE_CONFIG_DIR` или Keychain в 2.1.336–2.1.339 нет.
- 2.1.300–2.1.335: 2.1.334 «Fixed `/memory` naming `~/.claude/CLAUDE.md` when `CLAUDE_CONFIG_DIR` points elsewhere
  (anthropics/claude-code#113013)»; 2.1.327 «Fixed `/statusline` writing to `~/.claude/settings.json` when
  `CLAUDE_CONFIG_DIR` points to another folder»; Keychain-строки 2.1.329, 2.1.323, 2.1.314, 2.1.307, 2.1.300 — о
  запертом или медленном Keychain. 2.1.309: «Fixed features missing from Claude Code sessions in the Claude desktop
  app when the terminal on the same computer was signed in to a different account or organization».
- (сторонний) Issue из строки 2.1.339 (https://github.com/anthropics/claude-code/issues/113656), автор — пользователь:
  «Since Claude Code 2.1.333, a session that is already running stops when the login changes, with "This session
  belongs to another account" (Exit Claude Code / Change login / Copy to <account> and continue). The turn that was
  running is aborted.» и «Up to 2.1.332 the session simply continued after a switch.» Ответ с меткой CONTRIBUTOR,
  2026-12-03: «The next release will have two new additions: 1. A "Don't ask again for X → Y" dialog option 2.
  `CLAUDE_CODE_DISABLE_ACCOUNT_DIALOG=1` to disable the dialog altogether». В CHANGELOG 2.1.333 строки о диалоге нет.

### 4. `resume` под другим аккаунтом без терминала: что видно в пакетах

- Docs упоминают диалог только в этих двух строках changelog (поиск по https://code.claude.com/docs/llms-full.txt);
  `CLAUDE_CODE_DISABLE_ACCOUNT_DIALOG` на https://code.claude.com/docs/en/env-vars нет.
- `@anthropic-ai/claude-code@2.1.339` — обёртка (`bin/claude.exe` 500 байт, `cli-wrapper.cjs`, `install.cjs`), CLI —
  native-бинарники `@anthropic-ai/claude-code-<platform>`: 289–315 MB для 2.1.339 (linux-x64 295, darwin-arm64 307),
  373–428 MB для 2.1.332–2.1.337 (`unpackedSize` в npm). У Agent SDK такие же (`claude-agent-sdk-linux-x64` 0.3.339 —
  295 MB). Все больше ~250 MB из брифа: бинарники не читались, код диалога не прочитан.
- Все JS, d.ts и JSON файлы Agent SDK 0.3.339: текстов диалога («belongs to another account», «Copy to … and
  continue», «continue in a copy») нет. Есть только имя в реестре env с типом bool (`core-7rcm7s2f.mjs`, так же в
  `sdk.mjs` и `bridge.mjs`): `CLAUDE_CODE_DISABLE_ACCOUNT_DIALOG:()=>Nn` и `Nn=E.bool()`. В JS 0.3.332 имени нет.
- `sdk.d.ts` 0.3.339: в `SDKStartupFailureReason` («Why Claude Code refused to start, so a host can offer the fix
  instead of a retry») причины «другой аккаунт» нет; к 0.3.332 добавлены только `'resume_target_not_found'`,
  `'consumer_terms_review_in_terminal'`, `'consumer_terms_accept_on_web'`, `'org_signin_ended'`. Опции или сообщения
  про аккаунт продолжаемой Session в типах нет.
- Docs о `-p` и терминальных диалогах: «Non-interactive runs with `-p` skip the trust check» —
  https://code.claude.com/docs/en/worktrees

### 5. Чем Session помечает аккаунт и что отдаёт `accountInfo()`

- `AccountInfo` в `sdk.d.ts` 0.3.332 и 0.3.339: `email?`, `organization?`, `subscriptionType?`, `tokenSource?`,
  `apiKeySource?`, `apiProvider?` — uuid нет. Имя в `organization` или id, docs не говорят. —
  https://code.claude.com/docs/en/agent-sdk/typescript
- `sdk.mjs` 0.3.332 и 0.3.339 разбирает строки transcript-а `type:"session-owner"` и `type:"hybrid-organization"`,
  `forkSession` переносит их в копию (0.3.339; `Oje` равно `["ldr"]`):

```js
function M1(e){if(typeof e.accountUuid!=="string"||e.accountUuid==="")return;let t=Array.isArray(e.restricted)?e.restricted:[],n=Oje.filter((r)=>t.includes(r));return{accountUuid:e.accountUuid,organizationUuid:typeof e.organizationUuid==="string"?e.organizationUuid:void 0,...n.length>0&&{restricted:n},...(e.via==="login"||e.via==="console")&&{via:e.via}}}
}else if(e.type==="session-owner"){let s=M1(e);if(s?.restricted)o.owner??=s}
for(let g of e.hybridOrganizations??[])f.push({type:"hybrid-organization",sessionId:d,organizationUuid:g});if(e.owner?.restricted)f.push({type:"session-owner",sessionId:d,...e.owner});
```

  Чтение: в transcript бывает строка владельца с `accountUuid` и `organizationUuid`; SDK держит её только при
  `restricted`.
- Тот же файл сравнивает аккаунты по трём полям (вызов — из `stampAuthenticatedAccount(e)`):
  `function s0(e,t){return e.accountUuid===t.accountUuid&&e.emailAddress===t.emailAddress&&e.organizationUuid===t.organizationUuid}`
- Telemetry: `organization.id` — «Organization UUID (when authenticated)», `user.account_uuid` — «Account UUID (when
  authenticated)». — https://code.claude.com/docs/en/monitoring-usage
- `claude auth status` — «Show authentication status as JSON»; docs называют только поля `configDirectory`,
  `authMethod` и `loginExpiresAt`. — https://code.claude.com/docs/en/cli-reference
- (сторонний) #111612 (Linux, ноябрь 2026): в transcript-е есть attachment `credential_org` с организацией Session;
  `~/.claude.json` хранит `oauthAccount` (email и организация). Процесс с `CLAUDE_CODE_OAUTH_TOKEN` аккаунта B
  переписал `oauthAccount` в общем `~/.claude.json` аккаунта A, и Session-ы A записали организацию B. —
  https://github.com/anthropics/claude-code/issues/111612

### 6. `claude setup-token` и `CLAUDE_CODE_OAUTH_TOKEN`

- Docs: «generate a one-year OAuth token with `claude setup-token`»; «It does not save the token anywhere»; «It can't
  establish Remote Control sessions or fetch claude.ai connectors. MCP servers you configure locally still work.»;
  «Bare mode does not read `CLAUDE_CODE_OAUTH_TOKEN`.»; token пятый в порядке выбора credential, вход `/login` —
  седьмой; «`claude setup-token` and `/install-github-app`: enforce only `forceLoginMethod`, so they can mint a token
  in a different organization». — https://code.claude.com/docs/en/authentication. «Takes precedence over
  keychain-stored credentials.»; «Unless you run `/login`, Claude Code uses the token you set for the whole session.»
  — https://code.claude.com/docs/en/env-vars
- Утверждения брифа: «на год» — подтверждено docs. «Только inference» — docs так не говорят, они называют два запрета
  (Remote Control, claude.ai connectors); (сторонний) Classmethod, 2026-08-04: в URL авторизации только
  `scope=user%3Ainference`, «`user:sessions:claude_code`スコープがありません», и `claude auth status` с token-ом не
  показал профиль — https://dev.classmethod.jp/articles/claude-setup-token-scope-restriction/. «401» — (сторонний)
  один отчёт #84903 (2.1.214, macOS): `401 … "Invalid bearer token"` на каждый запрос при `claude auth status` →
  `{"loggedIn": true, "authMethod": "oauth_token", "apiProvider": "firstParty"}`, закрыт not planned (stale)
  2026-10-29 — https://github.com/anthropics/claude-code/issues/84903; страница claudeissues.com из брифа не открылась
  (DNS), по заголовку это зеркало того же issue. «Недоступные модели» — источника нет. «Отказы 2.1.337» —
  подтверждено с поправкой: только когда сохранённый вход принадлежит другой организации (раздел 3), а не «или».

### 7. Plugins

- `~/.claude/plugins` — «Cloned marketplaces, installed plugin versions, the `installed_plugins.json` install record,
  and per-plugin data» (claude-directory); «There is one `known_marketplaces.json` per user»
  (https://code.claude.com/docs/en/plugins/loading); `enabledPlugins` — ключ settings, у пользователя в
  `~/.claude/settings.json` (settings-reference); `${CLAUDE_PLUGIN_DATA}` «resolves to `~/.claude/plugins/data/<id>/`»
  (https://code.claude.com/docs/en/plugins/components). Всё это внутри `CLAUDE_CONFIG_DIR` (раздел 1).
- Опция SDK `plugins`: «Load plugins by providing their local file system paths» (agent-sdk/plugins); scope `@inline`
  — «an Agent SDK app passed the `plugins` option. It loads for that session only», «the directory loads in place»
  (plugins/loading). Временную папку SDK заполняет без `enabledPlugins` и `extraKnownMarketplaces`, «the keys that
  misbehave under a temporary config directory» (agent-sdk/session-storage).

### 8. Условия Anthropic о нескольких аккаунтах

Consumer Terms (Effective Oct 8, 2025, https://www.anthropic.com/legal/consumer-terms): пункта о нескольких аккаунтах
одного человека или о переключении ради лимитов я не нашёл. Ближайшее: «You may not share your Account login
information, Anthropic API key, or Account credentials with anyone else.», запрет на «bypassing any of our systems or
protective measures» и «If you use an email address owned by your employer or another organization, your Account may be
linked to the organization's Anthropic enterprise account». Help center о личном аккаунте рядом с Team: «You can keep
both accounts and nothing changes.» — https://support.claude.com/en/articles/9267400

### Сторонние источники брифа

dev.to (truongandev) — HTTP 404 на 2026-12-08. vincentschmalbach.com (2026-11-09) — ни имени записи Keychain, ни
суффикса, ни версий. ccsw README — только «Because Claude Code derives every path — credentials, lockfiles, and (on
macOS) even the Keychain service name — from that one env var», без хэша и версии. Откуда «с 2.1.144» — не нашёл.

## Выводы (inference — мои, не из источников)

1. Папка на аккаунт — официальный способ, рекомендация Orchestrator-а подтверждается. Свои у каждой папки: вход,
   settings, transcript-ы, plugins, `.claude.json` (MCP `user`, `user.id`), agent view; общие — вход Console без API
   key, managed и project settings.
2. Суффикс Keychain есть с 1.0.8 (2025-06), не с 2.1.144. В native CLI 2.1.113+ формула не проверена, но в `cli.js`
   до 2.1.112 и в SDK 0.3.332/0.3.339 она одна.
3. Хэш — от строки `CLAUDE_CONFIG_DIR` как она есть: worfy должна передавать путь всегда одной строкой (абсолютный, без
   `~` и `/` на конце); переименование папки теряет вход. Явное `CLAUDE_CONFIG_DIR=~/.claude` на macOS читает другую
   запись, чем запуск без переменной: Project-у без своего аккаунта переменную не задавать.
4. Два входа живут и обновляются независимо: разные записи или файлы, свой lock в каждой папке. Гонки известны только
   внутри одной папки — там, где worfy держит много Session-ов. Копировать `.credentials.json` между папками нельзя:
   refresh token одноразовый, после первого обновления одна копия перестанет работать.
5. Что делают `-p --resume` и SDK `resume` с Session чужого аккаунта, по прочитанному не установить. Косвенно: changelog
   говорит «in the terminal», у SDK нет ни причины отказа, ни сообщения для этого случая, а `-p` уже пропускает другой
   терминальный диалог (trust). Это скорее за «продолжает молча» или «падает общей ошибкой»; зависание не исключено.
6. По словам автора #113656, остановка при смене входа появилась в 2.1.333. Если так, граница «не выше 2.1.338» не
   защищает: в 2.1.333–2.1.337 диалог есть, а `CLAUDE_CODE_DISABLE_ACCOUNT_DIALOG` ещё нет. Spike стоит прогнать и на
   2.1.337 (`latest`), не только на 2.1.339.
7. Устойчивого id аккаунта публичный API не даёт; `accountUuid` + `organizationUuid` есть только во внутренней строке
   `session-owner` и в telemetry. Без личных данных проще всего помнить у Session папку worfy, где она начата, и
   продолжать только в ней; смену входа внутри папки ловить сравнением с `accountInfo()` при старте. Что хранить —
   вопрос spec.
8. `CLAUDE_CODE_OAUTH_TOKEN` на процесс: без scope профиля `accountInfo()`, вероятно, не покажет ни email, ни
   организацию (как `claude auth status` в #84903 и у Classmethod); с папкой другого аккаунта может переписать её
   `oauthAccount` (#111612). Как основной путь — нет, бриф прав.
9. Harness plugin из marketplace ставить в каждую папку; опция SDK `plugins` работает в любой папке, но
   `${CLAUDE_PLUGIN_DATA}` свой в каждой. Hook-и, пишущие `~/.claude` жёстко, смешают аккаунты; при
   `CLAUDE_CODE_SUBPROCESS_ENV_SCRUB=1` они не увидят `CLAUDE_CONFIG_DIR` вовсе.
10. Windows по docs — файл в папке, как Linux. Код уже умеет Credential Manager с тем же суффиксом по папке; если его
    включат по умолчанию, папки останутся раздельными, но перенос входа может его потерять (#103633).

## Неизвестно

- Что делают `claude -p --resume <id>` и `query({ options: { resume } })` в 2.1.333–2.1.339 с Session другого аккаунта
  или организации: молча продолжают, отказывают или ждут ответа на диалог. Код CLI — только в бинарниках > 250 MB.
- Действует ли `CLAUDE_CODE_DISABLE_ACCOUNT_DIALOG=1` в `-p` и SDK; был ли диалог уже в 2.1.333 (только слова автора
  #113656).
- Как CLI узнаёт аккаунт, под которым Session начата: пишет ли `session-owner` в каждый transcript или только с
  `restricted`; что значат `restricted: ["ldr"]` и attachment `credential_org`.
- Что в `accountInfo().organization` (имя или id) и какие ещё поля есть в JSON `claude auth status`.
- Чему равен `OAUTH_FILE_SUFFIX` в обычной сборке (по сторонним именам записей — пустая строка).
- Включён ли Credential Manager на Windows по умолчанию хоть у кого-то и получает ли его запись суффикс папки.
- Есть ли у Anthropic правило о нескольких аккаунтах одного человека: в Consumer Terms пункта нет.
