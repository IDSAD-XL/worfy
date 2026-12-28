# 569: Замок Ticket-а не попадает в git, и все записи идут под ним

Type: task
Status: open
Blocked by: 538
Source: review worfy-polish/538 (PR #3578), находки уровня low двух reviewer-ов, 2026-12-28

Кто: агент. Глубина review — `medium`.

## Что делаем

1. После Ctrl+C замок остаётся в папке Ticket-ов, и `git add .scratch` берёт `.lock/owner` в commit (`harness/bin/ticket:624`). Замок лежит вне папки Ticket-ов.
2. Правка Ticket-а из worfy (`src/main/ipc/epic-edit.ts:14`) и запись ответа владельца (`owner-check/record.cjs`) берут тот же замок.
3. `harness/hooks/gate.mjs:1128` не советует `GATE_SCOPE=all`, когда он уже задан. `harness/hooks/stop.mjs:304` даёт на Windows команду для PowerShell.
4. `harness/bin/TICKETS.md:77-79` называет предел 60 s так, как он есть.
5. Зелёный `fast` не снимает красный `full` того же head-а. `after-compact` при `parallel: single` называет верный Ticket.

## Готово, когда

- [ ] Пункты 1–3 и 5: test на каждый, красный без исправления, в том числе замок по symlink и «`ticket evidence` без записи замок не берёт».
- [ ] `docs/features/harness.md` и русская страница верны. CI PR-а зелёный.

## Где в коде

- `harness/bin/ticket`, `harness/hooks/gate.mjs`, `stop.mjs`, `after-compact`; `src/main/ipc/epic-edit.ts`
