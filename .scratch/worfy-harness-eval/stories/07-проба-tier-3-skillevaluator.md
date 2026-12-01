# Code story — worfy-harness-eval 07: Проба Tier 3 SkillEvaluator на diagnosing-bugs и research

Kind: pr · Epic: worfy-harness-eval · Ticket: 07 · PR: - · Language: ru

## 1. Что было не так

Владелец разрешил пробу Tier 3 SkillEvaluator на двух skill-ах с потолком 50 USD, но Ticket требует сначала
бесплатный шаг: план запуска и набор case-ов в «Итог», чтобы владелец посмотрел их до платного run-а. Кода PR не
меняет: он несёт в «Итог» Ticket-а этот план, а после одобрения набора владельцем — итог бесплатных шагов 0 и 1:
набор, собранный во временной папке вне репозитория, проверку fixture-ов на хосте и исправленные команды платных
шагов. Платный run и вывод «шум или нет» — следующие шаги.

- Требование: [Что строить](../issues/07-проба-tier-3-skillevaluator.md#что-строить)

## 2. Деньги: потолок агента ниже потолка Ticket-а

Code: `.scratch/worfy-harness-eval/issues/07-проба-tier-3-skillevaluator.md:141-146` · key lines: 142, 143, 145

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

Code: `.scratch/worfy-harness-eval/issues/07-проба-tier-3-skillevaluator.md:172-174` · key lines: 172, 173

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
- Риски и пробелы test-ов: как SkillEvaluator прячет скрытый test от агента, заметка не описывает; ответ — в шаге 4
  этой истории. У `rs-04-not-in-sources` часть успеха остаётся на judge.

## 4. Скрытый test остаётся скрытым

Code: `.scratch/worfy-harness-eval/issues/07-проба-tier-3-skillevaluator.md:291-301` · key lines: 293, 294, 297

```md
#### Скрытый test агенту не виден

- Скрытые test-ы лежат строками внутри `evals/grader.py`. SkillEvaluator кладёт grader в папку task-а `tests/`,
  а Harbor загружает `tests/` в container только на проверке, после работы агента (`harbor/verifier/verifier.py`,
  `upload_dir` в `verify`). Папку `evals/` SkillEvaluator вырезает из копии skill-а
  (`adapter.py`, `_sanitize_staged_runtime_skills`).
- Проверено без Docker и без модели: функция самого SkillEvaluator `generate_harbor_tasks` разложила 20 task-ов
  (2 skill-а × 5 case-ов × 2 arm-а) на диск, скрипт `$T/proof/stage_check.py` их осмотрел. В build context
  container-а агента (`environment/`) нет ни `grader.py`, ни текста скрытых test-ов, ни `evals/` внутри skill-а;
  `grader.py` и `entry.json` — только в `tests/`; fixture лежит в `environment/input/` вместе с `.git`; в arm-е без
  skill-а копии skill-а нет. Итог: 20 из 20, exit 0.
```

- Что делает: показывает, что скрытые test-ы попадают в container только после работы агента, и проверяет это
  раскладкой настоящих task-ов SkillEvaluator без Docker.
- Почему здесь: бриф шага 1 требует, чтобы агент не видел скрытый test, и велит остановиться, если формат
  SkillEvaluator этого не умеет. SkillEvaluator копирует в `tests/` только один файл grader-а, поэтому test-ы
  вписаны в сам `grader.py`.
- Без него: агент мог бы прочитать скрытый test и подогнать правку под него — успех case-а перестал бы что-то значить.
- Требование: [Что строить](../issues/07-проба-tier-3-skillevaluator.md#что-строить)
- Риски и пробелы test-ов: раскладка проверена на диске, а не в живом container-е; образ с `nodejs` не собирался.
  Это проверит smoke шага 2.

## 5. Fixture-ы проверены на хосте: красный до правки, зелёный после

Code: `.scratch/worfy-harness-eval/issues/07-проба-tier-3-skillevaluator.md:319-324` · key lines: 319, 323

```md
25 ожиданий из 25, exit 0. После первого прогона grader research перестал считать ссылку на блог пометкой
«старое значение»: иначе записка «TTL 60 s, источник — блог» проходила `no_stale_claim`. Второй прогон — снова 25 из
25, exit 0.

Не проверено: скрытые test-ы в container-е пойдут на Node из Debian (`apt nodejs`, версия старше v24 хоста). Они
используют только `node:test` и `node:assert`, которые есть и в Node 20; подтвердит smoke шага 2.
```

- Что делает: фиксирует итог прогона настоящих grader-ов на хосте: у каждого case-а diagnosing-bugs скрытый test
  красный на fixture-е и зелёный на эталонной правке; у research grader проходит на эталонной записке и падает на
  записке из блога.
- Почему здесь: план шага 1 в «Итог» требует ровно этой проверки до платного run-а («Не сошлось — fixture правится
  до шага 2»).
- Без него: case с fixture-ой, которую не ловит её же test, съел бы деньги платного run-а и дал бы шум вместо
  сигнала.
- Требование: [Готово, когда](../issues/07-проба-tier-3-skillevaluator.md#готово-когда)
- Риски и пробелы test-ов: на хосте Node v24, в container-е — Node из Debian; regression test агента и проверка
  «старое значение помечено» — эвристики, их пределы видны только на настоящих trial-ах.

## 6. Чего проба у research не измерит

Code: `.scratch/worfy-harness-eval/issues/07-проба-tier-3-skillevaluator.md:203-206` · key lines: 203, 205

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

## 7. Что сознательно не меняли

- Модель, `claude` и container с агентом не вызывались; Docker не запускался; файл ключа не читался.
- Fixture-ы и `evals/` в репозиторий не попали: они живут только во временной папке пробы и удаляются с ней.
- `harness/skills/` — только чтение; `docs/product/` правит Product Session.

## 8. Как проверено

- Шаг 1, во временной папке: `run_proof.py` — 25 ожиданий из 25, exit 0; `stage_check.py` — 20 task-ов из 20,
  exit 0; четыре `tier3 validate --strict` (с `--harbor-contract` и без) — exit 0.
- `pnpm lint` — exit 0.
- gate fast — exit 0 со строкой `[gate] nothing ran`: изменения не касаются проверяемого пакета, это не «зелёный».

## Проверить себя

1. Почему лимит агента 35 USD, если потолок Ticket-а 50 USD?
   Ответ: лимит SkillEvaluator не считает judge и только запрещает новые trial-ы, поэтому 15 USD оставлены judge и
   перерасходу.
   Lines: `.scratch/worfy-harness-eval/issues/07-проба-tier-3-skillevaluator.md:141-146`
2. Почему вердикт judge не решает успех case-а?
   Ответ: judge засчитал успехом 15 из 15 известных провалов; успех решает grader без модели, а judge с ним
   сверяется.
   Lines: `.scratch/worfy-harness-eval/issues/07-проба-tier-3-skillevaluator.md:172-174`
3. Почему скрытые test-ы вписаны в `grader.py`, а не лежат рядом отдельными файлами?
   Ответ: SkillEvaluator кладёт grader в `tests/`, а Harbor загружает `tests/` в container только на проверке,
   после работы агента; `evals/` из копии skill-а вырезается, а fixture из `files/` агент видит.
   Lines: `.scratch/worfy-harness-eval/issues/07-проба-tier-3-skillevaluator.md:291-301`
