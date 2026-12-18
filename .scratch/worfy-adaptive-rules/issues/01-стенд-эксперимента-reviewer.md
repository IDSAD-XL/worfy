# 01: Стенд эксперимента Reviewer — снимки 40 PR, известные ошибки, токены и цена

Type: research+task
Status: done 2026-12-18T04:20Z
PR: #3144
Branch: worfy-adaptive-rules/01
Blocked by: —
Source: [spec.md](../spec.md), «Ticket-ы», 1; «Решения владельца», 3; «Решено при нарезке» (контроль, правило
совпадения, разметка вне репозитория)

Кто: агент. Глубина review — `high` (скрипт тратит деньги подписки; предел бюджета — единственная защита).

## Что происходит

Номера строк — по main `7d0ffa795`.

- Готовая разметка есть: 40 PR, которые Reviewer отклонил, и 118 замечаний `high` и `med` к ним. Для каждого
  замечания известно, настоящее ли оно и ошибка ли это продукта. Полная разметка и SHA проверенных снимков лежат вне
  репозитория у Orchestrator-а.
- Похожие платные стенды уже есть: `scripts/eval-pilot.mjs` (запуски `claude -p`, порядок со seed, подписка или
  кредиты, `--max-cost-usd`, `--dry-run`, проверка лимитов плана через `scripts/eval-pilot/usage.mjs`) и
  `scripts/eval-outcome.mjs` (обязательный `--max-cost-usd`, потолок `COST_CEILING_USD`, `:275-298`). Аргументы
  `claude -p` пилот собирает в `claudeArgs` (`scripts/eval-pilot/lib.mjs:573-588`).
- Стенда, который гоняет одного Reviewer по историческому снимку PR и сравнивает его находки с разметкой, нет.

## Выборка

40 PR, по 10 из каждой четверти диапазона #1739–#3133:
1746, 1754, 1781, 1839, 1880, 1889, 1910, 1938, 1940, 1999, 2247, 2352, 2364, 2386, 2403, 2407, 2410, 2413, 2418, 2428,
2440, 2473, 2491, 2602, 2608, 2610, 2626, 2637, 2653, 2759, 2802, 2815, 2817, 2828, 2841, 2880, 2958, 3101, 3104, 3116.

Известные ошибки продукта, которые в репозитории называет `sample.json` (по одной самой серьёзной на PR, путь — как
на снимке PR):

| PR | `path:line` |
|---|---|
| 1746 | `harness/bin/ticket:691` |
| 1754 | `harness/hooks/guard.mjs:615` |
| 1781 | `src/shared/workflow/verdict.mjs:22` |
| 1839 | `FirstRun.tsx:99` (только имя файла) |
| 1880 | `src/shared/transcript/parse.ts:281` |
| 1910 | `src/main/workflow/reader.ts:31`, `src/main/stories/code.ts:43` |
| 1940 | `src/main/ipc/stories.ts:441` |
| 2247 | `assistant-session.ts` (строки нет: совпадение по файлу) |
| 2352 | `scripts/eval-history.mjs:77` |
| 2364 | `scripts/eval-run-env.mjs:137` |
| 2386 | `harness/hooks/guard.mjs:1119` |
| 2407 | `harness/skills/ship-ticket/step-2-worktree.md:3` |
| 2413 | `harness/skills/epic-wave/SKILL.md:627` |
| 2418 | `harness/bin/land:640` |
| 2428 | `src/main/vendors/codex/items.ts:252` |
| 2440 | `src/renderer/work-track/LimitsPanel.tsx:24` |
| 2491 | `test/contract/perf/budget.ts:156` |
| 2602 | `scripts/eval-pilot/lib.mjs:688`, `scripts/eval-pilot.mjs:672` |
| 2610 | `test/e2e/code-story.spec.ts:307` |
| 2626 | `src/shared/flight-recorder/ticket-path.ts:329` |
| 2637 | `src/renderer/pipeline/useTicketReturns.ts:76`, `epics.ts:815` |
| 2653 | `harness/skills/to-spec/SKILL.md:21` |
| 2759 | `src/renderer/results/Library.tsx:180` |
| 2815 | `src/main/projects/accounts.ts:78` |
| 2841 | `src/renderer/session/store.ts:629` |
| 3101 | `Flow.tsx:46` (диаграмма Guide «the window and your data») |

