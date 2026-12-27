# 509 — Остатки: main с другим именем, commit подключения Project-а, вопрос Codex на Linked machine, продолжение Autopilot-а

Type: task
Status: done 2026-12-27T19:01Z
PR: #3542
Branch: worfy-polish/509
Blocked by: 508
Source: review-ы 499–503 и 507, 2026-12-26 и 2026-12-27; номера строк — main `820653d03`

Кто: агент. Глубина review — `medium`.

## Что происходит и что делаем

Всё ниже прочитано в коде, поведение не наблюдалось. По каждому пункту сначала красный test; пункт, который не подтвердился, записать в
«Итог» с причиной и код не менять.

1. **Main с другим именем** (`src/main/workflow/main-ref.ts:98`, `src/main/ipc/runs.ts:90`, `src/main/work-track/ticket-status.ts:33`).
   `mainBranchName` снимает только `origin/`: при `worktree.base: upstream/main` worfy не видит локального merge. Без `worktree.base`
   main всегда считается `main`, хотя в репозитории может быть `master`. Work track читает только `origin/main`, а иначе `HEAD`. Имя main
   брать в одном месте: из Profile, иначе из `refs/remotes/<remote>/HEAD`, иначе `main`; имя remote — из списка remote-ов репозитория, чтобы
   ветка `feature/main` не стала `main`.
2. **Commit подключения Project-а** (`harness/bin/project-connect`, `amendProfile`). Lock снят до qmd, поэтому `--amend` может попасть в commit,
   который за это время сделало подключение другого Project-а. Брать lock на время amend и дополнять commit только тогда, когда последний commit
   — свой; иначе отдельный commit.
3. **Вопрос MCP server-а Codex** (`mcpToolAsk`, `src/main/vendors/codex/approvals.ts:340`). Скрытые знаки разворачиваются в видимые до Masking,
   поэтому слово из Own words сразу после такого знака, возможно, уходит на Linked machine открытым. Исправление как в Ticket-е 507: в event
   идёт исходный текст, видимым его делает карточка.
4. **Autopilot после падения** (`src/main/autopilot/run.ts`, `src/shared/autopilot/checkpoint.ts`, после Ticket-а 508). Сделанный Ticket числится
   среди тех, что можно продолжить, если worfy упал сразу после Stop. Удержанный Ticket, который освободился прямо перед отправкой Wave, ждёт
   следующую Wave: взвесить его ещё раз перед отправкой.
   Ещё два остатка review 508. Ticket, отмеченный «Checked, include», проходит мимо удержания, когда статуса для сравнения нет
   (`status: null`, `run.ts:907`, `checkpoint.ts:336`): отметка перешла из прошлого Run-а, а до старта следующего появился новый claim.
   Без статуса Ticket удерживать, пока жива задача прошлого Run-а. Строка `next.checkedIn.add` в `includeInNext` (`run.ts:3037`) не закрыта
   test-ом. Номера строк этого абзаца — head `b3b678d79`.

## Чего здесь нет

- Вопрос Card, который висит до 10 минут после reload окна Linked machine: редкий случай, цена выше пользы.
- Отметка auto-approved у части вызовов MCP в Codex: предел записан в документации.

## Готово, когда

- [x] Test на каждый подтверждённый пункт, красный без исправления; неподтверждённый пункт записан в «Итог» с причиной.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs <new tests of 509> --repeats 9` exit 0 · mac - · e264e97591e27152cefaac7f46113af49f1b175d
  - evidence: test-run pass · `node scripts/vitest-electron.mjs <new tests of 509> --repeats 9` exit 0 · mac - · f6f95d912fb15fa67c656c3367ceb99c15c94cb0
  - evidence: review pass · PR #3537 · - - · 604594b388312ea7b17ab4b429080539ef549a68
- [x] Прежние test-ы тронутых модулей и shell test-ы `project-connect*` зелёные; страницы `docs/features/` говорят то же, что код.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs <tests of the touched modules>` exit 0 · mac - · e264e97591e27152cefaac7f46113af49f1b175d
  - evidence: test-run pass · `bash harness/bin/tests/project-connect.test.sh` exit 0 · mac - · e264e97591e27152cefaac7f46113af49f1b175d
  - evidence: test-run pass · `node scripts/vitest-electron.mjs <tests of the touched modules>` exit 0 · mac - · f6f95d912fb15fa67c656c3367ceb99c15c94cb0
  - evidence: test-run pass · `bash harness/bin/tests/project-connect.test.sh` exit 0 · mac - · f6f95d912fb15fa67c656c3367ceb99c15c94cb0
  - evidence: review pass · PR #3537 · - - · 604594b388312ea7b17ab4b429080539ef549a68
- [ ] CI PR-а зелёный.

## Где в коде

- `src/main/workflow/main-ref.ts`, `src/main/ipc/runs.ts`, `src/main/work-track/ticket-status.ts`, `harness/bin/project-connect`, `src/main/vendors/codex/approvals.ts`, `src/main/autopilot/run.ts`, `src/shared/autopilot/checkpoint.ts`

