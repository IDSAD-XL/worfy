# 606: Скрипты Harness: PR двух repositories, ADR с нелатинским именем, commit документов и тяжёлые проверки

Type: task
Status: done 2026-12-30T19:33Z
PR: #3688
Blocked by: None — can start immediately
Source: остатки worfy-polish 550, 585, 594, 598, 599, проверены по коду 30 декабря 2026

Кто: агент. Глубина review — `medium`. Номера строк — по head-у batch 68 (6a15402ea), места искать по словам.

## Что получает человек

В Project из нескольких repositories сводка волны не называет чужой Ticket «в работе». Номер ADR с нелатинским именем файла не выдаётся второй раз. Очередь тяжёлых проверок на Windows держит место, пока проверка идёт.

## Что строить

1. `harness/bin/wave-brief:287` и `src/main/mcp/app-reads.ts:102`: `PR: #N` без имени в Ticket-е двух repositories подходит к PR любой из них. Правило то же, что в приложении (`src/shared/workflow/rows.ts`).
2. `harness/bin/preflight:661`: `git ls-tree` без `-z` отдаёт имя с нелатинскими буквами в кавычках, и его номер не виден. Найти все такие чтения имён файлов в `harness/bin` и `harness/lib`.
3. `harness/bin/land:1926`: commit документов выполняет hooks Project-а; в новом worktree husky 8 может его остановить. Сначала показать это test-ом на настоящем hook-е. Подтвердилось — отключить hooks только у этого commit-а (в нём одни файлы Ticket-ов, свою проверку `land` делает сам), решение — в «Итог».
4. `harness/lib/heavy-queue.cjs:30`: на Windows записан pid `cmd.exe`, а не самой проверки: после жёсткой остановки место освобождается, пока проверка идёт.
5. `harness/hooks/guard.mjs:219` и `:455`: `env A-B=x tsc` не считается тяжёлой проверкой.

По каждому пункту: сначала красный test. Красным не стал — пункт неверен, в «Итог» — почему, и код не меняется.

## Где в коде

- `harness/bin/`, `harness/lib/`, `harness/hooks/` и их `*.test.sh`
- `src/main/mcp/app-reads.ts`

## Готово, когда

- [ ] Каждый `*.test.sh`, который называет изменённый файл, зелёный: список и exit code — в «Итог».
  - evidence: test-run pass · 57 .test.sh files that name a changed file, plugin-neutral and start-context among them: exit 0 · mac - · c2c9190bf5cedd1873bfdd431febb16b4f166fed
  - evidence: test-run pass · after the review: 55 .test.sh files that name a changed file, plugin-neutral and start-context among them: exit 0 · mac - · 48ecadd3f2bd4b03fc6161cfc850d80e65417abb
  - evidence: review pass · PR #3684 · - - · 7d806e139e6f2273190005fd9eca0cf2a7c6a9c3
- [ ] Файлы Harness не называют Ticket-ы и пути worfy.
  - evidence: test-run pass · `bash harness/bin/tests/plugin-neutral.test.sh` exit 0 · mac - · c2c9190bf5cedd1873bfdd431febb16b4f166fed
  - evidence: test-run pass · after the review: `bash harness/bin/tests/plugin-neutral.test.sh` exit 0 · mac - · 48ecadd3f2bd4b03fc6161cfc850d80e65417abb
  - evidence: review pass · PR #3684 · - - · 7d806e139e6f2273190005fd9eca0cf2a7c6a9c3
- [ ] На каждый верный пункт — test, красный без правки, и mutant в «Итог».
  - evidence: test-run pass · new cases red on the old code: wave-brief, skill-blocks, wave-gate, land-docs-queue 1 each, guard-merge 2, guard-pipe 2, five in vitest; 13 mutants red; point 2 not true for preflight · mac - · c2c9190bf5cedd1873bfdd431febb16b4f166fed
  - evidence: test-run pass · after the review: new cases red before the fix in skill-blocks, land-docs-queue, guard-pipe and 13 in vitest; 9 more mutants red · mac - · 48ecadd3f2bd4b03fc6161cfc850d80e65417abb
  - evidence: review pass · PR #3684 · - - · 7d806e139e6f2273190005fd9eca0cf2a7c6a9c3