У остальных 14 PR известных ошибок продукта нет, только test-ы и документы: 1889, 1938, 1999, 2403, 2410, 2473, 2608,
2802, 2817, 2828, 2880, 2958, 3104, 3116. На них считаются только новые находки.

## Что делаем

1. **`scripts/eval-review.mjs`** — `pnpm eval:review -- --variant <name>=<git ref>[:<depth>] … [--pr <N>…]
   [--labels <file>] [--brief <file>] [--snapshot head|base] --max-cost-usd <usd> [--dry-run] [--out <dir>]`.
   - Вариант — копия `harness/` из `<git ref>` (`git archive`) в папку прогона и необязательная глубина брифа
     (`low` / `medium` / `high`; по умолчанию `medium`). Плагин копии идёт в `claude -p --plugin-dir`.
   - Снимок PR — `git worktree add --detach` на SHA проверенной головы из `--labels` (поле `head`), в папке прогона.
     Без SHA PR пропускается с причиной, не падает. Зависимости снимка — `pnpm install --frozen-lockfile
     --prefer-offline` один раз на снимок; сбой установки помечает его запуски `env-failed`, и они не идут в счёт.
   - Один запуск — один `claude -p --output-format json` в worktree снимка: бриф запускает одного `worfy:reviewer`
     с линзой «корректность» и глубиной варианта, diff `<base>..<head>`. Точную форму вызова выбирает Ticket; её
     печатает `--dry-run`.
   - Порядок запусков — перемешан со seed, варианты вперемешку, как в пилоте.
   - **`--brief <file>`** заменяет бриф Reviewer-а текстом файла; в нём подставляются `<pr>`, `<base>`, `<head>`,
     `<worktree>`. **`--snapshot head|base`** (по умолчанию `head`) выбирает SHA снимка: проверенную голову PR или его
     базу (поле `base` разметки). Так Ticket 19 гоняет через стенд свой бриф на базе PR и на его голове, с тем же
     пределом бюджета, `--dry-run` и счётом токенов и цены. Разбор находок для чужого брифа не нужен: `results.json`
     несёт ответ, токены, цену и exit code.
2. **Бюджет.** `--max-cost-usd` обязателен для запуска, потолок 300 (опечатка в нулях не доходит до вызова). Перед
   каждым запуском скрипт сравнивает потраченное плюс самый дорогой запуск до сих пор с пределом. Не помещается —
   останавливается до запуска и пишет, сколько осталось. Если установленный `claude` знает флаг предела одного вызова
   (`claude --help`), скрипт передаёт его тоже.
3. **Только подписка, только Orchestrator.** Дочерний процесс получает окружение без `ANTHROPIC_API_KEY` и
   `ANTHROPIC_AUTH_TOKEN`. Перед каждым запуском — лимиты плана через `scripts/eval-pilot/usage.mjs`, как в пилоте.
   В CI (`CI` в окружении) скрипт отказывает с кодом 2. Платный прогон делает Ticket 18, не этот.
4. **`--dry-run`** печатает каждую точную команду `claude -p` (аргументы и папку), число запусков, предел бюджета
   и потолок. Не создаёт worktree, не зовёт `claude`, не ходит в сеть, выходит 0.
5. **Счёт (`scripts/eval-review/lib.mjs`).**
   - Разбор ответа Reviewer: строки `path:line: [high|med|low] …` (формат `harness/agents/reviewer.md:198-210`).
   - Известная ошибка найдена, если находка `high` или `med` называет тот же файл (совпадение хвоста пути) и строку не
     дальше 15 строк. Нет строки в разметке — достаточно файла.
   - Новые находки — все остальные `high` и `med`: список для ручной разметки в Ticket-е 18.
   - Токены (`usage`), цена (`total_cost_usd`, «по тарифам API»), время — из JSON ответа.
   - `results.json` в `--out`: по PR и варианту — найдено, пропущено, новые, токены, цена, время, код выхода. Итог по
     варианту: доля найденных известных ошибок от найденных контролем. Условие остановки из spec-а: вариант потерял
     больше одной из каждых десяти — строка `stop: <variant>`.
