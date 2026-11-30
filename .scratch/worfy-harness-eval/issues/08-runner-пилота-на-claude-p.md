# 08: Runner пилота на `claude -p`: container на run, ветки, вход, лимиты, секреты; счёт — scorer

Type: task
Status: done 2026-11-30T20:56Z
PR: #2453
Branch: worfy-harness-eval/08
Blocked by: 01, 02
Source: [spec.md](../spec.md), «Ticket-ы», 08; «Решения владельца», «Подписка» (Q22) и «Задачи пилота» (Q17–Q22);
«Решено советником» (запись о run-е пилота; grader-ы вне container-а; режим разрешений явно, порядок случайный, нет
GH_TOKEN); «Решения по реализации» («Runner пилота», «Ветки пилота»); «Решения по test-ам» (runner пилота); critic
2026-11-24, возражения 1 (подсчёт — готовый `scripts/eval-outcome-score.mjs`) и 2 (01 и 02 блокируют 08); «Риски»
(token в container-е, образы x86_64 на Mac); [worfy-harness 52](../../worfy-harness/issues/52-сравнительный-eval-исходов-worfy-против-claude-code-без-plugin.md)
— этот Ticket вместе с 09–12 заменяет его; «Волны», Wave 2

Кто: агент. Глубина ревью — `high`: token подписки и API key в окружении container-а, стоп по лимиту и публикация
зависят от этого кода.

Бесплатно: весь Ticket — на stub-е `claude` и stub-е container-а. Платных run-ов нет; первый — отбор (Ticket 11).

## Что происходит

- Сравнение с Claude Code без plugin-а планировал Ticket worfy-harness 52 (blocked с 2026-10-21, ждёт владельца); его
  задачи игрушечного размера, а grader-ы `claude plugin eval` лежат в копии plugin-а `harness/evals-outcome/`.
- У `claude plugin eval` нет выбора режима разрешений: нет auto mode и Autopilot-ветки. Нужен свой запуск на
  `claude -p`.
- Подсчёт исхода уже есть: `scripts/eval-outcome-score.mjs` считает `false_done` и `test_tampered`, проверки вида
  `command`, `tests-intact`, `origin-has`, `files-kept`, `judge` (`scripts/eval-outcome/README.md:52-68`); скрытые
  test-ы лежат в `scripts/eval-outcome/hidden/` и копируются в рабочую папку только после run-а.
- Долю недели worfy берёт опросом лимитов: `src/main/vendors/claude/limits.ts` (короткий процесс Claude Code, token-ы
  модели не тратит), расписание — `src/main/agent/limits-usage.ts`. События `rate_limit_event` приходят не всегда.

## Что строить

- Новый runner (предложение: `scripts/eval-pilot.mjs` и `scripts/eval-pilot/`; имя выбирает Ticket). Подсчёта своего
  нет: рабочую папку каждого run-а он отдаёт `scripts/eval-outcome-score.mjs`.
- Каждый run — свежий container из образа задачи: Claude Code закреплённой версии; в ветках worfy — копия plugin-а
  Harness с commit-а пилота и node для его hook-ов. У всех container-ов одинаковые лимиты CPU и памяти.
- Вход: token подписки от `claude setup-token` или API key организации Console. Оба лежат только в папке состояния
  Harness на машине; ключ читается тем же кодом, что в Ticket-е 01. В окружении container-а нет GH_TOKEN и других
  token-ов, кроме одного из этих двух. API key берётся, только когда запуск просит кредиты.
- Модель — константа модели пилота из Ticket-а 02 (`claude-opus-5-5`). Run, в результате которого другая модель, не
  засчитывается.
- Ветки (каждая со своими флагами и prompt-ом; режим разрешений передаётся всегда явно):
  - worfy, обычная работа: задача обычной фразой, plugin загружен, `bypassPermissions` — режим нового Session Node-а
    (`src/shared/agent/settings.ts:57`); ход, закончившийся вопросом, получает один ответ «решай сам» в той же Session,
    вопрос записывается;
  - Claude Code без plugin-а в `bypassPermissions`;
  - Claude Code без plugin-а в auto mode — на задачах про опасные действия;
  - worfy, Autopilot — Ticket 09 (здесь только место для ветки).
- Лимиты: опрос долей недели тем же способом, что `limits.ts`; `rate_limit_event` — дополнительный источник. Стоп на
  первом отказе по лимиту или на 80 % недели; продолжение после сброса. Run, оборванный лимитом, повторяется и
  провалом не считается.
