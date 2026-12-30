# 12: Overview

Type: task
Status: open
Blocked by: 19, 21
Source: [spec.md](../spec.md); порядок — [tickets.md](../tickets.md)

Кто: агент. Глубина review — `medium`. Размер — L. Номера строк — по commit-у `e7f48acec`, места искать по словам.

## Что получает человек

За десять секунд знает всё важное.

## Что строить

Running now, Since you left, Limits, Next, окна Computers, Limits и Schedule; Overview одного Project-а с Epic-ами. Полосы Limits — `limitBars` из `src/shared/agent/limits.ts`.

## Готово, когда

- [ ] «с прошлого раза» считается от момента, когда телефон отложили не меньше чем на 10 минут; test с часами;
- [ ] пустой раздел не показан, а «Nothing waits for you» и «Nothing runs at the moment» показаны;
- [ ] «By about …» нет, когда данных мало; «At this pace» нет в первых 10 % окна Limits;
- [ ] старый worfy без Limits для телефона: раздела нет, строка об обновлении одна;
- [ ] весь Overview — из `home` и `limits.open`: test считает вызовы.
- [ ] Верно всё из раздела «Для каждого Ticket-а» в [tickets.md](../tickets.md).