6. **`scripts/eval-review/sample.json`** — 40 номеров и таблица выше. Формат `--labels` тот же, плюс `head`, `base` и
   полный список находок; поля `--labels` перекрывают `sample.json`.
7. **`package.json`** — скрипт `eval:review`.

Границы: Ticket не запускает ни одного платного вызова. Test-ы и проверка Ticket-а — только `--dry-run` и поддельный
`claude`.

## Готово, когда

- [ ] Contract test: `--dry-run` с двумя вариантами и тремя PR печатает 6 команд `claude -p`, число запусков, предел и
      потолок; поддельный `claude` не вызван, worktree не создан, exit 0.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/contract/eval-review.test.ts` exit 0 · mac - · 5575e60db6652d05df069af498bc9b03e3a9cc8d
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/contract/eval-review.test.ts` exit 0 · mac - · 33f340841bf589d205037b8f1c8faad3149a9420
- [ ] Contract test: запуск без `--max-cost-usd`, с `0`, с `301`, дважды — exit 2, поддельный `claude` не вызван.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/contract/eval-review.test.ts` exit 0 · mac - · 5575e60db6652d05df069af498bc9b03e3a9cc8d
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/contract/eval-review.test.ts` exit 0 · mac - · 33f340841bf589d205037b8f1c8faad3149a9420
- [ ] Contract test: предел 1 USD, поддельный `claude` отвечает ценой 0,6 — второй запуск не стартует, отчёт называет
      остаток и остановку.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/contract/eval-review.test.ts` exit 0 · mac - · 5575e60db6652d05df069af498bc9b03e3a9cc8d
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/contract/eval-review.test.ts` exit 0 · mac - · 33f340841bf589d205037b8f1c8faad3149a9420
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/contract/eval-review.test.ts` exit 0 · mac - · d6d6b6e8b2f074bfb6d9a4d043d7f491fabdc839
- [ ] Contract test: в окружении дочернего процесса нет `ANTHROPIC_API_KEY`; с `CI=true` — exit 2 до вызова.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/contract/eval-review.test.ts` exit 0 · mac - · 5575e60db6652d05df069af498bc9b03e3a9cc8d
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/contract/eval-review.test.ts` exit 0 · mac - · 33f340841bf589d205037b8f1c8faad3149a9420
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/contract/eval-review.test.ts` exit 0 · mac - · d6d6b6e8b2f074bfb6d9a4d043d7f491fabdc839
- [ ] Unit-уровень в том же test-е: находка `high` в том же файле на 12 строк ниже — найдено; на 16 строк — нет;
      `low` в той же строке — нет; разметка без строки — совпадение по файлу.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/contract/eval-review.test.ts` exit 0 · mac - · 5575e60db6652d05df069af498bc9b03e3a9cc8d
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/contract/eval-review.test.ts` exit 0 · mac - · 33f340841bf589d205037b8f1c8faad3149a9420
- [ ] Contract test: `results.json` для двух вариантов, где второй потерял 2 из 10 известных ошибок контроля, несёт
      `stop: <второй>`.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/contract/eval-review.test.ts` exit 0 · mac - · 5575e60db6652d05df069af498bc9b03e3a9cc8d
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/contract/eval-review.test.ts` exit 0 · mac - · 33f340841bf589d205037b8f1c8faad3149a9420
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/contract/eval-review.test.ts` exit 0 · mac - · d6d6b6e8b2f074bfb6d9a4d043d7f491fabdc839
- [ ] PR без `head` в разметке пропускается с причиной, остальные идут.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/contract/eval-review.test.ts` exit 0 · mac - · 5575e60db6652d05df069af498bc9b03e3a9cc8d
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/contract/eval-review.test.ts` exit 0 · mac - · 33f340841bf589d205037b8f1c8faad3149a9420
- [ ] Contract test: `--brief <file> --snapshot base --dry-run` печатает команды с текстом брифа (подстановки
      сделаны) и SHA базы, предел и потолок; `claude` не вызван, exit 0. PR без `base` в разметке — пропуск с причиной.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/contract/eval-review.test.ts` exit 0 · mac - · 5575e60db6652d05df069af498bc9b03e3a9cc8d
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/contract/eval-review.test.ts` exit 0 · mac - · 33f340841bf589d205037b8f1c8faad3149a9420
- [ ] Contract test: `--brief <file> --snapshot base` без `--max-cost-usd` — exit 2; с пределом 1 USD и ценой
      поддельного `claude` 0,6 — второй запуск не стартует.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/contract/eval-review.test.ts` exit 0 · mac - · 5575e60db6652d05df069af498bc9b03e3a9cc8d
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/contract/eval-review.test.ts` exit 0 · mac - · 33f340841bf589d205037b8f1c8faad3149a9420
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/contract/eval-review.test.ts` exit 0 · mac - · d6d6b6e8b2f074bfb6d9a4d043d7f491fabdc839
- [ ] В репозитории нет пути вне репозитория, имени аккаунта или текста verdict-ов: только номера и `path:line`
      (`node scripts/check-personal.mjs` exit 0).
  - evidence: test-run pass · `node scripts/check-personal.mjs` exit 0 · mac - · 5575e60db6652d05df069af498bc9b03e3a9cc8d
  - evidence: test-run pass · `node scripts/check-personal.mjs` exit 0 · mac - · 33f340841bf589d205037b8f1c8faad3149a9420
  - evidence: test-run pass · `node scripts/check-personal.mjs` exit 0 · mac - · d6d6b6e8b2f074bfb6d9a4d043d7f491fabdc839
