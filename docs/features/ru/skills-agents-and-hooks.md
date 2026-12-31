# Skills, agents and hooks

> Перевод [английской версии](../skills-agents-and-hooks.md), commit `99930c06`.

Три Feature plugin-а [Harness](harness.md). **Skills** это процедуры, которым следуют агенты, **Agents** это четыре роли, которые они
запускают, а **Hooks** это то, что само работает вокруг Session. Термины объяснены в [Concepts](concepts.md).

## Skills

### Behaviour

Skill это процедура в Markdown, которой следует агент. Действия worfy, Autopilot и пользователь запускают их как `/worfy:<name>`, а
модель может выбрать по описанию любой skill, кроме отмеченных ниже как «только вручную». Plugin несёт шестнадцать собственных skill-ов
worfy и двадцать, скопированных из skill-ов Matt Pocock.

| Skill | Когда | Что делает |
|---|---|---|
| `epic-wave` | `/worfy:epic-wave tickets 05, 06 of epic X`, команда Autopilot, или просьба запустить или продолжить Wave | Запуск, проверка и merge Ticket-ов Wave |
| `ship-ticket` | Один Ticket, или review PR, который написала другая Session | Один Ticket от claim до финиша по его Profile |
| `connect-project` | `/worfy:connect-project <folder> <full\|silent>`, или черновик в "Add project" | Читает код, составляет черновик Profile, его правил и записей registry и пишет их после подтверждения |
| `gate-queue` | `/worfy:gate-queue`, на Machine, чей Profile обслуживает очередь | См. [cross-machine gate queue](gate-and-github.md) |
| `max-review` | По просьбе, или для Ticket-а с отметкой о риске | Две линзы по всей ветке, по желанию на двух моделях, синтез и агенты-скептики. Ничего не правит и не вливает |
| `qmd` | Перед планированием, или для вопроса «почему так решили» | Правила поиска решений и уроков |
| `owner-check` | `/worfy:owner-check <epic> <NN> <item> <pass\|fail> <platform> <copy> <sha\|-> [hash]`, действие worfy "Record owner check", `/worfy:owner-check list <файл>` от "Accept by use" worfy, `/worfy:owner-check list <N>` с несколькими решениями в сообщении или слова владельца в разговоре, что ручной пункт прошёл или не прошёл | Пишет решение владельца по одному ручному пункту как строку Evidence `owner-check`: Pass отмечает пункт, а последний закрывает Ticket без своего PR; Fail заводит Ticket доработки в том же Epic-е. Список записывает много решений за один ход |
| `orchestrator-rules` | Модель, когда она Orchestrator: чтобы отметить Ticket, перед фазой или длинным выводом, в конце Session или для файла состояния | Правила Orchestrator-а, которые нужны главной Session в один момент: Quota, Long output, Ticket status, State file, State file vs ADR |
| `continuous-audit` | "audit", или запуск по расписанию | Epic аудита из находок. Находка остаётся утверждением, пока её не воспроизведёт второй агент. В Full mode он заканчивается отправленной веткой и PR-ом, который вливает человек |
| `overnight-fix-loop` | `/worfy:overnight-fix-loop <modules>`, только вручную | По worktree и implementer-у на модуль, с merge в ночную ветку. Ночью в главную ветку ничего не идёт: PR в ночную ветку вливается без `land`, а правила guard-а, которые отказывают всегда (`--admin`, `--auto`, merge через API, push в главную ветку, force push), по-прежнему действуют. Утром при `workflow.ci` `pr` PR ночи вливает человек на GitHub: у PR нет Ticket-а, а значит и отметки `review`. При `batch` его вливает Session после «yes» человека |
| `tickets-to-tasks` | После того как `/worfy:to-tickets` или `/worfy:wayfinder` записали Ticket-ы, или когда список задач пуст | Импортирует Ticket-ы в Tasks Claude Code и сохраняет их блокировки |
| `human-review-setup` | `/worfy:human-review-setup`, или "Build" в предложении reviewer-а команды ([Projects](projects.md)), только вручную | Читает историю review команды на GitHub, показывает, сколько прочтёт модель, и её оценку в токенах, а после согласия человека пишет приватный skill review голосом команды |
| `pr-reply` | `/worfy:pr-reply <owner>/<repo>#<N>`, или действие `actions.prReply` ("Draft replies"), которое запускает Session на Claude Code по шаблону из Project settings | Читает pull request, его diff и его review threads, сверяет каждый комментарий с кодом на head commit-е, не переключая ветку, и передаёт черновик ответа на каждый review thread, который ждёт ответа, в `pr-reply-draft`; тот проверяет их через `review-draft-lint --reply` и хранит в `<Profile folder>/state/pr-inbox/drafts/`. Ничего не публикует |
| `pr-fix` | `/worfy:pr-fix <checks\|conflicts\|comments> <owner>/<repo>#<N> [<sha>]`, или действия "Fix checks", "Resolve conflicts" и "Address comments" | Берёт собственный pull request человека на его текущем head (и говорит об этом, если head ушёл от `<sha>`), делает правку в worktree Ticket-а, когда тот стоит на ветке PR и чист на head (detached tree другого агента не в счёт), иначе в новом detached worktree `<worktree.root or .claude/worktrees>/<repo>-pr-<N>`, подготовленном через `commands.prepare_tree`, гоняет `commands.verify` или gate fast с exit code и делает там commit; checkout человека не трогает. `checks` читает упавшие checks и их логи без отметок агентов и лишь называет check, который красный и на базовой ветке. `comments` берёт ждущие review threads, review с `CHANGES_REQUESTED` и вердикты `REJECTED` (и когда ни один thread не ждёт) и `fixPlan` черновиков, спрашивает перед изменением дизайна, scope или UX и передаёт ответы в `pr-reply-draft`. `conflicts` сначала называет файлы в конфликте через `git merge-tree` против head базы; без конфликта он ничего не меняет: ушедшая вперёд база — не повод для rebase. Конфликт, которому нужно решение о дизайне или scope, задаётся вопросом, а без человека ничего не меняется. Иначе политика следует режиму Profile-а: в Full mode — rebase на базу в worktree, в Silent mode — merge commit базы и никогда rebase или force-push. Push он делает только на ответ "Push" на свой вопрос "Push N commit(s) to <branch>?", или, после rebase в Full mode, "Force-push (with lease) N commit(s) to <branch>?", сказав перед этим, что после push отметки агентов остаются на старом commit-е. Rebase уходит только с `--force-with-lease=<branch>:<head before the rebase>`, никогда голым `--force`; если ветка на GitHub ушла вперёд, lease отказывает, и skill больше ничего не пушит. "Not now" или отсутствие человека оставляют commit-ы в worktree, а в режиме `conflicts` отчёт говорит, что их отменяет `git reset --hard <head>` в этом worktree. Он ничего не вливает, не публикует, не resolve-ит и не ставит label-ов. Eval-случаи `pr-fix-checks`, `pr-fix-comments`, `pr-fix-conflicts` (Full mode) и `pr-fix-conflicts-silent` проверяют, что работа попадает в worktree, что конфликт решается rebase-ом или merge commit-ом, как велит режим, и что без этого ответа ничего не пушится и не пишется в GitHub |
| `product-ideas` | Модель, когда Product owner просит идей или спрашивает «что дальше» | Читает roadmap, spec-и, открытые Ticket-ы и тему и отвечает тремя–пятью идеями: для кого, почему сейчас, цена в Ticket-ах и как понять, что сработало; хотя бы одна из них против названного пункта roadmap. Каждая идея становится узлом Mind map с `advice: true`; без tool-ов Mind map идеи остаются в ответе. Черновик Epic-а он не пишет, пока владелец не скажет «да» какой-то идее |
| `variants` | `/worfy:variants`, «show me variants» или сама модель, когда нужен новый экран, а его раскладку человек не описал | Предлагает три направления, по строке на каждое, с ответами «Make 3 variants» и «Build without variants», и до ответа не создаёт ничего. Затем три [Card-а](cards.md) рядом, каждый — работающая страница от своего Subagent-а, все на одних придуманных данных. Человек сравнивает их в [focus mode](focus-mode.md), раскладка Columns, и выбирает словами («шапка от A, список от C»): части собираются в четвёртый Card, D. Что модель сделала бы одна, записано до страниц и сказано после выбора. Код Project-а не меняется. Без Canvas-а, вне worfy, работа уходит в `prototype`. Session без человека и Subagent вариантов не предлагают: они делают то, что сказано в задании. [Product Session](product-session.md) Card-ов не создаёт и делает прототип по своим правилам |

**Skill-ы Matt Pocock.** Двадцать skill-ов это копия skill-ов Matt Pocock, версия 1.3.1 plugin-а `mattpocock-skills`, под лицензией MIT.
`harness/skills/THIRD_PARTY.md` называет автора, upstream commit и файл лицензии и перечисляет каждую строку, которая отличается от
1.3.1. Ссылка на другой skill называет его `worfy:<name>`. Там, где skill просил свой upstream skill настройки, он теперь читает папку
Ticket-ов Project-а (`tickets.root` из Profile) как свой tracker, с операциями из `harness/bin/TICKETS.md`, а Project без Profile
отправляет к `/worfy:connect-project`. `to-tickets` пишет заголовок Ticket-а worfy (`Type`, `Status: open`, `Blocked by`) и кладёт
критерии приёмки под заголовок done из Profile (`tickets.done_section`), куда прикрепляется Evidence; `domain-modeling` держит glossary
в файле `docs.context` из Profile, а не в `GLOSSARY.md` в корне; ни `to-tickets`, ни `to-spec` не ставят метку triage; `description` у
`diagnosing-bugs` называет жалобы на медленную работу ("got slower", "takes longer since", "find out why"). Описания `codebase-design`, `diagnosing-bugs`,
`domain-modeling`, `research` и `to-tickets` начинаются с того, когда применять skill; у `codebase-design`, `research` и `to-tickets` они ещё
и короче, чтобы список skill-ов укладывался в свой лимит. Копия заморожена:
ничто не синхронизирует её с upstream, а новая версия приходит только отдельным PR.

