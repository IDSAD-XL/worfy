# 543: Needs you и Acceptance: очередь не пропадает и ведёт куда надо

Type: task
Status: open
Blocked by: None — can start immediately
Source: поиск ошибок 2026-12-28, чтение кода, head `17d054100`

Кто: агент. Глубина review — `medium`. Номера строк — по этому head.

## Что получает человек

Проверки не исчезают из Acceptance из-за одного неудачного чтения. Product Session не просит ответа, пока сама работает. Клик открывает проверку того Project-а, в котором нажали.

## Что делаем

1. **[med]** `AcceptanceService.follow` при `model.error` держит прошлое удачное чтение; без него — имя Project-а и причина вместо «No check waits for you» (`src/main/acceptance/service.ts`).
2. **[med]** Product Session в ходе с отчётом Subagent-а: Ask нет, пока state не `idle` (`src/main/asks/sources.ts`, `turnOf`).
3. **[med]** Ticket с номером 00 и `Waits: owner` не ломает список: одна схема номера в четырёх местах (`src/shared/asks/asks.ts:85`, `src/shared/ipc/asks.ts:31`, `src/shared/ipc/autopilot.ts:210`, `:318`).
4. **[low]** «N checks are ready» открывает первую проверку этого Project-а; Schedule открывается на своём (`needs-you-actions.ts`).
5. **[low]** `Waits: Owner` с большой буквы даёт notification; забытая строка `Waits:` у `open` и `done` — нет (`src/main/notify.ts`, `src/main/workflow/waits-notify.ts`).

Не здесь: Ticket, у которого есть и вопрос, и ручной пункт (`src/shared/acceptance/queue.ts:64`), ждёт решения владельца.

## Готово, когда

- [ ] Каждый взятый пункт: test, красный без исправления. Пункт, который test-ом не подтвердился, назван в «Итоге» с причиной.
- [ ] Страницы docs/features говорят новое поведение.
- [ ] CI PR-а зелёный.
