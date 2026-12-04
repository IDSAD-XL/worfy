# 06: Scheduled run — worktree, Session Claude Code или Codex, исход, Attention item-ы, уведомления

Type: task
Status: done 2026-12-04T14:55Z
PR: #2585
Branch: worfy-schedules/06
Blocked by: 03, 13
Source: [spec.md](../spec.md), «Ticket-ы», 06; «Решения по реализации» («Scheduled run»); «Сбои и что видит
пользователь»; «Приватность»; решения владельца Q2, Q5, Q6, Q8, Q15, Q16 grilling-а и Q1 spec-а; разбор critic-а,
возражения 1 и 3; «Волны», Wave 4

Кто: агент. Глубина ревью — `high`: main сам пишет в репозиторий Project-а (исключение ADR-0005, Ticket 01).

## Что происходит

- Session с готовым текстом стартует только по щелчку (`assistant.start`, `src/shared/ipc/assistant.ts`). Unattended
  Session-ы есть только у Autopilot-а (`unattended`, `src/main/vendors/session.ts`).
- main worfy сам worktree-ы не делает; экран Changes `worktree add` отклоняет (`src/main/changes/git.ts`).
- Q15: каждый run — в worktree на ветке `schedule/<name>/<date>`; PR — только если просит prompt. Q16: уведомление
  только на ошибку или «нужен человек».

## Что строить

- `src/main/schedules/run.ts`:
  - проверка Project-а (есть, папка на месте, git), модели (Vendor её отдаёт; псевдоним ведёт к тому же id — Q4 spec-а)
    и согласия; иначе Skipped с причиной;
  - `git fetch` основной ветки (без сети — от локальной, пометка в истории); `git worktree add -b
    schedule/<slug>/<YYYY-MM-DD-HHmm> <Project>/.claude/worktrees/schedule-<slug>-<YYYYMMDD-HHmm> origin/<default>`;
  - Session на Canvas Project-а через seam Vendor-ов (ADR-0094), cwd — worktree, unattended, первое сообщение — текст
    из Schedule в момент старта; корни и контекст политики — из Ticket-а 13;
  - исходы: Done, Needs you (park, ошибка входа, Limits кончились), Error; Session остаётся на Canvas;
  - Attention item-ы источника `schedule` ядра внимания: needs-you, missed, needs-accept, paused-after-failures,
    project-not-found; проверить, держит ли ядро пункт без Project-а, иначе — только уведомление и состояние;
  - уведомления через `src/main/notify.ts` — по таблице сбоев spec-а (ADR-0118, пункт 9, подтвердил владелец
    2026-12-03): Error, Timed out, Needs you, Interrupted и то, после чего Schedule без человека не пойдёт; имя Schedule
    и Project, без текста prompt-а;
  - после run-а: чистый worktree без коммитов сверх базы — удалить с веткой; иначе «worktree kept»; ветку с коммитами не
    удалять никогда;
  - перезапуск worfy посреди run-а — по ADR-0108; иначе Interrupted;
  - `git push` и `gh pr create` — park и Attention item (Q1 spec-а); правила allow для push нет. Как держится — вариант (г)
    ADR-0118, «Как держится Q1 spec-а», выбран владельцем 2026-12-03: на Claude Code PreToolUse hook worfy у scheduled
    run-а сначала зовёт `judge` (Ticket 13), потом задаёт вопрос на gate Session-а и ждёт ответа с пределом park-а в
    любом положении Auto-approval; нет ответа в предел — отказ и исход Needs you. На Codex — отказ, это Ticket 15:
    здесь run только получает свой признак в окружении (`WORFY_SCHEDULED_RUN`), отдельный от `WORFY_UNATTENDED`, который
    стоит и у Autopilot-а. Граница, которую не закрываем: hook читает команду лексически,
    скрипт, который зовёт git сам, пройдёт; на Codex без Harness push не держит ничто
