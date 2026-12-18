# Code story — worfy-adaptive-rules 09: Стратегия test-ов по типу задачи — red-first там, где он что-то значит

Kind: pr · Epic: worfy-adaptive-rules · Ticket: 09 · PR: - · Language: ru

## 1. Что было не так

Шаг 4 skill-а `ship-ticket` требовал красный test перед правкой для любой задачи. Рефакторинг, правка стиля,
обновление зависимости и документ получали то же требование, и красный test там приходилось придумывать. Ранний
review спрашивал только «red now for the right reason», а Implementer пушил «after the failing test».

- Требование: [Что происходит](../issues/09-стратегия-test-ов-по-типу-задачи.md#что-происходит)

## 2. Шаг 4 выбирает проверку по виду правки

Code: `harness/skills/ship-ticket/SKILL.md:148-160` · key lines: 154, 156, 157, 159

````markdown
## 4. Test first, by the kind of change

```bash
<F commands.test_one>        # placeholder <file>
```

The kind of change decides what the test step proves. A kind the ticket names itself wins; otherwise
choose it by the ticket. A change of several kinds goes by the strictest of its parts, the first of
them in this list. Name the kind in your report in one line: `test strategy: <kind>`.
- `red-first` — a reproducible bug, a new contract, a changed business rule: make sure the test is
  red for the right reason, and only then fix; after the fix it is green.
- `refactoring` — first the green tests that hold the old behaviour, written where they are missing;
  after the change they are still green.
````

- Что делает: шаг 4 называет шесть видов правки и проверку каждого. Red → green остаётся для бага, контракта и
  бизнес-правила. Вид из Ticket-а сильнее выбора Implementer-а, смешанная правка идёт по самому строгому виду (первому
  в списке), отчёт называет вид строкой `test strategy: <kind>`.
- Почему здесь: Ticket называет шаг 4 `SKILL.md` в «Где в коде»; таблица видов — п. 1 «Что делаем».
- Без него: красный test по-прежнему требуется от рефакторинга и документа, где он ничего не доказывает.
- Требование: [Что делаем, пункт 1](../issues/09-стратегия-test-ов-по-типу-задачи.md#что-делаем)
- Риски и пробелы test-ов: test проверяет текст правила, а не то, как модель выбирает вид; поведение модели проверил
  бы только платный eval `ship-ticket-local-green`, его запуск решает Orchestrator.

## 3. Ранний review спрашивает покрытие по виду

Code: `harness/skills/epic-wave/step-3-verification-gate.md:9-12` · key lines: 10, 11

```markdown
the branch and the sha. Is each item of `F tickets.done_section` covered by a test of the kind the
implementer names (`test strategy: <kind>`, `/worfy:ship-ticket`, step 4): `red-first` — a test that
is red now for the right reason; `refactoring` — green tests that hold the old behaviour? Is the
interface the one the spec and the neighbouring code ask for? Its first line is the verdict,
```

- Что делает: Orchestrator задаёт раннему Reviewer-у вопрос по виду, который назвал Implementer: для `red-first` —
  красный test по нужной причине, для `refactoring` — зелёные test-ы прежнего поведения.
- Почему здесь: Ticket называет этот абзац (`:5-14`) в «Где в коде»; п. 2 «Что делаем».
- Без него: ранний review рефакторинга вернул бы `EARLY: REWORK` за то, что test-ы не красные.
- Требование: [Что делаем, пункт 2](../issues/09-стратегия-test-ов-по-типу-задачи.md#что-делаем)
- Риски и пробелы test-ов: линза Reviewer-а «tests and interface» сама по-прежнему просит красный test; её меняют
  другие Ticket-ы Epic-а, этот её не трогает.

## 4. Implementer пушит после шага test-ов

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
- Почему здесь: Ticket называет `:7` и `:34` этого файла; вторая фраза про `refactoring` — not recorded в Ticket-е,
  это выбор Implementer-а, чтобы файл не противоречил шагу 4.
- Без него: Implementer рефакторинга искал бы красный test для раннего review, которого по шагу 4 нет.
- Требование: [Что делаем, пункт 2](../issues/09-стратегия-test-ов-по-типу-задачи.md#что-делаем)
- Риски и пробелы test-ов: строка `:34` теперь называет шаг 4 «test first»; её пин в `agents-text.test.sh` обновлён
  вместе с ней.

## 5. Test держит новый текст слово в слово

Code: `harness/bin/tests/epic-wave-ship-ticket.test.sh:183-189` · key lines: 183, 185, 187

```bash
check "ship-ticket step 4 (test first, by the kind of change) word for word" test "$st4" = "$want4"
in_st4() { printf '%s\n' "$st4" | tr '\n' ' ' | tr -s ' ' | grep -qF -- "$1"; }
check "ship-ticket step 4: red before green for a bug, a contract and a business rule" in_st4 \
    '- `red-first` — a reproducible bug, a new contract, a changed business rule: make sure the test is red for the right reason, and only then fix; after the fix it is green.'
check "ship-ticket step 4: a refactoring keeps green tests of the old behaviour" in_st4 \
    '- `refactoring` — first the green tests that hold the old behaviour, written where they are missing; after the change they are still green.'
check "ship-ticket step 4: the report names the kind in one line" in_st4 '`test strategy: <kind>`'
```

- Что делает: шаг 4 сравнивается целиком; строки `red-first` и `refactoring` проверены отдельно, чтобы имя упавшей
  проверки сразу говорило, какое правило пропало.
- Почему здесь: Ticket называет этот test и место (`:158-175`) в «Тесты».
- Без него: строку red → green можно убрать, и ни один test не покраснеет.
- Требование: [Готово, когда](../issues/09-стратегия-test-ов-по-типу-задачи.md#готово-когда)
- Риски и пробелы test-ов: пины текста не ловят правку смысла, которая сохранила бы слова.

## 6. Что сознательно не меняли

- `implementer-no-skill.md:12` («the failing test stays first» в шагах Implementer-а без skill-а) — вне следа Ticket-а.
- Линза Reviewer-а «tests and interface» — в работе Ticket-ов 02 и 04.

## 7. Как проверено

- `bash harness/bin/tests/epic-wave-ship-ticket.test.sh`: до правки exit 1, 13 новых проверок красные; после — exit 0,
  765 из 765.
- Mutant-ы через `SHIP_TICKET_FILE` / `EPIC_WAVE_FILE` на копиях: без строки `red-first` — exit 1 (2 красные); без
  `refactoring` в раннем review — exit 1 (1 красная); старая фраза шага 5 — exit 1 (2 красные).
- `bash harness/bin/tests/agents-text.test.sh` — exit 0 (669); `bash harness/bin/tests/skill-blocks.test.sh` — exit 0 (87).
- 8 contract test-файлов, которые читают skill-ы Harness — exit 0, 1283 passed.
- `pnpm typecheck` — exit 0, `pnpm lint` — exit 0. Gate fast не запускался: бриф, на этом Mac он зависает.

## Проверить себя

1. Правка чинит баг и заодно переписывает документ. Какую проверку ждёт шаг 4?
   Ответ: `red-first` — смешанная правка идёт по самому строгому виду, первому в списке.
   Строки: `harness/skills/ship-ticket/SKILL.md:155-156`
2. Почему ранний Reviewer не должен вернуть `EARLY: REWORK` рефакторингу с зелёными test-ами?
   Ответ: для `refactoring` вопрос раннего review — зелёные test-ы прежнего поведения, а не красный test.
   Строки: `harness/skills/epic-wave/step-3-verification-gate.md:10-11`
3. Кто решает вид задачи, если Ticket его назвал, а Implementer думает иначе?
   Ответ: Ticket — вид, названный Ticket-ом, сильнее.
   Строки: `harness/skills/ship-ticket/SKILL.md:154-154`
