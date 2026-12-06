# 02 — CI job «Harness без приложения», первая версия: Linux, macOS, Windows на сегодняшнем Harness

Type: task
Status: done 2026-12-05T20:51Z
PR: #2673
Branch: worfy-harness-standalone/02
Blocked by: —
Source: [spec.md](../spec.md), «Ticket-ы», строка 02; «Решения по test-ам» (главный seam); «Риски» (Windows без Git
Bash; вход и сеть для `claude plugin` на runner-е); возражение 3 критика; решение владельца Q13; истории 14, 15, 19;
«Волны», Wave 1

Кто: агент. Глубина ревью — `medium`.

До старта: trail этого Ticket-а получает `.github/workflows/ci.yml` отдельным docs PR-ом с отметкой `owner` (кнопка
«Allow verification change»): workflow CI — путь проверок, без такой записи его Subagent-у править нельзя, и `land` PR
не вольёт.

## Что происходит

- В `.github/workflows/ci.yml` есть job-ы `changes`, `lint-typecheck`, `linux-tests`, `macos-tests`, `macos-package`,
  `windows` и `ci-ok`; ни один не зовёт `claude plugin` и не задаёт `CLAUDE_CONFIG_DIR`.
- Части будущего job-а уже проверены shell-тестами в пустом `HOME` (`harness/README.md`, раздел «Tests»):
  `harness/bin/tests/project-connect.test.sh`, `harness/bin/tests/epic-status.test.sh`, `harness/hooks/tests/gate-*.test.sh`.
- Только бесплатные runner-ы.

## Что строить

1. **Job «Harness без приложения»** на Linux, macOS и Windows (Windows — в Git Bash): свежая временная папка Claude
   Code, установка plugin-а из папки репозитория, подключение учебного Project-а без вопросов (`project-connect`),
   `gate fast` зелёный, `epic-status` видит учебный Epic.
2. **Учебный Project** — маленький fixture с одним Epic-ом и одним Ticket-ом.
3. **Ответ на риск spec-а:** нужны ли команде `claude plugin` вход и сеть на runner-е. Ответ и обход (если нужен) — в
   «Итог» Ticket-а.
4. Job входит в условие `ci-ok`.

## Где в коде

- `harness/bin/project-connect` — подключение учебного Project-а
- `harness/bin/epic-status` — проверка учебного Epic-а
- `harness/bin/tests/fixtures/standalone-project/` — новый учебный Project
- `harness/README.md` — раздел «Tests»: строка о новом job-е
- `.github/workflows/ci.yml` — новый job «Harness без приложения» на Linux, macOS и Windows; job входит в `ci-ok`
- `scripts/ci-scope.mjs` — правило, когда job «Harness без приложения» нужен (ключ в `JOBS`); без него `ci-ok` не может ждать job
- `test/contract/ci-workflow.test.ts` — убрать job из списка неразобранных
- Только чтение: `harness/hooks/gate.mjs` — job запускает `gate fast`, сам gate не меняется

## Готово, когда

- [ ] Job «Harness без приложения» зелёный на Linux, macOS и Windows на head PR: plugin поставлен в свежую временную
      папку Claude Code, учебный Project подключён без вопросов, `gate fast` — `[gate] green`, `epic-status` печатает
      строку учебного Epic-а.
  - evidence: review pass · PR #2673 · - - · fbe542e0ae3d41a4906231bcf019b3396e72b616
- [ ] Job красный, если `gate fast` или `epic-status` падает (проверено на временной поломке в PR и снято).
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/contract/harness-standalone.test.ts test/contract/ci-workflow.test.ts` exit 0 · mac - · 0141a2956103ecf47806c46fa975baf4206a630b
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/contract/harness-standalone.test.ts test/contract/ci-workflow.test.ts` exit 0 (7 cases, review round 1) · mac - · 3e450566dee78da5616ef35b89e49f799a1b62e2
  - evidence: review pass · PR #2673 · - - · fbe542e0ae3d41a4906231bcf019b3396e72b616
- [ ] «Итог» называет, нужны ли `claude plugin` вход и сеть на runner-е.
  - evidence: commit pass · worfy-harness-standalone/02: the result of the ticket · - - · 0141a2956103ecf47806c46fa975baf4206a630b
  - evidence: review pass · PR #2673 · - - · fbe542e0ae3d41a4906231bcf019b3396e72b616
- [ ] `pnpm lint`, `pnpm typecheck`, `pnpm test` — exit 0; `ci-ok` зелёный на head PR.
  - evidence: test-run pass · `pnpm lint` exit 0; `pnpm typecheck` exit 0; `node scripts/vitest-electron.mjs test/contract/ci-workflow.test.ts test/contract/harness-standalone.test.ts test/contract/ci-scope-e2e.test.ts` exit 0 (harness-standalone in ci-ok); full pnpm test and ci-ok on the PR head: CI · mac - · 5e591c25932cec82b45d2d83e06a529981ba80c1
  - evidence: ci-check pass · https://github.com/IDSAD-XL/worfy/actions/runs/47512907706/job/145657744217 · ci - · fbe542e0ae3d41a4906231bcf019b3396e72b616

