# 13 — MCP при нескольких аккаунтах: несколько входов в один сервис, привязка к аккаунтам, Project и глобально

Type: grilling
Status: done 2026-12-08T16:49Z
Blocked by: 11
Source: [map.md](../map.md); ответ владельца на Q15, 2026-12-08 ([Ticket 05](05-где-живут-аккаунты-и-как-входят.md), Comments)

## Question

- Несколько входов в один сервис в одной Session (две Jira, два Slack): что уже даёт Integration, где граница.
- Привязка MCP к Vendor account: Project переходит с аккаунта на аккаунт без нового входа в MCP; Integration можно
  ограничить аккаунтами (рабочая Jira — только под рабочим аккаунтом).
- Настройка гибкая: на Project и глобально — что значит «глобально» (вся Machine, все Project-ы аккаунта).
- Что с серверами, которые живут в папке аккаунта, и с connector-ами claude.ai при смене аккаунта Project-а.
- Что переносится в новую папку аккаунта (Q15 третьего раунда).
- Эта часть — в Epic-е `worfy-accounts` или отдельным Epic-ом.

## Answer

Владелец 2026-12-08, пятый раунд Q22–Q27: «все да». Факты — [заметка Ticket-а 11](../research-mcp-и-аккаунты.md).

- Q22. Вход в MCP, который должен пережить смену аккаунта, держит worfy — это Integration. Серверы Claude Code (scope
  `user`, `local`, plugin-ы) и connector-ы claude.ai остаются у своего аккаунта: при смене приходит набор нового. Когда
  Project меняет аккаунт, worfy называет серверы старой папки, которыми Project пользовался, и предлагает для каждого
  «Add as integration».
- Q23. У Integration две новые настройки. «Accounts»: All (по умолчанию) или список Vendor account — под аккаунтом не
  из списка Integration выключена, даже если включена в Project-е. «On in»: выбранные Project-ы (как сейчас) или все
  Project-ы Machine; любой Project может выключить её у себя.
- Q24. Два Slack не делаем: сервер Slack пускает только зарегистрированное приложение Slack (ADR-0111, п. 6; решение
  владельца 2026-11-20 в силе). Slack остаётся connector-ом claude.ai — один на аккаунт claude.ai.
- Q25. Codex: в папках, которые создаёт worfy, `mcp_oauth_credentials_store = "file"`; для первой и подключённых папок
  — non-critical строка Health check с Fix.
- Q26 (Q15) — записан в [Ticket-е 05](05-где-живут-аккаунты-и-как-входят.md).
- Q27. MCP-часть — отдельный Epic `worfy-mcp-accounts` после `worfy-accounts` и после приёмки `worfy-integrations`:
  «Add as integration» при смене аккаунта, настройки Accounts и On in, коннекторы из каталога. В `worfy-accounts`
  остаются MCP inventory и проверка connector-ов по аккаунту Project-а, имена серверов Integration по набору этого
  аккаунта и Codex `file` store.
