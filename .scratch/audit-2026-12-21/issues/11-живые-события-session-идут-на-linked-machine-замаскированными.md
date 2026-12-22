# 11 — Живые события Session, side answer и запросы идут на Linked machine замаскированными

Type: task
Status: claimed 2026-12-22T02:21Z
Branch: audit-2026-12-21-11
Blocked by: —
Source: [spec.md](../spec.md), раздел «Masking», находка masking-1

Кто: агент. Глубина review — `medium`. Важность: MED (линза дала HIGH; перекрёстная проверка снизила: на Linked
machine — второй компьютер того же владельца — уходят значения, которые документация обещает не отдавать).

## Что происходит

- `src/main/ipc/agent.ts:102-103` — `return (sessionId, event) => clients((target) => emit(target, agentEvent,
  { sessionId, event }))`. Так же без маскировки уходят `agentSideAnswer` (`:359`) и `agentRequests` (`:439`).
- `clients` включает клиентов link-а (`addClient`, `src/main/link/ipc-adapter.ts:163`, `:206`). Значит, вывод tool-а и
  текст агента с реальными значениями (например, прочитанный `.env`) уходят на Linked machine как есть. Маскируется
  только история (`maskedEvents`, `src/main/ipc/claude-home.ts:421`).
- `docs/features/masking.md:99`: «no event and no `project` channel carries a real value».

## Что делаем

1. Для удалённого клиента событие, side answer и запрос проходят через `historyMaskers(masking, cwd)` (`src/main/agent/
   session/masking.ts:413`) — так же, как в `maskedEvents`; таблица сохраняется (`masker.save()`). Локальное окно
   получает события как сейчас.
2. Маскировка одного события не задерживает остальных клиентов: ошибка маскировки — событие не уходит удалённому
   клиенту, пишется в log.

## Готово, когда

- [ ] Contract test: Session с замаскированным значением в таблице; живое событие с этим значением на удалённом клиенте
      содержит placeholder, на локальном — значение. До исправления — значение на обоих (записано в PR).
- [ ] Contract test: то же для side answer и запроса permission.
- [ ] `docs/features/masking.md:99` верна без правки; gate fast зелёный.

## Тесты

- `test/contract/masking-link.test.ts` — пункты 1, 2 (extend).

## Где в коде

- `src/main/ipc/agent.ts` — `agentEvent`, `agentSideAnswer`, `agentRequests`
- `test/contract/masking-link.test.ts` — test-ы Linked machine
