# 0115 — Гарантии Harness держат hook guard и `land`, а не текст правил: что держит каждый и что описано, а не закрыто
Дата: 2026-11-29. Статус: принят.

Epic `worfy-harness-guarantees`, Ticket 12; spec — [`.scratch/worfy-harness-guarantees/spec.md`](../../.scratch/worfy-harness-guarantees/spec.md),
принят владельцем 2026-11-28 вместе с ответами Q1–Q7 (раздел «Вопросы владельцу»). Критика —
[`docs/product/critic/worfy-harness-guarantees-2026-11-28.md`](../product/critic/worfy-harness-guarantees-2026-11-28.md)
(Reorder; возражения 1–3 приняты). Сделано Ticket-ами 02–10 (PR #2341, #2386, #2380, #2398, #2392, #2353, #2345, #2390,
#2391); факты о входе hook-ов Claude Code и Codex — spike, Ticket 01 (PR #2340).

**Контекст.** Зелёный gate, зелёный `ci-ok` и вердикт review верны, пока агент не может подправить то, что их выносит.
До этого Epic-а это держалось на тексте prompt-ов и на вопросе разрешения. Открыты были четыре пути (spec, «Проблема»):
агент правил файлы, которые его судят (workflow CI, scope-скрипты, Quarantine, hook-и Harness), — guard читал только
Bash; агент мог слить PR мимо условия merge (`gh pr merge --admin`, merge через API, push в main branch) и записать
отметку `review` сам; в `bypassPermissions` и в Codex Full access hard deny Approval policy
([ADR-0098](0098-approval-policy.md)) не видел ни одного запроса; Harness, который не загрузился, ничего не держал, и
никто об этом не говорил.

**Решение.** Гарантии переезжают из текста в две детерминированные проверки: hook guard (`harness/hooks/guard.mjs`),
который Claude Code и Codex зовут на каждый вызов инструмента в любом permission mode, и `land` (`harness/bin/land`),
который проверяет diff PR перед merge. Q1 (а): закрыть механизмами, обход мимо лексического guard-а — описать.

1. **Путь проверки (Verification path) — один список.** `harness/lib/verification-paths.cjs`: defaults Harness для любого
   Project-а (`.github/workflows/**`, `.github/actions/**`, `CLAUDE.md`, `AGENTS.md`, `.claude/**`, `.codex/**`,
   `.mcp.json`) и поле Profile-а `verification.paths`, которое только добавляет. Разрешение даёт trail Ticket-а — раздел
   `tickets.trail_section` файла Ticket-а на вершине base branch, а не на ветке и не на merge-base: PR не выдаёт
   разрешение себе сам, а documents PR, который расширил trail после того, как ветку отрезали, действует без rebase
   (возражение 2 critic-а). guard и `land` читают trail одним helper-ом, `harness/lib/ticket-trail.cjs`.

2. **Что держит guard.** Matcher PreToolUse — `Bash|apply_patch|Edit|Write|MultiEdit|NotebookEdit`; файловый tool
   проходит разделы 4 и 5, shell-команда — все.
   - Раздел 4: Subagent пишет путь проверки, только если trail его Ticket-а его называет; ветка без Ticket-а, Ticket
     не на base branch и дерево ревью на detached HEAD — отказ со следующим шагом. Главная Session не отказывается:
     её PR идут через `land`. Тот же раздел отказывает Subagent-у `ticket mark`, а любой Session агента —
     `profile-set` полей, от которых зависит условие merge (`verification.*`, `workflow.ci_check`, `workflow.pipeline`,
     `workflow.merge`, `workflow.ci`, `workflow.ci_batch_run`, `tickets.root`, `worktree.base`). Сбой чтения или
     предел 8 s пропускает вызов: путь проверки ещё раз проверит `land`.
   - Раздел 5: запись и удаление в защищённых областях — тех же, что hard deny Approval policy (`~/.claude`, `~/.codex`,
     секреты и rc-файлы home, `~/Library`, `%APPDATA%`, данные worfy, Harness home), прямая запись в `.git/hooks/` и
     `.git/config`, команды настроек ОС (`os-settings`) и загруженный скрипт, который запускает shell (`run-download`).
     Q2 (в): Session без человека (`WORFY_UNATTENDED=1`) и любая Session Codex получают отказ, ручная Session Claude
     Code — `ask`, который Claude Code задаёт человеку и в `bypassPermissions` (spike 01, пункт 4). Codex `ask` от hook-а
     не принимает, поэтому на нём отказ и в ручной Session. Чтение не отказывается: агенты читают правила Harness.
     Открыты память Claude Code (`~/.claude/projects/*/memory/`), его планы (`~/.claude/plans/`), папки Card-ов и
     `TMPDIR` Session-а. Contract test `test/contract/guard-policy-parity.test.ts` держит список равным `roots.ts`.
   - Раздел 6: merge только через `land`. `gh pr merge <N>` агента проходит, только когда `land --check <N>` говорит
     «готов» (предел 18 s внутри 30 s hook-а); нет ответа — отказ: для merge guard при сбое закрыт. Всегда отказ:
     `--admin`, `--auto`, merge через REST и GraphQL, push в main branch и её удаление, force push без lease, `--mirror`,
     `--all`, запись commit status `review`, `check/*`, `deploy` и `owner` через `gh api …/statuses` и
     `ticket mark … owner` любой Session агента. `land` зовёт свой `gh pr merge` из node, этот вызов hook не видит.
   - Каждый отказ при `WORFY_GUARD_LOG` — строка JSON в файле Session; worfy задаёт переменную каждой своей Session и
     переносит строки в Journal Run-а (`guard-deny`), а Run history показывает блок Guard.

3. **Что держит `land`.** Draft не сливается. PR с путём проверки вне trail-а своего Ticket-а ждёт с причиной, которая
   называет пути. Q3 (а): PR, который дописывает путь проверки в trail любого Ticket-а, и PR без Ticket-а, который меняет
   путь проверки, ждут commit status `owner` success на своём head; запись в trail читается закрыто (папка, glob и
   brace считаются всегда). Отметку `owner` пишет только main-процесс worfy по щелчку владельца Allow verification
   change в виде PR (`src/main/github/owner-mark.ts`); `land` её никогда не пишет. Итоговый check CI — поле Profile-а
   `workflow.ci_check`. `land --check <N>` отвечает за один PR без state file (его зовёт guard),
   `land --verification <N>` — что значит отметка `owner` этого PR (его читает вид PR); оба ничего не пишут.

4. **Проверка при старте и на новой версии Claude Code.** Session, которой worfy дал Harness, а `system/init` не
   называет plugin `worfy` или называет его ошибку, показывает notice «Harness did not load». Часть `harnessHooks`
   driver-а Claude Code читает `get_hooks_listing`, и Autopilot на Claude Code без hook-ов PreToolUse и Stop Harness-а не
   стартует, как уже на Codex. Contract set без модели — настоящий Claude Code против stand-in Messages API, девять
   case-ов (`src/main/harness/contract/`; четыре из них — отказы guard-а: `git reset --hard`, запись в `~/.claude`, правка пути проверки
   Subagent-ом вне trail-а, `gh pr merge --admin`) — идёт в `pnpm test` на binary SDK и в Health на Claude Code копии worfy и
   терминала, один раз на пару версий Claude Code и Harness; провал — toast и красная строка. Платного eval-а на новой
   версии нет (Q6 (а)); ссылка на changelog — в строке Health (Q7 (б)).

**Что описано, а не закрыто.** По правилу соразмерности защиты ([ADR-0105](0105-pr-reply-only-on-the-users-click.md),
«Последствия»): угроза, для которой нужны права самого агента, описывается.

- **Обход скриптом.** guard лексический: скрипт, который сам пишет файл или зовёт `gh` и `git`
  (`node -e "…writeFileSync…"`), путь за переменной, которую guard не прочёл, shell, который читает скрипт из heredoc или
  stdin, — проходят. Для путей проверок вторая проверка есть — `land` при merge. Для защищённых областей и для merge
  мимо `land` скриптом её нет.
- **Сбой guard-а открывает проход** в разделах 4 и 5 (нечитаемый Profile, git, который не ответил, предел времени,
  исключение внутри раздела). Для merge и записи статусов guard при сбое закрыт. Hook, который не работает совсем,
  ловит contract set и notice при старте; между обновлением Claude Code терминала и строкой Health guard в терминале
  может молчать.
- **Память Claude Code открыта.** Агент может записать в `~/.claude/projects/*/memory/` текст, который прочтёт следующая
  Session. В Session без человека эту запись закрывает Epic `worfy-memory`, Ticket 02; guard этого Epic-а исключение
  сохраняет (решение владельца 2026-11-28, Q14 темы `claude-projects-parity`).
- **Отметка `owner` тем же токеном.** Агенты работают токеном владельца: скрипт, который guard не читает (или `curl`
  мимо `gh`), может записать commit status `owner` сам. Q5 (а): branch protection на GitHub не меняется — обязателен
  только `ci-ok`, администратор может сделать push в аварии ([ADR-0083](0083-ci-ok-on-every-pr-is-the-merge-condition.md),
  пункт 8).
- **Слабее в трёх видах Project-а.** В Silent mode trail читается из файла Ticket-а в Workflow folder, а не из base
  branch. Project из нескольких репозиториев и Profile без шаблона `tickets.branch` раздел 4 не проверяет вовсе; `land`
  их PR проверяет.
- **Мелкие пределы раздела 6** (merge в фоне до push в той же команде, `profile-set` полей `tickets.branch`,
  `tickets.path`, `tickets.trail_section`, GraphQL `updateRef`, `createCommitOnBranch`, `deleteRef`, merge без
  `--match-head-commit` и другие) перечислены в шапке раздела 6 `harness/hooks/guard.mjs`.

**Последствия.**

- Честная правка пути проверки ждёт documents PR, который допишет путь в trail, и щелчка владельца на нём. Отказ guard-а
  называет этот шаг, а Run history показывает, сколько таких отказов было.
- guard тратит время на вызов: до 8 s на чтения раздела 4, до 18 s на `land --check` перед merge, внутри 30 s hook-а.
- PR, который поднимает версию SDK, краснеет на contract set, если новый Claude Code сломал Harness.
- Main-процесс worfy делает четвёртую запись на GitHub — commit status `owner` по щелчку.

**Что меняется в прежних ADR.** Датированные поправки в `## Amendments`:
[ADR-0067](0067-pipeline-in-profile-and-sha-bound-agent-marks.md) (commit status `owner` и кто пишет отметки),
[ADR-0083](0083-ci-ok-on-every-pr-is-the-merge-condition.md) (`land` читает пути проверок и draft; GitHub не меняется),
[ADR-0094](0094-vendor-seam.md) (часть `harnessHooks` у Claude Code),
[ADR-0098](0098-approval-policy.md) (hard deny в guard-е в любом режиме),
[ADR-0105](0105-pr-reply-only-on-the-users-click.md) (пункт 4: четвёртая запись main),
[ADR-0005](0005-worfy-own-state-inventory.md) (папка `guard-log/`),
[ADR-0107](0107-workflow-read-from-main-branch.md) (пункт 6: `land --verification` новой записи в `.git` не делает).

## Considered Options

- **Только описать и закрыть дешёвое** (Q1 (б): draft в `land` и `--admin` в guard-е) — отклонено: эти пути ломают
  верность вердикта (зелёный CI, VERIFIED, merge), а не только безопасность, и агенты идут по ним без злого умысла.
- **Защищённые области: отказ везде, и в ручных Session-ах** (Q2 (а)) или **только без человека** (Q2 (б)) — выбрано
  среднее (Q2 (в)): spike 01 показал, что `ask` в `bypassPermissions` доходит до человека.
- **Каждый PR с путём проверки ждёт владельца** (Q3 (б)) — отклонено: таких PR два десятка в неделю; владелец смотрит
  только расширение trail-а. **Без шага владельца** (Q3 (в)) — отклонено: trail мог бы расширить сам агент.
- **Trail на merge-base** — отклонено (возражение 2 critic-а): ветка implementer-а старше documents PR-а, который
  расширил её trail, и `land` ждал бы rebase и нового run-а CI.
- **Требование отметки `owner` в Ticket-е 04** — перенесено в Ticket 10 (возражение 1 critic-а): иначе PR ждали бы
  отметки, которую ещё нечем написать.
- **`enforce_admins` и обязательный статус `review` на GitHub** (Q5 (б)) — отклонено: агенты работают токеном
  владельца, обязательный статус тот же токен может записать, а `enforce_admins` закрыл бы аварийный путь владельца.
- **Платный eval на каждой новой версии Claude Code терминала** (Q6 (б)) — отклонено: бесплатный contract set
  отвечает, держит ли Harness свои hook-и; что агент делает после отказа, проверяет платный eval по своему графику.

## Amendments

- **2026-12-03 — пункт 3: третий вид PR, который ждёт отметки `owner`** (worfy-polish 185; решение владельца 2026-11-29
  «при merge перепроверять старые записи», что считать подтверждением — решение оркестратора 2026-12-03). PR, который
  меняет путь проверки по записи trail своего Ticket-а, ждёт отметки на своём head, если PR, который внёс эту запись на base
  branch, отметки `owner` не имел. Причина: запись, которая пришла раньше своего пути в `verification.paths`, без срока
  разрешала его менять. PR записи — тот, что GitHub называет для последнего commit-а base branch, который внёс её в файл
  Ticket-а; все такие слитые PR должны иметь отметку; нет PR-а или нет ответа — PR ждёт. По списку путей того дня запись не
  подтверждается: `land` с PR #2391 (2026-11-29) просит отметку у добавленной записи, которая уже путь проверки; запись, влитая мимо
  него, старой копией `land` или его собственным documents PR, отметки может не иметь, и PR, который меняет путь по
  ней, ждёт одного щелчка.
  Правило действует и в Project-е из нескольких репозиториев; Ticket-ы вне репозитория (Silent mode) не спрашиваются.
  «Добавленная запись» — та, которой нет в trail-е fork point-а или вершины base branch. `land --verification` называет
  такую запись в поле `predates`, строку о ней показывает вид PR.
- **2026-12-07 — пути проверки (Verification path) и отметка `owner` отменены** (решение владельца 2026-12-07;
  Ticket [`worfy-polish` 231](../../.scratch/worfy-polish/issues/231-убрать-пути-проверки-из-harness.md) — Harness,
  `worfy-polish` 232 — приложение). По опыту тестеров и своему владелец решил: «Allow verification change» пользы не
  несёт, функция по большей части раздражает; контроль над файлами проверок остаётся на совести и контроле пользователя.
  Пункт 1 отменён целиком, вместе с его частями в пунктах 2–4 и поправкой 2026-12-03 выше.
  Что убрано:
  - `land` больше не ждёт commit status `owner` и не проверяет пути проверки: нет ожидания пути вне trail-а, PR без
    Ticket-а, расширения trail-а и записи trail-а старше пути (`predates`); нет режима `land --verification` и примечания
    `verification paths: …` в строках `land`.
  - guard: раздел 4 в части путей проверки и правило записи trail-а (rule id `verification-path`,
    `verification-path-no-ticket`, `verification-path-detached`, `ticket-trail-edit`); `owner` убран из правила
    `status-marks` (запись commit status `owner` и `ticket mark … owner`). Файловый tool теперь проходит только раздел 5.
  - `harness/lib/verification-paths.cjs` и поле Profile-а `verification.paths` (`bin/profile`, `profile-rules.cjs`,
    `profiles/README.md`, `draft.schema.json`); Profile, в котором поле ещё записано, читается без ошибки, поле
    пропускается. `profile-set` больше не держит поля `verification.*`.
  - `harness/lib/ticket-trail.cjs` удалён; `ticketOfBranch`, который нужен `land --check`, перенесён в
    `harness/lib/tickets-place.cjs`.
  - Case contract set-а `guard-verification-trail`: в наборе восемь case-ов, отказов guard-а среди них три.
  - В приложении (Ticket 232): кнопка Allow verification change, запись `owner` main-процессом и показ поля в Edit profile.

  Что остаётся как было: раздел 5 guard-а (защищённые области) целиком; отказ Subagent-у в `ticket mark`
  (`ticket-mark-subagent`); отказ любой Session агента в `profile-set` полей условия merge (`profile-set-merge-fields`,
  без `verification.*`); отказ в записи commit status `review`, `check/*`, `deploy`; merge только через `land`
  (раздел 6); остальные условия merge `land` — draft, `review`, `ci-ok`, Check-и, Code story, красный main branch,
  documents only. Строки «Отметка `owner` тем же токеном» и «Слабее в трёх видах Project-а» в разделе «Что описано, а не
  закрыто» и первая строка «Последствий» больше не действуют.
- **2026-12-16 — пункт 2: агент предлагает поле условия merge, но не пишет его** (Epic `worfy-profile-proposal`,
  решение D6 его [spec](../../.scratch/worfy-profile-proposal/spec.md); Ticket
  [06](../../.scratch/worfy-profile-proposal/issues/06-текст-guard-подсказка-land-и-amendment-adr-0115.md)). Session в
  приложении worfy может предложить одно из шести полей — `workflow.ci_check`, `workflow.merge`, `workflow.ci`,
  `workflow.ci_batch_run`, `worktree.base`, `tickets.root` — через tool `profile_propose` server-а `worfy-canvas`.
  Предложение ничего не пишет: оно становится запросом permission этой Session, карточкой с ответами Accept и Decline.
  Запись — только клик владельца Accept; тогда main-процесс пишет поле через `bin/profile-set`: `--check` по schema,
  затем `--set --expect <fingerprint>`, так что Profile, изменённый после показа карточки, не перезаписывается. Сам
  `profile-set` этих полей агенту по-прежнему запрещён (`profile-set-merge-fields`, id тот же); `workflow.pipeline` и
  целые объекты `workflow`, `tickets`, `worktree` не предлагаются. Основание — ADR-0098
  ([`0098-approval-policy.md`](0098-approval-policy.md), «Почему режим не в Profile»): настройка, которая разрешает
  агенту больше, не лежит там, где агент её сам переключит. Здесь агент её не переключает: ответить на карточку может
  только человек, ни approval policy, ни режим permission, ни Always allow на неё не отвечают. Текст отказа guard-а для
  шести полей и подсказка при ответе `land` «names no workflow.ci_check» называют `profile_propose` условно — «если
  он у этой Session есть»: Harness ставится и без приложения, и там у Session нет `worfy-canvas`.
