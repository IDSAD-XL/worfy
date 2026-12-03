# 185 — Старая запись trail даёт право менять путь проверок без отметки владельца

Type: bug
Status: claimed 2026-12-03T06:01Z
Branch: worfy-polish/185
Blocked by: None — can start immediately
Source: решение владельца 2026-11-29 (вопрос Q5 после [worfy-harness-guarantees 10](../../worfy-harness-guarantees/issues/10-отказы-guard-в-journal-и-run-history-кнопка-владельца.md)):
«при merge перепроверять старые записи по нынешнему списку путей проверок». Не находка review, а дыра в правиле.
Risk: high

Кто: агент. Глубина review — `high`, после VERIFIED — max-review (Risk: high).

## Что происходит

- Trail Ticket-а — раздел ticket-а со списком путей, которые PR-ам этого Ticket-а разрешено менять. Его читает
  `trailPaths` (`harness/lib/ticket-trail.cjs:85`); `land` сверяет с ним пути проверок PR-а — `verificationOf` и
  `verified` (`harness/bin/land`, `:967` и `:996`).
- Отметку владельца (commit status `owner`, кнопка «Allow verification change» в worfy) `land` требует только для
  записи, которую PR **добавляет** в trail и которая сейчас попадает в путь проверок — `trailExtensions` (`land`,
  `:922`): сравниваются trail fork point-а и trail head-а.
- Запись, которая уже есть в trail на main, не проверяется. Путь мог попасть в trail до того, как стал путём проверок:
  например `scripts/ci/run.sh` в trail, а `scripts/ci/**` добавлен в `verification.paths` Profile-а позже. Тогда в
  момент добавления отметка не требовалась, а теперь эта запись без срока разрешает PR-ам Ticket-а менять путь
  проверок без отметки владельца.

## Что строить

1. При merge (`land`) запись trail, по которой PR меняет путь проверок, считается, только если её разрешение
   подтверждено отметкой владельца: либо PR, который добавил эту запись на main, получил отметку `owner`, либо
   запись была путём проверок уже тогда и прошла по старому правилу. Иначе PR ждёт с причиной
   `verification path <path>: trail entry of <epic> <NN> predates its verification path — the owner's mark`, и
   отметка `owner` на head этого PR-а его пропускает.
2. Другой путь, если первый дорог (поиск PR-а по `git log` записи): запись trail, которая называет путь проверок,
   всегда требует отметку `owner` на head PR-а, который этот путь меняет. Выбор пути и его причина — в «Итог»;
   стоимость — сколько вызовов `git`/`gh` добавляет один проход `land`.
3. `land --verification <pr>` показывает такую запись в своём JSON, чтобы кнопка «Allow verification change» worfy
   видела, что нужна отметка.
4. Fail-closed: если историю записи прочитать нельзя (ошибка `git`, нет commit-а), PR ждёт, а не проходит.

## Где в коде

- `harness/bin/land` — `trailExtensions`, `verificationOf`, `verified`, `OWNER_MARK`.
- `harness/lib/ticket-trail.cjs` — `trailPaths`, `namedByTrail`, `readTrail`.
- `harness/hooks/guard.mjs` — guard правки путей проверок Subagent-ом (`guard-verification-trail`); его правило не
  меняется, но проверь, что он и `land` не расходятся в ответе.
- `harness/bin/tests/` — test-ы `land` на стенде `land-world.sh`.

## Готово, когда

- [ ] Сначала красный test: на стенде запись trail добавлена, когда путь не был путём проверок; потом путь добавлен в
  `verification.paths`; PR Ticket-а меняет этот путь без отметки `owner` — сейчас `land` его пропускает. Test красный
  до правки — в «Итог».
- [ ] После правки такой PR ждёт с причиной из пункта 1 «Что строить», а с отметкой `owner` на head проходит: test.
- [ ] Запись, добавленная с отметкой владельца, и путь, который не является путём проверок, PR не задерживают: test.
- [ ] Ошибка чтения истории записи — PR ждёт: test.
- [ ] `land --verification` показывает такую запись: test.
- [ ] Все unit и contract test-ы `harness/bin/tests/` модуля `land` и `ticket-trail` — exit 0; `ci-ok` зелёный на
  head PR.
