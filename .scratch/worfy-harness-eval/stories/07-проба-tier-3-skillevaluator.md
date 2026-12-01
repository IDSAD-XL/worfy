# Code story — worfy-harness-eval 07: Проба Tier 3 SkillEvaluator на diagnosing-bugs и research

Kind: pr · Epic: worfy-harness-eval · Ticket: 07 · PR: - · Language: ru

## 1. Что было не так

Владелец разрешил пробу Tier 3 SkillEvaluator на двух skill-ах с потолком 50 USD, но Ticket требует сначала
бесплатный шаг: план запуска и набор case-ов в «Итог», чтобы владелец посмотрел их до платного run-а. Кода PR не
меняет: он несёт этот план в «Итог» Ticket-а. Платный run, взгляд владельца и вывод «шум или нет» — следующие шаги.

- Требование: [Что строить](../issues/07-проба-tier-3-skillevaluator.md#что-строить)

## 2. Деньги: потолок агента ниже потолка Ticket-а

Code: `.scratch/worfy-harness-eval/issues/07-проба-tier-3-skillevaluator.md:140-145` · key lines: 141, 142, 144

```md
Деньги — потолок Ticket-а 50 USD вместе с judge:
- агент — 35 USD на всё: 3 на smoke, 19 на diagnosing-bugs, 13 на research; остаток 15 USD — запас на judge;
- лимиты SkillEvaluator только запрещают новые trial-ы и judge не считают (заметка §5), поэтому от 45 USD прогноза до
  50 остаётся запас на перерасход;
- после smoke: прогноз «цена trial-а (агент + judge) × 60» больше 45 USD — шаг 3 идёт с `--n-attempts 2`
  (40 trial-ов); больше 45 USD и так — стоп и вопрос Orchestrator-у до шага 3.
```

- Что делает: делит 50 USD на лимит агента (35) и запас на judge (15) и ставит перед основным run-ом smoke из
  4 trial-ов, по цене которого выбирается число попыток.
- Почему здесь: Ticket пишет, что лимит SkillEvaluator не считает judge, и предлагает 35 USD на агента с остатком
  на judge (вводная часть Ticket-а); заметка §5 — лимиты только запрещают новые trial-ы. Порог 45 USD и сам smoke —
  мой выбор: оценка цены judge у нас самая слабая.
- Без него: run с тремя попытками на 60 trial-ов мог бы выйти за 50 USD — верхняя граница оценки 51 USD.
- Требование: [Готово, когда](../issues/07-проба-tier-3-skillevaluator.md#готово-когда)
- Риски и пробелы test-ов: цена trial-а взята из наших run-ов `claude plugin eval` (Ticket 05), а не из
  SkillEvaluator; цену judge на trial не даёт ни один источник.

## 3. Успех case-а решает grader, а не judge

Code: `.scratch/worfy-harness-eval/issues/07-проба-tier-3-skillevaluator.md:171-173` · key lines: 171, 172

```md
- Успех case-а решает детерминированный grader (`checks` или `evals/grader.sh`). Judge ставит свои оценки как обычно,
  и его `goal_accuracy` по каждому trial-у сверяется с grader-ом: judge по замеру самого проекта засчитал успехом 15 из
  15 известных провалов (заметка §1).
```

- Что делает: у каждого case-а есть проверка без модели (скрытый test у diagnosing-bugs, проверка файла записки у
  research), и вердикт judge по каждому trial-у сравнивается с ней.
- Почему здесь: Ticket и spec («Риски») требуют сверить оценку judge с исходом test-ов, потому что judge засчитал 15
  из 15 известных провалов.
- Без него: вывод «шум или нет» опирался бы на того же judge, которому проект сам не доверяет.
- Требование: [Что строить](../issues/07-проба-tier-3-skillevaluator.md#что-строить)
- Риски и пробелы test-ов: как SkillEvaluator прячет скрытый test от агента, заметка не описывает; план сверяет это
  с docs на шаге 0, до платного run-а. У `rs-04-not-in-sources` часть успеха остаётся на judge.

## 4. Чего проба у research не измерит

Code: `.scratch/worfy-harness-eval/issues/07-проба-tier-3-skillevaluator.md:202-205` · key lines: 202, 204

```md
Предел research: skill велит запустить агента в фоне, а Claude Code в container-е SkillEvaluator идёт с выключенными
фоновыми задачами (заметка §2, `docs/agents-and-sandboxes.mdx:111-141`). Tool `Agent` с ключом Anthropic остаётся:
bridge убирает его только для NVIDIA Build. Значит, проба меряет первичные источники, ссылки и место записки, но не
работу в фоне.
```

- Что делает: заранее называет часть skill-а research, которую Tier 3 проверить не может.
- Почему здесь: `harness/skills/research/SKILL.md` начинается с запуска агента в фоне, а заметка §2 пишет, что
  фоновые задачи в container-е выключены.
- Без него: нулевой Skill Lift у research можно было бы прочитать как «skill бесполезен», хотя его главный шаг в
  пробе не выполним.
- Требование: [Что строить](../issues/07-проба-tier-3-skillevaluator.md#что-строить)
- Риски и пробелы test-ов: не проверено, что делает Claude Code 2.1.292 в container-е, когда skill просит фон:
  отказ, запуск на переднем плане или пропуск шага.

## 5. Что сознательно не меняли

- SkillEvaluator не ставился и не запускался; модель, `claude` и container с агентом не вызывались; файл ключа не
  читался.
- Fixture-ы и `evals/` не писались: они живут только во временной папке платного шага и удаляются с ней.
- `harness/skills/` — только чтение; `docs/product/` правит Product Session.

## 6. Как проверено

- `pnpm lint` — exit 0.
- `evidence-check --changed` — exit 0.
- gate fast — exit 0 со строкой `[gate] nothing ran`: изменения не касаются проверяемого пакета, это не «зелёный».

## Проверить себя

1. Почему лимит агента 35 USD, если потолок Ticket-а 50 USD?
   Ответ: лимит SkillEvaluator не считает judge и только запрещает новые trial-ы, поэтому 15 USD оставлены judge и
   перерасходу.
   Lines: `.scratch/worfy-harness-eval/issues/07-проба-tier-3-skillevaluator.md:140-145`
2. Почему вердикт judge не решает успех case-а?
   Ответ: judge засчитал успехом 15 из 15 известных провалов; успех решает grader без модели, а judge с ним
   сверяется.
   Lines: `.scratch/worfy-harness-eval/issues/07-проба-tier-3-skillevaluator.md:171-173`