- Log — id Schedule и run-а, исход; текст prompt-а — никогда.

## Где в коде

- `src/main/schedules/run.ts` (новый), `src/main/vendors/`, `src/main/assistant/core/sources.ts` (источник `schedule`,
  `projectOfPath`), `src/main/notify.ts`
- `src/main/agent/session.ts`: hook берёт `started` и `sessionId` Session-а из её `approvalStart`, а `judgePush` едет
  вместе с `LaunchApproval` (Ticket 13)
- `test/unit/schedule-run-outcome.test.ts`, `test/contract/schedule-worktree.test.ts`,
  `test/contract/schedule-codex-start.test.ts` (новые)

## Test-ы

- Unit `schedule-run-outcome`: события Session → Done, Needs you, Error; park → Attention item и уведомление;
  push без ответа Vendor-а → вопрос hook-а в Off, Shadow и On, ответ, предел и hard deny;
  уведомлений нет на Done, Missed и Skipped из-за Limits или идущего run-а; есть на Interrupted и на Skipped «Project not
  found», «model not available» и «consent lost».
- Contract `schedule-worktree`: настоящий git во временном repo — ветка, база, чистый worktree удалён, с коммитом
  оставлен; идёт и на Windows runner-е.
- Contract `schedule-codex-start`: fake app-server Codex (`WORFY_CODEX=fake`) получает ровно принятый текст и unattended.
- Session Claude Code — `WORFY_AGENT=fake`. Сначала падающий test.

## Готово, когда

- [ ] Run делает worktree на ветке `schedule/<slug>/<YYYY-MM-DD-HHmm>` и стартует Session Claude Code или Codex с ровно
      принятым текстом; исходы, Attention item-ы и уведомления — по таблице сбоев spec-а.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/unit/schedule-run-outcome.test.ts test/contract/schedule-worktree.test.ts test/contract/schedule-codex-start.test.ts` exit 0 · mac - · 049f57f3bbd4f7e99cd7c4437a925e9f605de293
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/unit/schedule-run-outcome.test.ts test/contract/schedule-worktree.test.ts test/contract/schedule-codex-start.test.ts test/contract/schedule-claude-push.test.ts` exit 0 · mac - · 25e641602c7d1c2e7333f378a3f4004d0ab3cd40
  - evidence: test-run pass · node scripts/vitest-electron.mjs test/unit/schedule-run-outcome.test.ts test/contract/schedule-worktree.test.ts test/contract/schedule-codex-start.test.ts test/contract/schedule-claude-push.test.ts test/unit/live-sessions.test.ts exit 0 · mac - · 9cbdba839e11ce099bb09bb5c32b27afea773c5f
  - evidence: review pass · PR #2585 · - - · 2f90b8791a4d1ef204ad8c07430bc819744e8518
- [ ] `schedule-run-outcome`, `schedule-worktree`, `schedule-codex-start` зелёные.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/unit/schedule-run-outcome.test.ts test/contract/schedule-worktree.test.ts test/contract/schedule-codex-start.test.ts` exit 0 · mac - · 049f57f3bbd4f7e99cd7c4437a925e9f605de293
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/unit/schedule-run-outcome.test.ts test/contract/schedule-worktree.test.ts test/contract/schedule-codex-start.test.ts` exit 0 · mac - · 25e641602c7d1c2e7333f378a3f4004d0ab3cd40
  - evidence: test-run pass · node scripts/vitest-electron.mjs test/unit/schedule-run-outcome.test.ts test/contract/schedule-worktree.test.ts test/contract/schedule-codex-start.test.ts exit 0 · mac - · 9cbdba839e11ce099bb09bb5c32b27afea773c5f
  - evidence: review pass · PR #2585 · - - · 2f90b8791a4d1ef204ad8c07430bc819744e8518
