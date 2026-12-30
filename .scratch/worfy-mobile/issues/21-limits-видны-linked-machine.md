# 21: Limits видны Linked machine

Type: task
Status: open
Blocked by: 02
Source: [spec.md](../spec.md); порядок — [tickets.md](../tickets.md)

Кто: агент. Глубина review — `medium`. Размер — S. Номера строк — по commit-у `e7f48acec`, места искать по словам.

## Что получает человек

Ничего до Ticket-а 12.

## Что строить

`limits.open` и `limits.changed` — `project`, `read`; для Linked machine подписи аккаунтов заменены номером. `src/shared/ipc/limits.ts`, `src/main/ipc/limits.ts`, Amendment ADR-0066.

## Готово, когда

- [ ] с доступом Off — отказ, с Read only — ответ без подписей; окно видит прежнее;
- [ ] писать в Limits Linked machine не может ни одним каналом.
- [ ] Верно всё из раздела «Для каждого Ticket-а» в [tickets.md](../tickets.md).