## Итог

- Сначала падающий: новые проверки в `test/contract/ci-workflow.test.ts` (job `harness-standalone` на трёх ОС, в Git
  Bash, с Claude Code той версии, что несёт Agent SDK) были красными до правки `ci.yml` — 3 test-а. Новый contract test
  `test/contract/harness-standalone.test.ts` запускает скрипт job-а с подставным `claude`: зелёный на учебном Project-е,
  красный, когда установка plugin-а отказала, `gate fast` красный (сломанный `sum.mjs`) или `epic-status` не знает Epic
  `demo`.
- Скрипт job-а — `harness/bin/tests/fixtures/standalone-project/check.sh <папка harness> <рабочая папка>`: `HOME`,
  `USERPROFILE` и `CLAUDE_CONFIG_DIR` в рабочей папке, `claude plugin marketplace add` и `claude plugin install
  worfy@worfy-harness`, дальше только установленная копия (`installPath` из `plugins/installed_plugins.json`):
  `project-connect --no-qmd` с черновиком `draft.json`, `gate.mjs fast` — нужна строка `[gate] green (`, `epic-status
  demo` — нужна строка `demo 0/1`. Учебный Project — `project/`: `sum.mjs`, `sum.test.mjs`, npm-скрипты `lint` и
  `test` на одном node, Epic `demo` с Ticket-ом 01. `harness/bin/project-connect` и `harness/bin/epic-status` не
  менялись: хватило их нынешних флагов.
- **П. 3: вход и сеть командам `claude plugin` не нужны.** Проверено на Mac: Claude Code 2.1.332 в `sandbox-exec` с
  запретом всей сети и записи в настоящие `~/.claude`, `~/.claude.json`, `~/Library` и `~/.local`; `CLAUDE_CONFIG_DIR`
  во временной папке, переменные ключа и токена сняты. Обе команды — exit 0, затем `gate fast` green и строка
  `demo 0/1`. Claude Code пробует отправить telemetry; неудача молча ложится в `telemetry/1p_failed_events…` и на exit
  code не влияет. Сеть job-у нужна только чтобы взять сам Claude Code из npm (`npm view`, `npm install`) — без входа и
  без secrets. Обход не нужен; `check.sh` всё равно снимает переменные ключа и токена.
- Выбор, где Ticket молчит: версия Claude Code в job-е — `claudeCodeVersion` того Agent SDK, что закреплён в
  `package.json` (сейчас 0.3.332 → 2.1.332), через `npm view`, а не число в `ci.yml`: обновление SDK не требует правки
  пути проверок. Ставится в `runner.temp` через `npm install --prefix`, не глобально. Только node и npm: без `pnpm
  install`, без Electron.
- Выбор: plugin ставится из marketplace `harness/.claude-plugin/marketplace.json`, как его ставит приложение. Установка
  через manifest в корне — п. 3 Ticket-а 01, здесь не добавлена.
- **П. 4: job входит в `ci-ok`** (ревью, раунд 1, часть B, после docs PR #2674 с `scripts/ci-scope.mjs` в trail-е).
  В первом раунде `ci-scope.mjs` был вне trail-а, guard отказал, и job шёл вне `ci-ok`; ревью показало, что красный
  push run на main от такого job-а останавливал бы `land`. Теперь `harness-standalone` — ключ в `JOBS` у
  `scripts/ci-scope.mjs`, в `needs` у `ci-ok` и в `if` job-а. Правило (`isStandalonePath`): pull request запускает job,
  только когда меняет `harness/`, `package.json` (версия Agent SDK) или `ci.yml`; push в main — всегда; документы и
  ручной запуск — нет. Выбор, где Ticket молчит: правка `test/` и `scripts/` вне `harness/` (кроме этих путей) job не
  запускает, хотя `test/contract/harness-standalone.test.ts` его скрипт и проверяет — тот test идёт в `linux-tests`.
- Вне trail-а: новый `test/contract/harness-standalone.test.ts`.
- Ревью, раунд 1 (часть A): `check.sh` красный и когда `installPath` не внутри `CLAUDE_CONFIG_DIR`; новые случаи
  contract test-а — gate exit 0 без строки `[gate] green (` (пустой `root.fast`), `epic-status` exit 0 со строкой
  `demo 0/2`, установка, указывающая на checkout. `check.sh` ставит `CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC=1` и
  снимает `EVAL_HARNESS_HOME`, `EVAL_GIT`.
- П. 2 «на временной поломке в PR» не сделан: implementer не ждёт CI. Красный путь скрипта проверен contract test-ом
  и mutant-ами.
- Файлы учебного Epic-а (`project/.scratch/…`) не покрывает `scripts/affected-tests.table.json`: PR, который их правит,
  запускает в CI весь набор test-ов.
