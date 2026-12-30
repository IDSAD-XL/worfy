# 22: Epic и pull request

Type: task
Status: open
Blocked by: 12
Source: [spec.md](../spec.md); порядок — [tickets.md](../tickets.md)

Кто: агент. Глубина review — `medium`. Размер — M. Номера строк — по commit-у `e7f48acec`, места искать по словам.

## Что получает человек

Видит, где стоит Epic и что с pull request-ом.

## Что строить

Страница Epic-а (`epic.read`), «Write to the Orchestrator»; страница pull request-а (`prSearch.pull`, `checks.get`), Open on GitHub, Open the chat; строки «Ready, wait for your review» в Overview.

## Готово, когда

- [ ] Epic без таблицы Wave-ов и Epic на 60 Ticket-ов;
- [ ] pull request не прочитан или GitHub отказал во входе — сказано словами;
- [ ] действий с pull request-ом нет.
- [ ] Верно всё из раздела «Для каждого Ticket-а» в [tickets.md](../tickets.md).

## Сборка E

После этого Ticket-а Orchestrator ставит сборку на телефон владельца. Попробовать: найти, где стоит Epic; открыть pull request на GitHub.
