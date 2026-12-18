# 09: Стратегия test-ов по типу задачи — red-first там, где он что-то значит

Type: task
Status: claimed 2026-12-18T00:49Z
Blocked by: —
Source: [spec.md](../spec.md), «Таблица решений», D1

Кто: агент. Глубина review — `medium`.

## Что происходит

Номера строк — по main `7d0ffa795`.

- Шаг 4 `ship-ticket` — «Failing test first … Make sure the test is red, and only then fix»
  (`harness/skills/ship-ticket/SKILL.md:148-155`), для любой задачи. Рефакторинг, правка стиля, обновление
  зависимости и документ получают то же требование: красный test там придумывают.
- Ранний review спрашивает, покрыт ли каждый пункт «test that is red now for the right reason»
  (`harness/skills/epic-wave/step-3-verification-gate.md:9-10`); Implementer пушит «after the failing test»
  (`harness/skills/ship-ticket/implementer-early-review.md:7`, `:34`).
- Шаг 4 держит `harness/bin/tests/epic-wave-ship-ticket.test.sh:158-167` слово в слово, шаг 5 — «the failing test
  stays first» (`:171-172`).

## Что делаем

1. **Шаг 4 — «Test first, by the kind of change».** Таблица:
   - воспроизводимый баг, новый контракт, изменение бизнес-правила — red → green, как сейчас;
   - рефакторинг — сначала зелёные test-ы, которые держат прежнее поведение; после правки они зелёные;
   - вид (разметка, стили) — визуальная проверка (`reviewer-ui-checks.md` после Ticket-а 03, или снимки
     Implementer-а), плюс test поведения, если оно меняется;
   - обновление зависимости — существующие test-ы и проверка совместимости (сборка, typecheck);
   - документ — проверка утверждений документа по коду; прототип — вопрос, на который он отвечает.
   Вид задачи выбирает Implementer по Ticket-у и называет его в отчёте одной строкой (`test strategy: <kind>`). Ticket
   может назвать вид сам — тогда это сильнее. Смешанная правка — по самому строгому виду из её частей.
2. **Ранний review** спрашивает покрытие по виду: red-first — красный test по нужной причине; рефакторинг — зелёные
   test-ы прежнего поведения. `implementer-early-review.md` говорит «after the test step» вместо «after the failing
   test».
3. **Contract test** `epic-wave-ship-ticket.test.sh`: пин шага 4 — новый текст слово в слово; шаг 5 — «the test step
   stays first».

## Готово, когда

- [ ] Shell test `epic-wave-ship-ticket.test.sh`: шаг 4 — новый текст слово в слово; red → green для бага, контракта и
      бизнес-правила на месте.
- [ ] Shell test: шаг 5 начинается после шага test-ов и не роняет пункт «Готово, когда» (прежняя проверка
      `:171-172` с новым словом).
- [ ] Shell test: ранний review в `step-3-verification-gate.md` различает red-first и рефакторинг.
- [ ] Mutant: убрать строку «воспроизводимый баг … red → green» — test красный.
- [ ] `pnpm lint`, `pnpm typecheck` — exit 0; `ci-ok` зелёный на head PR.

## Тесты

- `harness/bin/tests/epic-wave-ship-ticket.test.sh` — критерии 1–4 (extend: `:158-175`).
- Брифу — `harness/bin/tests/epic-wave-ship-ticket.test.sh`, `harness/bin/tests/agents-text.test.sh`,
  `harness/bin/tests/skill-blocks.test.sh`.
- Eval `harness/evals/ship-ticket-local-green` — платный; запуск решает Orchestrator по `rules-merge.md`.

## Где в коде

- `harness/skills/ship-ticket/SKILL.md` — шаг 4 (`:148-155`)
- `harness/skills/ship-ticket/implementer-early-review.md` — `:7`, `:34`
- `harness/skills/epic-wave/step-3-verification-gate.md` — ранний review (`:5-14`)
- `harness/bin/tests/epic-wave-ship-ticket.test.sh`
