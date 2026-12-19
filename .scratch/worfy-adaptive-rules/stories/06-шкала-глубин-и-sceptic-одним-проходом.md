# Code story — worfy-adaptive-rules 06: Одна шкала глубин review для ship-ticket и epic-wave; sceptic-и одним проходом

Kind: pr · Epic: worfy-adaptive-rules · Ticket: 06 · PR: - · Language: ru

## 1. Что было не так

Слово `low` значило разное: в `ship-ticket` — один Reviewer читает diff и гоняет test-ы, в gate Wave — Verifier
проверяет отчёт Implementer-а и мутирует по своему выбору. Две таблицы глубин жили отдельно, общего минимума не было.
На `medium` и `high` каждая находка получала своего sceptic-а, и цена круга росла с каждой находкой.

- Требование: [Что происходит](../issues/06-шкала-глубин-и-sceptic-одним-проходом.md#что-происходит)

## 2. Одна таблица минимума с колонкой Wave

Code: `harness/skills/ship-ticket/step-7-review.md:36-41` · key lines: 38, 39, 40

```markdown
| Depth | Agents | Lenses | Mutation testing | Refute (sceptic agents) | Cost of a round, subagent tokens | What a wave's gate adds |
|---|---|---|---|---|---|---|
| `low` | one reviewer | one: it reads the diff and runs the tests of the change (the first of `F review.ticket_lenses`), and checks the acceptance items of the ticket (`F tickets.done_section`) and the main risks of the change by the classes of `risk-classes.md` | none of its own | none | under 0.5 million (estimate) | the verifier `verify-<NN>` with the lens "implementer's report", at every depth; at `low` depth it is the one agent of the minimum, and the minimum's checks go into its brief |
| `medium` | two reviewers | the items of the previous round's report, and the tables already made (cases with inputs and expected results, from an earlier round or from the implementer) checked against the code; in a first round, which has no previous report, the first two of `F review.ticket_lenses`; plus one specialisation: when the change is in a class of `risk-classes.md`, one of the two also reviews it by that class | changed lines only, the lines in a class of `risk-classes.md` first | the `high` and `med` findings, one sceptic in one pass | 1–2 million (estimate); a round without `high` or `med` findings measured 0.47 million | the verifier, which takes the place of one of the two reviewers and keeps the checks of `low` depth; the other reviewer takes the specialisation by risk class |
| `high` | three or four reviewers, each in its own direction | `F review.ticket_lenses` (no field — two or three of `F review.lenses`, by what the change is about); one of them builds its own table of cases on the real code and compares the tests of the change with the main branch on this machine's OS (the change may have been written on another OS); a `security` lens; every class of `risk-classes.md` the change is in | every code line of the change, and every condition of a class of `risk-classes.md` that the change touches | every finding, `high`, `med` and `low`, one sceptic in one pass | 5.3–6.4 million (measured 2026-10-12) | the verifier, which takes the place of one of the reviewers and keeps the checks of `low` depth |
| `max` | the agents of `high` depth, then those of `/worfy:max-review` | the lenses of `high` depth, then the two lenses of max-review on two models | as at `high` depth | as at `high` depth, then the sceptics of max-review | about 10 million (estimate) | as at `high` depth |
```

- Что делает: одна таблица `scale 2026-12` задаёт минимум каждой ступени; последняя колонка — что добавляет gate
  Wave: Verifier проверяет отчёт Implementer-а, на каждой ступени сохраняет проверки `low` и занимает место одного
  агента; на `medium` специализацию по классу риска берёт второй Reviewer. `low` сохраняет чтение diff и test-ы и
  добавляет пункты «Готово, когда» и главные риски по `risk-classes.md`; мутации `medium` и `high` сохраняют
  прежний объём и добавляют строки и условия классов риска.
- Почему здесь: Ticket называет таблицу `step-7-review.md` местом общего минимума (п. 1 «Что делаем»). Отказ от более
  дешёвого `low` записан в отчёте Ticket-а 18 (`stop: low`); сужение мутаций отчёт не проверял, поэтому прежний
  объём остался.
- Без него: `low` в двух skill-ах по-прежнему значит разное, и Profile с `review.depth.wave: low` даёт иную
  гарантию, чем `review.depth.first_round: low`.
- Требование: [Что делаем, пункты 1 и 2](../issues/06-шкала-глубин-и-sceptic-одним-проходом.md#что-делаем)
- Риски и пробелы test-ов: test проверяет текст ячеек, а не то, как Orchestrator собирает агентов по нему.

## 3. Sceptic-и одним проходом

Code: `harness/skills/ship-ticket/step-7-review.md:43-49` · key lines: 43, 44, 45, 48

```markdown
**Sceptics in one pass.** At `medium` and `high` depth all the `high` and `med` findings of the round
go to one sceptic agent in one pass, at `high` depth its `low` findings too: one brief lists them
all, and the sceptic answers for each one whether it stands. A finding gets a sceptic of its own only in three cases: the risks of the
findings are independent and each is complex; the verdicts of the round's agents disagree on it; or
the blocking decision is expensive and no reproducible check (a command, a test, a mutant) settles
it. The report of the round names the reason of every such sceptic. The narrow round of
`/worfy:epic-wave` (section 3) and the sceptics of `/worfy:max-review` keep their own rule.
```

- Что делает: все находки `high` и `med` круга, а на `high` и находки `low`, идут одному sceptic-у за один проход;
  свой sceptic у находки — только в трёх случаях, и отчёт круга называет причину. Узкий круг и `max-review`
  сохраняют своё правило.
- Почему здесь: решение C5 таблицы RFC в spec-е Epic-а; п. 3 «Что делаем». Находки `low` на `high` остались в
  проходе по замечанию review: так `high` не теряет их проверку и не получает лишнего агента.
- Без него: цена круга растёт с каждой находкой.
- Требование: [Что делаем, пункт 3](../issues/06-шкала-глубин-и-sceptic-одним-проходом.md#что-делаем)
- Риски и пробелы test-ов: один sceptic на много находок может отнестись к ним менее внимательно, чем отдельные; эту
  цену принял владелец (C5), исключения оставляют отдельного sceptic-а там, где она выше.

## 4. Gate Wave ссылается на таблицу и называет только свою добавку

Code: `harness/skills/epic-wave/step-3-verification-gate.md:123-136` · key lines: 124, 133, 134, 135

```markdown
The minimum of every depth — its agents, lenses, mutation testing and sceptics — is the one table
of `/worfy:ship-ticket`, step 7 (`scale 2026-12`); the gate does not repeat it and names only what
the wave adds. At every depth that is the verifier: it checks the implementer's report and takes the
place of one agent of the minimum. Above `low` depth the gate of every ticket gets more agents next
to the verifier; they work like it, each in its own worktree (`F worktree.reviewer`), and answer the
orchestrator. The sceptics of the minimum run before the verdict; at `low` depth there are none in
the gate, sceptics only in the narrow round.

| Depth | Agents of the gate | Lenses | The verifier's mutation testing |
|---|---|---|---|
| `low` | the verifier `verify-<NN>` | the implementer's report, with the checks of the one agent of the minimum: the acceptance items and the main risks by `risk-classes.md` | its own choice, on copies; a mutation of the implementer's report whose condition is in a class of `risk-classes.md` (skill `/worfy:ship-ticket`) first |
| `medium` | the verifier and one reviewer | the implementer's report, with the checks of `low` depth; the reviewer — the items of the previous round and the tables already made (in a first round, the first of `F review.ticket_lenses`), and the specialisation of the minimum: the class of `risk-classes.md` the change is in | as at `low` depth, next to the mutation testing of the minimum |
| `high` | the verifier and two or three reviewers | the implementer's report, with the checks of `low` depth; the reviewers — the lenses of the minimum | as at `low` depth, next to the mutation testing of the minimum |
| `max` | the agents of `high` depth, then those of `/worfy:max-review` | the lenses of `high` depth, then those of max-review | as at `high` depth |
```

- Что делает: раздел 3 skill-а `epic-wave` больше не повторяет минимум, а ссылается на него. Его таблица — только
  агенты gate, линзы и мутация Verifier-а: прежняя «по своему выбору» плюс мутация из отчёта Implementer-а в классе
  риска первой. На `medium` и `high` Verifier сохраняет проверки `low`, а Reviewer `medium` берёт специализацию
  по классу риска: ступень выше не слабее `low`.
- Почему здесь: Ticket называет «Gate depth» и таблицу этого файла; Ticket 08 позже правит тот же файл, поэтому правка
  не выходит за таблицу и абзац перед ней.
- Без него: две таблицы снова разойдутся при следующей правке одной из них.
- Требование: [Готово, когда](../issues/06-шкала-глубин-и-sceptic-одним-проходом.md#готово-когда)
- Риски и пробелы test-ов: число агентов gate по ступеням и линзы Verifier-а держит test; поведение Orchestrator-а —
  нет.

## 5. Одна форма строки глубины

Code: `harness/skills/epic-wave/step-3-findings-and-rework.md:64-67` · key lines: 66

```text
REJECTED: <Act on: the rework list>
Consider: <findings>
Review depth: <depth> — <where it came from>, scale 2026-12
Review tokens: <subagent tokens of the round> | not measured
```

- Что делает: общий шаблон verdict-а gate Wave (он служит каждому verdict-у, `VERIFIED` и `NARROW: …` тоже, а не
  только узкому кругу) пишет строку глубины с `, scale 2026-12`. Так же — шаблоны `review-of-another-pr.md`,
  `max-review` и пример отчёта Wave в `step-5-report.md`.
- Почему здесь: п. 4 «Что делаем» — строка `Review depth: …` в отчёте skill-а называет шкалу; все места, где skill
  пишет эту строку, добавлены по замечанию review.
- Без него: в отчётах две формы строки, и по старой не видно, по какой шкале шёл круг.
- Требование: [Что делаем, пункт 4](../issues/06-шкала-глубин-и-sceptic-одним-проходом.md#что-делаем)
- Риски и пробелы test-ов: `review-depth.test.sh` требует суффикс в каждой строке глубины трёх skill-ов, кроме круга
  без глубины (`ticket lenses`).

## 6. README Profile-я: что значит каждая ступень после Ticket-а

Code: `harness/profiles/README.md:239-263` · key lines: 239, 241, 257

```markdown
**Review depth, scale 2026-12** — the meaning of `review.depth.wave`, `review.depth.first_round` and
`review.depth.later_rounds`. Skill `ship-ticket`, step 7, holds the one table of the four depths;
skill `epic-wave`, section 3, names only what a wave's gate adds to it: the verifier, which at every
depth checks the implementer's report, keeps the checks of `low` depth and takes the place of one
agent of the depth. A profile written before keeps its value, and the value keeps its name. What changed against the earlier scale:

- `low` keeps every check it had: one reviewer reads the diff and runs the tests of the change (in
  a wave's gate, the verifier alone), no mutation testing of its own, no sceptic. It adds the
  acceptance items of the ticket and the main risks by the classes of
  `skills/ship-ticket/risk-classes.md`; the wave's verifier tries a mutation of the implementer's
  report in a risk class first. The paid run of 2026-12 that compared review variants printed
  `stop: low` (a cheaper `low` lost too many known defects), so `low` loses nothing.
- `medium` keeps its two agents and the mutation testing of the changed lines, now the lines in a
  risk class first; one of the two also reviews the change by its risk class (in a wave's gate, the
  reviewer next to the verifier).
- `high` keeps its agents and lenses and adds every risk class the change is in; its mutation testing
  keeps every code line of the change and adds every condition of a risk class the change touches.
- `max` is as before: `high` depth, then skill `max-review`.
- Sceptics: at `medium` depth the `high` and `med` findings of a round, at `high` depth all its
  findings, `low` ones too, go to one sceptic in one pass, where before each got a sceptic of its own.
  That is the one guarantee a depth lost. A finding still gets a sceptic of its own when the
  risks of the findings are independent and complex, when the verdicts of the agents disagree on it,
  or when the blocking decision is expensive and no reproducible check settles it.
- The depth line of a review report names the scale:
  `Review depth: <depth> — <where it came from>, scale 2026-12`.
```

- Что делает: у трёх полей `review.depth.*` строка называет `Scale 2026-12` и ведёт на этот абзац; абзац перечисляет
  изменения по ступеням и одну потерянную гарантию — своего sceptic-а у каждой находки. Поля и имена ступеней
  прежние, Profile никто не переписывает.
- Почему здесь: Ticket называет `harness/profiles/README.md:231-233`; п. 4 «Что делаем».
- Без него: старый Profile молча получает новый смысл ступени.
- Требование: [Что делаем, пункт 4](../issues/06-шкала-глубин-и-sceptic-одним-проходом.md#что-делаем)
- Риски и пробелы test-ов: схема Profile-я не менялась; `workflow-profile.test.ts` и `review-depth.test.sh` зелёные.

## 7. Contract test держит одну шкалу

Code: `harness/bin/tests/epic-wave-ship-ticket.test.sh:1564-1576` · key lines: 1571, 1572, 1573, 1574

```bash
# C5: one sceptic, one pass; three exceptions, the reason in the report; no table keeps one sceptic per finding.
check "ship-ticket step 7: the sceptics check the high and med findings in one pass, at high the low ones too" in_flat "$st7" \
    'At `medium` and `high` depth all the `high` and `med` findings of the round go to one sceptic agent in one pass, at `high` depth its `low` findings too'
check "ship-ticket step 7: the three exceptions" in_flat "$st7" \
    'A finding gets a sceptic of its own only in three cases: the risks of the findings are independent and each is complex; the verdicts of the round'"'"'s agents disagree on it; or the blocking decision is expensive and no reproducible check (a command, a test, a mutant) settles it.'
check "ship-ticket step 7: the reason of an own sceptic goes into the report" in_flat "$st7" \
    'The report of the round names the reason of every such sceptic.'
check "ship-ticket step 7: medium depth refutes in one pass" test "$(cell "$st7" medium 5)" = 'the `high` and `med` findings, one sceptic in one pass'
check "ship-ticket step 7: high depth refutes every finding in one pass" test "$(cell "$st7" high 5)" = 'every finding, `high`, `med` and `low`, one sceptic in one pass'
check "ship-ticket step 7: no row keeps one sceptic per finding" lacks_re_text "$(depth_rows "$st7")" 'sceptic per'
check "epic-wave section 3: no row keeps one sceptic per finding" lacks_re_text "$(depth_rows "$gt")" 'sceptic per'
# The report line names the scale, in both skills.
SCALE_LINE='Review depth: <depth> — <where it came from>, scale 2026-12'
```

- Что делает: раздел 9g проверяет одну таблицу и ссылку на неё, `risk-classes.md` в колонках мутаций, проверки `low`
  и специализацию `medium` в обеих таблицах, число агентов gate, правило одного прохода с тремя исключениями,
  отсутствие «sceptic per» в строках обеих таблиц, строку шкалы и README.
- Почему здесь: Ticket называет этот test-файл; проверки `review-depth.test.sh:136-137` держат новые ячейки
  `medium` и `high`, а `LINE_DEPTH` там требует суффикс шкалы.
- Без него: «one sceptic per finding» вернётся в таблицу `high`, и ни один test не заметит.
- Требование: [Готово, когда](../issues/06-шкала-глубин-и-sceptic-одним-проходом.md#готово-когда)
- Риски и пробелы test-ов: поиск по ячейкам идёт через разделитель ` | `; ячейка с таким текстом внутри сдвинет номер
  колонки, и test покраснеет — ложно, но не молча.

## 8. Что сознательно не меняли

- Порядок «Which depth», правило `eco`, правило sceptic-ов узкого круга, `max-review` (кроме строки глубины) — по
  Ticket-у.
- `harness/agents/reviewer.md`, `implementer-self-check.md`, `implementer-report.md` — их правит Ticket 07.
  Бриф круга rework (`step-3-findings-and-rework.md`) по просьбе Orchestrator-а согласован с
  `implementer-rework-round.md` Ticket-а 07: test на каждое новое поведение, mutant — для правила из класса
  `risk-classes.md`; test держит условие класса.

## 9. Как проверено

- `bash harness/bin/tests/epic-wave-ship-ticket.test.sh` — exit 0, 816 из 816; `review-depth` — exit 0, 110 из 110;
  `agents-text`, `skill-blocks`, `plugin-neutral` (`harness/bin/tests/*.test.sh`) — exit 0.
- Mutant-ы в копиях всего `harness/`: 12 первого круга и 18 круга переделки, каждый красный; среди них «one sceptic
  per finding» в строке `high`.
- `test/contract/harness-plugin.test.ts`, `test/contract/workflow-profile.test.ts` — exit 0.
- `pnpm typecheck`, `pnpm lint` — exit 0. Gate fast не запускался: бриф.

## Проверить себя

1. Profile задаёт `review.depth.wave: medium`. Сколько агентов проверяют Ticket в gate Wave и кто из них смотрит
   класс риска правки?
   Ответ: два — Verifier занимает место одного из двух Reviewer-ов и сохраняет проверки `low`; специализацию по
   классу риска берёт второй Reviewer.
   Строки: `harness/skills/ship-ticket/step-7-review.md:39-39`
2. На `high` три находки `med`, verdict-ы двух Reviewer-ов по одной из них расходятся. Сколько sceptic-ов?
   Ответ: два — один проход на остальные и свой sceptic у спорной находки; причину пишет отчёт круга.
   Строки: `harness/skills/ship-ticket/step-7-review.md:43-48`
3. Почему `low` не стал дешевле?
   Ответ: платный прогон 2026-12 напечатал `stop: low` — более дешёвый `low` терял слишком много известных ошибок.
   Строки: `harness/profiles/README.md:249-250`
