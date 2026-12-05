# 210 — `ticket block --waits` пишет owner, team и agent строчными

Type: task
Status: claimed 2026-12-05T03:12Z
Branch: worfy-polish/210
Blocked by: None — can start immediately
Source: решение владельца 2026-12-04 (вопросы после review PR #2611, Q4, «все да»); вердикт review 2611-r1 и «Итог»
Ticket-а [worfy-project-panel 02](../../worfy-project-panel/issues/02-кого-ждёт-ticket-и-список-просьб.md).

Кто: агент. Глубина review — `low`.

## Что происходит

- `ticket block <epic> <NN> <reason> --waits <who>` записывает строку `Waits:` в шапку Ticket-а. Значение только
  обрезается по краям (`harness/bin/ticket:195-199`), регистр остаётся: `--waits Team` даёт `Waits: Team`.
- После worfy-project-panel 02 (PR #2611) worfy читает три слова `owner`, `team`, `agent` без регистра. Раньше часть
  мест сравнивала их строкой: `Team` считался именем Machine. Значит, у Ticket-а с `Waits: Team`, `Agent` или `Owner`
  поведение worfy отличается от того, что было до #2611 (уведомление, порог stuck, точка Pipeline) — «Итог» Ticket-а 02
  это перечисляет.
- `harness/bin/TICKETS.md:39-41` описывает значения строчными: `owner | team | agent | <machine name>`.

## Что строить

1. `ticket block … --waits` записывает `owner`, `team` и `agent` строчными, в каком бы регистре их ни передали
   (`--waits Team` → `Waits: team`). Имя Machine остаётся как передано.
2. Остальное поведение `--waits` не меняется: пустое значение и перенос строки — отказ с тем же текстом; `--waits` только
   с `block`.
3. `harness/bin/TICKETS.md` говорит, что три слова записываются строчными. Текст Harness — на английском (ADR-0074).

## Где в коде

- `harness/bin/ticket` — разбор `--waits` (строки 140-199) и запись `Waits:`
- `harness/bin/TICKETS.md` — описание строки `Waits:`
- `harness/bin/tests/ticket-header.test.sh` — shell test-ы шапки Ticket-а; новый случай сюда

## Готово, когда

- [ ] Shell test, красный до правки: `ticket block … --waits Team`, `--waits AGENT` и `--waits Owner` пишут `Waits: team`,
  `Waits: agent` и `Waits: owner`; `--waits "Mac mini"` пишет `Waits: Mac mini`.
- [ ] Shell test: пустой `--waits`, `--waits` с переносом строки и `--waits` не с `block` отказывают, как раньше.
- [ ] `harness/bin/TICKETS.md` называет запись трёх слов строчными.
- [ ] `pnpm lint`, `pnpm typecheck`, `pnpm test` — exit 0; `ci-ok` зелёный на head PR.