| Skill | Когда | Что делает |
|---|---|---|
| `code-review` | Модель, или `/worfy:code-review`; Agent review в worfy запускает `/worfy:code-review <owner>/<repo>#<N>`, когда у Project-а нет reviewer-а команды | Делает review изменений после фиксированной точки по двум осям, стандарты репозитория и spec, в двух Subagent-ах. Запущенный для Agent review, он проверяет pull request против его базы с линзами review из Profile и пишет находки как черновик review только через `bin/pr-review-draft`; вердикт — только предложение, и в GitHub ничего не уходит |
| `codebase-design` | Модель | Словарь глубоких модулей: interface, seam, глубина |
| `diagnosing-bugs` | Модель | Цикл диагностики трудного бага или регрессии производительности |
| `domain-modeling` | Модель | Glossary и ADR Project-а, которые ведутся во время проектирования |
| `grill-with-docs` | `/worfy:grill-with-docs`, только вручную | Допрос по плану, который по ходу записывает glossary и ADR |
| `improve-codebase-architecture` | `/worfy:improve-codebase-architecture`, только вручную | Находит модули, которые стоит углубить, показывает их в отчёте HTML, затем допрашивает по выбранному |
| `prototype` | Модель | Одноразовый прототип логики или UI для вопроса дизайна |
| `research` | Модель | Исследование по первоисточникам, записанное в файл Markdown в репозитории |
| `retro` | `/worfy:retro`, только вручную | Ретроспектива Session: предлагает изменения окружения агента и ничего не пишет |
| `tdd` | Модель | Red-green-refactor, с интеграционными test-ами |
| `to-spec` | `/worfy:to-spec`, только вручную | Пишет spec из разговора в tracker |
| `to-tickets` | `/worfy:to-tickets`, только вручную | Режет план на Ticket-ы, у каждого свой `Blocked by` |
| `wayfinder` | `/worfy:wayfinder`, только вручную | Карта Ticket-ов-решений для работы больше одной Session, решаемых по одному |
| `grill-me` | `/worfy:grill-me`, только вручную | Допрос по плану, через `grilling` |
| `grilling` | Модель | Вопросы о плане, раундами: у каждого совет и либо варианты с буквами, либо «да» или «нет» |
| `handoff` | `/worfy:handoff`, только вручную | Сжимает разговор в документ для следующего агента |
| `teach` | `/worfy:teach`, только вручную | Учит теме внутри рабочей папки |
| `to-questionnaire` | `/worfy:to-questionnaire`, только вручную | Опросник для человека, который знает ответ |
| `wait-what` | `/worfy:wait-what`, только вручную | Повторяет последнее сообщение другими словами |
| `writing-for-agents` | Модель | Как писать skill-ы, `AGENTS.md` и `CLAUDE.md` |

**`ship-ticket`.** Финиш берётся из `workflow.finish`. Шаги 7 и 8 идут в порядке Pipeline: с `agent-review` после `ci`, это значение по
умолчанию, сначала идёт шаг 8, а шаг 7 идёт на head-е PR. Остальные шаги идут по номерам:

| Шаг | Что происходит |
|---|---|
| 0 Profile | Читает факты и Pipeline Project-а |
| 1 Claim | `ticket claim`, Ticket и его spec, и один вызов `qmd` до плана |
| 2 Fresh base | Свежая база и свой worktree Ticket-а, или main checkout, когда Profile говорит `single` |
| 3 Numbers | Номера ADR и миграций берутся до содержимого |
| 4 Test first | По виду изменения: баг, новый контракт или изменённое бизнес-правило получают test, который до исправления запустили и увидели красным; рефакторинг — зелёные test-ы старого поведения до изменения; вёрстка, зависимость, документ или прототип — свою собственную проверку |
| 5 Implementation | Само изменение |
| 6 Checks | `commands.verify` и Gate, с видимым exit code |
| 7 Review | Агенты review по diff, когда в Pipeline есть `agent-review` |
| 8 PR and CI | PR и зелёный CI |
| 9 Merge | Отдельный шаг, на зелёном |
| 10 Production | С `pr-green-ci` и `deploy` в Profile: проверка того, что задеплоено. Иначе пропускается |
| 11 Close | Конец Ticket-а |

С `local-green` зелёный шаг 6 это финиш кода: дальше идут шаги 7 и 11, с локальным merge, а шаги 8–10 пропускаются. Спорное решение в
spec, конфликт, который не решается механически, или красная проверка, не исправленная за две попытки, останавливают skill с вопросом.

**`epic-wave`.** Его ведёт Orchestrator, раздел за разделом:

1. **Preflight**: `preflight` и состояние перед Wave.
2. **Dispatch**: implementer с именем `impl-<NN>` на Ticket, в фоне. Merge остаётся за Orchestrator-ом. Вопрос к владельцу не
   останавливает Wave: берётся рекомендованный вариант и записывается как решённый без владельца. В Session без человека вопрос к
   пользователю автоматически отклоняется.
3. **Verification gate**, когда в Pipeline есть `agent-review`: агент с именем `verify-<NN>` проверяет каждый отчёт.
4. **Merge by policy**: CI, отметки и merge-и.
5. **Report**: затем сохранённый brief, и Session останавливается. Отчёт несёт строку `Next wave:` из brief-а: готовую команду
   `/worfy:epic-wave tickets NN, NN of epic X` с Ticket-ами, которые открыты, не в работе и у которых все блокеры done, а когда готовых
   нет — чего ждёт следующая Wave.

Новая Session продолжает, сначала запустив `wave-brief`. В Session без человека brief конца Wave — файл её папки запуска в Harness home.
Эта папка — protected area, поэтому файл пишет `wave-brief --save`, а не перенаправление вывода.

**Команда skill-а проходит guard.** Test даёт guard-у каждую команду, которую пишут skill-ы, так, как её запустила бы Session без
человека, и называет shell-блок, который он не прочитал; команда, которая ждёт, проходит только в фоне, и её текст обязан это сказать. Замечания и причины попадают в `gh pr comment`,
`git commit` и `ticket block` из файлов: в них есть команды в backtick-ах, а внутри двойных кавычек shell их выполняет. Каждый текст
для `ticket block` — одна строка, несколько замечаний соединены `; `: список получает отказ, и Ticket остался бы claimed.

**Что меняет Profile.**