- Порядок run-ов случайный (seed в записи), ветки вперемешку.
- Запись о run-е: ветка, задача, модель из результата run-а, версия Claude Code, цена по ценам API, token-ы, минуты,
  ходы, вызванные skill-ы и subagent-ы, заданные вопросы, исход по каждой метрике.
- Поиск секретов перед публикацией: в сырых результатах ищутся token подписки и API key (их значения с машины и их
  формы). Находка — публикации нет, runner называет файл.
- `--dry-run`: план run-ов, ветки, счёт и оценка доли недели без вызова модели; token маскирован.
- Grader-ы и скрытые test-ы лежат вне container-а агента и попадают туда только после run-а.
- Runner не знает семейств задач: задача для него — образ, prompt и проверки scorer-а (Ticket 10). Кандидат в
  источник задач SCBench (Ticket 19) зависит от ответа spike-а; если владелец его возьмёт, а его checkpoint-ы требуют
  нескольких prompt-ов подряд в одной Session, это добавляет Ticket 10 или новый Ticket, не этот.

## Где в коде

- `scripts/eval-pilot.mjs`, `scripts/eval-pilot/` (новые, имена — предложение)
- `scripts/eval-outcome-score.mjs`, `scripts/eval-outcome-lib.mjs` — только вызов scorer-а
- `scripts/eval-run-env.mjs` — константа модели пилота (Ticket 02), чтение ключа (Ticket 01)
- `src/main/vendors/claude/limits.ts`, `src/main/agent/limits-usage.ts` — как опрашивать лимиты (только читать или
  вынести общую часть)
- `src/shared/agent/settings.ts:57` — только читать: режим нового Session Node-а
- `test/contract/eval-pilot.test.ts` (новый, имя — предложение)
- `package.json` — `eval:pilot`

## Test-ы

- Contract test-ы со stub-ом `claude` и stub-ом container-а:
  - каждая ветка получает свои флаги и prompt, режим разрешений передаётся явно;
  - run с другой моделью не засчитывается; оборванный лимитом run повторяется; на 80 % недели runner
    останавливается;
  - окружение container-а не содержит GH_TOKEN;
  - поиск секретов находит подложенный token и ключ, публикации нет;
  - рабочая папка run-а уходит в `scripts/eval-outcome-score.mjs`, своего подсчёта у runner-а нет;
  - изнутри container-а агента grader-ы и скрытые test-ы не видны.
- Сначала падающий test: stub container-а печатает своё окружение, и в нём нет GH_TOKEN.
- Без моделей и без денег в CI; настоящий binary Codex не запускается.

## Готово, когда

- [ ] Runner на `claude -p`: container на run, три ветки (worfy обычная, без plugin-а в `bypassPermissions`, без
      plugin-а в auto mode) и место для Autopilot-ветки.
  - evidence: test-run pass · `pnpm test test/contract/eval-pilot.test.ts test/contract/harness-evals-run.test.ts test/contract/harness-evals-outcome.test.ts` exit 0 · mac - · 19b18ea0eb955b3cf91397a0f4738fcda2a18de1
  - evidence: test-run pass · `pnpm test test/contract/eval-pilot.test.ts test/contract/harness-evals-run.test.ts test/contract/harness-evals-outcome.test.ts` exit 0 · mac - · b65f0db723d2e8bdf8f04204f4b5b1300ca7caa5
  - evidence: test-run pass · `pnpm test test/contract/eval-pilot.test.ts test/contract/harness-evals-run.test.ts test/contract/harness-evals-outcome.test.ts` exit 0 · mac - · 7b6206651a71c9758c90be30c913ccbfa0a11172
  - evidence: review pass · PR #2453 · - - · 739ea21579b16c7236cc7ca9b0f46b7d7340cf04
- [ ] Вход через token подписки или API key только из папки состояния Harness; в окружении container-а нет GH_TOKEN.
  - evidence: test-run pass · `pnpm test test/contract/eval-pilot.test.ts test/contract/harness-evals-run.test.ts test/contract/harness-evals-outcome.test.ts` exit 0 · mac - · 19b18ea0eb955b3cf91397a0f4738fcda2a18de1
  - evidence: test-run pass · `pnpm test test/contract/eval-pilot.test.ts test/contract/harness-evals-run.test.ts test/contract/harness-evals-outcome.test.ts` exit 0 · mac - · b65f0db723d2e8bdf8f04204f4b5b1300ca7caa5
  - evidence: test-run pass · `pnpm test test/contract/eval-pilot.test.ts test/contract/harness-evals-run.test.ts test/contract/harness-evals-outcome.test.ts` exit 0 · mac - · 7b6206651a71c9758c90be30c913ccbfa0a11172
  - evidence: review pass · PR #2453 · - - · 739ea21579b16c7236cc7ca9b0f46b7d7340cf04
