# Codex: своя папка входа `CODEX_HOME` на аккаунт — research

- **Дата:** 2026-12-08. Код worfy — `origin/main` `3efd012f3`. Codex в worfy — 0.166.0 (`package.json:37`; бинарь
  сборки отвечает `codex-cli 0.166.0`).
- **Ticket:** [03](issues/03-codex-своя-папка-входа.md) темы `project-accounts`; карта — [map.md](map.md). Статус:
  исследование, не решение.
- **Коротко.** Образец работает: `CODEX_HOME` уносит вход, настройки, transcript-ы, историю, log-и и SQLite-базу.
  Входы двух папок не перетирают друг друга; исключение — OAuth-входы в MCP server-ы на macOS. Проверка аккаунта при
  resume есть с 0.168.0, но выключена и не для клиента `worfy`. `userId` в `account/read` появился только в 0.169.0.
- **Как проверено.** Исходники Codex прочитаны по тегам `rust-v0.166.0` (версия worfy), `rust-v0.174.0` (последний
  stable, 2026-12-04) и `rust-v0.176.0-alpha.42`. Ссылка `<путь>:<строки>` в коде Codex — файл `codex-rs/<путь>` в
  `openai/codex` по тегу `rust-v0.166.0`, с пометкой `@0.174.0` — по тегу `rust-v0.174.0`; `#N` — PR из release
  notes. Документация developers.openai.com прочитана через curl, цитаты дословные; форум и issue — через WebFetch,
  слова могут отличаться. 11 вызовов GitHub API. `codex` запускался только с `--version`; `auth.json` и keyring не
  читались.

## Факты

### 1. Что переносит `CODEX_HOME`

- «Returns the path to the Codex configuration directory, which can be specified by the `CODEX_HOME` environment
  variable. If not set, defaults to `~/.codex`.» и «If `CODEX_HOME` is set, the value must exist and be a directory.»
  (`utils/home-dir/src/lib.rs:5–12`).
- «Codex stores its local state under CODEX_HOME (defaults to ~/.codex).»: `config.toml`, «auth.json (if you use
  file-based credential storage) or your OS keychain/keyring», «history.jsonl (if history persistence is enabled)»,
  «Other per-user state such as logs and caches» ([config-advanced][adv]).
- Transcript-ы лежат в `sessions/` и `archived_sessions/` (`rollout/src/lib.rs:86–87`), log-и — в `<папка>/log`.
  SQLite-база thread-ов — в самой папке, если не заданы `sqlite_home` или `CODEX_SQLITE_HOME`
  (`core/src/config/mod.rs:4317–4334`). MCP server-ы описаны в `config.toml` папки, запасной файл их OAuth-token-ов —
  `CODEX_HOME/.credentials.json` (`rmcp-client/src/oauth.rs:17`).

### 2. Где хранится вход (`cli_auth_credentials_store`)

- Режимы — `file | keyring | auto | ephemeral` ([auth][auth]). Default — `File` на всех ОС: `#[default]` /
  `/// Persist credentials in CODEX_HOME/auth.json.` / `File,` (`config/src/types.rs:136–141`, в `@0.174.0` так же).
  Значит, на macOS и Windows вход по умолчанию — файл `auth.json` в папке.
- Keyring-запись привязана к папке ([storage.rs:285–298][st]):
  ```rust
  const KEYRING_SERVICE: &str = "Codex Auth";
  // turns codex_home path into a stable, short key string
  fn compute_store_key(codex_home: &Path) -> std::io::Result<String> {
      let canonical = codex_home
          .canonicalize()
          .unwrap_or_else(|_| codex_home.to_path_buf());
      // … L292–296: SHA-256 of the path string as hex
      let truncated = hex.get(..16).unwrap_or(&hex);
      Ok(format!("cli|{truncated}"))
  ```
  Это backend `Direct`: Keychain на macOS, Credential Manager на Windows (`keyring-store/Cargo.toml:14–23`).
- Backend `Secrets` (по умолчанию только на Windows: feature `secret_auth_storage`, `default_enabled: cfg!(windows)`,
  `features/src/lib.rs:1140–1145`): token-ы в зашифрованном `CODEX_HOME/secrets/codex_auth.age`, passphrase — в keyring
  под service `"codex"`, account `secrets|<16 hex SHA-256 пути папки>` (`secrets/src/lib.rs:182–204`, `local.rs:42`).
- Исключение — OAuth-входы MCP в backend `Direct`: service `"Codex MCP Credentials"`, ключ — имя server-а и SHA-256
  от `type`, `url`, `headers`. Папка входит в ключ только у enterprise server-ов `ema-idp:`: «The OS keyring is shared
  across homes.» (`rmcp-client/src/oauth.rs:1056–1083`). Default `mcp_oauth_credentials_store` — `Auto`: keyring,
  а без него файл (`config/src/types.rs:150–159`).

