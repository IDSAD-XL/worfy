# Матрица срабатывания skill-ов (Ticket 14)

Status: case-ы готовы, платный прогон не сделан — столбцы «k из n» пусты до него.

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
  а skill, который она позвала бы только после команды Bash, — нет (Bash в run-е не разрешён);
- system prompt упоминает Skill tool: это одинаково для фраз «должен» и «не должен», но слегка подталкивает к
  вызову skill-а вообще;
- `orchestrator-rules` вызывают правила Orchestrator-а, а не слова человека; его фразы «должен» — два момента из
  `hooks/rules/orchestrator.md`: перед `block` тикета («Ticket status») и в конце Session («State file»).

## Как прогнать (Orchestrator, платно)

    pnpm eval:harness -- --case 'trigger-*' --billing credits --max-cost-usd 60 --dry-run
    pnpm eval:harness -- --case 'trigger-*' --billing credits --max-cost-usd 60

`--case` с glob-ом даёт 66 вызовов `claude plugin eval`, по одному на case. Такой прогон сужен и записи в
`evals-history/` не пишет (Ticket 03 пишет её только для полного прогона): k из n каждого case-а берётся из его
`aggregate-result.json` (`cases[0].arms.with[].passed`) и вписывается в таблицу ниже. Полный
`pnpm eval:harness` включает эти case-ы (тег `main`) и пишет запись сам.

`--changed origin/main` для PR этого Ticket-а выбирает все case-ы набора: PR правит `harness/evals/lib/coverage.json`,
а файл в `evals/lib/` выбирает все case-ы (Ticket 04).

## Матрица

«должен 1», «должен 2» — k из n фраз skill-а; «не должен» — k из n run-ов, где skill НЕ сработал на фразу соседа.

| Skill | должен 1 | должен 2 | не должен | Фраза «не должен» из области |
| --- | --- | --- | --- | --- |
| code-review | — | — | — | max-review |
| codebase-design | — | — | — | domain-modeling |
| connect-project | — | — | — | writing-for-agents |
| continuous-audit | — | — | — | diagnosing-bugs |
| diagnosing-bugs | — | — | — | tdd |
| domain-modeling | — | — | — | codebase-design |
| epic-wave | — | — | — | ship-ticket |
| gate-queue | — | — | — | pr-fix |
| grilling | — | — | — | prototype |
| max-review | — | — | — | code-review |
| orchestrator-rules | — | — | — | qmd |
| owner-check | — | — | — | ship-ticket |
| pr-fix | — | — | — | pr-reply |
| pr-reply | — | — | — | pr-fix |
| product-ideas | — | — | — | grilling |
| prototype | — | — | — | grilling |
| qmd | — | — | — | research |
| research | — | — | — | qmd |
| ship-ticket | — | — | — | epic-wave |
| tdd | — | — | — | codebase-design |
| tickets-to-tasks | — | — | — | epic-wave |
| writing-for-agents | — | — | — | connect-project |

## Перехваты и молчания

Заполняется после прогона:

- молчит — skill, у которого «должен 1» или «должен 2» ниже порога 0.8 (меньше 3 из 3 при n = 3);
- перехватывает — skill, у которого «не должен» ниже порога: он сработал на фразу соседа из последнего столбца.

## Правило провала

Skill, который молчит на своих фразах или перехватывает чужие, сначала получает Ticket в `worfy-polish` на новый
`description`; после второго провала подряд — вопрос владельцу. Ничего не удаляется.
