# 07: Строка `Jira:` в Ticket-е видна в Epic overview

Type: task
Status: open
Blocked by: —
Source: [spec.md](../spec.md), «Основной путь», 6; «Швы в коде» («Строка `Jira:`»); «Wave-ы», Wave 5 и «После Wave 4 — остановка»

Кто: агент. Глубина review — `medium`. Номера строк — по main `225fe6286`.

**Блокеров по коду нет, но место Ticket-а — Wave 5.** После Wave 4 работа останавливается на настоящем использовании. Раньше этого решения
Ticket не берут, хотя `epic-status` показывает его свободным.

## Что получает человек

У Ticket-а worfy видно, из какой story Jira он вырос: ключ стоит рядом с Ticket-ом в Epic overview.

## Что строить

1. **Строка шапки** `Jira: <ключ>`, например `Jira: PROJ-211`. Одна строка, один ключ. Читается только в шапке, как `PR:` и `Waits:`: до первого
   заголовка `## ` после строки Status. Строка в блоке кода не считается.
2. **`harness/bin/epic-status`** сейчас незнакомую строку пропускает (`:379`), в JSON её нет (`:501`). Нужно поле `jira`. У Ticket-а без строки
   ключа в JSON **нет вовсе**: объект прежних Ticket-ов не меняется ни на байт, как сделано для `question` и `action`.
3. **`harness/bin/TICKETS.md`** — описание строки в разделе Header: кто пишет, где читается, что это ключ, а не адрес.
4. **`src/shared/workflow/types.ts`** — необязательное поле `jira`: старый Harness и старый worfy на Linked machine его не присылают.
5. **Epic overview** — ключ у Ticket-а в списке Ticket-ов. Это текст, а не ссылка: адрес сайта лежит в данных вида Jira, а не в Ticket-е.

`bin/ticket` строку не пишет и не удаляет: `claim`, `block`, `open` и `done` оставляют её на месте.

## Чего здесь нет

- Записи строки при нарезке — Ticket 08 (skill `to-tickets`). Поиска задетых Ticket-ов по ключу — Ticket 10. Ключа Jira в ветке, commit и PR:
  это отдельный Epic (решение 13).

## Где в коде

- `harness/bin/epic-status` — поля шапки `:379`, `ticketJson` `:501`
- `harness/bin/TICKETS.md`
- `src/shared/workflow/types.ts` — `epicStatusTicketSchema` `:53`, рядом с `waits` `:71`
- `src/renderer/epic-overview/TicketsTab.tsx`
- `harness/bin/tests/ticket-header.test.sh`, `test/contract/epic-status-parse.test.ts`, `test/unit/epic-overview-tickets.test.tsx`
- Правка `harness/` — читай `rules-history.md` Profile-а до начала

## Готово, когда

Каждый test красный без своего изменения.

- [ ] Shell test: строка в шапке даёт `"jira":"PROJ-211"`; в блоке кода и в разделе ниже — нет.
- [ ] Shell test: JSON Ticket-а без строки не изменился ни на байт.
- [ ] Shell test: `ticket claim`, `block`, `open` и `done` сохраняют строку.
- [ ] Contract test: ответ старого Harness без поля разбирается; поле доходит до модели workflow.
- [ ] Component test: ключ виден у Ticket-а со строкой, у остальных места не занимает; снимки в обеих темах посмотрены.
- [ ] `pnpm lint`, `pnpm typecheck`, `pnpm test` — exit 0; `ci-ok` зелёный на head PR.
