# 20: New Session, модель, Interrupt

Type: task
Status: open
Blocked by: 05
Source: [spec.md](../spec.md); порядок — [tickets.md](../tickets.md)

Кто: агент. Глубина review — `medium`. Размер — M. Номера строк — по commit-у `e7f48acec`, места искать по словам.

## Что получает человек

Начинает работу с телефона и меняет модель.

## Что строить

Канал `sessions.models` (`src/shared/ipc/sessions.ts`, `src/main/ipc/sessions.ts`), экран New Session, меню чата: Model и effort, Open Project, Interrupt.

## Готово, когда

- [ ] отказ на любом из трёх вызовов (создать, модель, сообщение) не теряет текст и не создаёт второй Session при повторе;
- [ ] Interrupt с фоновыми задачами говорит, сколько их, и шлёт `endTasks`;
- [ ] worfy без `sessions.models`: строки Model нет, остальное работает.
- [ ] Верно всё из раздела «Для каждого Ticket-а» в [tickets.md](../tickets.md).
