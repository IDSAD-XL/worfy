# 294 — Case trigger-diagnosing-bugs-1 красный: agent чинит сам и не вызывает skill

Type: task
Status: done 2026-12-22T15:56Z
PR: #3280
Branch: worfy-polish/294
Blocked by: —
Source: платный eval batch #3248 и сравнение с main, 2026-12-22

Кто: агент; платный run делает Orchestrator. Глубина review — `medium`.

## Что происходит

`trigger-diagnosing-bugs-1` на main (ba5119db1) получил 0.63 в четырёх run-ах: три из четырёх по 0.50, agent не вызвал
`diagnosing-bugs`. На объединённой ветке #3248 те же 0.63, на её прежнем head-е 0.50 в трёх run-ах. Текст skill-а batch не
меняет. Соседний case `trigger-diagnosing-bugs-2` в этом же run-е порог прошёл.

## Что делаем

1. Разобрать run-ы через `scripts/eval-trace-excerpt.mjs`: что agent сделал вместо вызова.
2. Решить: описание skill-а (`description` в `SKILL.md`) не называет эту просьбу, или prompt case-а так мал, что skill не
   нужен. Править одно из двух, порог и число run-ов не менять.

## Готово, когда

- [x] Причина названа в «Итоге» с выдержкой из run-а.
  - evidence: test-run pass · trace-excerpts.json of two runs on main b01ed8aa4, quoted in the result section · mac - · aac6460a0d7ac2dd9448222e5595159551b75dfa
- [x] Case проходит порог 0.8 двумя прогонами подряд; `trigger-diagnosing-bugs-2` и `-not` остаются зелёными.
  - evidence: test-run pass · eval-harness --case trigger-diagnosing-bugs-{1,2,not} --runs 3, twice: 0.83 and 1.00; 1.00 and 0.83; 1.00 and 1.00, exit 0 each · mac - · aac6460a0d7ac2dd9448222e5595159551b75dfa
- [ ] CI PR-а зелёный.
  - evidence: review pass · PR #3270 · - - · e6c03d7c7db88e1bfa44df7328fe97c155cee6ad

## Где в коде

- `harness/skills/diagnosing-bugs/SKILL.md`
- `harness/evals/trigger-diagnosing-bugs-1/`

## Итог

Причина — prompt case-а, а не описание skill-а. Фраза «`sum()` … returns "23" instead of 5 when the numbers come from the
command line» сама называет ответ. Два новых run-а на main (b01ed8aa4) дали по 0.67: четыре из шести раз agent прочитал
`src/sum.mjs` и сразу верно ответил. Выдержка: «**Cause (high confidence):** `sum()` is fine. The bug is that it receives
strings. … `process.argv` … are always strings … `"2" + "3"` gives `"23"`», дальше два варианта правки, без вызова skill-а.
`diagnosing-bugs` написан для трудных багов, и такой ответ без него правильный.

С тем же `description` прежняя фраза давала 8 вызовов из 9 (2026-12-04), сегодня — 4 из 14. За это время сменились Claude Code
(2.1.332 → 2.1.354) и правила Harness-а; что из них дало спад, не проверено.

Новая фраза: «The test of sum() passes on my machine and fails on the CI runner about once in ten runs. Diagnose this.»
Причины в ней нет, и одним чтением файла её не найти. Описание skill-а, grader-ы, порог 0.8 и число run-ов те же.

Платные run-ы Orchestrator-а, по 3 run-а, дважды подряд (Claude Code 2.1.354, 1.84 USD):

| Case | Первый | Второй |
| --- | --- | --- |
| `trigger-diagnosing-bugs-1` | 0.83 | 1.00 |
| `trigger-diagnosing-bugs-2` | 1.00 | 0.83 |
| `trigger-diagnosing-bugs-not` | 1.00 | 1.00 |

Фраза 1 матрицы срабатывания с этого дня другая: прежние числа её строки с новыми не сравнивать (отмечено в
`worfy-harness-eval/trigger-matrix.md`).