## Итог

Подтвердились все четыре пункта; из пункта 1 часть уже была сделана в 503, а строка `next.checkedIn.add` пункта 4 была верной, на неё
добавлен test.

1. **Main с другим именем.** После 503 локальный merge в `upstream/main` и `master` Run history и путь Ticket-а уже видели. Оставалось:
   чтение workflow, уведомление о несохранённых файлах и правки Epic-а без `worktree.base` знали только `main`, а Work track читал
   `origin/main`, иначе `HEAD`, и Profile не спрашивал. Теперь имя даёт одна функция `mainBranch` (`src/main/workflow/main-ref.ts`), и
   правило 503 перешло в неё; `mainBranchName` и `localMain` убраны. Profile идёт первым. Без него: среди веток `origin` — `origin/HEAD`,
   `main`, `master`; среди локальных — `main`, ветка из HEAD remote, `master`. Локальная `main` стоит перед HEAD вопреки порядку из
   ticket-а: иначе Project без `worktree.base` в репозитории с `main` мог бы читаться по-новому. Имя remote снимается по списку remote-ов, поэтому
   `feature/main` не становится `main`. В потоке с PR `worktree.base` теперь важнее `origin/HEAD`: это меняет ADR-0107, туда добавлен
   Amendment. `harness/lib/workflow-move.cjs` выбирает main так же.
2. **Commit подключения.** Подтверждено: amend попадал в commit другого подключения. Поле qmd теперь пишется под тем же lock-ом. Если последний
   commit — свой, он дополняется, иначе поле получает отдельный commit. Если lock не освободился за 10 с, подключение остаётся, поле не
   закоммичено, и ответ называет причину.
3. **Вопрос MCP server-а Codex.** Подтверждено: слово из Own words сразу после скрытого знака уходило на Linked machine открытым. В event идёт
   исходный текст, Masking читает его, а видимыми скрытые знаки делают карточка, Ask и status block Orchestrator-а. Карточка показывает то же, что
   раньше; перевод строки в вопросе тоже остаётся видимым (`\u000A`). В карточке отложенного запроса он становится пробелом: там строки пишет worfy.
4. **Autopilot после падения.**
   - Ticket, чей статус изменился после строки Stop (`run-stopping`), больше не числится среди тех, что можно продолжить. То же без падения:
     `run-stopped` не называет сделанный Ticket. После Force stop всё как раньше: он называет все Ticket-ы своей Wave.
   - Если последняя задача кончилась, когда Wave уже решена, но ещё не отправлена, удержанный Ticket идёт в эту же Wave. Перед этим статусы
     читаются заново: Ticket, занятый кем-то ещё, не берётся.
   - Ticket из «Checked, include» без известного статуса удерживается, пока жива задача.
   - На `next.checkedIn.add` добавлен test: mutant без строки красный.

Что стоит знать:

- Work track и путь Ticket-а с `workflow.finish: local-green` читают сначала локальную main-ветку, как список Ticket-ов; без `finish` и с PR
  порядок прежний: сначала ветка remote.
- `worktree.base: origin/HEAD` значит «ветка не названа». Ветка `origin`, которую Profile назвал, а здесь её ещё нет, приходит тем же fetch-ем; если её
  нет и на сервере, список обновляется из `origin/HEAD`, как раньше, и ошибки не видно.
- Ticket, который кто-то занял заново после строки Stop или пока продолжение ждало Start window или бюджет, следующему Run-у не отдаётся. Claim,
  сделанный, пока worfy был закрыт, журнал не видит: это прежний предел.
- Непрочитанная ветка worktree ничего не говорит о claim-е: Ticket, который из-за неё выглядит `open`, остаётся в списке, а первый статус, который
  ветка потом отдаст, считается прежним claim-ом. Claim новее него — уже чужой.
- worfy делает fetch только из `origin`, и workflow в потоке с PR читается только из него: при `worktree.base: upstream/main` это `origin/HEAD`. Ветку
  другого remote читает только Work track.
- `profile-set` commit-ит вне lock-а подключения: между чтением HEAD и amend остаётся промежуток в доли секунды.
- Если задача кончилась между решением и отправкой не первой Wave Run-а, Orchestrator получает один новый Session, как и с удержанием из 508:
  освободившийся Ticket взвешивается до старта Session-а. Задача, которая кончилась, пока Session стартует, всё ещё даёт второй.
- 61 mutant в новом коде, все красные. Восемь мест, где mutant выживал, нашёл review двух первых кругов, test-ы на них добавлены. Ещё раньше выжили четыре (имя main из Profile в `runs.ts`, база в пути Ticket-а и в Work track, порядок
  Masking в Ask), на них добавлены test-ы.
- gate fast, e2e и окно Electron не запускались; полный набор test-ов — CI.
