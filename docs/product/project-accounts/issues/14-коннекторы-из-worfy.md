# 14 — Добавлять коннекторы из worfy: какой каталог и что делает Add

Type: grilling
Status: done 2026-12-08T16:49Z
Blocked by: 12, 13
Source: [map.md](../map.md); ответ владельца на Q15, 2026-12-08 ([Ticket 05](05-где-живут-аккаунты-и-как-входят.md), Comments)

## Question

- Что владелец называет «Claude marketplace»: каталог connector-ов claude.ai, marketplace-ы plugin-ов Claude Code или
  каталог серверов MCP вообще.
- Что делает Add: создаёт Integration worfy, ставит plugin в папку аккаунта или добавляет connector в claude.ai.
- Где это в интерфейсе: рядом с Add integration или отдельно.

## Answer

Владелец 2026-12-08, Q28–Q29: «все да». Факты — [заметка Ticket-а 12](../research-каталоги-коннекторов.md).

- «Claude Marketplace» — официальное имя страницы claude.com/marketplace; её connector-ы — каталог claude.ai, без API,
  scraping запрещён Consumer Terms, вход держит Anthropic, до Codex не доходит.
- Q28. В Add integration — поиск по каталогу: проверенный список worfy плюс строки официального marketplace plugin-ов
  Claude Code (`anthropics/claude-plugins-official`), закреплённые на commit-е и обновляемые с релизами worfy; Add
  создаёт Integration. Для сервисов, которые бывают только connector-ом claude.ai (Slack), — действие «Add to
  claude.ai»: install link или `claude mcp add --web` под аккаунтом Project-а, человек заканчивает в браузере.
- Q29. Официальный MCP Registry в первой версии не показываем: preview, «not intended to be directly consumed by host
  applications», записи никто не проверяет. Любой адрес добавляется через Custom server.