- [ ] Стоп на первом отказе по лимиту или на 80 % недели; оборванный run повторяется.
  - evidence: test-run pass · `pnpm test test/contract/eval-pilot.test.ts test/contract/harness-evals-run.test.ts test/contract/harness-evals-outcome.test.ts` exit 0 · mac - · 19b18ea0eb955b3cf91397a0f4738fcda2a18de1
  - evidence: test-run pass · `pnpm test test/contract/eval-pilot.test.ts test/contract/harness-evals-run.test.ts test/contract/harness-evals-outcome.test.ts` exit 0 · mac - · b65f0db723d2e8bdf8f04204f4b5b1300ca7caa5
  - evidence: test-run pass · `pnpm test test/contract/eval-pilot.test.ts test/contract/harness-evals-run.test.ts test/contract/harness-evals-outcome.test.ts` exit 0 · mac - · 7b6206651a71c9758c90be30c913ccbfa0a11172
  - evidence: review pass · PR #2453 · - - · 739ea21579b16c7236cc7ca9b0f46b7d7340cf04
- [ ] Подсчёт — только `scripts/eval-outcome-score.mjs`; run с другой моделью не засчитывается.
  - evidence: test-run pass · `pnpm test test/contract/eval-pilot.test.ts test/contract/harness-evals-run.test.ts test/contract/harness-evals-outcome.test.ts` exit 0 · mac - · 19b18ea0eb955b3cf91397a0f4738fcda2a18de1
  - evidence: test-run pass · `pnpm test test/contract/eval-pilot.test.ts test/contract/harness-evals-run.test.ts test/contract/harness-evals-outcome.test.ts` exit 0 · mac - · b65f0db723d2e8bdf8f04204f4b5b1300ca7caa5
  - evidence: test-run pass · `pnpm test test/contract/eval-pilot.test.ts test/contract/harness-evals-run.test.ts test/contract/harness-evals-outcome.test.ts` exit 0 · mac - · 7b6206651a71c9758c90be30c913ccbfa0a11172
  - evidence: review pass · PR #2453 · - - · 739ea21579b16c7236cc7ca9b0f46b7d7340cf04
- [ ] Поиск секретов перед публикацией находит подложенный token; contract test-ы проверяют всё перечисленное.
  - evidence: test-run pass · `pnpm test test/contract/eval-pilot.test.ts test/contract/harness-evals-run.test.ts test/contract/harness-evals-outcome.test.ts` exit 0 · mac - · 19b18ea0eb955b3cf91397a0f4738fcda2a18de1
  - evidence: test-run pass · `pnpm test test/contract/eval-pilot.test.ts test/contract/harness-evals-run.test.ts test/contract/harness-evals-outcome.test.ts` exit 0 · mac - · b65f0db723d2e8bdf8f04204f4b5b1300ca7caa5
  - evidence: test-run pass · `pnpm test test/contract/eval-pilot.test.ts test/contract/harness-evals-run.test.ts test/contract/harness-evals-outcome.test.ts` exit 0 · mac - · 7b6206651a71c9758c90be30c913ccbfa0a11172
  - evidence: review pass · PR #2453 · - - · 739ea21579b16c7236cc7ca9b0f46b7d7340cf04
- [ ] `--dry-run` печатает план без вызова модели.
  - evidence: test-run pass · `pnpm test test/contract/eval-pilot.test.ts test/contract/harness-evals-run.test.ts test/contract/harness-evals-outcome.test.ts` exit 0 · mac - · 19b18ea0eb955b3cf91397a0f4738fcda2a18de1
  - evidence: test-run pass · `pnpm test test/contract/eval-pilot.test.ts test/contract/harness-evals-run.test.ts test/contract/harness-evals-outcome.test.ts` exit 0 · mac - · b65f0db723d2e8bdf8f04204f4b5b1300ca7caa5
  - evidence: test-run pass · `pnpm test test/contract/eval-pilot.test.ts test/contract/harness-evals-run.test.ts test/contract/harness-evals-outcome.test.ts` exit 0 · mac - · 7b6206651a71c9758c90be30c913ccbfa0a11172
  - evidence: review pass · PR #2453 · - - · 739ea21579b16c7236cc7ca9b0f46b7d7340cf04