### 3. Обновление token-ов, workspace при входе, известные проблемы

- «For sign in with ChatGPT sessions, Codex refreshes tokens automatically during use before they expire»
  ([auth][auth]). В коде — когда access token истекает в ближайшие 5 минут или `last_refresh` старше 8 дней
  (`login/src/auth/manager.rs:221–222, 3343–3350`).
- Процессы одной папки пишут вход под file lock `CODEX_HOME/auth.lock`: «Serialize the whole read/modify/write across
  managers and processes.» (`login/src/auth/storage.rs:189–208`). Перед обновлением вход перечитывается. Если account
  id в папке стал другим: «Your access token could not be refreshed because you have since logged out or signed in to
  another account. Please sign in again.» (`manager.rs:229, 3160–3191`).
- Про копии входа: «Do not share the same file across concurrent jobs or multiple machines.» ([ci-cd-auth][ci]).
- Workspace выбирают не в Codex: клиент передаёт `allowed_workspace_id` только при `forced_chatgpt_workspace_id`
  (`login/src/server.rs:589–598`). Выбор лежит в token-е как `chatgpt_account_id`: «Organization/workspace identifier
  associated with the token, if present.» (`login/src/token_data.rs:52–53`).
- 0.166.0 добавил experimental `accountSession/list` и `accountSession/switch` (#57514): смена workspace внутри входа,
  «Core checks the membership, stops loaded threads, exchanges the session token» (`app-server/README.md:668–682`).
- Известные проблемы: issue «First-class multi-account auth via '--auth-profile'» открыт с 2025-09-29 ([#4432][i4432]).
  Поддержка OpenAI на форуме 2026-09-16: «it does not document a supported way to keep two different ChatGPT accounts
  authenticated simultaneously» ([форум][f1]). Пользователь 2026-07-08: страница согласия не дала выбрать Business
  workspace, и Codex показал план Free; причина не названа ([форум][f2]).

### 4. app-server и `account/read`

- app-server находит папку той же функцией: `let codex_home = find_codex_home()?;` (`app-server/src/lib.rs:556`).
  `initialize` отвечает полем `codexHome`: «Absolute path to the server's $CODEX_HOME directory.» (тип
  `src/main/vendors/codex/protocol/ts/InitializeResponse.ts` в worfy).
- `account/read` в 0.166.0: `{account: {type: "chatgpt", email, planType, workspaceName}, requiresOpenaiAuth}`. Id
  workspace — только в experimental `workspaceRouting.chatgptAccountId`
  (`app-server-protocol/src/protocol/v2/account.rs:22–38, 587–600`).
- 0.169.0: «Expose ChatGPT user IDs in `account/read` responses» (#60004); в `@0.174.0` это поле `userId` верхнего
  уровня, не experimental (`account.rs:625–631`). `account/rateLimits/read` уже в 0.166.0 отдаёт `accountId`:
  «Account associated with this usage snapshot, when supplied by the backend.» (`account.rs:367–371`).

### 5. Продолжение thread-а под другим аккаунтом

- С 0.157.0 (#47113) rollout хранит создателя: «ChatGPT user that created this thread» и «ChatGPT account selected
  when this thread was created. Never updated on resume.» (`protocol/src/protocol.rs:3360–3365`). Файлы пути resume
  0.166.0 (`thread_processor.rs`, `thread_manager.rs`, `tui/src/session_resume.rs`) эти поля не читают; весь
  репозиторий не просматривался. Диалога вроде «This session belongs to another account» в источниках нет.
- 0.168.0 (2026-11-13): «Add a feature-gated account check for CLI thread resume» (#58890) и «Local TUI history and
  resume pickers filter newly created threads by the signed-in ChatGPT account.» (#58918).
- Проверка срабатывает, только если включён feature `cli_resume_account_check` (`UnderDevelopment`,
  `default_enabled: false` в `@0.174.0` и 0.176.0-alpha.42) и `clientInfo.name` — `"codex-tui"` или `"codex_exec"`;
  API key не сравнивается (`app-server/src/request_processors/thread_resume_account.rs:12–44`,
  `features/src/lib.rs:1224–1229`, оба `@0.174.0`). Ошибка — JSON-RPC `-32600`: «This thread was created with a
  different ChatGPT account or workspace. Sign in with the original account to resume it.»
- `thread/list` и `thread/search` принимают `currentAccountOnly: true` (не experimental, по умолчанию `false`):
  «Threads created before this change and threads without creator IDs stay visible across account switches.»;
  «Direct access by thread ID remains available.» (`app-server/README.md:32–38` `@0.174.0`).

### 6. Как worfy запускает Codex сейчас (`origin/main` `3efd012f3`, файлы `src/main/vendors/codex/`)

- Запуск передаёт процессу данное ему окружение: `const env = options.env ?? process.env`, `args: ['app-server']`
  (`src/main/vendors/codex/launch.ts:57, 71`). Session берёт `options.env ?? process.env` и добавляет `GH_TOKEN` и свои
  переменные, но не `CODEX_HOME` (`session.ts:971–981`); `appServerOptions()` и запросы аккаунта `env` не задают
  (`session.ts:1050–1061`, `account.ts:64–70`).
- `CODEX_HOME` worfy не задаёт, только читает: `env.CODEX_HOME || join(homedir(), '.codex')` (`account.ts:78–79`).
- Проверка входа: нет папки — «not signed in» без запуска (`account.ts:138–140`); иначе свой app-server и
  `account/read {refreshToken: false}`, учитывается только `type: 'chatgpt'` с `email` и `planType`
  (`account.ts:116–125`). Вход — `account/login/start {type: 'chatgpt'}` и страница в браузере (`account.ts:198–216`).
- Session аккаунт не читает: после старта отдаёт `{ type: 'account', loggedIn: true, subscriptionType: null, … }`
  (`session.ts:347`). Resume — `thread/resume {threadId, …}` (`session.ts:1025`).
- `initialize` — `clientInfo: { name: 'worfy', … }`, `capabilities: null` (`app-server.ts:113–116`). Агенты Harness —
  в `<CODEX_HOME>/agents/`, его `hooks.json` — в `CODEX_HOME` (`src/main/harness/codex-install.ts:26`,
  `harness-hooks.ts:25`).

## Выводы (выводы автора, а не факты источников)

1. Образец подходит. worfy создаёт папку аккаунта до первого запуска (без неё app-server не стартует) и передаёт
   `CODEX_HOME` в `env` Session-а и коротких app-server-ов входа; `codexHome` из `initialize` подтверждает папку.
2. Отличие от Claude Code: по умолчанию вход — `auth.json` в папке на macOS и Windows, без Keychain. `keyring` тоже
   разделён по папкам, но ключ — хэш пути: после переименования папки вход из keyring, вероятно, потеряется.
3. Чтобы аккаунты на macOS не делили OAuth-вход в один MCP server, каждой папке нужен
   `mcp_oauth_credentials_store = "file"` в `config.toml`.
4. `auth.json` между папками не копировать: у копий один refresh token, и они сломают друг друга. Человек входит в
   каждую папку отдельно. Несколько app-server-ов worfy на одной папке безопасны: есть lock и перечитывание входа.
   `CODEX_SQLITE_HOME` в окружении сольёт SQLite-базы аккаунтов в одну, поэтому процессам Codex его не передавать.
5. Проверка Codex при resume worfy не защищает. worfy сам помнит папку каждого Codex thread-а и продолжает thread
   только в ней, как и для Claude Code. В чужой папке thread по id, вероятно, не найдётся: его rollout лежит в
   `sessions/` другой папки. Проверить в spike.
6. В 0.166.0 аккаунты без email сравнимы только по `accountId` из `account/rateLimits/read`; с 0.169.0 есть `userId`.
   Аккаунт Project-а надёжнее задавать папкой, а email, план и `workspaceName` показывать человеку как подпись.
7. `accountSession/switch` не годится для одновременных Session-ов разных аккаунтов: он меняет вход всей папки,
   останавливает её thread-ы и к тому же experimental.

## Неизвестно

- Что вернёт `thread/resume` с id thread-а из другой папки — не запускалось.
- Как войти вторым аккаунтом при живой сессии ChatGPT в браузере (private-окно, `chatgptDeviceCode`) — не проверено.
- Совпадает ли `accountId` из `account/rateLimits/read` с `chatgpt_account_id` workspace-а — решает закрытый backend.
- Станет ли `cli_resume_account_check` включённым по умолчанию или общим для всех клиентов — в источниках нет.

[st]: https://github.com/openai/codex/blob/rust-v0.166.0/codex-rs/login/src/auth/storage.rs#L285-L298
[adv]: https://developers.openai.com/codex/config-advanced
[auth]: https://developers.openai.com/codex/auth
[ci]: https://developers.openai.com/codex/auth/ci-cd-auth
[i4432]: https://github.com/openai/codex/issues/4432
[f1]: https://community.openai.com/t/can-i-use-2-chatgpt-account-in-codex-simultaneously/1379038
[f2]: https://community.openai.com/t/paid-chatgpt-business-workspace-locked-into-free-tier-monthly-limit-inside-codex/1386022