- [ ] `pnpm lint`, `pnpm typecheck`, `pnpm test` — exit 0; `ci-ok` зелёный на head PR.
  - evidence: ci-check pass · https://github.com/IDSAD-XL/worfy/actions/runs/47336870512/job/145084921355 · ci - · 2f90b8791a4d1ef204ad8c07430bc819744e8518

## Итог

`src/main/schedules/run.ts` — `ScheduledRuns`: `start(scheduleId, kind, plannedAt)` проверяет Project, модель, согласие и
Limits, делает worktree (`gitWorktrees`), открывает политику Ticket-а 13 и стартует Session через
`NodeSessions.startScheduled` (`canvasRunSessions`) с текстом Schedule на момент старта. `RunWatch` переводит события
Session в Done, Needs you и Error; `noticeOf` — таблица сбоев spec-а: какой исход даёт Attention item (источник
`schedule`, `scheduleAttention` в `sources.ts`), какой — уведомление (`notifySchedule` в `notify.ts`). `timeOut`,
`afterRestart` и `tell` (Missed больше 6 ч, пауза после трёх сбоев) — для планировщика Ticket-а 05; из приложения
`ScheduledRuns` пока никто не зовёт.

Push на Claude Code: `src/main/vendors/claude/push-guard.ts` — PreToolUse guard, который у Session scheduled run-а
сначала зовёт `judgePush`, потом ждёт ответа владельца на gate Session-а через `createParker` (предел park-а, 60 минут)
в Off, Shadow и On; `pushCommand` в `product-guard.ts` находит `git push` и `gh pr create` и внутри составной команды.
На Codex — только `WORFY_SCHEDULED_RUN=1` в окружении запуска.

Вне «Где в коде» правились: `run-approval.ts` (`judgePush` у `LaunchApproval`), `product-guard.ts` (`pushCommand`),
`session/types.ts`, `node-sessions.ts` (`startScheduled`, `resumeScheduled`), `src/shared/assistant/attention.ts`
(источник и вид subject-а `schedule`), `src/shared/schedules/schedule.ts` (поля `base` и `offline` строки run-а),
`assistant/core/install.ts` (признак `scheduled`, по умолчанию список run-ов), новый `src/main/schedules/run-sessions.ts`.

Решено по ходу, где Ticket молчит:

- **Hook-и репозитория:** каждая команда git run-а — fetch, `worktree add`, status, `worktree remove`, `update-ref` —
  идёт с `-c core.hooksPath=<несуществующая папка>` и `-c core.fsmonitor=false`: ни один hook (`reference-transaction`,
  `post-checkout`, `post-index-change`) и ни один fsmonitor репозитория не запускаются, даже если агент run-а записал
  их в общую папку `.git/hooks`. Фильтры (`.gitattributes` и `filter.*` конфига, Git LFS) при checkout и status
  по-прежнему работают: открытый вопрос 1 ADR-0118 решён только про hook-и. Тот же принятый класс: агент run-а может
  записать общий `.git/config` (`core.sshCommand`, фильтр), и следующий fetch или checkout main-а запустит названное.
- **Worktree:** `git worktree add --no-track -b <ветка> <папка> <sha базы>`, без upstream. База — `origin/<основная>`
  после `git fetch --no-tags`; без сети — локальная `<основная>`, и в строке run-а `offline: true`. Основная ветка —
  `origin/HEAD`, иначе `main` или `master`, иначе текущая ветка рабочей копии. Fetch берёт `core.sshCommand` Project-а
  или Machine-ы; `ssh -o BatchMode=yes` — только там, где его нет (переменная `GIT_SSH_COMMAND` перебила бы ключ,
  названный в конфиге).
- **Время в имени** — в поясе правила Schedule; второй run в ту же минуту получает `-2`, `-3`. Путь, который git ещё
  числит за worktree-ом без папки, тоже даёт следующее имя: это видно по `git worktree list`, не по тексту ошибки.
  Любой другой отказ `worktree add` (фильтр checkout-а упал, ветка `schedule/<slug>` без даты) — Error сразу. Ветку,
  которую неудачный `worktree add -b` успел создать, run удаляет (`update-ref -d` на базе).
