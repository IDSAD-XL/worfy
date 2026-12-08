# 03 — Codex: своя папка входа на аккаунт

Type: research
Status: done 2026-12-08T15:19Z
Blocked by: —
Source: [map.md](../map.md), [бриф Orchestrator-а](../brief.md)

## Question

Работает ли для Codex тот же образец — своя папка `CODEX_HOME` на аккаунт ChatGPT — и чем он отличается от Claude
Code?

- Что переносит `CODEX_HOME`: `auth.json`, `config.toml`, transcript-ы.
- Где хранится вход при `cli_auth_credentials_store = keyring`: на папку или один на компьютер.
- Учитывает ли `CODEX_HOME` app-server, через который worfy ведёт Codex.
- Проверяет ли Codex аккаунт при продолжении thread-а, как Claude Code 2.1.339.
- Есть ли id аккаунта или workspace, чтобы сравнить аккаунты без email.

## Answer

- Образец работает: `CODEX_HOME` уносит вход, `config.toml`, `sessions/`, историю, log-и и SQLite; папка нужна заранее.
- По умолчанию вход хранится в файле `auth.json` в папке, на macOS и на Windows. При `keyring` ключ записи — хэш пути
  папки, так что входы не перетирают друг друга. Исключение — OAuth-входы MCP на macOS: они общие для всех папок.
- app-server учитывает `CODEX_HOME` и называет свою папку в ответе на `initialize`. worfy сейчас `CODEX_HOME` не
  задаёт: Codex берёт папку из окружения приложения, обычно `~/.codex`.
- Проверка аккаунта при resume появилась в 0.168.0, но выключена по умолчанию и работает только для клиентов
  `codex-tui` и `codex_exec`, не для `worfy`. Значит, worfy сам продолжает thread только в его папке.
- В 0.166.0 `account/read` отдаёт email, план и `workspaceName`; `userId` есть с 0.169.0. Id workspace есть только в
  experimental-поле или в `accountId` из `account/rateLimits/read`.
  Подробности — [заметка](../research-codex-папка-входа.md).
