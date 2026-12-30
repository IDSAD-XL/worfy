# 16: Правила чата без React — общий код

Type: task
Status: open
Blocked by: 24
Source: [spec.md](../spec.md); порядок — [tickets.md](../tickets.md)

Кто: агент. Глубина review — `high`. Размер — L. Номера строк — по commit-у `e7f48acec`, места искать по словам.

## Что получает человек

Ничего; чат в окне такой же.

## Что строить

В `src/shared/chat/` переезжают `fold`, `history`, `line-ends`, `asking`, `agent-status` (в нём `stepText` для 17), `approved-calls`, `quote-comments` из `src/renderer/session/` и текст ответа на Ticket из `src/renderer/project-panel/needs-you.ts`.
`fold.ts` сегодня отдаёт дальше чужое, `row-window`: он остаётся в окне, и окно берёт его прямо. `work-rows` ждёт 25: он стоит на `steps`.

## Готово, когда

- [ ] старых файлов нет, повторных экспортов ради совместимости тоже;
- [ ] логика не изменена: `git diff -M` показывает в перенесённых файлах только import-ы и строку про `row-window`; в test-ах чата изменён только путь import-а;
- [ ] `src/shared/chat/` не тянет React, DOM и Node: test по import-ам;
- [ ] `hermes-check.mjs` зелёный на `src/shared/chat/`, `test:perf` не хуже main.
- [ ] Верно всё из раздела «Для каждого Ticket-а» в [tickets.md](../tickets.md).