- [ ] `pnpm lint`, `pnpm typecheck`, `pnpm test` — exit 0; `ci-ok` зелёный на head PR.
  - evidence: review pass · PR #3684 · - - · 7d806e139e6f2273190005fd9eca0cf2a7c6a9c3

## Итог

- **До кода.** Один запрос qmd: запрета на решения ниже нет ни в ADR, ни в уроках. Близкое — `docs/features/pr-inbox.md` (правило голого номера) и Ticket-ы 585 и 599, где два из этих пределов записаны.
- **1. Голый `PR: #N` у Ticket-а двух repositories.** Подтвердилось в обоих местах. `wave-brief` относит такой номер только к repository, который назван; у Ticket-а с несколькими `Repo:` он не подходит
  ни к одному PR, и чужой Ticket не «in work». Без строки `Repo:` и в Project-е одного repository — как раньше. `workflow_read` Assistant-а для такого Ticket-а отдаёт `pr: null`: номера без
  repository мало, чтобы прочитать PR. Отличие от приложения: `workflow_read` не знает, один ли repository в Project-е, поэтому и там при двух строках `Repo:` номера не будет.
- **2. Имена файлов без `-z`.** Для `preflight` пункт неверен: git берёт в кавычки весь путь, но номер стоит сразу после последней косой черты, и он читается. Новый test (ADR 0120 и 0131 с нелатинским именем, на main
  и в ветке) зелёный на прежнем коде, код не менялся. Остальные чтения в `harness/bin` и `harness/lib` просмотрены: почти все уже с `-z`; в `land` (`changedFiles`, `filesOf`) сравниваются два имени, оба в кавычках одинаково;
  `project-connect` смотрит только, пуст ли ответ. Неверны были два сообщения человеку: `wave-gate` о конфликте PR и `workflow-commit` о неразрешённых файлах писали `"\320\270…"`. Теперь имя как есть, и с tab внутри тоже.
- **3. Commit документов в `land`.** Подтвердилось на настоящих hook-ах husky 8: `.husky/pre-commit` читает `.husky/_/husky.sh`, которого в новом worktree нет, и PR документов не открывался. Решение: у этого commit-а
  `core.hooksPath=/dev/null`. Одного `--no-verify` мало: `prepare-commit-msg` он не отключает. Проверки `land` (`docs_check`, `evidence-check`, `story-check`) идут до commit-а, как и раньше.
  После review по решению Orchestrator-а так же идёт и push документов: `pre-push` husky 8 останавливал его по той же причине. Исключение — commit, в котором хоть один файл идёт через git-lfs (`git check-attr filter` отвечает `lfs`): тогда push
  запускает hook-и, потому что сами файлы отправляет `pre-push`.
- **4. Очередь на Windows.** В очереди по-прежнему записан `cmd.exe`: pid самой проверки в момент запуска никто не сообщает. Но когда нет ни держателя, ни `cmd.exe`, тот, кто смотрит в очередь, один раз спрашивает Windows через
  PowerShell, какой процесс остался после этого `cmd.exe`, и записывает его. Место занято, пока он идёт. При обычном конце файл удаляется и ничего не спрашивается. После review: на все такие места один вопрос, поэтому ждущая
  проверка молчит не дольше 10 секунд; перед удалением файл читается снова, и ответ, который успела записать другая ждущая проверка, остаётся.
