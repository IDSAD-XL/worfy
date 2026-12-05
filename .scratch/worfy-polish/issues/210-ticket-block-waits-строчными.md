# 210 — `ticket block --waits` пишет owner, team и agent строчными

Type: task
Status: done 2026-12-05T07:05Z
PR: #2656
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
  - evidence: test-run pass · `bash harness/bin/tests/ticket-header.test.sh` exit 0 · mac - · 2386358667047b0e63e08f525004e4e2c637ef36
  - evidence: review pass · PR #2656 · - - · 0bc993d57a026bd3f813040dc4d77cbe2a4aa6be
- [ ] Shell test: пустой `--waits`, `--waits` с переносом строки и `--waits` не с `block` отказывают, как раньше.
  - evidence: test-run pass · `bash harness/bin/tests/ticket-header.test.sh` exit 0 · mac - · 2386358667047b0e63e08f525004e4e2c637ef36
  - evidence: review pass · PR #2656 · - - · 0bc993d57a026bd3f813040dc4d77cbe2a4aa6be
- [ ] `harness/bin/TICKETS.md` называет запись трёх слов строчными.
  - evidence: commit pass · worfy-polish/210: ticket block --waits writes owner, team and agent in lower case · - - · 2386358667047b0e63e08f525004e4e2c637ef36
  - evidence: review pass · PR #2656 · - - · 0bc993d57a026bd3f813040dc4d77cbe2a4aa6be
- [ ] `pnpm lint`, `pnpm typecheck`, `pnpm test` — exit 0; `ci-ok` зелёный на head PR.
  - evidence: test-run pass · `pnpm lint` exit 0, `pnpm typecheck` exit 0 · mac - · 2386358667047b0e63e08f525004e4e2c637ef36
  - evidence: ci-check pass · https://github.com/IDSAD-XL/worfy/actions/runs/47473057225/job/145532276406 · ci - · 0bc993d57a026bd3f813040dc4d77cbe2a4aa6be

## Итог

`ticket block … --waits` после обрезки по краям и всех прежних отказов сравнивает значение со словами `owner`, `team`,
`agent` без учёта регистра и пишет совпавшее строчными (`harness/bin/ticket:200-203`): `--waits Team` → `Waits: team`,
`--waits=Agent` → `Waits: agent`. Имя Machine пишется как передано (`Mac mini`). Отказы — пустое значение, пробелы,
перенос строки, `--waits` не с `block` — стоят до этой строки: тексты и коды выхода прежние. `harness/bin/TICKETS.md`
называет запись трёх слов строчными.

Test-ы: новый блок в `harness/bin/tests/ticket-header.test.sh` (своя папка Epic-а `wt`, чтобы не задеть fixture-ы
`ep`). До правки — exit 1, 6 из 124 красные (`Team`, `AGENT`, `Owner`, ` tEaM `, `--waits=Agent`, `epic-status` читает
`Agent`); после — exit 0. Пять мутантов кода красные: всё строчными (ломает `Mac mini`), без `owner` в списке, совпадение по
началу слова (ломает `Agents`), правка не доходит до `block`, слово пропускает `--waits` с `claim` и `open`.

Выбор там, где ticket молчит:
- Только слово целиком: `Agents` или `Owner-box` — имя Machine, регистр не меняется.
- Форма `--waits=<who>` ведёт себя так же, как `--waits <who>`.
- Старые строки `Waits: Team` в уже заблокированных Ticket-ах этот Ticket не переписывает: правка только в записи
  `block`, а worfy после worfy-project-panel 02 и так читает слова без регистра.
