# 11 — MCP и аккаунты сегодня: что живёт в папке аккаунта, а что держит worfy

Type: research
Status: done 2026-12-08T16:30Z
Blocked by: —
Source: [map.md](../map.md); ответ владельца на Q15, 2026-12-08 ([Ticket 05](05-где-живут-аккаунты-и-как-входят.md), Comments)

## Question

Какие серверы MCP Session получает сегодня, где лежит их вход и что из этого меняется, когда Project переходит на
другой Vendor account?

- Integration-ы worfy (ADR-0111, Epic `worfy-integrations`, 10 из 11 Ticket-ов сделаны): что уже работает; можно ли
  включить две Integration-ы одного сервиса в одном Project-е и получить обе в одной Session; есть ли включение сразу
  во всех Project-ах; «Add as integration» у сервера Claude Code; путь для Codex.
- Серверы внутри папки Claude Code: scope `user` и `local` в `.claude.json`, серверы plugin-ов, connector-ы
  claude.ai; где Claude Code хранит их OAuth-вход; что пропадает или требует нового входа при другой
  `CLAUDE_CONFIG_DIR`. Scope `project` (`.mcp.json` в репозитории) — для сравнения.
- Codex: серверы в `config.toml` каждой `CODEX_HOME`; OAuth-вход MCP на macOS общий для всех папок (Ticket 03).
- Как worfy сегодня показывает серверы Claude Code (группа «From Claude Code», `mcp.allowed`, MCP inventory) и что
  покажет на аккаунт.
- Slack: есть ли сейчас у Slack сервер MCP, в который может войти сторонний клиент (сверить с ADR-0111, п. 6).

## Answer

- Integration-ы worfy уже дают две Jira в одной Session: у каждой своё имя сервера из метки и свои token-ы; живая
  приёмка Epic-а ждёт владельца. Их вход лежит в папке данных worfy и смену аккаунта Project-а переживает. Включение —
  только по Project-у: «во всех Project-ах» и привязки к аккаунту нет.
- Серверы Claude Code (user, local, project, plugin) держат OAuth-вход в разделе `mcpOAuth` той же записи Keychain,
  что и вход Claude: под другой `CLAUDE_CONFIG_DIR` в каждый нужен новый вход. Перенести его без входа Claude нельзя —
  только перевести сервер в Integration. Connector-ы claude.ai приходят от аккаунта claude.ai и его организации.
- Codex на macOS делит OAuth-вход MCP между всеми `CODEX_HOME`: вход переживает смену, но общий для всех аккаунтов.
- MCP inventory и проверки connector-ов worfy сейчас идут под аккаунтом по умолчанию.
- Slack по-прежнему пускает только зарегистрированный Slack app, регистрации клиента на лету нет; ADR-0111, п. 6 в силе.
- Подробности — [заметка](../research-mcp-и-аккаунты.md).