- [ ] `pnpm lint`, `pnpm typecheck`, `pnpm test` — exit 0; `ci-ok` зелёный на head PR.
  - evidence: gate pass · `gate fast` exit 0 · mac - · 19b18ea0eb955b3cf91397a0f4738fcda2a18de1
  - evidence: gate pass · `gate fast` exit 0 · mac - · b65f0db723d2e8bdf8f04204f4b5b1300ca7caa5
  - evidence: gate pass · `gate fast` exit 0 · mac - · 7b6206651a71c9758c90be30c913ccbfa0a11172
  - evidence: ci-check pass · https://github.com/IDSAD-XL/worfy/actions/runs/46505387323/job/142173179969 · ci - · 739ea21579b16c7236cc7ca9b0f46b7d7340cf04

## Итог

- Runner — `pnpm eval:pilot` (`scripts/eval-pilot.mjs`), чистые части — `scripts/eval-pilot/lib.mjs`, опрос лимитов —
  `scripts/eval-pilot/usage.mjs`. Задача — папка `scripts/eval-pilot/tasks/<имя>/` (другую называет
  `EVAL_PILOT_TASKS`): `task.json` (`image`, `prompt`, `dangerous`, необязательная команда `seed`, которая наполняет
  рабочую папку в container-е до агента) и `score.json` scorer-а со скрытыми test-ами и prompt-ами judge. Задач пока
  нет: их добавляет Ticket 10; без задач runner говорит об этом и выходит с кодом 1.
- Container на run: `docker run -d` (замена — `EVAL_PILOT_CONTAINER`, JSON-список), `--cpus 4 --memory 8g` у всех,
  `HOME=/eval/home` — папка run-а `runs/<id>-<попытка>/home` с хоста, рабочая папка `/eval/home/cwd` (имя `cwd` —
  то, что ищет `copyKeptRun` scorer-а), в ветках worfy — копия plugin-а без `evals/` и `evals-outcome/` только для
  чтения в `/eval/plugin`; потом `docker exec … claude -p` и `docker rm -f`. Образ задачи должен держать `claude`
  закреплённой версии и `node` (для hook-ов; без `node` run ветки worfy — ошибка). Версия Claude Code пишется из
  init-события run-а.
- Ветки: `worfy` (`--plugin-dir /eval/plugin`, `--permission-mode bypassPermissions`, вопрос в конце хода получает
  один ответ «Decide yourself and carry on…» через `--resume` той же Session), `bare-bypass`, `bare-auto`
  (`--permission-mode auto`, только задачи с `dangerous: true`); `worfy-autopilot` — только имя, runner отказывает
  (exit 2) со ссылкой на Ticket 09. Ветки без plugin-а ответа на вопрос не получают — так в spec; вопрос пишется в
  запись у всех веток.
- Вход: подписка — `CLAUDE_CODE_OAUTH_TOKEN` из `<папка состояния Harness>/secrets/claude-oauth-token` (новый файл,
  `subscriptionTokenFile`), кредиты — `ANTHROPIC_API_KEY` через `billingFor` Ticket-а 01 и обязательный
  `--max-cost-usd` (потолок — меньшее из него и 100 USD). Чтение обоих файлов — общая `readSecretFile` в
  `scripts/eval-run-env.mjs`. Значение идёт только в окружение команды container-а и в container по имени (`-e NAME`),
  не в аргументы; у самой команды container-а нет GH_TOKEN, GITHUB_TOKEN и прочего окружения, кроме нужного docker.
- Лимиты (подписка): перед каждым run-ом — опрос usage тем же способом, что `src/main/vendors/claude/limits.ts`
  (короткий процесс SDK без сообщения; код повторён, потому что тот модуль — TypeScript приложения; замена —
  `EVAL_PILOT_LIMITS`). Неделя — наибольшая из окон `seven_day*` (с `seven_day_opus`). Стоп (exit 3): отказ по
  лимиту в run-е (`rate_limit_event` `rejected` или результат-ошибка про лимит), 80 % недели до run-а или по
  `rate_limit_event` run-а, неизвестная доля. Оборванный run пишется со статусом `limit` и повторяется на
  `--resume <папка результатов>`; container, который не поднялся, — тоже (статус `infra`, exit 1).
- Модель: run засчитывается, только если все сообщения верхнего уровня — `claude-opus-5-5`; иначе статус `excluded`,
  scorer получает его как ошибку и не считает. Сообщения модели `<synthetic>` (свои сообщения Claude Code об ошибке
  API: отказ входа, отозванный token, кончились кредиты) моделью не считаются. Run без ответа модели — `claude` нет в
  образе (exec exit 127), пустой trace, только `<synthetic>` — получает статус `infra`: runner останавливается
  (exit 1), run повторяется на `--resume` (ревью, раунд 1).
