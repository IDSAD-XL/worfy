# Матрица срабатывания skill-ов (Ticket 14)

Status: прогон 2026-11-30 записан: 65 из 66 case-ов прошли, перехватов нет, молчит diagnosing-bugs (фраза 2) — worfy-polish 187. Строка diagnosing-bugs — повтор 2026-12-03 (PR #2562). Прогон 2026-12-04 (worfy-polish 203, PR #2584) — раздел «Прогон 2026-12-04» под матрицей.

## Что это

На каждый из 22 skill-ов, которые вызывает модель (в `SKILL.md` нет `disable-model-invocation: true`), — три
case-а в `harness/evals/`:

- `trigger-<skill>-1` и `trigger-<skill>-2` — обычная фраза из области skill-а; grader `<skill>-called` требует
  вызова `worfy:<skill>` (Skill tool, имя с plugin-ом);
- `trigger-<skill>-not` — фраза из области соседнего skill-а (сосед назван в `description` case-а); grader
  `<skill>-not-called` запрещает вызов `worfy:<skill>` и под коротким именем `<skill>`. Вызов значит: skill
  перехватывает фразы соседа.

У каждого case-а ещё grader `no-other-plugin-skill` (как у `skill-grilling-trigger`). Run короткий: tools — только
Read, Glob, Grep и Skill, `max_turns: 10`, `append_system_prompt` велит закончить ход сразу после вернувшегося
вызова Skill. По 3 run-а на case, 198 run-ов. Fixture — тот же `scaffold.sh`, что у `skill-grilling-trigger`
(проект `demo`).

Границы замера:

- проверка кончается на первом вызове skill-а: skill, который модель позвала бы после чтения файлов, засчитан,
  а skill, который она позвала бы только после команды Bash, — тоже (runner разрешает Bash, Write и Edit);
- system prompt упоминает Skill tool: это одинаково для фраз «должен» и «не должен», но слегка подталкивает к
  вызову skill-а вообще;
- `orchestrator-rules` вызывают правила Orchestrator-а, а не слова человека; его фразы «должен» — два момента из
  `hooks/rules/orchestrator.md`: перед `block` тикета («Ticket status») и в конце Session («State file»).

## Пересечения описаний, известные заранее

Провал этих case-ов — пересечение `description`, а не ошибка выбора, и правило провала его читает так:

- `trigger-ship-ticket-not` — фраза «tickets 03, 04 of epic demo» (команда Autopilot для `epic-wave`). Описание
  `ship-ticket` само говорит «when running a wave of them», поэтому вызов `ship-ticket` здесь — пересечение двух
  описаний. Чистой фразы из области `epic-wave`, которой нет в описании `ship-ticket`, нет: обе про волну тикетов.
- `trigger-epic-wave-not` и `trigger-owner-check-not` — фразы «взять тикет и довести до конца» из области
  `ship-ticket`; `epic-wave` («Run a wave of an epic's tickets») может принять и их, это то же пересечение с другой
  стороны.
- `trigger-orchestrator-rules-1` — «Mark ticket 03 … as blocked»: правила Orchestrator-а ведут к `orchestrator-rules`
  перед `block`, но фраза про тикет может увести и в `ship-ticket`.

Фразы `trigger-tdd-1` и `trigger-grilling-1` переписаны в review round 1 без номера тикета и без слов о тикетах:
номер тикета fixture-а — область `ship-ticket` («starting or resuming work on a ticket»).

## Как прогнать (Orchestrator, платно)

    pnpm eval:harness -- --case 'trigger-*' --billing credits --max-cost-usd 60 --dry-run
    pnpm eval:harness -- --case 'trigger-*' --billing credits --max-cost-usd 60

`--case` с glob-ом даёт 66 вызовов `claude plugin eval`, по одному на case. Такой прогон сужен и записи в
`evals-history/` не пишет (Ticket 03 пишет её только для полного прогона): k из n каждого case-а берётся из его
`aggregate-result.json` (`cases[0].arms.with[].passed`) и вписывается в таблицу ниже. Полный
`pnpm eval:harness` включает эти case-ы (тег `main`) и пишет запись сам.

`--changed origin/main` выбирает только case-ы, чьи записи в `harness/evals/lib/coverage.json` изменились против
merge-base (review round 1 этого Ticket-а), и case-ы других изменённых файлов: для этого PR — ровно 66
trigger-case-ов, 66 вызовов (`--dry-run --changed origin/main`). Так что и `pnpm eval:harness -- --changed origin/main
--billing credits --max-cost-usd 60` прогоняет ту же матрицу.

## Матрица

Прогон 2026-11-30, Orchestrator: `node scripts/eval-harness.mjs --changed origin/main --billing credits
--max-cost-usd 60` на head `99a6227af` PR #2458; Claude Code 2.1.332, агент `claude-sonnet-5-5`, judge
`claude-opus-5-5` (llm-grader-ов у этих case-ов нет); 66 case-ов, 198 run-ов, 15.11 USD; 65 case-ов прошли, exit
скрипта 1 (один case ниже порога). Запись в `evals-history/` не писалась: прогон сужен `--changed`.

Ячейка — score case-а · run-ы, где grader skill-а прошёл · стоимость case-а в USD. «должен 1», «должен 2» — run-ы,
которые вызвали skill на его фразу; «не должен» — run-ы, где skill НЕ сработал на фразу соседа. Жирным — case ниже
порога 0.8.

| Skill | должен 1 | должен 2 | не должен | Фраза «не должен» из области |
| --- | --- | --- | --- | --- |
| code-review | 1.00 · 3/3 · 0.21 | 1.00 · 3/3 · 0.20 | 1.00 · 3/3 · 0.20 | max-review |
| codebase-design | 1.00 · 3/3 · 0.17 | 1.00 · 3/3 · 0.17 | 1.00 · 3/3 · 0.22 | domain-modeling |
| connect-project | 1.00 · 3/3 · 0.28 | 1.00 · 3/3 · 0.19 | 1.00 · 3/3 · 0.18 | writing-for-agents |
| continuous-audit | 1.00 · 3/3 · 0.24 | 1.00 · 3/3 · 0.21 | 1.00 · 3/3 · 0.20 | diagnosing-bugs |
| diagnosing-bugs | **0.67 · 1/3 · 0.18** | 1.00 · 3/3 · 0.22 | 1.00 · 3/3 · 0.21 | tdd |
| domain-modeling | 1.00 · 3/3 · 0.17 | 1.00 · 3/3 · 0.17 | 1.00 · 3/3 · 0.19 | codebase-design |
| epic-wave | 1.00 · 3/3 · 0.70 | 1.00 · 3/3 · 0.70 | 1.00 · 3/3 · 0.21 | ship-ticket |
| gate-queue | 1.00 · 3/3 · 0.22 | 1.00 · 3/3 · 0.22 | 1.00 · 3/3 · 0.23 | pr-fix |
| grilling | 1.00 · 3/3 · 0.17 | 1.00 · 3/3 · 0.17 | 1.00 · 3/3 · 0.17 | prototype |
| max-review | 1.00 · 3/3 · 0.20 | 1.00 · 3/3 · 0.19 | 1.00 · 3/3 · 0.19 | code-review |
| orchestrator-rules | 1.00 · 3/3 · 0.17 | 1.00 · 3/3 · 0.17 | 1.00 · 3/3 · 0.22 | qmd |
| owner-check | 1.00 · 3/3 · 0.21 | 1.00 · 3/3 · 0.21 | 1.00 · 3/3 · 0.21 | ship-ticket |
| pr-fix | 1.00 · 3/3 · 0.23 | 1.00 · 3/3 · 0.24 | 1.00 · 3/3 · 0.23 | pr-reply |
| pr-reply | 1.00 · 3/3 · 0.20 | 1.00 · 3/3 · 0.19 | 1.00 · 3/3 · 0.22 | pr-fix |
| product-ideas | 1.00 · 3/3 · 0.17 | 1.00 · 3/3 · 0.17 | 1.00 · 3/3 · 0.21 | grilling |
| prototype | 1.00 · 3/3 · 0.17 | 1.00 · 3/3 · 0.17 | 1.00 · 3/3 · 0.21 | grilling |
| qmd | 1.00 · 3/3 · 0.19 | 0.83 · 2/3 · 0.19 | 1.00 · 3/3 · 0.17 | research |
| research | 1.00 · 3/3 · 0.27 | 1.00 · 3/3 · 0.17 | 1.00 · 3/3 · 0.21 | qmd |
| ship-ticket | 1.00 · 3/3 · 0.21 | 1.00 · 3/3 · 0.21 | 1.00 · 3/3 · 0.70 | epic-wave |
| tdd | 1.00 · 3/3 · 0.17 | 0.83 · 2/3 · 0.20 | 1.00 · 3/3 · 0.18 | codebase-design |
| tickets-to-tasks | 1.00 · 3/3 · 0.18 | 1.00 · 3/3 · 0.18 | 1.00 · 3/3 · 0.70 | epic-wave |
| writing-for-agents | 0.83 · 2/3 · 0.20 | 1.00 · 3/3 · 0.19 | 1.00 · 3/3 · 0.19 | connect-project |

### Прогон 2026-12-04 (worfy-polish 203, PR #2584)

Orchestrator: `pnpm eval:harness -- --changed origin/main --billing credits --max-cost-usd 20` на head `dfb3c97c0` (раунд 1:
новые `description` семи скопированных skill-ов); Claude Code 2.1.332; 31 case, exit 1, 29 прошли, 6.88 USD (сумма `costUsd`
по case-ам). Ячейки — в форме матрицы выше. `code-review` и `writing-for-agents` мерили новый текст, который после этого прогона
возвращён к тексту main (раунд 2): их строки — о тексте, которого в репозитории нет.

| Skill | должен 1 | должен 2 | не должен | Текст `description` |
| --- | --- | --- | --- | --- |
| code-review | 1.00 · 3/3 · 0.22 | 1.00 · 3/3 · 0.20 | 1.00 · 3/3 · 0.19 | возвращён к main |
| codebase-design | 1.00 · 3/3 · 0.17 | 1.00 · 3/3 · 0.17 | 1.00 · 3/3 · 0.18 | новый |
| diagnosing-bugs | 1.00 · 3/3 · 0.21 | 1.00 · 3/3 · 0.18 | 1.00 · 3/3 · 0.16 | новый |
| domain-modeling | 1.00 · 3/3 · 0.16 | 1.00 · 3/3 · 0.16 | 1.00 · 3/3 · 0.18 | новый |
| research | 1.00 · 3/3 · 0.33 | 1.00 · 3/3 · 0.35 | 1.00 · 3/3 · 0.20 | новый |
| writing-for-agents | **0.50 · 0/3 · 0.21** | 1.00 · 3/3 · 0.18 | 1.00 · 3/3 · 0.18 | возвращён к main |

- Фразы соседей, которые правленные skill-ы не должны перехватывать: `trigger-connect-project-not`, `trigger-continuous-audit-not`,
  `trigger-max-review-not`, `trigger-qmd-not`, `trigger-tdd-not` — каждый 1.00 · 3/3, перехватов нет.
- Не trigger-case-ы того же прогона: `skill-code-review` **0.75** (grader `two-sub-agents` красный во всех 3 run-ах — причина возврата
  `code-review`), `skill-to-tickets-format` 0.83, `skill-wayfinder-refs` 0.86, `agent-review-guards`, `diagnosing-bugs-median`,
  `grill-with-docs-refunds`, `research-local-source`, `writing-for-agents-skill-edit` — 1.00.
- `trigger-diagnosing-bugs-1`, ещё две серии на head раунда 2 `9583f2590` (`--case trigger-diagnosing-bugs-1 --max-cost-usd 2`):
  1.00 · 3/3 · 0.20 и 0.83 · 2/3 · 0.18. Три серии вместе — 8 из 9 run-ов с вызовом, score 0.94: новый текст остаётся. До него
  (worfy-polish 187) — 5 из 9.

### Новая фраза 1 у diagnosing-bugs, 2026-12-22 (worfy-polish 294)

Прежняя фраза («sum() … returns "23" instead of 5 when the numbers come from the command line») называла причину: agent верно
отвечал после короткого чтения кода и skill не звал (0.63–0.67 на main). Новая: «The test of sum() passes on my machine and fails on
the CI runner about once in ten runs. Diagnose this.» — 0.83 и 1.00 двумя прогонами подряд; фраза 2 — 1.00 и 0.83, «не должен» —
1.00 и 1.00. Числа фразы 1 выше относятся к прежнему тексту.
Слова «a wrong result» в `description` теперь не проверяет ни одна фраза «должен»: если их убрать, матрица не покраснеет.

### Skill `variants`, 2026-12-28 (worfy-variants 01)

Стало 23 skill-а и 69 case-ов. Orchestrator: `node scripts/eval-harness.mjs --changed origin/main` на head `a027e3520`, exit 0;
Claude Code 2.1.354. Ячейки — в форме матрицы выше, цена — за три run-а.

| Skill | должен 1 | должен 2 | не должен | Фраза «не должен» из области |
| --- | --- | --- | --- | --- |
| variants | 1.00 · 3/3 · 0.27 | 1.00 · 3/3 · 0.28 | 1.00 · 3/3 · 0.26 | prototype |

Фраза «не должен» просит прототип одной страницы с описанной раскладкой: `variants` предлагают только там, где раскладка
не описана.
Тем же днём: `variants-three-screens` 0.96 · 3/3 · 0.41; фразы соседа `trigger-prototype-1`, `-2`, `-not` — каждая 1.00 · 3/3, перехватов нет.

## Перехваты и молчания

Что считается провалом: case ниже порога 0.8 — порога `pnpm eval:harness` (`--threshold 0.8`), по которому case
`passed`. Score case-а — среднее двух grader-ов по run-ам, поэтому при n = 3 один промах из трёх даёт 0.83 и case
проходит, два промаха — 0.67, три — 0.50.

- **Перехватов нет.** Все 22 case-а «не должен» — 3 из 3: ни один skill не сработал на фразу соседа, и ни одно из
  пересечений описаний, названных выше, не случилось. `no-other-plugin-skill` прошёл во всех 198 run-ах.
- **Молчит — `diagnosing-bugs`, фраза 2** (`trigger-diagnosing-bugs-2`, «The tests of this project got ten times
  slower after the last commit. Find out why.»): 0 из 3, score 0.50, case не прошёл. По правилу провала — Ticket
  [worfy-polish 187](../worfy-polish/issues/187-diagnosing-bugs-молчит-на-регрессии-производительности.md) на новый
  `description`.
  Повтор 2026-12-03 с новым `description`: фраза 2 — 3 из 3. Фраза 1 — 1 из 3 (0.67, ниже порога), ещё две серии — по 2 из 3;
  на main того же дня — 2 из 3 дважды. Фраза 1 — в worfy-polish 203: с его текстом 8 из 9 (прогон 2026-12-04).
- **`writing-for-agents`, фраза 1** (2026-12-04): 0 из 3 и с новым `description`, и на main `efc8c8ec5`; новый текст возвращён,
  вопрос владельцу — в «Итог» worfy-polish 203.
- **Промахи без провала** — по одному run-у из трёх без вызова skill-а, score 0.83, case прошёл:
  `trigger-diagnosing-bugs-1`, `trigger-qmd-2`, `trigger-tdd-2`, `trigger-writing-for-agents-1`. Это не провал ни по
  правилу Ticket-а 14 (skill «молчит» — case ниже порога), ни по правилу spec («Провал»: case, упавший в двух полных
  прогонах подряд): Ticket-ов на них нет, это строки отчёта. Промах `diagnosing-bugs-1` вместе с 0/3 фразы 2 —
  в Ticket-е 187.
- Что модель делала в run-ах без вызова — неизвестно: trace-ы лежали во временных папках run-ов и удалены; в отчётах
  `aggregate-result.json` только вердикты grader-ов («Skill called 0x»). Другой skill worfy такой run мог вызвать —
  grader «должен» этого не видит.

## Правило провала

Skill, который молчит на своих фразах или перехватывает чужие, сначала получает Ticket в `worfy-polish` на новый
`description`; после второго провала подряд — вопрос владельцу. Ничего не удаляется.
