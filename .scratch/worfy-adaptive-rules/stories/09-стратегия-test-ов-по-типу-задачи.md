# Code story — worfy-adaptive-rules 09: Стратегия test-ов по типу задачи — red-first там, где он что-то значит

Kind: pr · Epic: worfy-adaptive-rules · Ticket: 09 · PR: - · Language: ru

## 1. Что было не так

Шаг 4 skill-а `ship-ticket` требовал красный test перед правкой для любой задачи. Рефакторинг, правка стиля,
обновление зависимости и документ получали то же требование, и красный test там приходилось придумывать. Ранний
review спрашивал только «red now for the right reason», а Implementer пушил «after the failing test».

- Требование: [Что происходит](../issues/09-стратегия-test-ов-по-типу-задачи.md#что-происходит)

## 2. Шаг 4 выбирает проверку по виду правки

Code: `harness/skills/ship-ticket/step-4-test-strategy.md:3-10` · key lines: 3, 5, 7, 9

```markdown
The kind of change decides what the test step proves. A kind the ticket names itself wins; otherwise
choose it by the ticket. A change of several kinds goes by the strictest of its parts, the first of
them in this list. Name the kind in your report in one line, `test strategy: <kind>`; an implementer
agent puts it into the field `test_strategy` of its JSON report.
- `red-first` — a reproducible bug, a new contract, a changed business rule: make sure the test is
  red for the right reason, and only then fix; after the fix it is green.
- `refactoring` — first the green tests that hold the old behaviour, written where they are missing;
  after the change they are still green.
```

- Что делает: шаг 4 называет шесть видов правки и проверку каждого. Red → green остаётся для бага, контракта и
  бизнес-правила. Вид из Ticket-а сильнее выбора Implementer-а, смешанная правка идёт по самому строгому виду (первому
  в списке), отчёт называет вид.
- Почему здесь: Ticket называет шаг 4 `SKILL.md`; таблица видов — п. 1 «Что делаем». Отдельный файл — из-за предела
  start context Implementer-а в 15000 токенов (`start-context.test.sh`): с таблицей внутри `SKILL.md` выходило 15018.
  Файл читают на шаге 4, как `step-5-smallest-change.md` — на шаге 5.
- Без него: красный test по-прежнему требуется от рефакторинга и документа, где он ничего не доказывает.
- Требование: [Что делаем, пункт 1](../issues/09-стратегия-test-ов-по-типу-задачи.md#что-делаем)
- Риски и пробелы test-ов: test проверяет текст правила, а не то, как модель выбирает вид; поведение модели проверил
  бы только платный eval `ship-ticket-local-green`, его запуск решает Orchestrator.

## 3. Шаг 4 в SKILL.md указывает на файл

Code: `harness/skills/ship-ticket/SKILL.md:148-156` · key lines: 154

````markdown
## 4. Test first, by the kind of change

```bash
<F commands.test_one>        # placeholder <file>
```

Read `${CLAUDE_PLUGIN_ROOT}/skills/ship-ticket/step-4-test-strategy.md` before the first test: red first only for a bug, a contract or a business rule.

What must be running for the tests — `F commands.requires`; pitfalls of a targeted run — `rules.md`.
````

- Что делает: строка `Read …` ведёт на файл видов; skill в сборке test-а (`skill-text.sh`) подставляет файл на её
  место, поэтому пин шага 4 сравнивает тот же текст, что читает модель.
- Почему здесь: так в `SKILL.md` устроены остальные вынесенные шаги; новый файл добавлен в
  `harness/evals/lib/coverage.json`, как `step-5-smallest-change.md`.
- Без него: модель не узнает о видах правки, а test шага 4 красный.
- Требование: [Что делаем, пункт 1](../issues/09-стратегия-test-ов-по-типу-задачи.md#что-делаем)
- Риски и пробелы test-ов: если модель не откроет файл, она увидит только короткую строку о red-first.

## 4. Вид задачи — поле отчёта

Code: `harness/skills/ship-ticket/implementer-report.md:28-30` · key lines: 28

```markdown
`test_strategy` — the kind of change of the ticket skill's step 4, one of `red-first`, `refactoring`,
`view`, `dependency`, `document`, `prototype`; the early reviewer's brief takes it from here (skill
`epic-wave`, section 3).
```

- Что делает: отчёт Implementer-а — JSON; поле `test_strategy` переносит вид задачи к Orchestrator-у.
- Почему здесь: замечание круга 1 — у отчёта не было поля для вида, и ранний Reviewer его не получал.
- Без него: вопрос раннего review «по виду» не к чему привязать.
- Требование: [Что делаем, пункт 2](../issues/09-стратегия-test-ов-по-типу-задачи.md#что-делаем)
- Риски и пробелы test-ов: JSON-пример в `harness/agents/implementer.md` поле не показывает: там предел start
  context; пин — только на тексте `implementer-report.md`.

## 5. Бриф раннего review несёт вид и спрашивает по нему

Code: `harness/skills/epic-wave/step-3-verification-gate.md:8-13` · key lines: 9, 10, 11, 12

```markdown
interface", in its own tree at that head (`F worktree.reviewer`); the brief names the ticket file,
the branch and the sha, and carries the line `Test strategy: <kind>` with the report's field
`test_strategy` (`red-first` when the report has none). Is each item of `F tickets.done_section`
covered by a test of the kind the brief names (`/worfy:ship-ticket`, step 4): `red-first` — a test
that is red now for the right reason; `refactoring` — green tests that hold the old behaviour? Is
the interface the one the spec and the neighbouring code ask for? Its first line is the verdict,
```

- Что делает: Orchestrator кладёт в бриф раннего Reviewer-а строку `Test strategy: <kind>`; без поля в отчёте —
  `red-first`, как было до Ticket-а.
- Почему здесь: Ticket называет этот абзац (`:5-14`) в «Где в коде»; п. 2 «Что делаем».
- Без него: ранний review рефакторинга вернул бы `EARLY: REWORK` за то, что test-ы не красные.
- Требование: [Что делаем, пункт 2](../issues/09-стратегия-test-ов-по-типу-задачи.md#что-делаем)
- Риски и пробелы test-ов: значение по умолчанию `red-first` — выбор Implementer-а, в Ticket-е not recorded.

## 6. Линза Reviewer-а принимает зелёные test-ы рефакторинга

Code: `harness/agents/reviewer.md:287-292` · key lines: 290, 291, 292

```markdown
- **Every item of `tickets.done_section` that a test can check has a test,** and that test is red now
  for the right reason: run the module's tests at the given head and read each failure line. A test
  red on a syntax error, a missing import or a wrong path checks nothing; a test green already does
  not test the new behaviour. The exception is the brief line `Test strategy: refactoring` (skill
  `ship-ticket`, step 4): there each item is covered by tests that hold the old behaviour, and they
  are green now; a red test is not asked for.
```

- Что делает: Reviewer с линзой «tests and interface» не требует красный test, когда бриф называет `refactoring`.
- Почему здесь: замечание круга 1; линза живёт в `reviewer.md` на main, Ticket 02 перенесёт её вместе с фразой.
- Без него: бриф говорит «рефакторинг», а линза всё равно отвечает `EARLY: REWORK` на зелёный test.
- Требование: [Что делаем, пункт 2](../issues/09-стратегия-test-ов-по-типу-задачи.md#что-делаем)
- Риски и пробелы test-ов: фраза добавляет токены к start context Reviewer-а (13474 из 15000).

## 7. Implementer пушит после шага test-ов

Code: `harness/skills/ship-ticket/implementer-early-review.md:7-14` · key lines: 7, 12

```markdown
**What you push, after the test step and before the implementation.** A reviewer reads the tests and
the interface before the code exists, so a wrong test or a wrong signature costs one short round, not a
rewrite after the PR.
- Red tests for the items of `tickets.done_section` that a test can check: one or more per item, each
  red for the right reason — its assertion fails on the missing behaviour, not on a syntax error, a
  missing import or a wrong path. With `test strategy: refactoring` (ticket skill, step 4) these are
  green tests that hold the old behaviour instead: their claims name the test that passes, not a
  failure line.
```

- Что делает: заголовок говорит «after the test step»; для рефакторинга Implementer пушит зелёные test-ы прежнего
  поведения, и claim называет проходящий test.
- Почему здесь: Ticket называет `:7` и `:34` этого файла; фраза про `refactoring` — not recorded в Ticket-е, это выбор
  Implementer-а, чтобы файл не противоречил шагу 4.
- Без него: Implementer рефакторинга искал бы красный test для раннего review, которого по шагу 4 нет.
- Требование: [Что делаем, пункт 2](../issues/09-стратегия-test-ов-по-типу-задачи.md#что-делаем)
- Риски и пробелы test-ов: строка `:34` теперь называет шаг 4 «test first»; её пин в `agents-text.test.sh` обновлён.

## 8. Test держит новый текст слово в слово

Code: `harness/bin/tests/epic-wave-ship-ticket.test.sh:190-192` · key lines: 190, 192

```bash
check "ship-ticket step 4 (test first, by the kind of change) word for word" test "$st4" = "$want4"
in_st4() { printf '%s\n' "$st4" | tr '\n' ' ' | tr -s ' ' | grep -qF -- "$1"; }
check "ship-ticket step 4: red before green for a bug, a contract and a business rule" in_st4 \
```

- Что делает: шаг 4 в собранном skill-е (с подставленным файлом) сравнивается целиком; строки `red-first` и
  `refactoring` проверены отдельно, чтобы имя упавшей проверки сразу говорило, какое правило пропало.
- Почему здесь: Ticket называет этот test и место (`:158-175`) в «Тесты».
- Без него: строку red → green можно убрать, и ни один test не покраснеет.
- Требование: [Готово, когда](../issues/09-стратегия-test-ов-по-типу-задачи.md#готово-когда)
- Риски и пробелы test-ов: пины текста не ловят правку смысла, которая сохранила бы слова.

## 9. Что сознательно не меняли

- `implementer-no-skill.md:12` («the failing test stays first» в шагах Implementer-а без skill-а) и
  `epic-wave/step-1-preflight.md` («pushes its red tests») — вне следа Ticket-а.
- JSON-пример отчёта в `harness/agents/implementer.md` — без поля `test_strategy`, чтобы не расти start context.

## 10. Как проверено

- `bash harness/bin/tests/epic-wave-ship-ticket.test.sh`: круг 1 — до правки exit 1 (13 новых проверок красные),
  после — exit 0; круг 2 — exit 0, 767 из 767.
- `bash harness/bin/tests/start-context.test.sh` — exit 0, Implementer 14735 токенов.
- `agents-text`, `skill-blocks`, `review-depth`, `silent-mode`, `plugin-neutral` (`harness/bin/tests/*.test.sh`) — exit 0.
- Mutant-ы на копиях: без строки `red-first`, без `refactoring` в раннем review, старая фраза шага 5, без строки
  `Read` шага 4, без строки `Test strategy:` в брифе, без исключения в линзе, без поля `test_strategy` — каждый
  красный.
- 9 contract test-файлов, которые читают skill-ы Harness и карту покрытия eval — exit 0.
- `pnpm typecheck` — exit 0, `pnpm lint` — exit 0. Gate fast не запускался: бриф, на этом Mac он зависает.

## Проверить себя

1. Правка чинит баг и заодно переписывает документ. Какую проверку ждёт шаг 4?
   Ответ: `red-first` — смешанная правка идёт по самому строгому виду, первому в списке.
   Строки: `harness/skills/ship-ticket/step-4-test-strategy.md:4-5`
2. Откуда ранний Reviewer знает, что перед ним рефакторинг, и что он тогда не требует?
   Ответ: из строки брифа `Test strategy: refactoring`, которую Orchestrator берёт из поля отчёта `test_strategy`;
   тогда линза принимает зелёные test-ы прежнего поведения вместо красного.
   Строки: `harness/skills/epic-wave/step-3-verification-gate.md:9-10`
3. Почему список видов лежит не в `SKILL.md`?
   Ответ: с ним start context Implementer-а выходил за предел в 15000 токенов; вынесенный файл читают на шаге 4.
   Строки: `harness/skills/ship-ticket/SKILL.md:154-154`