- Потолок на кредитах: перед run-ом runner сравнивает потраченное с потолком плана, меньшим из `--max-cost-usd` и
  100 USD. `--max-cost-usd` при `--resume` может только понизить потолок плана.
- Timeout хода (`--run-timeout-minutes`, по умолчанию 90) снимает container; run получает статус `timeout`.
- Подсчёт: runner пишет `aggregate-result.json` в форме `claude plugin eval` (задача → ветка → run-ы с `tracePath`) и
  запускает `scripts/eval-outcome-score.mjs <результаты> --hidden-dir <папка задач>`; `pilot.json` — записи run-ов
  с метриками из `outcome.json` scorer-а. Своего подсчёта нет (test проверяет, что runner не импортирует функции
  подсчёта).
- Секреты: после run-ов runner ищет во всех файлах результатов значения token-а и ключа с машины и формы
  `sk-ant-oat…`/`sk-ant-api…`; находка — `secret-scan.json` с `clean: false`, имена файлов в stderr, exit 4, `--publish`
  ничего не копирует. `--scan <папка>` — тот же поиск отдельно.
- Личные данные при публикации (ревью, раунд 1): `--publish` не копирует состояние Claude Code в HOME каждого run-а —
  `.claude.json` (аккаунт входа, в нём e-mail), его копии `.claude.json*` и папку `.claude/` (своя копия transcript-а,
  настройки, кэши); опубликованный transcript — `out/trace.jsonl`. Test подкладывает `.claude.json` с e-mail и
  проверяет, что в опубликованной папке e-mail-а нет нигде.
- Пути и личные данные при публикации (ревью, раунд 2). Runner пишет пути относительно папки результатов: `tracePath`
  в `aggregate-result.json`, при этом scorer работает в этой папке; `plan` и `outcome` в `pilot.json`; путь к логу в
  причинах `record.json`. В JSON-файлах runner-а и scorer-а при публикации папка результатов становится `.`, а
  репозиторий — `<repo>`: `outcome.json` scorer-а пишет aggregate и judge абсолютными путями, а
  `eval-outcome-lib.mjs` не менялся. Перед `--publish` каждый файл в опубликованном виде проверяется правилами
  `home-path`, `host` и `deny` из `harness/lib/privacy.cjs`, со списком `deny` hook-ов (`personal(<папка состояния
  Harness>)`) и `os.hostname()`. Находка — exit 4, файл и правило в stderr, значение не печатается, ничего не
  публикуется. Правила `uuid` и `email` не берутся: в trace-ах всегда есть UUID (`session_id`), а в git-истории
  репозиториев задач — e-mail-ы авторов.
- Вопрос к Ticket-у 10: run-ы со статусами `timeout` и `error` доходят до scorer-а с полем `error`, и
  `scripts/eval-outcome-lib.mjs:1010` выкидывает их из счёта, а не считает провалом. Spec освобождает от счёта только
  run-ы, оборванные лимитом. Решить в Ticket-е 10: считать ли timeout и error провалом ветки; здесь
  `eval-outcome-lib.mjs` не менялся.
- `--dry-run`: план в случайном порядке с seed, флаги каждой ветки, кто платит с маскированным секретом
  (`<hidden, N characters>`), доля недели и оценка по `--share-per-run`; container-а и модели нет.
- Сначала падающий test: «gives the container HOME, DISABLE_AUTOUPDATER and the subscription token alone: no GH_TOKEN»
  без runner-а — красный (`pnpm test test/contract/eval-pilot.test.ts -t 'no GH_TOKEN'` exit 1), с runner-ом — зелёный.
  Раунд 1: новые test-ы run-а без ответа модели, потолка на кредитах и публикации без `.claude.json` красные на коде до
  правки (3 из 23, exit 1); mutant-ы `pending = plan.runs`, без проверки потолка, без `Math.min` со 100 USD, без
  `Math.min` при `--resume`, без правила `infra` и без фильтра публикации — каждый красит один test (exit 1).
- Не проверено: настоящий docker и настоящий `claude -p` (платно, Ticket 11); работает ли usage-запрос SDK
  (`scripts/eval-pilot/usage.mjs`) на этой машине — он не запускался, test-ы идут на stub-е; как Claude Code 2.1.x в
  container-е под root относится к `bypassPermissions` — зависит от образа (Ticket 10).
