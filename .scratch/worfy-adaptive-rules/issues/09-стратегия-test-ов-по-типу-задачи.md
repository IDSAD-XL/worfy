# 09: Стратегия test-ов по типу задачи — red-first там, где он что-то значит

Type: task
Status: done 2026-12-18T04:20Z
PR: #3142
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
  - evidence: test-run pass · `bash harness/bin/tests/epic-wave-ship-ticket.test.sh` exit 0 · mac - · 43fd427047eb0311379619daf63377e57d658318
- [ ] Shell test: шаг 5 начинается после шага test-ов и не роняет пункт «Готово, когда» (прежняя проверка
      `:171-172` с новым словом).
  - evidence: test-run pass · `bash harness/bin/tests/epic-wave-ship-ticket.test.sh` exit 0 · mac - · 43fd427047eb0311379619daf63377e57d658318
- [ ] Shell test: ранний review в `step-3-verification-gate.md` различает red-first и рефакторинг.
  - evidence: test-run pass · `bash harness/bin/tests/epic-wave-ship-ticket.test.sh` exit 0 · mac - · 43fd427047eb0311379619daf63377e57d658318
- [ ] Mutant: убрать строку «воспроизводимый баг … red → green» — test красный.
  - evidence: test-run pass · `SHIP_TICKET_FILE=<copy without the red-first line> bash harness/bin/tests/epic-wave-ship-ticket.test.sh` exit 1 (2 checks red) · mac - · 43fd427047eb0311379619daf63377e57d658318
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

## Итог

`test strategy: red-first` — правка правил, новый контракт текста: сначала красные пины, потом текст.

- **Шаг 4 `ship-ticket`** называется «Test first, by the kind of change». Шесть видов: `red-first` (баг, контракт,
  бизнес-правило — red → green, как было), `refactoring` (зелёные test-ы прежнего поведения до и после правки),
  `view`, `dependency`, `document`, `prototype`. Вид, названный Ticket-ом, сильнее выбора Implementer-а; смешанная
  правка — по самому строгому виду, первому в списке. Отчёт называет вид строкой `test strategy: <kind>`.
- **Ранний review** (`step-3-verification-gate.md`) спрашивает покрытие по виду: `red-first` — test красный по нужной
  причине, `refactoring` — зелёные test-ы прежнего поведения. `implementer-early-review.md`: «after the test step»;
  для `refactoring` Implementer пушит зелёные test-ы, и claim называет проходящий test, а не строку падения.
- **Test** `epic-wave-ship-ticket.test.sh`: шаг 4 слово в слово плюс отдельные проверки строк `red-first` и
  `refactoring`, шаг 5 — «the test step stays first» и отсутствие старой фразы, три проверки
  `implementer-early-review.md`, ранний review — оба вида. До правки 13 проверок красные, после — 765 из 765.
- **Mutant-ы** (копии в `test-results/`, test через `SHIP_TICKET_FILE` / `EPIC_WAVE_FILE`): без строки `red-first` в
  шаге 4 — exit 1, 2 проверки красные; без `refactoring` в раннем review — exit 1; старая фраза шага 5 — exit 1.

Файлы вне «Где в коде», с причиной:

- `harness/skills/ship-ticket/step-5-smallest-change.md` — фраза «the failing test stays first», которую п. 3 «Что
  делаем» меняет на «the test step stays first», живёт здесь, а не в `SKILL.md`: шаг 5 вынесен в этот файл.
- `harness/bin/tests/agents-text.test.sh` — пин строки `implementer-early-review.md:34` «(claim, base, numbers,
  failing test)»: строка теперь называет шаг 4 его новым именем, «test first».
- `docs/features/skills-agents-and-hooks.md` — строка шага 4 в таблице `ship-ticket` и абзац о раннем review: страница
  описывала прежнее поведение (правило `docs.feature_pages`).

Не тронуто: `implementer-no-skill.md:12` (шаги Implementer-а без skill-а, «the failing test stays first») и
`epic-wave/step-1-preflight.md` («pushes its red tests and its interface») — вне следа.

### Круг 2 (PR #3142, REJECTED в круге 1)

- **Start context Implementer-а** был 15018 токенов при пределе 15000 (`start-context.test.sh` exit 1). Список видов
  вынесен из шага 4 `SKILL.md` в `harness/skills/ship-ticket/step-4-test-strategy.md`; в шаге 4 осталась строка
  `Read …`. Теперь 14735, предел не поднимался. Новый файл добавлен в `harness/evals/lib/coverage.json` к случаям
  `ship-ticket-local-green` и `ship-ticket-pr-green-ci`, как `step-5-smallest-change.md`: этого требует contract test
  карты покрытия.
- **Вид доходит до раннего Reviewer-а.** В отчёте Implementer-а появилось поле `test_strategy`
  (`implementer-report.md`). Бриф раннего review несёт строку `Test strategy: <kind>` из этого поля; если поля нет,
  берётся `red-first`.
- **Линза «tests and interface»** (`harness/agents/reviewer.md`) получила исключение: при `Test strategy: refactoring`
  пункт покрывают зелёные test-ы прежнего поведения. Ticket 02 перенесёт фразу вместе с линзой. Пин — в
  `agents-text.test.sh`, страница — `docs/features/skills-agents-and-hooks.md`.
- Мелкое: «red tests» → «tests» в `SKILL.md` шаг 5, `implementer-report.md` (`early_review`) и
  `implementer-early-review.md`.
- Mutant-ы круга 2 красные: нет исключения в линзе, нет поля `test_strategy`, нет строки `Test strategy:` в брифе,
  нет строки `Read` шага 4, нет строки `red-first` в новом файле.
