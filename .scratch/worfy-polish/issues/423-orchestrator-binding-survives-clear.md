# 423 — Ручная привязка Orchestrator-а к Ticket переживает /clear, а меню снимает привязку той беседы, что на Node сейчас

Type: task
Status: claimed 2026-12-25T01:37Z
Blocked by: 422
Source: отчёт агента и review тикета 422, 2026-12-25; прочитано в коде

Кто: агент. Глубина review — `medium`.

## Что происходит

1. После 422 ручной Binding Session Node переживает `/clear`. У Orchestrator-а нет: `src/main/agent/orchestrator.ts` (`apply`, `init`) пишет в Node новый id, а Binding остаётся под старым.
2. `src/renderer/canvas/overlays/BindingDrop.tsx`: меню запоминает id беседы, когда открывается. Кончился `/clear`, пока меню открыто, — «Remove binding» снимает Binding прежней беседы, а Node остаётся привязан.

## Решение (Orchestrator, 2026-12-25; владелец может изменить)

- `/clear` у Orchestrator-а: ручной Binding переносится, как в 422 (`carryManual`); launch не переносится.
- «New Orchestrator Session», новая Session Wave-а Autopilot-а и смена Vendor-а или аккаунта Project-а: не переносится. Это новая Session, которую начали заново, а не продолжение той же.

## Что делаем

- Пункт 1 тем же `carryManual`, до записи нового id в Node; отказ записи — строка в log-е без Ticket-а, Session работает дальше.
- Пункт 2: id берётся из Node в момент клика.
- Различить `/clear` и новую Session по тому, что код уже знает (`run.fresh`, `entry.vendor`, событие `renamed` с `newConversation`), без нового флага, если это возможно.

## Готово, когда

- [ ] Test-ы, красные без исправления: `/clear`, дважды подряд, после Remove binding, New Orchestrator Session, новая Session Wave-а, смена Vendor-а, перезапуск worfy; меню, открытое до конца `/clear`.
- [ ] Прежние test-ы Orchestrator-а, Bindings и меню зелёные, mutant-ы красные. `docs/features/workflow.md` говорит то же, что код.
- [ ] CI PR-а зелёный.

## Где в коде

- `src/main/agent/orchestrator.ts` — `apply`
- `src/main/agent/app-orchestrators.ts` — подключение
- `src/renderer/canvas/overlays/BindingDrop.tsx`
