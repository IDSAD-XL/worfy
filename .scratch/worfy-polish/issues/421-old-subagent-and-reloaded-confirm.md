# 421 — Autopilot: старый Subagent не держит Tickets новой Wave, а перезагрузка окна не оставляет агента ждать ответа

Type: task
Status: claimed 2026-12-25T01:10Z
Branch: worfy-polish/421
Blocked by: None — can start immediately
Source: scan 2026-12-25 (запуск Autopilot из чата, картинки, Bindings), дефекты 1 и 3; прочитано в коде

Кто: агент. Глубина review — `medium`.

## Что происходит

1. В Session Orchestrator-а когда-то оборвался Subagent посреди внешнего вызова (`git push`). Позже в этой же Session первая Wave Autopilot-а; worfy перезапускается посреди неё. `heldTickets` (`src/main/autopilot/held-tickets.ts`) читает все файлы `subagents/` Session, без отбора по времени, и run не продолжает Tickets: «git push … may or may not have run». Старый Subagent без Ticket-а держит все Tickets Wave.
2. Агент вызвал `autopilot_start`, окно Start Autopilot открыто, человек перезагрузил страницу (View ▸ Reload). Окна больше нет, агент ждёт до 10 минут, а новая просьба отклоняется: «already waits for the user to confirm it» (`WindowAsks.ask` в `src/main/autopilot/chat-confirm.ts` слушает только `closed`).

Red test-ы: `scans/chatstart/zz-scan-held-old-subagent.test.ts`, `zz-scan-ask-reload.test.ts`.

## Что делаем

- Пункт 1: считаются только Subagent-ы, которые что-то писали после начала этой Wave (`wave-started` в journal-е). `subagentsBeside` уже принимает `keep`, а `src/main/quit-grace.ts` так отсекает старые файлы: возьми то же. Ошибаться надо в сторону осторожности: время файла или начало Wave не прочитать — Subagent считается, как сейчас. Продолжение Wave после прежнего перезапуска считает от начала самой Wave, а не от последнего старта worfy.
- Пункт 2: новый документ в окне или гибель renderer-а завершает просьбу так же, как закрытие окна (`onNewDocument`, `onPageGone` из `src/main/clients.ts`). Агент сразу узнаёт, что окна с вопросом больше нет, и может попросить снова. Переход внутри страницы просьбу не завершает.

## Готово, когда

- [ ] Test-ы на оба пункта, красные без исправления; также: Subagent этой Wave по-прежнему держит свой Ticket, Subagent без Ticket-а из этой Wave держит все, старый файл дописан во время Wave, после reload вторая просьба открывает окно.
- [ ] Прежние test-ы Autopilot и quit зелёные, mutant-ы красные. `docs/features/autopilot.md` и `autopilot-chat.md` говорят то же, что код.
- [ ] CI PR-а зелёный.

## Где в коде

- `src/main/autopilot/held-tickets.ts`
- `src/main/autopilot/run.ts` — вызов `deps.heldTickets`
- `src/main/autopilot/chat-confirm.ts` — `WindowAsks.ask`
