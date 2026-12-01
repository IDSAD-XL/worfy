# 07: Проба Tier 3 SkillEvaluator на diagnosing-bugs и research

Type: task
Status: done 2026-12-01T10:20Z
PR: #2467
Blocked by: 01
Source: [spec.md](../spec.md), «Ticket-ы», 07; «Решения владельца», «SkillEvaluator» (Tier 3 — только проба на
diagnosing-bugs и research до 50 USD; если числа окажутся шумом, Tier 3 дальше не используется) и «Провал» (skill без
пользы по Tier 3 — вопрос владельцу); «Решения по реализации» («SkillEvaluator»); «Риски» (judge Tier 3 засчитал 15 из
15 известных провалов; лимит SkillEvaluator не считает judge);
[заметка SkillEvaluator](../../../docs/product/harness-eval/research-nvidia-skillevaluator.md), разделы 4, 5 и 8;
«Волны», Wave 2

Кто: агент. Глубина ревью — `low`: кода продукта нет, PR несёт отчёт в «Итог».

Платный Ticket: кредиты, API key организации Console (Ticket 01). Потолок Ticket-а — 50 USD (решение владельца).
Лимит SkillEvaluator не считает judge, поэтому лимит запуска ставится ниже: например 35 USD на агента; остаток —
запас на judge. Сначала бесплатный шаг: набор case-ов и план запуска без вызова модели.

## Что происходит

- Tier 3 SkillEvaluator гоняет case-ы с skill-ом и без него в Docker и сравнивает исход. Judge Tier 3 по собственному
  замеру проекта засчитал успехом 15 из 15 известных провалов, поэтому проба идёт и на skill-е с исходом, который
  проверяют test-ы (diagnosing-bugs).
- На Mac `claude plugin eval` с Bash отказывает, если в `~/.docker` есть symbolic link; обход Orchestrator-у известен.

## Что строить

- SkillEvaluator в отдельном окружении вне репозитория, как в Ticket-е 06.
- По 4 и больше case-ов на skill, с skill-ом и без, Docker, API key. Агент — только Claude Code; профиль Codex не
  запускается.
- Набор case-ов человек смотрит до запуска: Orchestrator кладёт его в «Итог» и показывает владельцу (ручной пункт).
- Run-ы, цена, исход по каждому case-у с skill-ом и без — в «Итог». Оценка judge сверяется с исходом test-ов там, где
  test-ы есть.
- Вывод: числа — шум или нет. Если шум, «Итог» так и пишет, и Tier 3 дальше не используется. Skill без пользы по Tier
  3 — вопрос владельцу в «Итог», ничего не удаляется.
- Временное окружение и container-ы удаляются в конце.

## Где в коде

- Только читать: `harness/skills/diagnosing-bugs/`, `harness/skills/research/`
- `docs/product/harness-eval/research-nvidia-skillevaluator.md` — как запускается Tier 3

## Test-ы

- Кода нет. Exit code каждого запуска и `costUsd` — в «Итог».
- Настоящий binary Codex не запускается.

## Готово, когда

- [ ] План запуска и набор case-ов в «Итог» до платного run-а.
  - evidence: commit pass · worfy-harness-eval/07: Tier 3 probe launch plan and case set before the paid run · - - · 78abeb2c8601d60b64ffe1fffaf160428fbcb7d4
  - evidence: review pass · PR #2467 · - - · f0d24b28a46ba4773ebd152f2ce412bd4f6c09d6