- [ ] `pnpm lint`, `pnpm typecheck` — exit 0; `ci-ok` зелёный на head PR.

## Тесты

- `test/contract/eval-review.test.ts` (новый) — критерии 1–9. Поддельный `claude` — скрипт во временной папке test-а,
  путь к нему скрипт берёт из переменной `EVAL_REVIEW_CLAUDE`.
- Брифу — все test-ы соседних стендов, чтобы общий код не сломался: `test/contract/eval-pilot.test.ts`,
  `test/contract/eval-pilot-report.test.ts`, `test/contract/harness-evals-outcome.test.ts`,
  `test/contract/eval-review.test.ts`.

## Где в коде

- `scripts/eval-review.mjs` (новый) — разбор аргументов, бюджет, запуски
- `scripts/eval-review/lib.mjs` (новый) — снимки, аргументы `claude`, разбор ответа, счёт
- `scripts/eval-review/sample.json` (новый) — 40 PR и известные ошибки
- `test/contract/eval-review.test.ts` (новый)
- `package.json` — скрипт `eval:review`

## Итог

- Стенд — `scripts/eval-review.mjs`, чистая часть (аргументы варианта и бюджета, разметка, порядок со seed, бриф,
  аргументы `claude`, разбор JSON-ответа, находки, совпадение, сводка и `stop:`) — `scripts/eval-review/lib.mjs`.
  Ни одного платного вызова: test-ы — только `--dry-run` и поддельный `claude`.
- Форма вызова: `claude -p <бриф> --output-format json --model claude-opus-5-5 --permission-mode bypassPermissions
  --setting-sources project,local --disallowedTools 'Bash(git push:*)' 'Bash(gh:*)' --plugin-dir <копия harness/
  варианта> --max-budget-usd <предел запуска>`, плюс `--no-session-persistence`, если его называет `claude --help`.
  `--setting-sources project,local` — чтобы настройки пользователя не включили рядом установленную копию Harness и не
  отличали один прогон от другого. `bypassPermissions` — как у ветки с плагином в пилоте: в режиме `-p` команды
  Reviewer-а иначе отказаны.
- Бюджет (round 2). Предел одного запуска — меньшее из остатка и `--max-run-usd` (по умолчанию 3 USD, не выше
  `--max-cost-usd`, больше — exit 2). Отступление от текста Ticket-а («передаёт флаг, если `claude` его знает»):
  `claude`, чей `--help` не называет `--max-budget-usd`, не запускается вовсе (exit 1). Без этого флага один запуск
  ничем не ограничен. Запуск без цены в ответе (убит по timeout, упал) считается по своему пределу. Два таких запуска
  подряд останавливают стенд с exit 1 и строкой `broken` в `results.json`.