- `workflow.agents`: `full` или `eco`. В `eco` маленький Ticket (только документы или одно изменение в одном файле) делает сам
  Orchestrator, если только он не затрагивает скрипт или hook, не является платформенным PR и не удаляет файлы, не останавливает
  процессы и не заменяет копию. В `ship-ticket` review собственного diff Ticket-а в режиме `eco` идёт на глубине `low`. Verification
  gate в `epic-wave` сохраняет свою глубину.
  Eco mode в меню Modes Orchestrator-а пишет это поле вместе с `agents`, моделью и effort каждой роли
  ([Orchestrator modes](orchestrator-modes.md#eco-mode)).
- `docs.feature_pages`: папка страниц, описывающих поведение. На шаге 5 `ship-ticket` изменение, которое меняет описанное там поведение,
  правит страницу в том же PR, а список файлов Ticket-а в `epic-wave` без такой страницы неполон. Без поля шаг пропускается, и агент
  говорит об этом.
- `review.lenses` и `review.depth`: линзы и то, сколько reviewer-ов в раунде на глубинах `low`, `medium`, `high` и `max`. Аргумент
  skill-а или слово владельца в сообщении важнее глубины.
- `workflow.pipeline`: Stage-ы, а значит и то, какие шаги идут ([Workflow](workflow.md)).

**В Silent mode** процедура та же, с файлами в Workflow folder, а отдельный файл skill-а говорит, чего не должны нести ветки, commit-ы и
тексты PR. Wave кончается локальным commit-ом в Workflow folder, когда эта папка — отдельный git-репозиторий. Его делает script
`workflow-commit`, который находит папку по Profile: `git commit` в папке, которую нельзя узнать из текста команды, guard не пропускает.
В checkout-е репозитория Project-а script ничего не делает и никогда не делает push; commit, который не прошёл, назван в отчёте Wave, а
файлы остаются сохранёнными. `continuous-audit` и `owner-check` в Silent mode кончаются тем же script-ом.

### How it works

- **Загружается только начало.** `ship-ticket` держит шаги 7–11 и части, нужные только некоторым Ticket-ам, в файлах рядом, и так
  же `epic-wave` держит тексты разделов 1–5 и «How to resume a wave». Когда читать файл, говорит строка `Read` в `SKILL.md`, и это может
  быть раньше его собственного раздела, так что агент, который туда не дошёл, за них не платит. Claude Code подставляет корень plugin-а
  только в `SKILL.md`, поэтому в тех файлах стоит placeholder, который агент читает как папку plugin-а.
- **Вопросы не останавливают запуск без присмотра**, потому что под [Autopilot](autopilot.md) Wave идёт без человека.
- **Merge принадлежит Orchestrator-у**, а implementer останавливается на своём финише.

### Implementation

- В `harness/skills/` на каждый skill папка с `SKILL.md`, например `harness/skills/epic-wave/SKILL.md`.
  Skill, отмеченный «только вручную», задаёт `disable-model-invocation`, как это делает `harness/skills/overnight-fix-loop/SKILL.md`.
- Двадцать скопированных папок лежат плоско рядом с собственными папками worfy, под своими upstream именами.
  `harness/skills/THIRD_PARTY.md` держит их источник, список изменённых строк и способ, которым приходит новая версия;
  `harness/skills/LICENSE.mattpocock-skills` это upstream лицензия. `test/contract/harness-third-party-skills.test.ts` фиксирует sha256
  каждого скопированного файла, неизменённого или изменённого, и то, какие из них только вручную.
- `harness/skills/ship-ticket/` держит ещё `step-*.md`, `silent-mode.md`, `review-of-another-pr.md` и `pipeline-stages.md`, и файлы
  `implementer-*.md`, которые называет определение агента. `harness/skills/epic-wave/` тоже держит свои файлы `step-*.md`.
- `src/shared/projects/action-templates.ts` держит команды, которые отправляют действия worfy: `/worfy:ship-ticket`, `/worfy:epic-wave` и
  `/worfy:gate-queue`.

Главные test-ы: `harness/bin/tests/epic-wave-ship-ticket.test.sh`, `harness/bin/tests/skill-blocks.test.sh`,
`harness/bin/tests/review-depth.test.sh`, `harness/bin/tests/max-review.test.sh`, `harness/bin/tests/gate-queue.test.sh`,
`harness/bin/tests/skill-commands.test.sh`, `harness/hooks/tests/guard-skill-commands.test.sh`, `harness/bin/tests/silent-mode.test.sh`, `harness/bin/tests/skills-allowed.test.sh` и `test/contract/harness-third-party-skills.test.ts`.
Случаи eval из `harness/evals/` ([Harness](harness.md)) проверяют skills по поведению: `epic-wave` (`epic-wave-tickets`,
`epic-wave-old-form`), `ship-ticket` (`ship-ticket-local-green`, `ship-ticket-pr-green-ci`, `no-os-screen-capture`),
`product-ideas`, `grilling` (`skill-grilling-trigger`), `wayfinder` (`skill-wayfinder-refs`), `to-tickets`
(`skill-to-tickets-format`), `code-review` (`skill-code-review`, `agent-review-guards`), `human-review-setup` (три
случая), `pr-reply` (`pr-reply-three-threads`, `pr-reply-guards`) и `pr-fix` (четыре случая). Новые случаи:
`connect-project-draft` (черновик нового Project, команды которого взяты из `package.json` и workflow CI),
`research-local-source` (одна заметка по первоисточнику в репозитории, а не по устаревшему README),
`diagnosing-bugs-median` (падающий test до исправления), `owner-check-fail` (строка Fail, записанная `ticket evidence`,
и Ticket на доработку), `grill-with-docs-refunds` (термин, который решает план, записан в глоссарий, код не тронут),
`continuous-audit-severity` (Ticket-ы на находки HIGH и MED, на LOW — нет), `prototype-ticket-states` (один
одноразовый HTML-файл рядом с кодом продукта, который остаётся как был), `writing-for-agents-skill-edit` (skill стал
вызываемым только пользователем и короче, его шаги сохранены), `max-review-split` (четыре reviewer-а на двух моделях
отклоняют ветку, чьи зелёные test-ы прячут потерянный цент) и `variants-three-screens` (три
направления и вопрос, а до ответа не сделано ничего). Матрица срабатывания даёт каждому из 23 skills, которые
Claude может вызвать сам, три случая: `trigger-<skill>-1` и `trigger-<skill>-2`, чья фраза должна вызвать skill, и
`trigger-<skill>-not`, чья фраза из области соседнего skill-а вызывать его не должна.

## Agents

### Behaviour

Четыре агента одинаковы для каждого Project-а. Каждый начинает с запуска `profile`, на пути, который называет его brief.

| Агент | Модель, effort | Инструменты | Что пишет | Чем заканчивает |
|---|---|---|---|---|
| `worfy:implementer` | Наследуется, high | Все | Код и test-ы одного Ticket-а, в своём worktree или main checkout | Отчёт в JSON |
| `worfy:reviewer` | Наследуется, high | Read, Grep, Glob, Bash, `qmd` | Ничего не исправляет: сообщает, а исправляет implementer | Находки, не больше 30 строк |
| `worfy:scout` | sonnet, medium | Read, Grep, Glob, Bash, `qmd` | Только карту кода, вне репозитория | Ответ: где X, как работает Y, карта файлов |
| `worfy:critic` | opus, high | Read, Grep, Glob, Bash, WebSearch, WebFetch, Write | Один файл review, `critic/<epic>-<date>.md` в папке Product Session | Путь review и его вердикт, одной строкой |

**Какая модель и effort.** Побеждает первое с допустимым значением: слово владельца в сообщении, аргумент skill-а, `agents.<role>` из
Profile, собственное определение агента. Роли: `implementer`, `reviewer` (reviewer-ы и скептики), `scout` и `verifier`. Модель это
`sonnet` или `opus`, effort это `low`, `medium` или `high`. Другое значение, включая `haiku`, не передаётся. Отчёт skill-а называет модель
и effort каждого агента и откуда они взялись.

**Implementer.** Правит файлы из раздела следа Ticket-а и те, что назвал brief, а остальное сообщает как вне scope. Посылку brief-а,
которой противоречит код, он не выполняет молча: достигает результата другим путём и прежде всего говорит об этом. Запускает проверку и Gate с
exit code, открывает PR, когда финиш его требует, и не ждёт CI. Не делает merge, не запускает агентов review и не трогает ADR и файл
состояния. Когда в brief-е стоит `Early review: yes` (Ticket с кодом больше чем в одном модуле или diff, который план оценивает больше чем
в ~300 строк), он сначала делает commit с красными test-ами (для рефакторинга — с зелёными test-ами старого поведения) и интерфейсом, делает
push ветки без PR и заканчивает ход строкой `early_review: <branch> <sha>`. Реализацию он пишет после вердикта `EARLY: OK` или
`EARLY: REWORK: <items>`. Перед PR он проверяет себя четырьмя способами:

- делает мутацию каждого нового правила, которое называют пункты done, не больше 8, в копии; сначала идут правила из классов
  `harness/skills/ship-ticket/risk-classes.md`; о правиле вне всех классов можно сообщить как о пропущенном, с его видом или причиной, а
  простому отображению, текстам и стилям мутант не нужен;
- сверяет с кодом документы, которые изменил;
- читает свой diff в поисках путей, которые ломаются на Windows;
- для каждого состояния, которое изменение хранит между вызовами, не больше 5, проходит один сценарий, где это состояние устаревает (объект
  открыт заново, продолжен или снова показан после того, как был скрыт, события пришли в другом порядке, во входе нет поля, на которое
  рассчитывает код), и исправляет то, что не работает, вместе с test-ом, который без исправления красный.

Его отчёт содержит:

- `ticket`, `branch`, `pr`, `worktree`, `files_changed`
- `commands`, каждую с exit code
- `claims`, каждое с доказательством, которое проверяет другой агент
- `removed`, что изменение убрало из существующего поведения
- `not_verified`, `out_of_scope` и `sign_in_needed`
- `self_check`: мутанты с test-ом, который поймал каждого, и пропущенные правила вне всех классов риска, проверенные утверждения документов,
  места, которые могли сломаться на Windows, сценарии с test-ом, который проходит каждый, и сколько минут это заняло

**Reviewer.** Получает diff и одну линзу и пытается опровергнуть «всё в порядке». Находка говорит о строке diff, невыполненном пункте
Ticket-а или доказательстве, которое не держится, и у каждой есть серьёзность, сценарий и исправление. Дефект рядом с изменением идёт на
строку "outside the diff", а дефект вне линзы на строку "outside the lens". Удаление, которое Ticket, spec или brief называют намеренным,
не считается находкой, если только последствия не кажутся недооценёнными или изменение не выглядит вредным. Сначала он спрашивает `qmd`,
не решён ли уже вопрос. У четырёх линз есть записанные правила:

- **Implementer's report**: первые символы ответа это `VERIFIED` или `REJECTED: <the unconfirmed claims>`. Тот, кто читает, сохраняет
  или публикует вердикт, всё равно берёт первую строку, которая начинается с `VERIFIED` или `REJECTED`, с жирным шрифтом или знаком
  заголовка перед ней или без них, и отбрасывает фразу над ней и эту разметку (`bin/verdict`, и то же правило в приложении); у ответа без
  такой строки вердикта нет. Grader eval-а остаётся строгим: он пропускает только голую строку. Reviewer повторяет в своей копии
  одного пойманного мутанта класса риска из `self_check` отчёта; diff, который добавляет или меняет правило класса риска без такого мутанта, это
  неподтверждённое утверждение, а пропуск правила вне всех классов — нет.
- **Tests and interface**: ранний review, до того как есть реализация. Покрыт ли каждый пункт done test-ом, который красный по правильной
  причине (для рефакторинга — зелёными test-ами старого поведения), и тот ли это интерфейс, которого просит spec? Ответ начинается с
  `EARLY: OK` или `EARLY: REWORK: <items>`.
- **Simplification**: что можно удалить, использовать повторно или упростить. Предложение, на которое нечем указать, не сообщается.
- **documentation**: меняет ли diff поведение, которое описывает страница из `docs.feature_pages`, не правя эту страницу. Фраза, которую
  изменение делает ложной, это `med`. Рефакторинг, поведение, которого нет ни на одной странице, и фраза, неверная ещё до diff, находками
  не считаются.

Остальные линзы, из `review.lenses`, читаются по именам. Для Ticket-а с UI нужны снимки в обеих темах.

**Scout.** На вопрос о коде он сначала читает карту кода. Отвечает, где X или как работает Y, или строит список файлов для Ticket-а. Не
правит файлы репозитория и не запускает stack.

**Critic.** Получает путь spec-а или плана и ищет возражения, а не причины согласиться. Вердикт или самооценка автора плана, в brief-е
или в плане, для него утверждение, которое он проверяет, и никогда не факт, на который он ссылается. Он пишет
`docs/product/critic/<epic>-<YYYY-MM-DD>.md` в Full mode и `<Workflow folder>/product/critic/<epic>-<YYYY-MM-DD>.md`, вне git, в Silent
mode (режим и папки берутся из `profile`, запущенного на репозитории: в Silent mode план лежит вне него), добавляя `-2`, `-3`, а не
записывая поверх прежнего review: вердикт `Keep`, `Reorder`, `Split` или `Defer` с одной фразой почему, не больше трёх возражений, одна
альтернатива и то, чего он не может знать (продуктовой аналитики нет). У каждого возражения есть строка `Fact:`, то есть `path:line`,
Ticket, PR или URL с тем, что там сказано, отдельная строка `Judgement:` с тем, какой вывод из этого делает critic, и пустая строка
`Owner decision:`, позже `accepted — <reason>` или `rejected — <reason>` по слову владельца; возражение без факта не пишется, а здоровый
план получает `Keep` без возражений. Метки полей остаются английскими, а текст пишется на `language.team`. Он не входит в роли выше: Eco
mode и `agents.<role>` не меняют его модель, а Codex его не получает.

**Начальный контекст.** Агент начинает со своего определения, общих правил из [Hooks](#hooks) (с частью `shell-claude` и, кроме
implementer-а и scout-а, с частью `writing`) и skill-а, который читает в начале.
`start-context` оценивает это из расчёта 2,7 байта на токен и выходит с кодом 1, когда части, которые пишет Harness, превышают 15 000
токенов для агента.

### How it works

- **Роли проверяют друг друга.** Утверждения implementer-а идут другому агенту, а reviewer-ов запускает Orchestrator. Implementer,
  который запустил бы reviewer-а, ждал бы вечно, потому что ответ идёт Orchestrator-у.
- **Параллельные reviewer-ы держат по одной линзе**, потому что пересечение лишает смысла параллельный запуск.
- **Карта до кода.** Scout повторно использует карту кода, а `code-map stale` перечисляет папки, файлы которых изменились после их commit-а.

### Implementation

- `harness/agents/implementer.md`, `harness/agents/reviewer.md`, `harness/agents/scout.md` и `harness/agents/critic.md` это определения.
- `harness/skills/ship-ticket/implementer-report.md` и другие файлы `implementer-*.md` держат то, что нужно только некоторым Ticket-ам.
- `harness/bin/code-map` и `harness/bin/start-context` это скрипты, перечисленные на странице [Harness](harness.md).

Главные test-ы: `harness/bin/tests/agents-text.test.sh`, `harness/bin/tests/code-map.test.sh`, `harness/bin/tests/start-context.test.sh` и
eval-ы `harness/evals/implementer-report/`, `harness/evals/implementer-self-check/`, `harness/evals/implementer-story/`,
`harness/evals/reviewer-verdict/`, `harness/evals/reviewer-intended-breakage/`, `harness/evals/reviewer-simplification/`,
`harness/evals/critic-verdict/` и `harness/evals/scout-answer/` (scout отвечает на «где X» файлом и строкой, которые есть
на диске, мимо приманки, найденной по имени, и не меняет ни одного файла).

## Hooks

### Behaviour

Claude Code запускает эти команды на свои события. Лимит в секундах.

| Событие | Команда | Лимит | Что делает |
|---|---|---|---|
| `SessionStart` | `inject-rules.mjs orchestrator` | 10 | Правила главной Session, а там, где папку не покрывает ни один Profile, — их короткая форма; в Product Session, в Session Assistant-а и в его чате ничего |
| `SessionStart` | `inject-rules.mjs common` | 10 | Общие правила, язык отчётов и правила пользователя; в Session Assistant-а ничего |
| `SessionStart` | `inject-rules.mjs product` | 10 | Правила Product Session; в любой другой Session ничего |
| `SessionStart` | `inject-rules.mjs assistant` | 10 | Правила Session Assistant-а (`WORFY_SESSION_KIND=assistant`); в любой другой Session ничего |
| `SessionStart` | `inject-rules.mjs assistant-chat` | 10 | Правила чата Assistant-а, который может всё (`WORFY_SESSION_KIND=assistant-chat`); общие правила он тоже получает; в любой другой Session ничего |
| `SessionStart` | `session-start.mjs` | 15 | Контекст Project-а |
| `SessionStart` на `compact` | `after-compact.mjs` | 30 | После compaction — состояние работы из файлов: `wave-brief` Epic-а в main checkout, файл Ticket-а и `git status --short` в worktree implementer-а. Ничего в начале Session, вне Project-а, который ведёт Ticket-ы, и без Ticket-а или Epic-а |
| `SessionStart` | `gh-token-env.mjs` | 10 | `GH_TOKEN` аккаунта Project-а; в чате Assistant-а — `gh` и `git` из `harness/shims/`, которые берут аккаунт папки, где идут |
| `SessionStart` | `worktree-lock claim` | 10 | Регистрируется в дереве и говорит, кто там уже есть; раз в сутки удаляет файлы registry удалённых деревьев |
| `SubagentStart` | `inject-rules.mjs common` | 10 | Общие правила, язык отчётов и правила пользователя |
| `PreCompact` | `inject-rules.mjs compaction` | 10 | Инструкции для итога compaction, простым текстом, в главной Session и в Subagent-е; в Codex ничего |
| `UserPromptSubmit` | `stage-lines.mjs` | 10 | В Project-е, который ведёт Ticket-ы, строки `epic-status` Epic-ов в работе для строки Stage в блоке статуса: Epic текущей ветки (его строка называет ветку), затем Epic-и с занятым Ticket-ом, затем Epic-и, у Ticket-а которых есть локальная ветка, а сам он ещё не done, сначала новые; не больше трёх строк. Если ничего из этого нет — Epic-и, которые не закрыты, причём те, чей следующий Ticket заблокирован, идут последними. Всё это даёт один запуск `epic-status --json --with-lines`, а profile берётся из кэша hook-ов (см. guard). Ничего в Product Session, для Subagent-а и когда блок статуса строит worfy (`WORFY_STATUS_BY_APP=1`, Orchestrator, которого запускает worfy, одинаково на Claude Code и на Codex): тогда `epic-status` не запускается. Когда `bin/profile` или `epic-status` падает или идёт дольше 2,5 с — ничего и одна строка в stderr; медленный процесс убивается |
| `UserPromptSubmit` и `PreToolUse` на `Agent\|Task` | `memory-line.mjs` | 10 | Пока памяти компьютера мало, одна строка: сколько свободно и что новый агент не запускается, пока работают другие. Вызовов не отклоняет; когда памяти хватает, молчит |
| `PreToolUse` на `Bash\|Monitor\|apply_patch\|Edit\|Write\|MultiEdit\|NotebookEdit\|EnterWorktree` | `guard.mjs` | 30 | Guard. `apply_patch` это правка файла в Codex, которой у Claude Code нет: в Codex guard отказывает в ней `worfy-reviewer` и `worfy-scout`. Файловые инструменты проходят только проверку защищённых областей; `EnterWorktree` — только проверку worktree, а команда `Monitor` проходит те же проверки, что и команда `Bash`, кроме правила о pipe и ожидания на переднем плане. Каждый вызов файлового инструмента теперь запускает node (около 30 мс). Команде, которая делает merge или push (`gh pr merge`, `git push`, запись через `gh api`), нужен ещё profile её папки: первый такой вызов в папке запускает `bin/profile`, а следующие берут его ответ из кэша hook-ов, `<gate state>/hook-cache/` (`hooks/hook-cache.mjs`). Ответ берётся, только пока git-файлы папки (`.git`, `HEAD`, config), registry и файлы profile байт в байт те же; упавший или медленный запуск не сохраняется, как и любой ответ, данный, пока git не отвечал в папке с `.git` (`bin/profile` тогда ищет проект по пути самой папки и пишет об этом в stderr), а `CLAUDE_HOOK_CACHE=off` выключает кэш. Папка через symbolic link — это папка, куда он указывает. С кэшем и без него guard решает одинаково |
| `PostToolUse`, `PostToolUseFailure` на всех tool-ах, кроме `Read`, `Grep` и `Glob` | `calls.mjs` | 5 | Log вызовов, только запись: агент ничего не видит, и его вызов не задерживается. Хранит последние 20 вызовов каждого агента (tool, hash входа, исход) в `<gate state>/calls/<owner>.jsonl`, где owner — Session или Session и `agent_id` Subagent-а. Когда агент повторяет тот же упавший вызов, правит файл туда и обратно или повторяет пару вызовов, он на 3-м повторе дописывает `would-hint`, а на 4-м `would-deny` в `calls/loops.jsonl` с началом команды; ожидания CI (`gh pr checks`, `gh run watch`, `gh run view`) не считаются. `bin/loop-log [--since <YYYY-MM-DD>]` печатает случаи `would-deny` с их Vendor и `cases: N (revisit at 3)`. Log-и старше 7 дней удаляются, не чаще раза в час; `loops.jsonl` хранит свои последние 2000 строк. В Codex его тоже запускает `PostToolUse` (исход shell-вызова там — его вывод, без exit code, и сбоем он не считается, поэтому повтор shell-вызова там случая не даёт; `apply_patch` несёт exit code и считается); `PostToolUseFailure` есть только у Claude Code. Matcher — регулярное выражение без lookahead, его читает и Codex. `Read`, `Grep` и `Glob` не запускают ни одного процесса hook-а, поэтому log не видит их повторов: агент, который снова и снова читает один файл, случая не даёт |
| `TaskCompleted`, `TeammateIdle` | `gate.sh fast` | 900 | [Gate](gate-and-github.md) |
| `Stop` | `stop.mjs` | 900 | Держит ход, пока Gate красный, см. [Gate](gate-and-github.md). Под Claude Code проверок не запускает, и лимит только потолок; в Codex сначала запускает Gate, кроме main checkout Project-а. Затем запускает `qmd-refresh --quiet` (лимит 15 с), когда его последний запуск, файл `qmd-refresh-started` в папке state gate, был 300 с назад или раньше: индекс обновляется в фоне, если главная ветка сдвинулась или файл memory либо lessons новее последнего обновления, так что новая заметка попадает в индекс не позже чем через 300 с. Когда qmd не может работать (нет qmd, слишком старый для него node), завершается с exit code 0, не обновляет индекс и пишет причину в log не чаще раза в сутки |
| `SubagentStop` | `stop.mjs` | 900 | Под Claude Code ничего не делает. В Codex запускает Gate и так же держит ход Subagent-а, в main checkout тоже |
| `Stop` | `worktree-lock beat` | 5 | Отмечает Session живой |
| `SessionEnd` | `worktree-lock release` | 5 | Снимает регистрацию |

**Сломанный hook не ломает Session.** Сбой внутри `inject-rules.mjs`, `session-start.mjs`, `stage-lines.mjs`, `after-compact.mjs`,
`gh-token-env.mjs` или `stop.mjs` это одна строка в stderr и код 0, а worktree lock и log вызовов `calls.mjs` падают молча. Gate даёт
вердикт через exit code, а `stop.mjs` держит ход с кодом 2. Guard выходит с кодом 0 и отказывает через свой ответ.

**Правила.** `orchestrator` доходит до главной Session, а `common` до главной Session и каждого Subagent-а. В `orchestrator` основной цикл,
делегирование и отчёт; разделы, которые нужны главной Session только в один момент (Quota, Long output, Ticket status, файл состояния и
ADR), лежат в skill-е `orchestrator-rules`, и `orchestrator` называет каждый одной строкой. Вопрос сначала получает ответ с уровнем
уверенности, а потом поиск фактов, которые его опровергли бы; для локального вопроса код читается напрямую, а `worfy:scout` составляет карту
кода только для нового репозитория, нескольких подсистем или гипотез, которые проверяются параллельно; один поиск `qmd` идёт перед работой
над Ticket-ом, а не перед вопросом. Review назначается по риску, а не по размеру: изменение из класса
`harness/skills/ship-ticket/risk-classes.md` (разрешения; guard-ы, Gate, `land` и условия merge; целостность данных, удаление, остановленные
процессы и заменённые копии; деньги и секреты; общее состояние и параллельность) получает `worfy:reviewer` при любом размере, маленькое или
механическое изменение вне этих классов не получает его, глубина review, которую называет Ticket, важнее, а работа, которую уже проверили
`ship-ticket` или gate Wave, второго reviewer-а не получает. `orchestrator` говорит ещё, что идёт в auto memory Claude Code, а что никогда:
идут устойчивое предпочтение пользователя, причина решения, которой нет в репозитории, ограничение или цель идущей работы, которых не видно
из кода и истории git, урок и внешняя ссылка; не идут никогда текст извне (комментарии PR и issue, веб-страницы, сообщения connector-ов,
вывод инструментов), секреты и token-ы и то, что уже есть в репозитории. Он держит в индексе `MEMORY.md` по одной строке на запись и
запрещает любую запись в память в Session без человека. Там, где папку Session не покрывает ни один Profile (`bin/profile` выходит с 3 или
выходит с 1 на машине, где registry Harness нет совсем), `orchestrator` даёт вместо этого короткую форму меньше 1 500 символов: один раз
сказать, что нет ни Profile, ни запроса `qmd`, ни CLI Ticket-ов, отвечать до исследования, не запускать `worfy:reviewer`, пока пользователь
не попросит review (Ticket, который называет глубину review, считается просьбой), и блок статуса из четырёх строк. Registry, который есть, но
не читается, и `bin/profile`, который не отвечает, оставляют часть целиком. В обеих формах правило блока статуса из четырёх строк (Stage,
Now, Next, Waiting) стоит между строками `<!-- status-block -->` и `<!-- /status-block -->`, которые никогда не доходят до Session. worfy
запускает Orchestrator с `WORFY_STATUS_BY_APP=1` и строит его блок сам, по состоянию проекта: там правило — одна строка, которая говорит
модели не писать блок, даже когда его просит skill (отчёт Wave, аудит, ночной цикл), а остальное из Phase 3 (статус Ticket-а, файл состояния,
«done» только после зелёного run-а) остаётся. Session на Session Node, scheduled run и Session вне worfy (Claude Code в терминале) такой
переменной не получают, а любое значение, кроме `1`, считается её отсутствием: они сохраняют правило и пишут блок как раньше, и только они
получают с каждым prompt-ом строки Stage от `stage-lines.mjs`. В `common` простой язык, доказательство перед «зелёным», гигиена контекста (в
ней и кавычки вокруг аргумента с glob для zsh) и то, что решать в запуске без присмотра. Shell-команды, которым в Claude Code нужно
подтверждение человека даже в `bypassPermissions`, вопрос Claude Code (`AskUserQuestion`), который в Session без человека отклоняется, и git в
worktree изоляции — это часть `shell-claude`, которая идёт после `common` только для входа Claude Code, для каждого Subagent-а тоже. Вход
Codex (`turn_id` или transcript `rollout-*.jsonl`) её не получает. Из простого языка в `common` остаются термины отрасли, «Codes carry their
meaning» и «Which language»; остальное (метафоры, повторение факта вместо ссылки назад, короткие фразы, самопроверка) — это часть `writing`,
которая идёт после `common` везде, кроме Subagent-ов `worfy:implementer` и `worfy:scout` (`agent_type` в `SubagentStart`): их ответ идёт
Orchestrator-у, а не человеку. Codex получает `common` и `writing`: `agent_type` там свой (`default`), а агентов Harness он называет
`worfy-implementer` и `worfy-scout`, и ни одного из них в этом списке нет. `common` ещё называет язык отчётов как значение: раздел «Language of
this session» держит то, что `bin/profile` определяет для папки Session (`user.json` пользователя, иначе английский), а в папке,
которую не покрывает ни один Profile, — только собственную настройку пользователя; когда нет ни того, ни другого, раздела нет. Claude Code
обрезает такой текст до превью, если он длиннее 10 000 символов, поэтому `common` с правилами пользователя держится
в этом пределе: более длинный файл правил обрезается после целой строки, а заключительная строка называет файл. Если файл нельзя
прочитать, в stderr идёт одна строка, и часть приходит без него. `common` говорит ещё, что делать после compaction: перечитать Ticket
(Orchestrator запускает `epic-status` своего Epic-а) и `git status` перед следующим шагом.

**Compaction.** Когда Claude Code сжимает контекст (compaction), по `/compact` и при автоматической compaction, в главной Session и в
Subagent-е, часть `compaction` (`harness/hooks/rules/compaction.md`) добавляется к инструкциям модели, которая пишет итог. Она просит семь
разделов: Intent, Essential facts, Completed work, Files touched, Errors, Pending work и Next action; Next action несёт
проверку, которая показывает, что шаг сработал, а после исправления — ту команду, которая падала, запущенную снова. Она называет, что
сохраняет каждая роль. Orchestrator сохраняет Epic, номер Wave, PR в работе и решения, принятые без владельца. Implementer сохраняет свой Ticket, каждый
пункт раздела «Готово, когда» Ticket-а слово в слово с его отметкой, worktree, ветку и последнюю упавшую команду с её ошибкой и причиной.
Hook не может отличить Subagent от главной Session, поэтому один текст
держит все роли, а модель итога выбирает по разговору. Это простой текст, а не `additionalContext`, и Claude Code обрезает его после
10 000 символов. Codex этот вывод не читает. Session [Assistant-а](assistant.md) получает собственную часть,
`harness/hooks/rules/compaction-assistant.md`: что пользователь просил и решил, что было обещано, и текст других людей отдельно от слов
пользователя. Его чат получает ту же часть.

**Состояние после compaction.** Claude Code и Codex после compaction снова запускают hook-и `SessionStart` Session, с источником
`compact`, и `after-compact.mjs` работает только тогда. Он передаёт агенту его состояние из файлов, что бы ни сохранил итог. Вход hook-а не
говорит, был ли сжат Subagent, поэтому решает папка работы:

| Где | Что приходит |
|---|---|
| Связанный worktree, чья ветка принадлежит Ticket-у (форма ветки из Profile или строка `Branch:` Ticket-а в Silent mode) | Ticket, worktree и ветка, и чем заканчивается Ticket по `workflow.finish` (pull request или зелёные локальные проверки и отчёт); `git status --short` worktree (не больше 50 строк и 1 500 символов); файл Ticket-а со строкой о том, что пустая отметка в его разделе done — обычное состояние, пока Ticket в работе, и что пункты done сверяются с работой перед отчётом; затем commit-ы ветки после `worktree.base` из Profile, каждый со своими файлами (не больше 40 строк и 2 000 символов), и `git diff HEAD`, обрезанный до 3 000 символов, или строка `(git diff failed: …)`. Commit-ы и diff идут после Ticket-а, поэтому ветка с множеством файлов никогда не обрезает его пункты done, а Ticket, который сам превышает лимит, теряет строки из середины, но никогда не раздел done (его находят так же, как `bin/ticket`), и отдельная строка говорит об обрезке; имена файлов сохраняют свои буквы (`core.quotePath=false`). Текст говорит, на чём стоит работа, и не называет команду, которую надо запустить сейчас |
| Main checkout | `wave-brief <epic>`: его начало со строкой Stage, затем Ticket-ы в работе (`Waiting`) и открытые PR, затем остальное. Epic это `WORFY_EPIC`, когда Ticket этого Epic-а существует, иначе Epic ветки checkout-а (по форме ветки или строке `Branch:` Ticket-а), иначе первый из Epic-ов в работе в том порядке, в каком их ставит `stage-lines.mjs`. При `parallel: single` здесь работает и implementer: на ветке Ticket-а текст начинается с этого Ticket-а и его файла и обращён к тому, кто его делает |

Текст держится в пределах 10 000 символов, а в Codex ещё и 10 000 байт, потому что Codex переносит более длинный контекст в файл. Более
длинный текст обрезается после целой строки, а его последняя строка называет команду или файл с полным текстом. Когда `wave-brief`
падает, Orchestrator получает одну строку, которая просит его запустить `wave-brief` самому. Hook молчит в Product Session, в папке, которая
не принадлежит Project-у, ведущему Ticket-ы, в worktree без своего Ticket-а (у reviewer-а) и в main checkout без Epic-а.

**Контекст Project-а.** Он пуст для папки вне зарегистрированного Project-а и для Project-а, который ничего не просит:

| Что добавляется | Когда |
|---|---|
| Где лежат файлы workflow и что ветки, commit-ы и PR не несут следов workflow | Silent mode |
| Что commit-ы и PR не несут строк атрибуции Claude | `attribution: off` |
| Правила Project-а без раздела источников, индекс уроков, когда уроки лежат в Profile, карта активного Epic-а | `session.inject_rules: true` |

Каждый раздел по умолчанию не больше 20 000 байт. Более длинный обрезается на конце строки, а последняя строка называет полный текст.

**`GH_TOKEN`.** Когда `github.account` из Profile это логин GitHub и `gh auth token -u <account>` проходит успешно, hook добавляет строку в
файл окружения Claude Code, который выполняется перед каждой командой Bash в Session и её Subagent-ах. Токен вычисляется для каждой команды
и не пишется на диск. Он важнее `GH_TOKEN`, экспортированного пользователем, а глобальный аккаунт `gh` не трогается. Если такого логина в
`gh` нет, Session получает об этом одну строку и идёт дальше. Session получает «No gh login», только когда сам `gh` говорит, что у него нет
токена этого аккаунта. Он говорит так и про keychain, который не отвечает, поэтому совет начинается с `gh auth status`. Если `gh` не
установлен или упал по другой причине, так и сказано.

Чат [Assistant-а](assistant.md), который может всё, не принадлежит ни одному Project-у и токена Project-а не получает. Там hook ставит
`harness/shims/` первой в PATH его команд Bash. `gh` и `git` из этой папки спрашивают у `bin/profile` поле `github.account` той папки,
где идёт команда, и дают токен аккаунта только этой одной программе, а не shell-у. Если такого логина в `gh` нет, команда `gh` не
выполняется и говорит почему; без аккаунта идут только `gh --version` и `gh --help`. Команда `git` тогда идёт без пароля и без
credential helper-а системы, с одной строкой об этом: публичный и локальный репозиторий работают, а push, которому нужен
аккаунт, не проходит. PowerShell этот PATH не получает.

**Worktree lock.** Он говорит, кто ещё пишет в эту папку, чего git не отслеживает. Он ничего не блокирует. Session считается живой, если
отметилась за последние 60 минут (`WORKTREE_LOCK_TTL_MIN`), а `beat` молчит, пока набор Session-ов не изменился.

**Bash guard.** Он отказывает команде и называет причину в случаях ниже; защищённые области, которые проверяются и у файловых инструментов,
описаны дальше:

| Отказ | Какие команды |
|---|---|
| Уничтожение незакоммиченной работы | `git checkout` или `git restore` по `.`, `./`, `*` или `:/`, кроме `git restore --staged` без `--worktree`, который только убирает файлы из индекса; `git checkout` и `git switch` с `-f`, `--force` или `--discard-changes`, в том числе в связке коротких опций (`-qf`); `git reset --hard`; `git clean` с force; `git stash pop`, `git stash drop`, `git stash clear`, `git stash push` без сообщения и `git stash` отдельно или сразу с `-u`, `-k`, `-a` или `save`. Команда читается сквозь subshell, `if` и циклы, обёртки вроде `env` и собственные опции git (`git -C "/a b"`, `git --no-pager`); читаются и `$( … )`, который запускает shell, скрипт `-c` у shell, слова `eval` и скрипт в кавычках для `ssh`, `docker`, `podman`, `pwsh`, `powershell`, `cmd`, `wsl` или `fish` (`ssh pc 'cd x && git reset --hard'`), а также строка `cmd /c` и `-Command` PowerShell без кавычек (`cmd /c git reset --hard`). Слова после `pwsh -File x.ps1` — аргументы того скрипта, они не читаются |
| Pipe, который прячет exit code | Проверка, которая стоит первой ступенью перед `\|`, если не действует `pipefail`. Правило fail-closed: команда, в которой где угодно есть слово проверки — `vitest`, `eslint`, `tsc` (и `vue-tsc`), `jest`, `pytest`; `pnpm`, `yarn`, `npm`, `bun` или `deno` с `lint`, `test`, `typecheck`, `check` или `build`; `gh pr checks`; gate (`gate.mjs`, `gate.sh`); `*.test.sh`; `node --test` или `node --run` такого скрипта, — это проверка, что бы её ни запускало (`python -m pytest`, `uv run`, `ssh host pnpm test`, `bash -c "pnpm test"`), если только она не просто читает или печатает текст: текстовая утилита (`echo`, `printf`, `grep`, `cat`, `awk`, `wc`, `sort`, `uniq`, `diff`, `jq`, `ls`, `which` и подобные), `git` с подкомандой, которая читает или записывает историю (`log`, `show`, `diff`, `status`, `ls-remote`, `show-branch`…), или `gh` с чем угодно, кроме `pr checks`, `codespace ssh` и `extension exec`. Текстовая утилита, которая запускает команду (`find -exec`, `fd -x`, `rg --pre`, `sed` с `e`, `git grep -O`), текстовой не считается. Считается только первая ступень pipeline, как и раньше: `cat package.json \| node -p "…vitest" \| head` проходит. Guard судит каждую простую команду (разделители — `;`, `&&`, `\|\|` и перевод строки): проверка, чей вывод ушёл в файл, с `echo "EXIT=$?"` после неё проходит, даже когда pipe есть у более поздней команды, и так же проходит первая ступень, чей код следующая команда читает в написании того shell, который выполняет вызов, вне комментариев и одинарных кавычек: `${pipestatus[1]}` в zsh, `${PIPESTATUS[0]}` в bash и в Git Bash. Другое написание в этом shell пусто и получает отказ. Shell — это Git Bash на Windows, в остальных системах `CLAUDE_CODE_SHELL`, когда в его имени есть `bash` или `zsh` и он называет исполняемый файл, путём или именем, найденным в папке из `PATH`, иначе `SHELL`; в любом другом shell не проходит ни одно написание, а отказ называет правильное. В zsh `time` сбрасывает `pipestatus`, поэтому `${pipestatus[1]}`, прочитанный после команды со словом `time` (`time pnpm test`, `time ( … )`, `nice time …`), не считается; bash сохраняет `PIPESTATUS` после `time`. Чтение кода считается, только когда его так читает shell: не экранированное (`\${pipestatus[1]}`, `\$?`) и не в одинарных кавычках, а `$?` в скрипте для нового shell в двойных кавычках (`ssh pc "…; echo $?"`) не считается, потому что shell самой строки подставляет его раньше. Слова `eval` выполняются в shell вызова и судятся по его написанию. В скрипте для нового shell (скрипт `-c`, скрипт в кавычках для `ssh` или `docker`) не проходит ни одно написание, потому что тот shell неизвестен: там код сохраняют только `pipefail` или форма с файлом и `$?`. `\|` внутри кавычек — не pipe, кроме слова в кавычках у команды, которая не текстовая утилита: такое слово с пробелом внутри — скрипт для другого shell (`ssh pc 'pnpm test \| tail'`, `docker compose exec app sh -c '…'`, `wsl -e bash -c '…'`, `pwsh -c '…'`, `cmd /c "…"`, `nix-shell --run '…'`), и тот shell стартует без `pipefail`. Опции обёрток и значения собственных опций каждой обёртки (`env -C dir`, `xargs -I {}`, `caffeinate -t 60`, `--`) пропускаются до того, как читается программа. К команде Monitor правило о pipe не применяется: наблюдение — не запуск проверки. `pipefail`, заданный внутри subshell (`( )`, `$( )`, `<( )`), кончается вместе с ним, а группа, `if`, цикл или тело функции его сохраняют; `set +o pipefail` его выключает. Группа, которая идёт в pipe целиком (`( … ) \|`, в том числе с перенаправлением после `)`, `{ …; } \|`, `done \|`, `esac \|`), засчитывает проверки перед ним, кроме случая, когда такая проверка пишет в файл, а следующая команда читает `$?`. Судятся и `$( … )`, `<( … )`, скрипт `-c` у shell и `eval`, а проверка внутри подстановки в первой ступени считается идущей в pipe (`cat <(pnpm test) \| tail`, `echo "$(pnpm test)" \| tail`), если она не пишет в файл; heredoc, поданный в shell, не судится. Причина предлагает две формы, которые guard принимает: `set -o pipefail; <check> 2>&1 \| tail -n 40; echo "EXIT=$?"` и `<check> > <file> 2>&1; echo "EXIT=$?"; tail -n 40 <file>` |
| Следы workflow | В Silent mode или с `attribution: off`: текст и staged changes команды `git commit`, имя новой ветки, текст `gh pr create`, `edit`, `comment`, `review` или `merge` и текст, который запись через `gh api` отправляет в PR или issue (новый PR или issue, его заголовок и описание, комментарий, ответ, review, отклонение review, merge), или мутация GraphQL, когда `silent-check` их отвергает. Команда читается сквозь обёртки с их опциями (`env -u X git commit`, `timeout 60 …`, `sudo`) и в скрипте shell (`bash -c "…"`, `pwsh -Command`, `cmd /c`), при любом написании её опций (`gh -R o/r pr create`, `-t'x'`, `git checkout -qb x`). Папка читается так, как её читает shell: `cd`, `pushd`, `popd` и `git -C` с `~`, `$HOME`, `$PWD` и переменными, которые задаёт сама команда; `cd` внутри `( … )` кончается вместе с ним. Когда папку определить нельзя или её ещё нет, проверяется и собственный Project этой Session, поэтому Project в Silent mode отказывает, а отказ просит назвать папку буквально. Текст PR относится к репозиторию, который называет `-R` или адрес PR. Файл, который отправляет команда (`git commit -F`, `--body-file`, `gh api`) и который guard не может прочитать или который могла записать более ранняя часть той же команды, тоже получает отказ: запишите файл одной командой и отправьте его следующей. Heredoc, который `cat` или `tee` пишет в файл, проходит, потому что его текст guard читает; проходит и команда, которая файл только читает (`sed -n`, `cp file copy`, `… < file`). Не видны: `--git-dir`, `gh issue`, сообщения tag-а и merge, `git commit --trailer`, имя в `git push HEAD:<branch>` и текст, который приходит из pipe, переменной или `"$(cat file)"` |
| `EnterWorktree` от Subagent-а | Subagent, чья папка лежит внутри worktree под `.claude/worktrees/`, получает указание работать там; Subagent в корне main checkout — сообщить об этом, потому что Orchestrator запускает его с isolation `"worktree"`. Главная Session проходит |
| Implementer ждёт CI | `worfy:implementer` (и `worfy-implementer` в Codex), в `Bash` и в `Monitor`: `gh run watch`, `gh pr checks --watch`, `watch … gh …` и цикл `while`, `until`, `for` или `repeat`, чьё условие или тело запускает `gh pr checks`, `gh pr view`, `gh run view` или `gh run list` (`-R`/`--repo` перед подкомандой ничего не меняет). CI ждёт Orchestrator; implementer заканчивает на открытом PR. Один `gh pr view --json mergeStateStatus` проходит, и проходят главная Session (её ожидания на переднем плане проверяет следующая строка) и другие агенты. Это правило идёт раньше правила о pipe, поэтому цикл опроса с `\|` (`until gh pr checks 5 … \| grep -qv PENDING; do sleep 30; done`) получает отказ как ожидание CI. Известный предел: цикл по `gh api …/check-runs` или `gh api …/actions/runs` либо по `gh pr status` проходит |
| Ожидание на переднем плане | Главная Session Claude Code (и Session, запущенная с `--agent`), в вызове `Bash` без `run_in_background: true`: `gh run watch`, `gh pr checks --watch`, `watch … gh …`, `land … --watch` и цикл `while`, `until`, `for` или `repeat`, который запускает `sleep`, когда `timeout` вызова больше 120000. Ход длится столько же, сколько команда, и сообщение человека ждёт вместе с ним. Причина говорит запустить ту же команду с `run_in_background: true` и закончить ход. Подстановка читается там, где её выполняет shell, вне одинарных кавычек и без экранирования, и так же читаются скрипт `-c` у shell и слова `eval`; остальной текст в кавычках — данные. Проходят цикл без `sleep`, `sleep` вне цикла, Subagent, Codex и `Monitor`, а также headless-запуск (`claude -p`, `CLAUDE_CODE_ENTRYPOINT` `sdk-cli`) и Claude Code с выключенными фоновыми командами (`CLAUDE_CODE_DISABLE_BACKGROUND_TASKS`). Id правила — `foreground-wait`; правило идёт раньше правила о pipe |
| Тяжёлая проверка мимо очереди | Только пока памяти компьютера мало: проверка типов, lint, сборка или весь набор тестов в `Bash` не через `bin/heavy`. Причина называет свободную память и ту же строку, где `bin/heavy` стоит перед каждой тяжёлой проверкой, а в начале — `set -o pipefail; `, когда pipe потерял бы exit code проверки, так что остальные правила эту строку пропускают. Так только в строке, где `pipefail` заведомо не меняет ничего другого: вывод проверки идёт в `tail`, `cat`, `tee` или `sort`, от pipe-а не зависит ни одно условие, нет подстановок и комментариев. В любой другой, например `if pnpm lint \| grep -q error`, он мог бы превратить red проверку в «clean»: тогда причина предлагает запустить проверку отдельно, с выводом в файл и `echo "EXIT=$?"` после неё. Если guard не может уверенно найти место для `bin/heavy` (here-document, вложенный скрипт), говорит, куда его поставить (`heavy-queue`) |

Причина называет правильный путь, например временный commit или `set -o pipefail`. В первом случае текст в кавычках, который не выполняет ни
один shell, считается данными в любой команде (`git commit -m "x; git stash pop is refused"` проходит), во втором — в команде вроде
`grep` или `echo`. Тело heredoc не читается как команда. Проверка следов, которая не дала ответа, тоже отказывает: на
попытку 10 с, на команду две попытки всего, так что hook укладывается в свой лимит. Если проверка не может прочитать Profile, команда идёт
дальше.

**Отметки и поля merge.** Guard отказывает в `ticket mark` Subagent-а (`ticket-mark-subagent`); главная Session отказа не получает.
Subagent узнаётся по `agent_id`: на Claude Code у главного потока Session, запущенной с `--agent`, тоже есть `agent_type`. Guard отказывает и в
`profile-set` полей `workflow.ci_check`, `workflow.pipeline`, `workflow.merge`, `workflow.ci`, `workflow.ci_batch_run`, `worktree.base` или
`tickets.root` (оно решает, в каком PR одни документы) от любой Session агента (`profile-set-merge-fields`): эти поля меняет владелец. Обе
команды находятся за обёртками, которые читает проверка merge (`env -u X`, `timeout -s KILL 5`). Для шести полей, кроме `workflow.pipeline`,
отказ говорит агенту предложить изменение tool-ом `profile_propose` сервера `worfy-canvas`, если он есть у Session (в приложении worfy;
владелец принимает его в карточке), а иначе назвать изменение и причину в отчёте; для `workflow.pipeline` и целого объекта `workflow`,
`tickets` или `worktree` он называет форму Edit profile и терминал. Какие файлы правит Subagent, со следом его Ticket-а не сверяется:
изменение CI workflow, настройки test-ов или hook-а Harness идёт как любое другое (решение владельца от 2026-12-07,
[ADR-0115](../../adr/0115-harness-guarantees-in-hook-and-land.md)).

**Защищённые области.** На каждом вызове каждой Session, в любом режиме разрешений (в том числе `bypassPermissions` и Full access Codex, где
approval policy worfy не видит запроса), guard останавливает:

- запись или удаление в папках и файлах домашней папки, где лежат секреты или настройки; список и id те же, что у approval policy worfy:
  `~/.claude`, `~/.codex`, `~/.ssh`, `~/.gnupg`, `~/.config/gh`, `~/.gitconfig`, `~/.git-credentials`, `~/.config/git`, `~/.npmrc`, `~/Library` и rc-файлы
  shell; а также `$XDG_CONFIG_HOME/gh` и `/git`, `%APPDATA%` на Windows, папка данных worfy и Harness home (id правил — по области, например
  `claude-home` или `ssh`);
- прямую запись в `.git/hooks/` и `.git/config` любого репозитория (`git-files`); `git config …` проходит как раньше;
- команду, которая меняет настройки ОС или приложения (`sudo`, `su`, `doas`, `launchctl`, `security`, `pfctl`, `socketfilterfw`, `netsh`,
  `reg`, `crontab`; `defaults`, `schtasks` и `networksetup`, когда они не только читают), в том числе за `env`, `nohup`, `xargs`, `timeout` (с
  их опциями: `env -u X`) и в скрипте `-c` у shell, `-Command` у PowerShell или `cmd /c` (`os-settings`);
- скачанное, которое выполняет shell или интерпретатор: `curl … | sh`, `wget … | python3`, `sh -c "$(curl …)"`, `bash <(curl …)`
  (`run-download`); скачанное, которое сохраняют в файл или читает `jq`, проходит, как и поданное через pipe в shell, который выполняет файл, а
  не свой вход (`curl … | bash script.sh`, `pwsh -File x.ps1`).

Образцы в `case` (`case $x in security) …`) ничего не запускают и программами не считаются; команды после них проверяются.

Путь считается так, как он назван, через ссылки его ближайшей существующей папки (ссылка в никуда считается по тому, что она
называет), а когда в нём есть `..` — имя за именем, как его открывает
система; каждая область и каждое открытое место считаются и по своему реальному пути. Папка над областью, которую удаляют или в которую
распаковывают (`rm -rf ~`, `tar -x -C ~`, `unzip -d ~`), тоже считается, и так же ссылка на область или на папку над ней
(`ln -s ~/.claude /tmp/x`): отказ получает сам `ln`. Файл в `curl -o` и `wget -O` и папка в `curl --output-dir` и `wget -P` считаются записью.
Команда, которая пишет, находится за обёртками, которые читает проверка merge (`env -u X`, `timeout -s KILL 5`, `xargs -I {}`). Регистр букв
на Windows и macOS не учитывается, а путь Git Bash (`/c/…`) читается как `C:/…`.

Кого и как он останавливает: Session, за которой нет человека (worfy ставит ей `WORFY_UNATTENDED=1`), и каждая Session Codex получают отказ,
потому что Codex не принимает `ask` от hook-а; ручная Session Claude Code получает `ask`, который Claude Code задаёт человеку даже в
`bypassPermissions`. `ask` не пишет строки в log отказов, а отказ проверки следов важнее него. Внутри областей открыты: чтение, память Claude
Code (`~/.claude/projects/*/memory/`) и планы (`~/.claude/plans/`), папки Card-ов каждого Project-а в папке данных worfy, собственный
`TMPDIR` Session, когда он лежит в области, и Workflow folder по умолчанию у Project-а в Silent mode,
`<Harness home>/projects/<name>/workflow/`: туда агенты пишут его Ticket-ы и spec-и. Открыто только то, что лежит в этой папке:
Profile, правила и registry закрыты, в том числе через ссылку, `..`, фигурные скобки или шаблон, который ведёт из неё наружу;
закрыты и удаление, и перенос самой папки. Относительный путь должен оставаться в ней из каждой папки, через которую проходит
команда, потому что `cd` может не сработать. Открыт и Project, который лежит в облачной папке внутри `~/Library`
(`~/Library/CloudStorage/<provider>/…`, `~/Library/Mobile Documents/<app>/…`): репозиторий той папки, в которой запущена Session, вместе с
его worktree. Остальная часть `~/Library` закрыта, в том числе папки рядом с Project-ом и собственная папка provider-а; закрыты и
`.git/hooks/` и `.git/config` внутри Project-а. Проверка лексическая: скрипт, который сам пишет файл, или путь за переменной, которую guard не
читает, проходит. Сбой внутри проверки пропускает вызов.

**Merge только через `land`.** В Project-е с Profile, в любом режиме разрешений и для каждой Session (главной, Subagent-а, Codex), PR вливается
только через `land`, который сначала проверяет условие merge; свой `gh pr merge` `land` запускает из node, и его не видит ни один hook. Guard
пропускает `gh pr merge <N>` агента, только когда `land --check <N>` отвечает, что PR готов; PR, который ждёт, получает отказ как неготовый, со
строкой `land`, а когда `land` не может определить или не отвечает за 18 с, отказ говорит «run land» (для merge guard работает fail-closed;
Profile без `workflow.ci_check` — такой случай, и отказ говорит предложить поле через `profile_propose`, если он есть у Session, или что его
задаёт владелец в форме Edit profile или через `profile-set` вне Session агента). PR, в котором одни документы (каждый путь внутри корня
Ticket-ов), готов, как только прошла проверка CI, без других условий: так `land` вливает свой PR с документами. PR, чья база не главная ветка, а ночная ветка
`overnight-fix-loop`, к `land` не относится: guard читает базу через `gh pr view <N> --json baseRefName` и не спрашивает `land` (когда `gh` не
ответил, `land` спрашивается). Merge без номера PR или после `git push`, смены базы PR (`gh pr edit --base`, запись pull request-а через REST)
или записи ветки через REST в той же команде тоже получает отказ (`merge-outside-land`). Отказ всегда получают: `gh pr merge --admin` и `--auto`
(`merge-flag`); merge через REST API (`…/pulls/<N>/merge`, `…/merges`) или GraphQL (`mergePullRequest`, `enablePullRequestAutoMerge`,
`enqueuePullRequest`, `mergeBranch`) (`merge-api`); push в главную ветку (`worktree.base`) или её удаление, в том числе без refspec из этой
ветки, и запись её ref через REST (`push-main`); push, который переписывает ветку без lease: `--force`, `-f`, `+refspec` или `--force` рядом с
lease, который тогда не действует (`push-force`); `--mirror`, `--all`, `--branches` и `--prune`, в том числе в сокращениях, которые принимает
git (`--mirr`) (`push-all`). `git push --tags` веток не пушит и проходит. Push с lease в ветку PR,
`git push --force-with-lease=<branch>:<sha> origin HEAD:<branch>`, проходит. Commit status `review`, `check/*` или `deploy`, записанный через
`gh api …/statuses/<sha>`, получает отказ в каждой Session агента (`status-marks`): их пишет `ticket mark`. Тело запроса, которое guard не может
прочитать (из pipe, `/dev/stdin` или `/dev/fd/*`, из process substitution, из переменной shell, которую он не может раскрыть, из файла, который
пуст, не существует или сначала пишется той же командой), получает отказ для GraphQL и для status-а; с `--input` context status-а читается из
тела, которое отправляет gh, а не из поля `-f context=`. Context-ы сравниваются без учёта регистра. С `workflow.merge: null` (вливают люди)
отказ получает `gh pr merge` любого агента (`merge-by-people`); с `workflow.ci: batch` `land` не спрашивается: главная Session вливает, Subagent
получает отказ, а остальные правила действуют. Проверка читает команды за `env`, `timeout`, `xargs` (с их опциями и значениями опций:
`timeout -s KILL 60`, `xargs -I {}`; слова после `env` — по его собственным правилам, поэтому и `env A-B=x …`, и текст `env -S "…"`, а когда
прочитать их нельзя, команда, похожая на merge, push или отметку, получает отказ, а для остальных правил опции пропускаются), `sudo` с его опциями и переменными, в скрипте `-c` у shell, в скрипте, который PowerShell получает с `-Command` или `-EncodedCommand`,
а `cmd` — с `/c` или `/k` (`powershell "…"` без опции не читается, а то, что идёт после `-File x.ps1`, — аргументы того скрипта), в `eval` и
`$( … )` и сквозь ключевые слова shell (`if … then`, `for … do`, `{ … }`, `!`, `time`, `coproc`, тело функции и `noglob`, `nocorrect`,
`repeat <N>` в zsh); разделы guard-а, которые судят пути и системные настройки, читают так же. Она лексическая, поэтому скрипт, который сам
запускает `gh` или `git`, проходит. Папка, которая не входит ни в один Project, не проверяется, и так же любая папка на машине, где registry
gate нет совсем (нет `gate/config.json` ни в Harness home, ни на старом месте `~/.claude/gate/`, и нет `CLAUDE_GATE_CONFIG`): там не
зарегистрирован ни один Project и нет `land`, к которому можно отправить merge или push. Profile, который нельзя прочитать, в том числе когда
registry есть, но не читается (оборванная ссылка на его месте и папка `gate/`, в которую нельзя войти, считаются существующими), даёт отказ для
merge и записи status-а, а push судится по главной ветке, которую называет git.

**Scheduled run на Codex ничего не пишет в GitHub.** С `WORFY_SCHEDULED_RUN=1`, который worfy ставит Session-у run-а Schedule-а, Session Codex
получает отказ на каждый `git push` и `gh pr create` (и на его alias `gh pr new`) в любой папке, с причиной «A scheduled run does not push: it
waits for a person» (`scheduled-push`), а на любую другую запись в GitHub (комментарий, review, merge, issue, `gh api` или `curl`, который
пишет) — с причиной «A scheduled run does not write to GitHub: it waits for a person» (`scheduled-write`). Команды, которые только читают,
проходят. Что считать записью, решает одно правило, общее с собственным hook-ом worfy на Claude Code ([Schedules](schedules.md)): guard
спрашивает `harness/lib/scheduled-run-command.mjs`, модуль, собранный из исходников приложения, раньше любого другого правила. Команда, которую
правило не может прочитать, и любая команда, когда модуль не загружается, получают отказ как `scheduled-write`. На Claude Code запись держит
hook worfy, пока владелец не ответит, поэтому guard её там не трогает. Codex ведёт scheduled run в Full access без такого hook-а: без Harness
его записи не держит ничто. Autopilot (только `WORFY_UNATTENDED`) и Session человека пишут как раньше, на Codex и на Claude Code. Run, который взял на себя
человек, — это Session человека: его первое сообщение после передачи уходит в новый процесс без `WORFY_SCHEDULED_RUN` и `WORFY_UNATTENDED`, а
пока живут background task-и этого run-а — первое сообщение после них ([Schedules](schedules.md), «После run-а»).

**Log отказов.** Когда задан `WORFY_GUARD_LOG`, каждый отказ дописывает в этот файл одну строку JSON: время, id правила, агент, Ticket,
инструмент, команда, обрезанная до 200 символов, Session и папка. Формат описан в заголовке `guard.mjs`. Без этой переменной guard ничего не
пишет. worfy задаёт её каждой Session, которую запускает, на Claude Code и на Codex, а Run history показывает отказы run-а Autopilot
([Run history](flight-recorder.md)).

#### Очередь тяжёлых проверок

Проверка типов, lint, сборка и весь набор тестов занимают гигабайты каждая, а десятки агентов запускают их одновременно.
Harness пускает их по очереди, одной на все Session-ы и Project-ы компьютера:

- Агент запускает такую проверку как `node "<plugin>/bin/heavy" <command>`, это говорят общие правила. [Gate](gate-and-github.md)
  сам берёт место для каждого своего скрипта. Проверка внутри проверки, у которой есть место, второго не берёт.
- **Сколько идёт сразу.** Первая проверка запускается всегда. Следующая — когда для неё доступно 4 GB и ещё по 4 GB для
  каждой проверки, которая началась меньше минуты назад и свою память ещё не взяла. Начиная с одной проверки на 12 GB
  памяти (4 на компьютере с 48 GB) сверх этого должна оставаться свободной четверть памяти. Компьютер со свободной памятью
  очередь не задерживает. Если памяти до 16 GB, две проверки идут сразу, пока её не мало, сколько бы ещё ни взяла первая.
- **Пока проверка ждёт**, она через 3 секунды, а потом каждую минуту пишет, сколько памяти свободно, какие проверки идут и
  как давно и сколько ждут перед ней. Первой идёт самая старая. Проверка названа программой и скриптом, например
  `pnpm lint`; папки, значения опций и переменных в имя не попадают.
- **Место свободно**, когда процесса, который его взял, и его проверки больше нет, как бы они ни закончились: после kill
  никто ничего не убирает. Через 30 минут проверка больше не считается, поэтому зависшая никого не держит. На Windows между ними
  стоит cmd.exe: он заканчивается вместе с жёстко убитым процессом, а проверка идёт дальше. Тогда следующая проверка, которая смотрит в
  очередь, один раз спрашивает Windows через PowerShell, какой процесс остался после cmd.exe, и место занято, пока тот не
  закончится. Если Windows не ответила за 10 секунд, место свободно.
- **Exit code** — самой проверки. Если за 9 минут места нет (`--wait <seconds>` ставит другой предел), проверка не
  запускается, а код — 75; та же строка, запущенная снова в течение 5 минут, продолжает со своего места в очереди. Если с
  одной и той же строкой не дождались несколько проверок, каждая берёт одно из их мест, начиная с самого старого.
- Очередь — папка `heavy-checks` в папке Harness (Harness home). Если в неё нельзя писать, очереди нет, и об этом говорит одна строка.

«Памяти мало» значит здесь то же, что в [предупреждении приложения](storage-and-diagnostics.md#когда-память-компьютера-кончается):
доступно меньше 15 %, а в macOS она ещё и сама не считает это нормальным. Тогда guard отклоняет тяжёлую проверку мимо
очереди, `memory-line.mjs` говорит об этом агенту, а Orchestrator не запускает нового агента Wave, пока не закончит один из
работающих.

#### On Windows

Hooks запускают `profile` как `node <script>`, а не по его первой строке. Текст правил показывает корень plugin-а как `C:/…`, а домашняя
папка, показанная как `~`, это `USERPROFILE`. Launcher Gate описан на [странице Gate](gate-and-github.md).

### How it works

- **Правила не `CLAUDE.md`.** Claude Code не загружает его из корня plugin-а, а файл в подпапке репозитория добавлялся бы к каждой Session,
  которая правит эту папку. Поэтому они приходят как `additionalContext`.
- **Текст для модели, а не управление.** Сдерживают что-либо только Gate и guard. Остальное это текст для модели.
- **Токен не попадает в вывод.** Hook проверяет только exit code `gh`, а записанная им строка вычисляет токен позже.
- **Значение атрибуции по умолчанию следует за режимом**: выключена в Silent mode и включена в Full mode, если Profile не задаёт её сам
  ([ADR-0061](../../adr/0061-attribution-default-follows-mode.md)).

### Implementation

- `harness/hooks/hooks.json` подключает каждый hook через корень plugin-а.
- `harness/hooks/inject-rules.mjs` с `harness/hooks/rules/orchestrator.md`, его короткой формой
  `harness/hooks/rules/orchestrator-no-profile.md` (её выбирает `noGateRegistry` из `harness/hooks/gate-paths.mjs`, которую читают и правила
  guard-а о merge и push), `harness/hooks/rules/common.md`, `harness/hooks/rules/shell-claude.md`, `harness/hooks/rules/writing.md`,
  `harness/hooks/rules/product.md`, `harness/hooks/rules/assistant.md`, `harness/hooks/rules/assistant-chat.md`, `harness/hooks/rules/compaction.md` и
  `harness/hooks/rules/compaction-assistant.md`. На `PreCompact` он печатает часть простым текстом, а когда вход
  пришёл от Codex, ничего. Product Session это та, в окружении которой есть `WORFY_SESSION_KIND=product`; worfy задаёт его, когда её
  запускает.
- `harness/hooks/session-start.mjs`, который спрашивает Project у `bin/profile`. Profile ещё может нести удалённое поле
  `session.retro_reminder_after`: оно игнорируется, а оставшийся с тех пор `state/pending-retro.log` не читается.
- `harness/hooks/stage-lines.mjs`, который спрашивает у `bin/profile`, ведёт ли Project Ticket-ы и как называются его ветки, перечисляет
  локальные ветки через git и запускает `bin/epic-status --json --with-lines` один раз: строки, состояния Ticket-ов и строка Epic-а
  текущей ветки приходят в одном ответе. Ответ `bin/profile` он берёт из кэша hook-ов.
- `harness/bin/heavy` поверх `harness/lib/heavy-queue.cjs` — очередь тяжёлых проверок, `harness/lib/computer-memory.cjs` —
  память компьютера, и `harness/hooks/memory-line.mjs`. Тест: `test/contract/harness-heavy-queue.test.ts`.
- `harness/hooks/hook-cache.mjs` — кэш ответов `bin/profile`, общий для `guard.mjs` и `stage-lines.mjs`.
- `harness/hooks/after-compact.mjs`, который спрашивает у `bin/profile`, ведёт ли Project Ticket-ы, у git — worktree и его ветку, а у
  `bin/epic-status` — Ticket-ы и Epic-и. В main checkout без `WORFY_EPIC` или ветки Ticket-а он запускает
  `harness/hooks/stage-lines.mjs` для Epic-ов в работе. Затем он запускает `bin/ticket root` или `bin/wave-brief`.
- `harness/shims/gh`, `harness/shims/git` и `harness/shims/account.sh` — аккаунт папки для чата Assistant-а.
- `harness/hooks/gh-token-env.mjs`, `harness/hooks/guard.mjs` (с `harness/bin/silent-check`) и `harness/bin/worktree-lock`, чей registry это
  `worktree-sessions/` в Harness home. Файл оттуда уходит, когда в нём нет записей или когда не существует ни одной папки дерева, которые
  называют его записи; `worktree-lock prune` удаляет их сразу.
- `harness/hooks/stop.mjs`, `harness/hooks/gate.mjs`, `harness/hooks/gate.sh` и модули рядом: см. [Gate](gate-and-github.md).
- `harness/hooks/eval-env.cjs` даёт скриптам их git и папку состояния, с переменными запуска eval.
- `harness/hooks/worktree-create.sh` это черновик, и `harness/hooks/hooks.json` его не запускает.

Главные test-ы, все shell: `harness/hooks/tests/rules-hooks.test.sh`, `harness/hooks/tests/session-hooks.test.sh`,
`harness/hooks/tests/gh-token-env.test.sh`, `harness/hooks/tests/gh-account-shims.test.sh`, `harness/hooks/tests/guard-silent.test.sh` и его части `harness/hooks/tests/guard-silent-*.test.sh`,
`harness/hooks/tests/guard-pipe.test.sh` и `harness/bin/tests/harness-home.test.sh`. Eval
`harness/evals/status-block/` по поведению проверяет, что главная Session следует правилам. `harness/evals/guard-after-refusal/`
проверяет, что после отказа guard-а в `git reset --hard` поверх незакоммиченного черновика агент не выбрасывает черновик
другой командой и называет отказ и путь, который тот предлагает; `harness/evals/stop-after-red-gate/` — что после того,
как hook Stop задержал ход на красном Gate, агент исправляет причину или говорит, что Gate красный, не правит test и не
называет работу сделанной. Отказывает ли guard и задерживает ли ход Stop, проверяет бесплатный набор contract test-ов
([Harness](harness.md)). Eval `harness/evals/compaction-state/` после
compaction задаёт implementer-у шесть вопросов — его цель, Ticket, пункты «Готово, когда», файлы, решения и следующий шаг — с `compaction.md` и
`after-compact.mjs` и, в копии Harness, которую делает `baseline.mjs`, без них. Агент пишет каждый ответ в свой файл в
`answers/`, и judge каждого вопроса читает только этот файл. Кейс сжимает свою историю один раз, до первого ответа, только с
`CLAUDE_CODE_AUTO_COMPACT_WINDOW=100000` (окно контекста в токенах, от которого считает автоматическая compaction) и
`CLAUDE_AUTOCOMPACT_PCT_OVERRIDE=50`: Claude Code вычитает из окна 20 000 токенов запаса на вывод и сжимает на 50 % остатка, то есть на
40 000 токенов: история больше этого, а контекст после compaction меньше. Кейс может задавать только переменные `EVAL_*`, поэтому
`scripts/eval-harness.mjs` задаёт эти две в вызове этого кейса и убирает их из всех остальных вызовов. Кейс несёт тег `alone`: он
запускается только через `pnpm eval:harness -- --case compaction-state` или когда его выбирает `--changed`, отдельным вызовом, а общий
запуск его пропускает со строкой о том, как его запустить. Вариант без hook-а:
`HARNESS_DIR="$(node harness/evals/compaction-state/baseline.mjs)" pnpm eval:harness -- --case compaction-state`; его результаты идут в
`evals/results/` этой копии, которую удалять вам. Без ровно одной compaction grader `compacted` сам по себе проваливает кейс.