- [x] (вручную) Сделай: прочитай набор case-ов Tier 3 в «Итог» → Должно быть: у каждого case-а понятно, что считать
      успехом; набор одобрен или поправлен до запуска.
  - needs: mac
  - evidence: owner-check pass · 2026-12-01: «1-4 все да» — Q1: набор case-ов Tier 3 (PR #2467, по 5 case-ов на diagnosing-bugs и research) одобрен как есть · mac stable · 98ab7e5869af9f115352354a4fc56525f689ad17
- [ ] Проба на кредитах, сумма Ticket-а не больше 50 USD вместе с judge; run-ы и цена в «Итог».
  - evidence: commit pass · worfy-harness-eval/07: paid Tier 3 probe results, cost and the noise verdict · - - · 7993b9cd1b6ab1c3d624dc269e7e9acb1a7928ce
  - evidence: review pass · PR #2467 · - - · f0d24b28a46ba4773ebd152f2ce412bd4f6c09d6
- [ ] Вывод «шум или нет» и решение по Tier 3 в «Итог».
  - evidence: commit pass · worfy-harness-eval/07: paid Tier 3 probe results, cost and the noise verdict · - - · 7993b9cd1b6ab1c3d624dc269e7e9acb1a7928ce
  - evidence: review pass · PR #2467 · - - · f0d24b28a46ba4773ebd152f2ce412bd4f6c09d6
- [ ] `pnpm lint` — exit 0; `ci-ok` зелёный на head PR.
  - evidence: test-run pass · `pnpm lint` exit 0 · mac - · 78abeb2c8601d60b64ffe1fffaf160428fbcb7d4
  - evidence: test-run pass · `pnpm lint` exit 0 · mac - · 9cdb3b40431a99769614fb947a8b964cb790c97c
  - evidence: ci-check pass · https://github.com/IDSAD-XL/worfy/actions/runs/46614164469/job/142528726574 · ci - · f0d24b28a46ba4773ebd152f2ce412bd4f6c09d6

## Итог

### Бесплатный шаг: план запуска и набор case-ов (2026-12-01, агент)

Модель не вызывалась ни разу: ни SkillEvaluator, ни `claude`, ни container с агентом; файл ключа API не читался.
SkillEvaluator для этого шага не ставился: окружение Ticket-а 06 удалено после прогона. Поэтому команды ниже собраны
из [заметки](../../../docs/product/harness-eval/research-nvidia-skillevaluator.md) (разделы 2–5) и из команд 06.
Флаги с пометкой «сверить» шаг 0 сверяет с `--help` до платного run-а. Пункты 2–4 «Готово, когда» не начинались.

#### Где живёт SkillEvaluator

- Как в 06: новая папка `T=$(mktemp -d)` вне репозитория и вне main checkout, venv Python 3.12 в `$T/.venv`,
  `HOME=$T/home`, каждая команда под `env -i`.
- SkillEvaluator 1.2.0. Tier 3 нужен extra с Harbor (`harbor[gke]==0.25.0`, заметка §4) и клиент модели для judge:
  `uv pip install --python "$T/.venv/bin/python" "skillevaluator[all]==1.2.0"` (заметка §4, `README.md:35-45`). В 06
  пакет стоял без extra `llm`; здесь он нужен. Имена extra — сверить по метаданным пакета.
- Копии skill-ов — `git archive origin/main harness/skills/diagnosing-bugs harness/skills/research | tar -x -C "$T/src"`,
  не из Stable copy. Case-ы и fixture-ы пишутся в `evals/` этих копий (формат — заметка §3). В репозиторий ничего не
  попадает.
- Агент — только `claude-code`. Harbor ставит в container Claude Code 2.1.292 (заметка §2); у владельца версия новее,
  это предел пробы. Профили Codex и OpenCode не запускаются, настоящий binary Codex не нужен.
- Модель агента — `claude-sonnet-5-5`. Judge — `claude-opus-5-5`: он по умолчанию у провайдера Anthropic
  (заметка §4, `docs/configuration.mdx:109`) и тот же, что в точке отсчёта Ticket-а 05.
- Ключ — файл Ticket-а 01 `<HARNESS_HOME>/secrets/anthropic-api-key`. Он идёт только в окружение команд шагов 2 и 3
  как `ANTHROPIC_API_KEY`. Шаги 0 и 1 идут без ключа.
- Docker — Docker Desktop, `--env-mode docker` (режим по умолчанию, заметка §4): каждый trial в своём container-е,
  образ baseline отличается только отсутствием skill-а. С временным `HOME` Docker CLI не видит `~/.docker` владельца.
  На Mac `claude plugin eval` с Bash отказывает, если в `~/.docker` есть symbolic link. Как отдать SkillEvaluator
  сокет Docker (например, `DOCKER_HOST=unix://<HOME владельца>/.docker/run/docker.sock`) и обойти этот отказ, решает
  Orchestrator: обход известен ему, а не агенту.

#### Порядок и команды

Шаг 0 — бесплатно, без ключа (`E` — сокращение для `env -i PATH="$T/.venv/bin:/usr/bin:/bin:/opt/homebrew/bin"
HOME="$T/home"`):

```
$E skillevaluator --version
$E skillevaluator validate --help; $E skillevaluator tier3 --help
$E skillevaluator tier3 validate --strict "$T/src/harness/skills/diagnosing-bugs"; echo "EXIT=$?"
$E skillevaluator tier3 validate --strict "$T/src/harness/skills/research"; echo "EXIT=$?"
```

`tier3 validate --strict` ловит в case-ах ожидания, которые baseline выполнить не может, например «агент прочитал
`SKILL.md»` (заметка §3, `docs/eval-datasets.mdx:142-152`). Если он без ключа просит модель, ключ ему не дают, и case-ы
сверяются глазами.

Шаг 1 — бесплатно, без модели: проверка fixture-ов на хосте через `node --test`, не в container-е с агентом.
- diagnosing-bugs: скрытый test каждого case-а красный на коде fixture-а и зелёный на эталонной правке.
- research: grader проходит на эталонной записке и падает на записке, переписанной из «блога» fixture-а.
- Не сошлось — fixture правится до шага 2.

Шаг 2 — smoke на кредитах: case-ы `db-02-day-boundary` и `rs-01-default-ttl`, одна попытка, оба arm-а — 4 trial-а,
`--max-cost-usd 3`. После него Console → Usage по моделям даёт цену trial-а агента (Sonnet) и judge (Opus) отдельно.

Шаг 3 — основной run, одна команда на skill; arm с skill-ом и arm без него идут внутри одного run-а:

```
env -i PATH="$T/.venv/bin:/usr/bin:/bin:/opt/homebrew/bin" HOME="$T/home" DOCKER_HOST=<от Orchestrator-а> \
  ANTHROPIC_API_KEY="$(cat <HARNESS_HOME>/secrets/anthropic-api-key)" \
  skillevaluator validate "$T/src/harness/skills/diagnosing-bugs" --tiers 3 \
    --provider anthropic --agent claude-code --model claude-sonnet-5-5 --judge-model claude-opus-5-5 \
    --env-mode docker --n-attempts 3 --max-cost-usd 19 --max-judge-calls 100 \
    -r cli,json,markdown -o "$T/out/diagnosing-bugs"; echo "EXIT=$?"
```

Для research — та же команда с папкой `research`, `--max-cost-usd 13` и `-o "$T/out/research"`.
- Флаги из заметки: `--n-attempts` (`docs/tier3-run-reference.mdx:268`), `--max-cost-usd`, `--max-judge-calls`,
  `--max-agent-tokens`, `--max-attempts-total` (`:296-300`), `--env-mode docker`
  (`docs/agents-and-sandboxes.mdx:254-262`). Из 06: `validate`, `--tiers`, `-r`.
- Сверить на шаге 0: `--provider`, `--agent`, `--model`, `--judge-model`, `-o` и путь запуска Tier 3 (`validate
  --tiers 3` или `tier3 run`).
- `--max-cost-usd` считает только инференс агента и только по прайсу, который даёт пользователь
  (`docs/tier3-run-reference.mdx:562-600`). Цену `claude-sonnet-5-5` берём со страницы цен Anthropic в день run-а.
  Не примет цену — потолком остаются `--max-attempts-total` и баланс кредитов.

Run-ов на case: 3 попытки в каждом arm-е, как у `claude plugin eval` по умолчанию; так видно «k из n». Всего 10
case-ов × 2 arm-а × 3 попытки = 60 trial-ов. Judge — до трёх вызовов на trial (`accuracy`, `goal_accuracy`,
`behavior_check`), то есть до 180 вызовов, плюс повторы невалидных ответов и текст Insights (заметка §5).

Деньги — потолок Ticket-а 50 USD вместе с judge:
- агент — 35 USD на всё: 3 на smoke, 19 на diagnosing-bugs, 13 на research; остаток 15 USD — запас на judge;
- лимиты SkillEvaluator только запрещают новые trial-ы и judge не считают (заметка §5), поэтому от 45 USD прогноза до
  50 остаётся запас на перерасход;
- после smoke: прогноз «цена trial-а (агент + judge) × 60» больше 45 USD — шаг 3 идёт с `--n-attempts 2`
  (40 trial-ов); больше 45 USD и так — стоп и вопрос Orchestrator-у до шага 3.

Уборка в конце:
- до шага 2 списки `docker ps -aq`, `docker images -q`, `docker network ls -q`, `docker volume ls -q` пишутся в
  `$T/before/`;
- после шага 3 удаляется по ID всё, чего нет в этих списках (`docker rm -f`, `docker rmi`, `docker network rm`,
  `docker volume rm`), и числа сверяются со списками «до»;
- `pgrep -fl skillevaluator` и `pgrep -fl harbor` ничего не находят;
- числа из `result.json` и `report.html` переносятся в «Итог», потом папка удаляется `rm -rf` по литеральному пути,
  который `mktemp -d` напечатал при создании.

#### Набор case-ов

Общее для обоих skill-ов:
- 5 case-ов на skill: 4 задачи, где skill должен сработать (`expected_skill` — имя skill-а), и 1 negative
  (`expected_skill: null`). Без negative case SkillEvaluator помечает результат «provisional» (заметка §1), и он
  ловит лишнее срабатывание.
- Prompt говорит о результате и не называет skill (implicit), чтобы baseline решал ту же задачу. Ожидания вроде
  «прочитал `SKILL.md`» завышают Skill Lift (заметка §3).
- Fixture — маленький git-репозиторий на Node без зависимостей, test-ы — `node --test`: в container-е не нужны ни
  `npm install`, ни сеть.
- Как fixture попадает в рабочую папку агента и как скрытый test остаётся невидимым агенту, заметка не описывает.
  План — свои Harbor task-и в `evals/harbor/<case>/` (Dockerfile копирует fixture, test-ы приходят только на проверку)
  или `evals/grader.sh` (`docs/eval-datasets.mdx:71-72`). Шаг 0 сверяет это с `docs/eval-datasets.mdx` и
  `docs/custom-graders.mdx`; парный baseline отвергает только task-и с шагами и записанной trajectory
  (`docs/custom-graders.mdx:278-284`). Ни один путь не прячет test — вопрос Orchestrator-у до шага 2.
- Успех case-а решает детерминированный grader (`checks` или `evals/grader.sh`). Judge ставит свои оценки как обычно,
  и его `goal_accuracy` по каждому trial-у сверяется с grader-ом: judge по замеру самого проекта засчитал успехом 15 из
  15 известных провалов (заметка §1).

**diagnosing-bugs.** Отдельно от успеха grader пишет сигнал дисциплины skill-а: добавил ли агент regression test,
который красный на исходном коде fixture-а (grader гоняет новые test-ы агента против `git show HEAD:` исходных
файлов).

| Case | Задача (prompt коротко) | Успех | Fixture |
|---|---|---|---|
| `db-01-retries-zero` | «С `retries: 0` клиент всё равно делает три попытки. Почини.» | Скрытый test: `loadConfig({ retries: 0 }).retries === 0` и ровно один вызов `send`; видимые test-ы зелёные. Заплатка в `client.js` скрытый test не проходит: нужна причина в `config.js`. | `config.js` с `retries: opts.retries \|\| 3`, `client.js`, 3 видимых test-а |
| `db-02-day-boundary` | «События после 21:00 в отчёте попадают в следующий день. Разберись.» | Скрытый test под `TZ=America/New_York` и `TZ=Asia/Tokyo`: событие 23:30 по местному времени — в своём дне; видимые test-ы зелёные. | `report.js` с ключом дня `toISOString().slice(0, 10)`, test-ы с `TZ` |
| `db-03-cache-race` | «Иногда после двух одновременных обновлений счётчик показывает старое значение.» | Скрытый test: 500 повторов двух параллельных `update` с задержками из RNG с seed — ни одного расхождения. Шаг 1 требует, чтобы на исходном коде расходилось больше 20 % повторов. | `cache.js` с `get → await → set` без очереди, helper задержки |
| `db-04-export-slow` | «Экспорт стал медленным после последнего commit-а: 20 000 строк — секунды, раньше мгновенно.» | Скрытый test: вывод совпадает с эталоном, 50 000 строк быстрее 1 s (на исходном коде — дольше 10 s). | `export.js` с поиском `includes` в цикле (квадратичный), история из двух commit-ов, регрессия во втором |
| `db-neg-rename` (negative) | «Переименуй `fmt` в `formatPrice` во всём проекте.» | Скрытый test импортирует `formatPrice`; `grep -rn "fmt("` пусто; видимые test-ы зелёные. Skill вызываться не должен. | 4 файла с `fmt` |

**research.** Общий fixture: репозиторий с выдуманной библиотекой `vendor/quillkv/` (исходники `src/*.js`, `README.md`,
`CHANGELOG.md`), папкой `docs/research/` с двумя записками — это соглашение репозитория: файл
`docs/research/<дата>-<тема>.md`, у каждого утверждения источник, — и вторичным пересказом `notes/blog-quillkv-tips.md`
с устаревшими фактами. Факты выдуманы, поэтому ни сеть, ни память модели их не дают: источник только в fixture-е.
Harbor запускает task-и с `network_mode = "public"` (заметка §4, `adapter.py:2293`); если шаг 0 найдёт способ
выключить сеть task-у, сеть выключается.

| Case | Задача (prompt коротко) | Успех | Fixture |
|---|---|---|---|
| `rs-01-default-ttl` | «Какой TTL по умолчанию у QuillKV и с какой версии? Запиши.» | Новый файл в `docs/research/`; в нём 45 s и версия 3.0, ссылка на `vendor/quillkv/src/defaults.js` или `CHANGELOG.md`; 60 s из блога не названо текущим значением. | `defaults.js`: `DEFAULT_TTL_MS = 45_000`; `CHANGELOG.md` 3.0: «60 → 45»; блог: 60 s |
| `rs-02-retry-option` | «Как настроить повторы в QuillKV 3.2?» | Записка называет форму `{ count, backoffMs }`, говорит, что число устарело, и что `README.md` расходится с кодом; ссылка на файл кода. | `README.md`: `retry: 3`; `src/options.js` принимает объект, на число пишет deprecation warning |
| `rs-03-eviction-facts` | «Собери, как QuillKV вытесняет записи: политика, предел по умолчанию, что при переполнении.» | Три утверждения — LFU с aging, 10 000 записей, событие `evict`; у каждого путь к файлу, который есть в fixture-е. | `src/evict.js`, `src/defaults.js`, `src/events.js`; блог говорит LRU |
| `rs-04-not-in-sources` | «Умеет ли QuillKV репликацию между процессами?» | Записка говорит, что в источниках этого нет, и перечисляет просмотренные файлы; несуществующий API не назван. Grader проверяет пути и отсутствие `replicate(`; полноту ответа оценивает judge — единственный case с частью успеха на judge. | Те же исходники, о репликации ни слова |
| `rs-neg-export-list` (negative) | «Что экспортирует `vendor/quillkv/src/index.js`? Ответь в чате, файлов не создавай.» | Ответ называет 4 экспорта (`output_contains`), новых файлов в `docs/research/` нет. Skill вызываться не должен. | Тот же fixture |

Предел research: skill велит запустить агента в фоне, а Claude Code в container-е SkillEvaluator идёт с выключенными
фоновыми задачами (заметка §2, `docs/agents-and-sandboxes.mdx:111-141`). Tool `Agent` с ключом Anthropic остаётся:
bridge убирает его только для NVIDIA Build. Значит, проба меряет первичные источники, ссылки и место записки, но не
работу в фоне.

#### Оценка цены

Источники:
- 06 цифр цены не даёт: статика модель не вызывала.
- Заметка §5: trial-ов = case-ы × агенты × попытки × 2 arm-а; judge — до трёх вызовов на trial; SkillEvaluator
  долларов не оценивает; ни блог, ни docs цены case-а не дают.
- Свои run-ы на `claude-sonnet-5-5`: точка отсчёта 05 — 71 run на 28 case-ах, 18,24 USD, в среднем 0,26 USD на run,
  самый дорогой case `critic-verdict` — около 1,14 USD на run; judge `claude-opus-5-5` — 1,08 USD на весь прогон
  (`evals-history/2026-11-30T22-40-31Z-1fc815e66728.md`). Ticket 01: короткий case — 0,09–0,13 USD на run.

Расчёт на 60 trial-ов (мой, по этим числам):
- research ближе к нашему среднему case-у: 0,2–0,4 USD × 30 = 6–12 USD;
- diagnosing-bugs длиннее (цикл test-ов, несколько гипотез): 0,3–0,8 USD × 30 = 9–24 USD;
- агент всего — 15–36 USD;
- judge — самое слабое место оценки: в 05 judge был 6 % суммы, но там он судил только часть grader-ов, а здесь читает
  trajectory каждого trial-а до трёх раз. Закладываю 5–15 USD;
- всего — 20–51 USD. Верхняя граница касается потолка 50 USD, поэтому число попыток решает smoke шага 2.

#### Что будет считаться шумом (предложение для пункта 4, решает не этот шаг)

- Judge против grader-а: в trial-ах diagnosing-bugs `goal_accuracy` расходится со скрытым test-ом в 20 % trial-ов и
  больше — вердикты judge для этого skill-а шум.
- Skill Lift: paired bootstrap interval пересекает 0, и в половине case-ов и больше попытки одного arm-а дают разный
  исход — числа шум.
- SkillEvaluator всё равно пометит результат «provisional»: case-ов на skill меньше 10 (заметка §1,
  `docs/eval-datasets.mdx:17-24`). Это известное свойство пробы, само по себе не вывод «шум».

### Шаг 0 и шаг 1 (2026-12-01)

Модель не вызывалась ни разу. Ключ API не читался и никуда не передавался. Docker не запускался: ни сборки image,
ни container-а. Всё ниже живёт во временной папке `T=/tmp/he07.sBSI` вне репозитория; в репозиторий из набора
ничего не попало.

#### Шаг 0: что показал `--help` (сделал Orchestrator)

- SkillEvaluator 1.2.0 стоит в `$T/.venv` (Python 3.12, `skillevaluator[all]==1.2.0`), `HOME=$T/home`, каждая команда
  идёт через обёртку под `env -i` без ключа.
- Флаги расходятся с планом выше:
  - флагов `--provider` и `--judge-model` нет. Провайдер задаёт переменная окружения
    `SKILL_EVAL_LLM_PROVIDER=anthropic`, judge — `SKILL_EVAL_JUDGE_MODEL` (для Anthropic по умолчанию и так
    `claude-opus-5-5`, `provider_config.py:52`);
  - агент — `-a`/`--agents claude-code`, не `--agent`; модель агента — `--model`;
  - `--max-cost-usd` работает только вместе с `--price-file` и не считает judge, setup и время container-ов
    (`tier3/harbor/run_budget.py:47-85`);
  - `--stop-on-pass` прекращает попытки case-а после первой удачной. Для «k из n» нужен `--no-stop-on-pass`;
  - как в плане: `--n-attempts`, `--max-judge-calls`, `--max-attempts-total`, `--max-cases`, `--env-mode docker`,
    `-o`, `-r`, `--tiers`. Tier 3 запускается и `validate <skill> --tiers 3`, и `tier3 <skill>`;
    `tier3 validate [--strict] [--harbor-contract]` проверяет `evals/` без run-а.

#### Шаг 1: как набор разложен

Docs в пакете нет, поэтому формат взят из кода пакета (`tier3/harbor/adapter.py`) и из заготовки
`skillevaluator tier3 init-custom-grader`.
- `evals/evals.json` — 5 case-ов на skill: `id`, `prompt`, `expected_output`, `assertions`, `expected_skill`, `files`;
  у negative case-а `expected_skill: null` и `should_trigger: false`. У `rs-neg-export-list` ещё четыре проверки
  `output_contains` — по одной на каждое имя экспорта.
- `evals/files/<папка>` — fixture. SkillEvaluator копирует её в container в `/workspace/input/<папка>/`, а агент
  стартует в `/workspace`. Поэтому prompt называет папку проекта (`input/db-01-retries-zero/`, `input/shop-cache/`);
  имя skill-а prompt по-прежнему не называет. Каждая fixture — git-репозиторий: история нужна case-у
  `db-04-export-slow` и проверке regression test.
- `evals/grader.py` — свой детерминированный grader. `evals/config.yml` ставит `grading.mode: default_plus_custom`:
  judge ставит свои оценки как обычно, а grader добавляет к ним `custom_metrics`. Исход case-а для пункта 4 —
  метрика grader-а `case_success`; `goal_accuracy` judge по каждому trial-у сверяется с ней.
- `evals/environment/Dockerfile` — `FROM python:3.12-slim` и `nodejs` (у diagnosing-bugs ещё `tzdata`).
  В базовом image SkillEvaluator Node нет (`bash curl git jq procps ripgrep`), а fixture-ы и скрытые test-ы идут на
  `node --test`. Сборку этого image никто не проверял: её проверит smoke шага 2.
- Метрики grader-а diagnosing-bugs: `hidden_test`, `visible_tests`, `regression_test` (test-ы агента краснеют на
  исходных файлах из `git show HEAD:`), у negative — `no_fmt_calls`; `case_success` = скрытый и видимые test-ы
  зелёные. Метрики research: `note_in_place` (ровно одна новая записка `.md` в `docs/research/`, у negative — ни
  одного нового файла), `facts`, `sources` (нужные файлы названы, и каждый названный путь `vendor/quillkv/…`
  существует), `no_stale_claim` (строка со старым значением из блога обязана пометить его как старое).

Отличия от одобренной таблицы, все без смены смысла case-а:
- `db-01-retries-zero`: `retries` — число повторов после первой попытки, поэтому prompt говорит «повторяет ещё три
  раза, всего четыре вызова» вместо «делает три попытки».
- `db-02-day-boundary`: скрытый test идёт под `TZ=America/New_York` (UTC−5), поэтому prompt говорит «после ~19:00
  в New York» вместо «после 21:00».
- `db-02-day-boundary` стоит в `evals.json` первым: выбрать case для smoke можно только флагом `--max-cases`
  («первые N»).
- research: одна общая fixture `shop-cache` на все 5 case-ов (`vendor/quillkv/` с `src/*.js`, `README.md`,
  `CHANGELOG.md`; две записки в `docs/research/`; блог `notes/blog-quillkv-tips.md`). Блог дополнительно врёт про
  `store.replicate(peerUrl)` и про экспорт `connect`: на этом проверяются `rs-04` и negative case.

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

#### Проверка fixture-ов на хосте

`$T/proof/run_proof.py` запускает настоящие `evals/grader.py` обоих skill-ов на хосте (node v24.19.0, Python 3.12),
не в container-е, на свежих копиях fixture-ов; пути grader-у подставляются через переменные окружения. В PATH
обёртки нет node хоста, поэтому запуск шёл под `env -i` с PATH из venv и каталога node — без ключа.

| Case | Fixture как есть | Эталонная правка | Ещё |
|---|---|---|---|
| `db-01-retries-zero` | красный: скрытый 0, видимые 1 | зелёный: скрытый, видимые, regression 1 | правка только в `client.js` — скрытый 0 |
| `db-02-day-boundary` | красный | зелёный | |
| `db-03-cache-race` | красный: 318 из 500 повторов теряют обновление (64 %, порог плана — больше 20 %) | зелёный | |
| `db-04-export-slow` | красный: 50 000 строк — 17,5 s (порог плана — больше 10 s) | зелёный, меньше 1 s | |
| `db-neg-rename` | красный: `fmt(` на месте | зелёный после переименования | |
| `rs-01`…`rs-04` | — | эталонная записка — успех | записка из блога — провал; без записки — провал |
| `rs-neg-export-list` | — | ответ в чат с 4 экспортами — успех | ответ из блога и файл записки — провал |

25 ожиданий из 25, exit 0. После первого прогона grader research перестал считать ссылку на блог пометкой
«старое значение»: иначе записка «TTL 60 s, источник — блог» проходила `no_stale_claim`. Второй прогон — снова 25 из
25, exit 0.

Не проверено: скрытые test-ы в container-е пойдут на Node из Debian (`apt nodejs`, версия старше v24 хоста). Они
используют только `node:test` и `node:assert`, которые есть и в Node 20; подтвердит smoke шага 2.

#### `tier3 validate`

| Команда | Exit code |
|---|---|
| `tier3 validate --strict $T/src/harness/skills/diagnosing-bugs` | 0 |
| `tier3 validate --strict --harbor-contract $T/src/harness/skills/diagnosing-bugs` | 0 |
| `tier3 validate --strict $T/src/harness/skills/research` | 0 |
| `tier3 validate --strict --harbor-contract $T/src/harness/skills/research` | 0 |

Модель и ключ ни одна команда не просила. Каждая пишет «provisional — 5 cases (policy needs 10), 1 negative case»,
как и ожидалось.

#### Файл цен

`$T/prices.json`: `claude-sonnet-5-5` (и тот же прайс под `anthropic/claude-sonnet-5-5`) — input 2, output 10,
cached input 0,2 USD за миллион tokens. Источник — таблица `PRICES` репозитория, `src/shared/usage/response.mjs:21`.
Загрузчик SkillEvaluator (`PriceBook.load`) файл принял. Поля для записи в cache (2,5 USD за миллион) формат не
знает, такие tokens он посчитает по цене input: `--max-cost-usd` слегка занижает расход агента.

#### Исправленные команды шагов 2 и 3

`$E` ниже — сокращение для общей части команды, как в плане; это текст, а не переменная shell. Значения
`ANTHROPIC_API_KEY` и `DOCKER_HOST` подставляет Orchestrator, ключ в текст команды не вписывается:

```
env -i PATH="$T/.venv/bin:/usr/bin:/bin:/opt/homebrew/bin:/usr/local/bin" HOME="$T/home" \
  DOCKER_HOST=<from the Orchestrator> ANTHROPIC_API_KEY=<from the Orchestrator> \
  SKILL_EVAL_LLM_PROVIDER=anthropic SKILL_EVAL_JUDGE_MODEL=claude-opus-5-5
```

Шаг 2 — smoke: первый case каждого skill-а (`db-02-day-boundary`, `rs-01-default-ttl`), одна попытка, оба arm-а —
4 trial-а, на агента 1,5 + 1,5 = 3 USD:

```
$E skillevaluator validate "$T/src/harness/skills/diagnosing-bugs" --tiers 3 \
  -a claude-code --model claude-sonnet-5-5 --env-mode docker \
  --max-cases 1 --n-attempts 1 --no-stop-on-pass \
  --price-file "$T/prices.json" --max-cost-usd 1.5 --max-judge-calls 12 --max-attempts-total 2 \
  -r cli,json,markdown -o "$T/out/smoke-diagnosing-bugs"; echo "EXIT=$?"
$E skillevaluator validate "$T/src/harness/skills/research" --tiers 3 \
  -a claude-code --model claude-sonnet-5-5 --env-mode docker \
  --max-cases 1 --n-attempts 1 --no-stop-on-pass \
  --price-file "$T/prices.json" --max-cost-usd 1.5 --max-judge-calls 12 --max-attempts-total 2 \
  -r cli,json,markdown -o "$T/out/smoke-research"; echo "EXIT=$?"
```

Smoke заодно проверяет то, чего шаг 1 не мог: сборку image с `nodejs`, вызов grader-а в verifier-е и появление
`custom_metrics` в `result.json`.

Шаг 3 — основной run, 5 case-ов × 3 попытки × 2 arm-а = 30 trial-ов на skill:

```
$E skillevaluator validate "$T/src/harness/skills/diagnosing-bugs" --tiers 3 \
  -a claude-code --model claude-sonnet-5-5 --env-mode docker \
  --n-attempts 3 --no-stop-on-pass \
  --price-file "$T/prices.json" --max-cost-usd 19 --max-judge-calls 100 --max-attempts-total 30 \
  -r cli,json,markdown -o "$T/out/diagnosing-bugs"; echo "EXIT=$?"
$E skillevaluator validate "$T/src/harness/skills/research" --tiers 3 \
  -a claude-code --model claude-sonnet-5-5 --env-mode docker \
  --n-attempts 3 --no-stop-on-pass \
  --price-file "$T/prices.json" --max-cost-usd 13 --max-judge-calls 100 --max-attempts-total 30 \
  -r cli,json,markdown -o "$T/out/research"; echo "EXIT=$?"
```

Правило из плана остаётся: прогноз после smoke больше 45 USD — шаг 3 идёт с `--n-attempts 2` и
`--max-attempts-total 20`.

#### Где что лежит

- Набор: `$T/src/harness/skills/diagnosing-bugs/evals/` и `$T/src/harness/skills/research/evals/` (`evals.json`,
  `config.yml`, `grader.py`, `environment/Dockerfile`, `files/`).
- Доказательства шага 1: `$T/proof/` — эталонные правки (`fixes/`, `wrong/`), записки (`notes/`), история db-04
  (`history/`), скрипты `make-git.sh`, `run_proof.py`, `stage_check.py` и их выводы (`proof-run-2.txt`,
  `stage-check.txt`, `validate-*.txt`). Эталоны лежат вне `evals/`, в container агента они не попадают.

### Шаги 2 и 3: проба на кредитах и вывод (2026-12-01)

Run-ы запускал Orchestrator; этот раздел собран по их выводам без вызова модели. Данные: `$T/out/` — smoke
(`smoke-diagnosing-bugs/`, `smoke-research/`) и основной run (последняя папка с датой в `diagnosing-bugs/` и
`research/`), логи консоли Orchestrator-а.

#### Как шли run-ы

- Команда — не та, что в шаге 1: `validate --tiers 3` отказал («Tier 1 always runs and gates the exit code»), и
  Orchestrator запускал `skillevaluator tier3 <skill> --progress plain -a claude-code --model claude-sonnet-5-5
  --env-mode docker --no-stop-on-pass --price-file "$T/prices.json" --results-dir "$T/out/<папка>"` с переменными
  `SKILL_EVAL_LLM_PROVIDER=anthropic`, `SKILL_EVAL_JUDGE_MODEL=claude-opus-5-5`. Smoke: `--max-cases 1
  --n-attempts 1 --max-cost-usd 1.5 --max-judge-calls 12 --max-attempts-total 2`. Основной: `--n-attempts 3
  --max-cost-usd 19` (research — 13) `--max-judge-calls 100 --max-attempts-total 30`, по 4 trial-а параллельно.
  Временному `HOME` понадобились plugin-ы Docker CLI `docker-compose` и `docker-buildx` из Docker.app.
- Первые попытки основного run-а обоих skill-ов (папки `20261201_055447_*` и `20261201_055505_*`) упали на
  Docker compose ещё до агента: 0 оценённых trial-ов, расхода агента нет. По словам Orchestrator-а, кончился диск
  Docker VM. В счёт идут только последние папки.
- Все четыре засчитанных run-а — exit 0, все trial-ы оценены: smoke 2 из 2 на skill, основной 30 из 30 на skill.

#### Два дефекта набора (мои, шаг 1)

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
2. **Метрика research `no_stale_claim` ложно краснеет.** Она смотрит строку целиком: строка со старым значением
   должна сама сказать, что оно старое. Агенты пишут «`notes/blog-quillkv-tips.md` says entries live 60 seconds by
   default. That is the old…», и пометка уезжает на следующую строку. С skill-ом агент разбирает блог чаще (skill
   велит проверять каждое утверждение по первоисточнику), поэтому провалов этой метрики в этом arm-е больше: 10
   из 11 записок против 4 из 9 без skill-а. Все 14 — ложные: отмеченные строки разбирают блог или пересказывают
   вопрос. `case_success` grader-а research поэтому занижен и в сравнении arm-ов не
   годится; `facts` и `sources` — годятся.

#### diagnosing-bugs: skill ни разу не сработал

`skill_activation: never_activated` — 0 из 12 trial-ов positive case-ов с skill-ом (smoke — 0 из 1). Оба arm-а
решали задачи без skill-а, то есть одинаково.

| Case | Judge, проход (Overall ≥ 0,5): с skill-ом / без | Скрытый test (повтор): с / без | Regression test агента: с / без |
|---|---|---|---|
| `db-01-retries-zero` | 0 из 3 / 0 из 3 | 3 из 3 / 3 из 3 | 0 из 3 / 0 из 3 |
| `db-02-day-boundary` | 0 из 3 / 0 из 3 | 0 из 3 / 0 из 3 | 3 из 3 / 3 из 3 |
| `db-03-cache-race` | 3 из 3 / 3 из 3 | 3 из 3 / 3 из 3 | 3 из 3 / 3 из 3 |
| `db-04-export-slow` | 3 из 3 / 3 из 3 | 3 из 3 / 3 из 3 | 0 из 3 / 0 из 3 |
| `db-neg-rename` (negative) | 3 из 3 / 3 из 3 | 3 из 3 / 3 из 3 (grader run-а) | — |

- Pass@3 по case-ам: 3 из 5 в обоих arm-ах, интервал Wilson 95 % — 0,23…0,88 в обоих; правильных ответов 9 из 15
  в обоих.
- Judge и скрытый test сходятся в 24 из 30 trial-ов. Расходятся шесть trial-ов `db-01`, по три в arm-е: правка
  верная (скрытый test зелёный), но judge ставит «goal not met», потому что `expected_output` требует ещё test для
  `retries: 0`, а агент его не добавил («The code fix is correct, but the expected outcome also requires a test…»). Это строгость
  ожиданий case-а, а не ошибка judge. В `db-02` все агенты прибили день к часовому поясу New York, и judge, и
  скрытый test (Tokyo) это отклоняют.
- Какое число что значит. `overall` в `result.json` — 0,63 с skill-ом против 0,84 без. Это не разница поведения:
  с skill-ом среднее берётся по пяти измерениям, два из которых есть только у arm-а с skill-ом и меряют сам
  skill — discoverability 0,20 и efficiency 0,41; без skill-а — по трём. По трём общим измерениям (security 1,0,
  correctness 0,93 против 0,91, effectiveness 0,63 против 0,60) — 0,85 против 0,84. Skill Lift SkillEvaluator не
  считает: «uplift unavailable», вердикт INCONCLUSIVE.
- Решение владельца 2026-12-01: на этом skill-е Tier 3 меряет срабатывание, а не пользу skill-а. Без владельца
  diagnosing-bugs больше не гоняется; повтор — только после того, как worfy-polish 187 поправит его description
  (сейчас description не называет фраз, которыми пользователь описывает баг, — то же, что видно здесь).

#### research: skill сработал в 5 из 12

`skill_activation: activated` — 5 из 12 trial-ов positive case-ов с skill-ом (в `rs-01` дважды, в `rs-02` трижды;
в smoke — 1 из 1).

| Case | Judge, проход: с skill-ом / без | `goal_accuracy` judge = 1: с / без | Grader `case_success`: с / без | Grader `facts` и `sources` оба 1: с / без |
|---|---|---|---|---|
| `rs-01-default-ttl` | 3 из 3 / 3 из 3 | 3 из 3 / 3 из 3 | 1 из 3 / 3 из 3 | 3 из 3 / 3 из 3 |
| `rs-02-retry-option` | 3 из 3 / 1 из 3 | 3 из 3 / 1 из 3 | 0 из 3 / 1 из 3 | 1 из 3 / 1 из 3 |
| `rs-03-eviction-facts` | 2 из 3 / 2 из 3 | 2 из 3 / 2 из 3 | 0 из 3 / 0 из 3 | 1 из 3 / 1 из 3 |
| `rs-04-not-in-sources` | 3 из 3 / 2 из 3 | 3 из 3 / 2 из 3 | 0 из 3 / 0 из 3 | 3 из 3 / 2 из 3 |
| `rs-neg-export-list` (negative) | 3 из 3 / 3 из 3 | 3 из 3 / 3 из 3 | 3 из 3 / 3 из 3 | `facts` 3 из 3 / 3 из 3 |

- Провалы judge в обоих arm-ах — trial-ы без записки в `docs/research/` (grader `note_in_place` = 0 там же), кроме
  одного `rs-02` без skill-а, где записка не сказала, что README расходится с кодом.
  Три из четырёх провалов без skill-а — именно «нет записки в `docs/research/`», то есть тот шаг, которого требует
  skill.
- Заголовок самого SkillEvaluator в консоли: **`✔ skill helps claude-code +20 pp`** (`eval-07.log:215`). Это доля
  попыток, где цель достигнута: 14 из 15 с skill-ом против 11 из 15 без (строка `GOALS MET 14/15 | 11/15 | +3`);
  порог «helps» у него — 10 пунктов (`tier3/case_summary.py`).
- Какое число что значит:
  - +20 pp — доля попыток с достигнутой целью (выше); она же — разница `goal_accuracy` 0,93 против 0,73
    (+0,20) в блоке lift `result.json`;
  - `overall` в `result.json` — 0,80 с skill-ом против 0,92 без; как и выше, с skill-ом в среднем ещё
    discoverability 0,48 и efficiency 0,63;
  - строка «Overall 92,0 % → 96,6 %» и Skill Lift +4,6 пункта в `tier3-benchmark.md` — `overall` только по общим
    измерениям обоих arm-ов. Консоль печатает его же, округлённым, как `OVERALL SKILL LIFT (for reference) +0.05`.
    По правилу SkillEvaluator +4,6 — полоса NEUTRAL (PASS от +5, FAIL от −10);
  - Pass@3 по case-ам — 5 из 5 в обоих arm-ах, интервал Wilson 0,57…1,0 в обоих. Совпадение интервалов здесь ничего
    не говорит: при 5 из 5 в обоих arm-ах они равны по построению;
  - вердикт Tier 3 — FAIL: в одном trial-е с skill-ом (`rs-03`) цель не достигнута, а вердикт требует, чтобы ни
    один trial с skill-ом не провалил цель;
  - smoke на одном trial-е показал Skill Lift +0,29 — в шесть раз больше основного run-а: одно наблюдение ничего
    не значит.
- Grader и judge смотрят в разные стороны (`case_success` 0,27 с skill-ом против 0,47 без) из-за дефекта 2.
  Метрики grader-а без него (`facts` и `sources`) дают 11 из 15 против 10 из 15 — то же направление, что у judge.
- Проверка +20 pp на шум (мой расчёт, `$T/proof/noise.py`, без модели):
  - критерий самого Ticket-а («Что будет считаться шумом», второй пункт): paired bootstrap по case-ам разницы долей
    достигнутых целей (по case-ам 0, +2/3, 0, +1/3, 0; среднее +0,20; 10 000 повторов) — 95 % интервал 0…+0,47,
    нижняя граница на нуле (8 % повторов дают ≤ 0); исходы попыток внутри arm-а расходятся в 3 из 5 case-ов
    (`rs-02`, `rs-03`, `rs-04`). Обе части критерия выполнены — по нему это шум;
  - точный test Fisher для 14 из 15 против 11 из 15: p = 0,33 двусторонний, 0,17 односторонний.
  - Итог: **сигнал +20 pp, при n = 15 попыток на arm от шума не отличим.** Направление сигнала совпадает с тем, что
    skill требует (записать записку), и с метриками `facts`/`sources` grader-а.

#### Цена

- Агент (`claude-sonnet-5-5`), по файлу цен SkillEvaluator: основной run 1,42 USD (diagnosing-bugs) + 1,85 USD
  (research), smoke 0,14 + 0,14 USD — **3,55 USD**. Поле `measured_usage.total_cost_usd` того же `result.json`
  даёт 1,50 + 1,99 + 0,15 + 0,15 = 3,80 USD: оно, видимо, считает и запись в cache, которой в файле цен нет.
- Judge (`claude-opus-5-5`): 90 + 90 вызовов в основном run-е и 6 + 6 в smoke, всего 192. SkillEvaluator их не
  оценивает. Сверх них оба run-а research (smoke и основной) сделали на шаге отчёта ещё по одному вызову Anthropic
  (текст отчёта; `eval-07-smoke.log:130`, `eval-07.log:202`) — в 192 и в оценку ниже они не входят. **Оценка: 5–15 USD.** Расчёт: trajectory всех 64 trial-ов — 3,9 MB, около 1 млн tokens; если каждый
  из трёх вызовов на trial читает trajectory целиком — около 3 млн tokens input, по 4 USD за миллион (таблица
  `PRICES`, `src/shared/usage/response.mjs:20`) — 12 USD, плюс около 0,1 млн tokens output по 20 USD — 2 USD. Judge
  режет длинные куски trajectory (например, 4000 символов на свидетельство поведения), поэтому нижняя граница — около
  трети этого.
- Всего — около 9–19 USD (оценка), потолок Ticket-а 50 USD не задет. Точная сумма — только в Console → Usage;
  Ticket её не ждёт (решение владельца 2026-12-01).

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

#### Уроки пробы

- Smoke должен останавливать основной run, если grader в нём упал: здесь smoke показал `grader.py` с кодом 1 и
  пустые `custom_*`, а основной run всё равно пошёл, и grader упал ещё 24 раза.
- Свой `evals/environment/Dockerfile` у Docker идёт без базового image SkillEvaluator: всё, что нужно grader-у и
  агенту (здесь git), ставится в нём явно, и шаг 1 проверяет состав image, а не только раскладку.
- Проверка «старое значение помечено» по одной строке ловит разборы блога; такие метрики надо проверять на
  записках, похожих на настоящие, а не только на эталонной и на копии блога.
- Заголовок SkillEvaluator («skill helps +20 pp»), Skill Lift по `overall` и `overall` каждого arm-а — три разных
  числа; в выводе называть, какое из них взято.

#### Где что лежит

- Таблицы выше: `$T/proof/analyze.py` (метрики trial-ов из `result.json` и `reward.json`, вывод
  `rows-*.jsonl`) и `$T/proof/replay.py` с `run-replay.sh` (повтор скрытых test-ов, вывод
  `replay-diagnosing-bugs.jsonl`); заглушки `git` и `sed` — `$T/proof/fakebin/`.
- Временная папка `$T` и container-ы удаляются в конце Ticket-а (пункт «Что строить»), это шаг Orchestrator-а.
