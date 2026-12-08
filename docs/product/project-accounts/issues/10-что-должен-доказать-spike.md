# 10 — Что должен доказать spike и что ждёт его итога

Type: grilling
Status: done 2026-12-08T16:10Z
Blocked by: 01, 07
Source: [map.md](../map.md), [бриф Orchestrator-а](../brief.md)

## Question

- Какие пункты брифа (а)–(д) остаются для spike-а после Ticket-а 01, и что добавить.
- Как spike идёт совместно с владельцем: два аккаунта, macOS и Windows.
- Что делает worfy, если `resume` под чужим аккаунтом в SDK зависает или продолжает молча.
- Что ждёт итога spike-а: bump SDK, остальные Ticket-ы Epic-а.

## Answer

Владелец 2026-12-08: «20 да». Spike — первый Ticket Epic-а, вместе с владельцем на двух его аккаунтах, на macOS и
Windows, на Agent SDK 0.3.337 (`latest`) и 0.3.339 (`next`). Проверяет:

1. оба входа живут одновременно и обновляются сами;
2. `resume` в своей папке работает;
3. вход внутри папки сменили — что при `resume` и в идущей Session: продолжение, ошибка или зависание;
4. можно ли спросить `accountInfo()` до первого сообщения;
5. что `CLAUDE_CODE_DISABLE_ACCOUNT_DIALOG` делает в SDK;
6. Harness из marketplace во второй папке;
7. Codex — две `CODEX_HOME` и отдельный вход в MCP-серверы в каждой.

До итога spike-а Agent SDK остаётся на 0.3.332 (поправка к границе «не выше 2.1.338» —
[для Orchestrator-а](../для-orchestrator-а-sdk-hold.md)). Ждут итога только Ticket-ы, где Session идёт в папке
аккаунта; модель аккаунтов, Settings, чтение всех папок и Limits по аккаунту начинаются сразу.