- **Чистый worktree:** `git status --porcelain --untracked-files=all --ignored` пуст, HEAD равен базе и стоит на нашей
  ветке, ветка равна базе. Игнорируемый файл — тоже работа run-а: в свежем worktree их нет, а `worktree remove` удалил
  бы его вместе с папкой. Удаление — `git worktree remove` без `--force`, ветка — `git update-ref -d <ветка> <база>`:
  удаляется, только пока указывает на базу. Любая ошибка — worktree остаётся.
- **После run-а:** Done, Error, Timed out — процесс Session закрывается (Node остаётся, Resume возможен), чистый
  worktree удаляется. Needs you — Session отдаётся человеку (`becomeAttended`), worktree остаётся.
- **Строка run-а** хранит `base` (sha) и `offline`; `worktree` и `branch` обнуляются, когда worfy удалил worktree;
  оставшиеся значения — «worktree kept».
- **Политика не открылась** — исход Error, worktree убирается: run без политики не идёт.
- **Модель:** у Vendor-а со списком моделей (Codex) точный id сверяется со списком; где списка до Session нет (Claude
  Code), берётся точный id записи. Псевдоним, который теперь ведёт к другому id, снимает согласие (`dropConsent`).
- **Новый вид пункта `model-not-available`:** таблица требует пункт, а список видов Ticket-а его не называет.
- **Пункт без Project-а:** ядро внимания уже держит пункты с `projectId: null` (Limits, Health) — Schedule, чей
  Project пропал, поднимает пункт Machine-ы и встаёт на паузу `{kind:'project'}`.
- **Без дублей:** пока run ведёт Session, её собственные пункты внимания и уведомления молчат (`isRunSession`); после
  отдачи человеку — снова идут.
- **Перезапуск (ADR-0108):** `afterRestart(scheduleId, line, resume | null)`. Session run-а продолжается только с
  заново открытой политикой run-а: run открывает её для того же worktree и id run-а и отдаёт `resume` запуск
  `scheduleLaunch` — unattended, с `judgePush` и `WORFY_SCHEDULED_RUN`. `canvasRunResume` продолжает Session на её
  Node (`NodeSessions.resumeScheduled`) и шлёт ей текст продолжения. Без `resume`, без worktree в строке или Project-а,
  с политикой, которая не открылась, или продолжением, которое упало, — Interrupted с уведомлением. Обычное продолжение
  continuity.ts стартовало бы её attended, в bypassPermissions и без hook-а на push, поэтому `live-sessions.ts` не пишет
  записи о Session, которую ведёт run (`isRunSession`), и continuity.ts её не продолжает. Отданная человеку Session
  снова получает запись. Зовёт Ticket 05.
- **`gh pr new`** — псевдоним `gh pr create` в `gh`: hook run-а спрашивает и о нём, а Product Session его тоже не
  пускает (`product-guard.ts`).
- **Timed out:** `timeOut()` прерывает turn и завершает run; отсчёт 2 часов и минуты — Ticket 05.
- **`WORFY_SCHEDULED_RUN`** добавляет `scheduleLaunch` в окружение политики запуска — оно доходит до агента в любом
  режиме, и в Off. После отдачи человеку живой процесс держит переменную до следующего старта.
- **Project на паузе** (worfy-polish 183) здесь не проверяется — это Ticket 05.

Осталось: остатки `schedule-tmp` после падения worfy по-прежнему никто не убирает (замечание Ticket-а 13); вызов из
приложения и папку `noHooks` даёт Ticket 05. Граница варианта (г): hook читает команду
лексически, скрипт, который зовёт git сам, пройдёт; на Codex push держит только Ticket 15. Страница feature-ов не
менялась: поведение приложения прежнее, run ещё не подключён; документация — Ticket 12.