- Ответ-ошибка (round 3). Ответ с `is_error` или с subtype `error_*` (у SDK это `SDKResultError`, и `is_error` там
  может быть `false`) считается по большему из названной цены и предела запуска. Он помечается `cost_estimated` и
  идёт в счёт «двух подряд»: при сбое на старте SDK может прислать нулевую цену. Запуск с ценой сбрасывает этот счёт.
  Запуск, который остановил его `--max-budget-usd` (subtype `error_max_budget_usd`), получает статус `error`, а не
  `limit`, и причина начинается с subtype. Статус `limit` у стенда значит отказ по лимиту плана подписки: такой отказ
  останавливает весь стенд. Предел одного запуска — не лимит плана.
- Что достаётся запуску (round 2). Нет `ANTHROPIC_API_KEY`, `ANTHROPIC_AUTH_TOKEN`, `GH_TOKEN`, `GITHUB_TOKEN`,
  `EVAL_HARNESS_HOME`, `EVAL_GIT`. `HARNESS_HOME` — папка запуска `work/<id>/harness` с копией `gate/config.json`,
  `user.json` и файлов верхнего уровня каждой папки `projects/<имя>/` (без `state/` и `secrets/`): Reviewer находит
  profile проекта, а hook-и копии плагина пишут туда. В копии `profile.json` поле `github` — `null`: тогда
  `harness/hooks/gh-token-env.mjs` не ставит `GH_TOKEN`. Одного пустого `GH_CONFIG_DIR` мало: проверено, что
  `gh auth token -u <account>` с пустой папкой конфигурации берёт token из системного keyring и выходит 0.
  `GH_CONFIG_DIR` всё равно пустой: у `gh` нет `hosts.yml`. `remote.origin.pushurl` — путь, где нет репозитория
  (`GIT_CONFIG_COUNT`). `HOME` остаётся настоящим: в нём вход подписки.
- `incomplete` (round 2, выбран вариант «нет вердикта», а не «засчитать потерянными»). Запуски `error`, `timeout` и
  `limit` у варианта на PR, где контроль нашёл известную ошибку, — строка `incomplete: <вариант> <n>`. У контроля так
  считаются его неудачные запуски на PR с известной ошибкой: они выводят PR из сравнения для всех вариантов. Стенд
  выходит с кодом 1. `env-failed` с обеих сторон в счёт не идёт. Причина выбора: потеря из-за сбоя — не потеря
  находки, и такой вариант нужно перезапустить, а не отклонить.
- Снимки (round 2): `--dry-run` называет SHA, которых нет в репозитории, и выходит с кодом 1; запуск с таким SHA не
  стартует (exit 1). Запуск, где был хоть один `env-failed`, выходит с кодом 1. Сбой копии варианта — исключение, а не
  `process.exit`: `finally` убирает `variants/`, `work/` и снимки.
- Бриф по умолчанию просит основную Session запустить ровно одного `worfy:reviewer` со строками `Review depth:
  <глубина>`, `Lens: correctness`, `Repository: <снимок>`, diff `<base>..<head>` и напечатать его ответ. Линза
  названа по-английски: правило lint `worfy/no-cyrillic` не пускает кириллицу в код вне комментариев.
- Контроль — вариант с именем `control`, иначе первый `--variant`. Доля считается по PR, где у варианта и контроля
  есть засчитанный запуск; `stop: <вариант>` — когда потеряно больше одной из каждых десяти (`lost * 10 > control`).
- Известная ошибка в `sample.json` — `path:line`, `path` или список мест одной ошибки (PR 1910, 2602, 2637: два места,
  годится любое).
- Папка прогона — `--out` (по умолчанию `<tmp>/eval-review-<время>`): `variants/`, `snapshots/`, `runs/<id>/`
  (сырой ответ) и `results.json` после каждого запуска. Снимок создаётся при первом запуске PR и убирается после
  последнего; копии вариантов, `work/` и оставшиеся снимки убираются в конце.
- Вне «Где в коде»: `docs/features/harness.md` — абзац про `pnpm eval:review` (новое поведение, страница описывает
  соседние стенды).
- Токены на Ticket не замерены.
