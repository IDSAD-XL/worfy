# Code story — worfy-harness-eval 07: Проба Tier 3 SkillEvaluator на diagnosing-bugs и research

Kind: pr · Epic: worfy-harness-eval · Ticket: 07 · PR: - · Language: ru

## 1. Что было не так

Владелец разрешил пробу Tier 3 SkillEvaluator на двух skill-ах с потолком 50 USD, но Ticket требует сначала
бесплатный шаг: план запуска и набор case-ов в «Итог», чтобы владелец посмотрел их до платного run-а. Кода PR не
меняет: он несёт в «Итог» Ticket-а этот план, а после одобрения набора владельцем — итог бесплатных шагов 0 и 1:
набор, собранный во временной папке вне репозитория, проверку fixture-ов на хосте и исправленные команды платных
шагов, а после платных run-ов Orchestrator-а — их итог, цену и вывод «шум или нет».

- Требование: [Что строить](../issues/07-проба-tier-3-skillevaluator.md#что-строить)

## 2. Деньги: потолок агента ниже потолка Ticket-а

Code: `.scratch/worfy-harness-eval/issues/07-проба-tier-3-skillevaluator.md:144-149` · key lines: 145, 146, 148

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

Code: `.scratch/worfy-harness-eval/issues/07-проба-tier-3-skillevaluator.md:175-177` · key lines: 175, 176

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

Code: `.scratch/worfy-harness-eval/issues/07-проба-tier-3-skillevaluator.md:294-304` · key lines: 296, 297, 300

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

Code: `.scratch/worfy-harness-eval/issues/07-проба-tier-3-skillevaluator.md:322-327` · key lines: 322, 326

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

Code: `.scratch/worfy-harness-eval/issues/07-проба-tier-3-skillevaluator.md:206-209` · key lines: 206, 208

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

## 7. Дефект набора, найденный в run-е, и как его обошли

Code: `.scratch/worfy-harness-eval/issues/07-проба-tier-3-skillevaluator.md:426-439` · key lines: 426, 428, 430, 435

```md
1. **В container-е не было git.** У Docker SkillEvaluator не собирает свой базовый image (`base_image_mode:
   disabled`), и `evals/environment/Dockerfile` пошёл как есть: `python:3.12-slim` + `nodejs`, без git. Шаг 1 этого
   не поймал: проверка раскладки смотрела, что скрыто, а не что установлено. Smoke уже показал поломку — в обоих
   его trial-ах diagnosing-bugs `grader.py` вышел с кодом 1 и `custom_*` пусты, — но основной run всё равно
   запустили (промах Orchestrator-а), поэтому grader упал 26 раз: 2 в smoke и 24 в основном run-е. Следствия:
   - grader diagnosing-bugs упал (`FileNotFoundError` в проверке regression test) во всех 24 trial-ах четырёх
     positive case-ов, в обоих arm-ах. Его метрик у них в `result.json` нет; оценки judge от этого не пострадали;
   - агент тоже не мог читать историю git: в `db-04-export-slow` он увидел `git: command not found` и нашёл
     причину медленного экспорта по коду, без истории.
   Workspace-ы trial-ов не сохранились, trajectory — сохранились. Поэтому скрытые test-ы прогнаны заново на хосте:
   `$T/proof/replay.py` берёт копию fixture-ы, повторяет по порядку команды Bash и вызовы Edit агента из
   trajectory (поиск `find /` пропущен, вместо git — заглушка с тем же «command not found», `sed -i` — в поведении
   GNU sed, как в container-е) и запускает тот же `evals/grader.py`. Модель при этом не вызывается. Метрики
   positive case-ов diagnosing-bugs ниже — из этого повтора, а не из run-а.
```

- Что делает: признаёт, что grader diagnosing-bugs не отработал в run-е, и восстанавливает его вердикт повтором
  правок агента из trajectory на хосте.
- Почему здесь: Ticket требует сверить оценку judge с исходом test-ов там, где test-ы есть; без повтора этой сверки
  у diagnosing-bugs не было бы.
- Без него: таблица diagnosing-bugs держалась бы только на judge, а падение grader-а выглядело бы как провал агента.
- Требование: [Что строить](../issues/07-проба-tier-3-skillevaluator.md#что-строить)
- Риски и пробелы test-ов: повтор — не тот же container: другая ОС, Node v24 вместо Node из Debian, заглушки git и
  sed. Повтор не исполняет команды `find /`.

## 8. Вывод: разница arm-ов — шум, judge — нет

Code: `.scratch/worfy-harness-eval/issues/07-проба-tier-3-skillevaluator.md:537-555` · key lines: 539, 541, 544, 549, 551

```md
#### Вывод: шум или нет

- **Разница arm-ов на этом наборе — шум.** У diagnosing-bugs её нет вовсе: skill не сработал ни разу, оба arm-а
  вели себя одинаково, и по каждому case-у исходы совпали. У research SkillEvaluator пишет «skill helps +20 pp»
  (14 из 15 целей против 11 из 15), но по критерию самого Ticket-а это шум (bootstrap-интервал 0…+0,47, исходы
  внутри case-ов расходятся в 3 из 5), и точный test Fisher даёт p = 0,33. Сигнал +20 pp есть, при n = 15 от шума
  не отличим; Skill Lift по `overall` (+4,6 пункта) — в нейтральной полосе.
- **Judge — не шум.** В diagnosing-bugs он ставил один и тот же вердикт во всех трёх попытках каждого case-а, со
  скрытыми test-ами сошёлся в 24 из 30 trial-ов, а шесть расхождений сам объяснил строгостью `expected_output`.
  Опасение spec-а «judge засчитал 15 из 15 известных провалов» здесь не подтвердилось: провалы `db-02` он отклонил.
- Разница 0,63 против 0,84 у diagnosing-bugs — не довод за «шум»: это разные формулы среднего для двух arm-ов (см.
  выше). Расхождение grader-а и judge у research — тоже не довод: это дефект моей метрики `no_stale_claim`.
- **Решение по Tier 3:** по правилу spec-а (числа — шум) Tier 3 дальше не используется. diagnosing-bugs без
  владельца не повторяется, повтор — только после worfy-polish 187 (решение владельца 2026-12-01).
- **Вопрос владельцу** (spec: skill без пользы по Tier 3 — вопрос, ничего не удаляется): польза research
  не доказана и не опровергнута. Есть неразрешённый сигнал +20 pp: без skill-а агент чаще не пишет записку в
  `docs/research/` (3 из 4 провалов), но при n = 15 это не отличить от шума. Удалять или менять research по этой
  пробе нечего. Подтвердить сигнал может больший набор (политика SkillEvaluator — от 10 case-ов, попыток больше)
  с исправленной метрикой `no_stale_claim` — решает владелец; у diagnosing-bugs сначала нужно срабатывание.
```

- Что делает: отделяет шум в разнице arm-ов от надёжности самого judge, выносит решение по Tier 3 по правилу
  spec-а, а +20 pp research оставляет владельцу как неразрешённый сигнал, а не как «пользы нет».
- Почему здесь: пункт 4 «Готово, когда» требует вывод «шум или нет» и решение по Tier 3; spec велит при шуме Tier 3
  дальше не использовать.
- Без него: заголовочные 0,63 против 0,84 читались бы как «skill вредит», хотя это разные формулы среднего, а
  расхождение grader-а с judge — как шум judge, хотя это дефект метрики.
- Требование: [Готово, когда](../issues/07-проба-tier-3-skillevaluator.md#готово-когда)
- Риски и пробелы test-ов: 5 case-ов и 3 попытки на arm, поэтому Fisher (p = 0,33) и bootstrap по case-ам
  (0…+0,47) не отличают +20 pp от шума, но и не опровергают его; стабильность judge проверена только на diagnosing-bugs, где
  оба arm-а вели себя одинаково. Цена judge — оценка, точная сумма только в Console → Usage.

## 9. Что сознательно не меняли

- Модель, `claude` и container с агентом этот implementer не вызывал; платные run-ы шагов 2 и 3 запускал
  Orchestrator; файл ключа не читался.
- Fixture-ы и `evals/` в репозиторий не попали: они живут только во временной папке пробы и удаляются с ней.
- Набор после run-а не правился: два дефекта описаны в «Итог», а не исправлены — повтор run-а решает владелец.
- `harness/skills/` — только чтение; `docs/product/` правит Product Session.

## 10. Как проверено

- Шаг 1, во временной папке: `run_proof.py` — 25 ожиданий из 25, exit 0; `stage_check.py` — 20 task-ов из 20,
  exit 0; четыре `tier3 validate --strict` (с `--harbor-contract` и без) — exit 0.
- Шаги 2 и 3: `analyze.py` и `replay.py` (через `run-replay.sh`) — exit 0; числа таблиц сверены с `result.json`
  и `run_config.json` run-ов. `noise.py` (Fisher и bootstrap по case-ам для +20 pp research) — exit 0.
- `pnpm lint` — exit 0.
- gate fast — exit 0 со строкой `[gate] nothing ran`: изменения не касаются проверяемого пакета, это не «зелёный».

## Проверить себя

1. Почему лимит агента 35 USD, если потолок Ticket-а 50 USD?
   Ответ: лимит SkillEvaluator не считает judge и только запрещает новые trial-ы, поэтому 15 USD оставлены judge и
   перерасходу.
   Lines: `.scratch/worfy-harness-eval/issues/07-проба-tier-3-skillevaluator.md:144-149`
2. Почему вердикт judge не решает успех case-а?
   Ответ: judge засчитал успехом 15 из 15 известных провалов; успех решает grader без модели, а judge с ним
   сверяется.
   Lines: `.scratch/worfy-harness-eval/issues/07-проба-tier-3-skillevaluator.md:175-177`
3. Почему скрытые test-ы вписаны в `grader.py`, а не лежат рядом отдельными файлами?
   Ответ: SkillEvaluator кладёт grader в `tests/`, а Harbor загружает `tests/` в container только на проверке,
   после работы агента; `evals/` из копии skill-а вырезается, а fixture из `files/` агент видит.
   Lines: `.scratch/worfy-harness-eval/issues/07-проба-tier-3-skillevaluator.md:294-304`
4. Почему разница 0,63 против 0,84 у diagnosing-bugs не говорит, что skill вредит?
   Ответ: skill не сработал ни разу, оба arm-а вели себя одинаково, а 0,63 и 0,84 — разные формулы среднего для двух
   arm-ов.
   Lines: `.scratch/worfy-harness-eval/issues/07-проба-tier-3-skillevaluator.md:537-555`

## 11. Что нашёл review и что осталось

> VERIFIED (narrow round 2, head 5fc1ed526)
>
> All round-1 findings are fixed; the delta adds no wrong claim.
> - +20 pp headline: «Итог» (ticket 07, :493-495) states `✔ skill helps claude-code +20 pp`, 14/15 vs 11/15, threshold 10 pp — matches `_CLEAR_EFFECT_PP = 10` and `verdict()` in `skillevaluator/tier3/case_summary.py`.
> - The three numbers (:497-504): +0.20 = goal_accuracy 0.9333 vs 0.7333 (lift.json); +4.6 = overall 0.9659 vs 0.92 (Skill Lift +0.0459, printed as +0.05); identical Wilson intervals of Pass@3 are by construction (5/5 in both arms).
> - Fisher exact recomputed for 14/15 vs 11/15: p = 0.3295 two-sided, 0.1648 one-sided (ticket: 0.33 / 0.17). Bootstrap by case from reward.json: per-case differences 0, +2/3, 0, +1/3, 0, mean +0.20; P(≤0) = 7.8 %, 2.5–97.5 % = 0…0.467 — matches. Within-arm outcomes differ in 3 of 5 cases; 3 of 4 baseline failures have note_in_place = 0.
> - Conclusion (:538-542, :550-554): "signal +20 pp, not distinguishable from noise at n = 15"; research benefit goes to the owner as a question, not "no benefit".
> - Smoke already showed the grader failure (:427-429): 2 smoke + 24 main = 26.
> - The extra Anthropic call of the report step in both research runs is noted (:527-528), outside the 192 judge calls.
> - Code story line references still point at the right lines.
>
> Ran (temporary HOME, HARNESS_HOME, WORFY_DATA_DIR): `pnpm install --frozen-lockfile` exit 0; `pnpm lint` exit 0; story-check at 5fc1ed526 exit 0 (7 fragments); evidence-check --changed exit 0; diff grep for home paths and keys 0. No model, Docker or key access.