- **5. `env A-B=x tsc`.** Подтвердилось. После `env` имя переменной может быть любым; все три места guard-а, где пропускается `env`, теперь читают команду одной функцией (`pastWrappers`), поэтому `env -u X A-B=x bash`, `/usr/bin/env A-B=x bash` и
  `timeout 60 bash` на Codex тоже отвергаются, а `command -v bash` по-прежнему разрешён. То же правило после review есть в приложении: `product-guard.ts` (из него собран `scheduled-run-command.mjs`) и `auto-approve/policy.ts`. В запуске по
  расписанию `env A-B=x git push` отвергается. Заодно `env A-B=x gh pr merge --admin` больше не проходит мимо запрета
  merge, `env A-B=x bash` на Codex — мимо запрета интерактивного shell, а `env A-B=x grep vitest f | head` больше не считается проверкой.
- **Mutant-ы, все 22 красные.** После review девять: очередь не читает файл снова; не смотрит на время процесса, на его родителя, на `conhost.exe`; `land` запускает hook-и при любом `filter`; не запускает их и для git-lfs; guard отвергает `command -v bash`;
  в `product-guard.ts` и в `policy.ts` любое имя после любой обёртки. До review тринадцать. `wave-brief`: голый номер подходит любому repository; в Project-е одного repository требуется имя. `workflow_read`: номер всегда; номера нет и при одном repository. `land`: `--no-verify` вместо
  `core.hooksPath`. Очередь: не спрашивает; не записывает найденное; не смотрит на exit code PowerShell; не смотрит на записанную проверку. guard: `env` как прежде — в каждом из трёх мест; любое имя после любой обёртки.
  Для `wave-gate` и `workflow-commit` вместо mutant-а — test-ы, красные на прежнем коде.
- **Shell test-ы, exit 0:** 55 файлов, все `*.test.sh`, которые называют изменённый файл, и `plugin-neutral`, `start-context`: `agents-text`, `calls`, `decision-log`, `epic-status`, `epic-wave-ship-ticket`, `eval-env`, `gate-scope`, `gate-shim`, `gate-verdict-signals`, `gh-override`, `gh-token-env`, `guard-areas`, `guard-cache`, `guard-marks`, `guard-merge`, `guard-pipe`, `guard-private-folder`, `guard-silent`, `guard-silent-api`, `guard-silent-check`, `guard-silent-file`, `guard-silent-folder`, `guard-silent-full`, `guard-skill-commands`, `harness-home`, `land`, `land-base`, `land-carry-review`, `land-check`, `land-docs-hold`, `land-docs-queue`, `land-epic-story`, `land-moved`, `land-stage`, `land-story`, `plugin-neutral`, `preflight`, `profile`, `profile-attribution`, `profile-set`, `qmd`, `rules-hooks`, `session-hooks`, `silent-mode`, `skill-blocks`, `skill-commands`, `start-context`, `story-check`, `to-spec-waves`, `wave-brief`, `wave-gate`, `wave-gate-lock`, `wave-gate-lock-killed`, `wave-gate-merge`, `wave-gate-screen`.
- **Vitest:** 254 файла, которые называют изменённый файл или сканируют репозиторий, exit 0 с `WORFY_TEST_TIMEOUT_SCALE=6`; шесть файлов с новыми test-ами — ещё и с `--repeats 9`, exit 0. Проверка типов и eslint изменённых файлов — exit 0.

Известные пределы:
- Windows: PowerShell в test-е на Mac заменён программой, которая отвечает вместо него; сам запрос на Windows не выполнялся. Test «keeps the place of a killed holder» теперь проверяет то же на настоящей Windows в CI.
- Если PowerShell не ответил за 10 секунд, место свободно, как раньше. Пока он отвечает, ждущая проверка стоит.
- На Windows тот же test ждёт настоящий PowerShell; если тот не уложится в 10 секунд, test будет красным. Правкой это не закрыто.
- В сообщении commit-а документов нет того, что добавил бы hook, например `Signed-off-by`. Это сказано в `docs/features/harness.md` и в русской странице.
- Если документ идёт через git-lfs, а `pre-push` Project-а — от husky 8, push по-прежнему останавливается.
