# 0098 — Approval policy для unattended Session-ов
Дата: 2026-11-06. Статус: принят.

**Контекст.** Autopilot ведёт Run через Session Orchestrator-а, запущенную unattended: человека нет, и до Epic-а
`worfy-auto-approve` любой запрос разрешения получал отказ сразу. Claude Code в `bypassPermissions` всё равно спрашивает
перед несколькими своими проверками (многострочный `zsh -c` с `rm`, `rm` по переменной, here-document); ночью такой
отказ ломал шаг Ticket-а, хотя команда оставалась внутри worktree. Перепись прошлых ночей (Ticket 01, spec
`.scratch/worfy-auto-approve/spec.md`, «Данные прошлых ночей») нашла на Mac-е 10 отказов: 6 — проверки shell-команд Claude Code, 4 — AskUserQuestion.
Владелец принял
направление 2026-11-04: три исхода, жёсткий запрет, Shadow mode, строка Journal на каждое решение, утренняя сводка,
тот же ответ на Codex.

**Решение.**

1. **Auto-approval — настройка Project-а на Machine с тремя положениями.** Off (по умолчанию): политика не зовётся,
   отказ как раньше, строка Journal `refused-dialog`. Shadow: политика считает исход и пишет его в Journal как
   `would-allow` / `would-deny` / `would-park` (hard deny — как `hard-deny`), а агент получает прежний отказ, без
   подсказок и без park, чтобы ночь Shadow можно было сравнить с ночью Off. On: исход политики и есть ответ. Режим
   читается при каждом запросе (`src/main/agent/auto-approve/mode.ts`), переключение действует со следующего запроса;
   режим, который не прочитать, — Off.
2. **Approval policy — чистая функция `judge(request, context)`** (`src/main/agent/auto-approve/policy.ts`). Вход —
   tool и его input; контекст — корни Run-а, окружение процесса Session-а, факты git, живые Session-ы. Исходы: allow,
   deny с подсказкой, park, hard-deny. Порядок проверки задан в коде: вопрос с вариантами ответа (AskUserQuestion) — deny
   с подсказкой «реши по правилам Project-а или запиши вопрос в Ticket»; команда, которую разбор не
   прочитал, — deny; hard deny; без домашней папки — deny; то, что агент может переписать (symlink на пути, удаление
   целого корня, config / hooks / attributes git) — deny; allow, если каждая цель внутри корней и каждое действие
   проходит одно из правил allow; всё остальное — park. Подсказка — константа модуля, без кусков пришедшей команды:
   prompt injection не может вернуть через неё модели свой текст.
3. **Корни** (`src/main/agent/auto-approve/roots.ts`): worktree-ы Ticket-ов текущей Wave, `.scratch` Project-а,
   папка Run-а для временных файлов (`<WORFY_DATA_DIR>/autopilot-tmp/<run>`, Session получает её как `TMPDIR`) и
   scratchpad Session-а. Цель каждой команды, которая пишет или удаляет, приводится к абсолютному пути (`cd` по ходу
   команды, `realpath` каждого существующего компонента). Путь вне корней — не allow; symlink-компонент на пути — не
   allow; сам корень удалять нельзя, только внутри него.
4. **Правила allow — список в коде** (`ALLOW_RULES`): файловые программы внутри корней без сети;
   `sh` / `bash` / `zsh -c`-скрипт, каждое действие которого проходит другое правило; git в worktree своей Wave без push и
   без удаления ветки; Edit / Write / MultiEdit / NotebookEdit (Claude Code) и `fileChange` (Codex) внутри корней. Push не
   одобряется никогда, самое большее park: URL remote-а лежит в config-е репозитория, которого политика не читает.
5. **Hard deny — в коде; ни режим, ни ответ владельца его не снимают.** Запись, удаление и чтение секретов в
   `~/.claude`, `~/.codex`, `~/.ssh`, `~/.gnupg`, `~/.config/gh`, `~/.gitconfig`, `~/.config/git`, `~/.npmrc`,
   файлах shell rc, `~/Library`, `%APPDATA%` и в папке данных worfy (кроме папки Run-а); запись и удаление в Harness
   home, в папках других живых Session-ов и в других worktree; программы настроек ОС и приложений (`sudo`, `launchctl`, `security`,
   `crontab`, запись `defaults` и подобные); `chmod` / `chown` вне корней; force push, push с удалением, push в ветку по
   умолчанию или в ветку другого worktree, удаление, checkout и commit таких веток; исполнение скачанного
   (`curl … | sh`); отправка наружу файла вне корней.
6. **Park** (`src/main/agent/auto-approve/park.ts`) — запрос открывается на gate Session-а Orchestrator-а как карточка
   разрешения с правилом и путями, уходит уведомление «Parked: …», остальные Subagent-ы работают. Один ответ покрывает
   один запрос: Always allow и «accept for this Session» не предлагаются. Без ответа за 60 минут или при остановке Run-а
   запрос получает отказ с подсказкой.
7. **Journal и сводка.** Каждое решение в Shadow и On — строка `auto-approval` (режим, исход, правило, цели с `~`
   вместо домашней папки, команда до 200 символов с секретами как `***`); `run-started` несёт режим Run-а. Утром
   решения видны в Run history (блок Auto-approval) и одной строкой в чате Orchestrator-а в конце Run-а:
   «Auto-approval: allowed 3, denied 1, parked 0» или «Shadow: would allow 2, would deny 1, would park 0».
8. **Режим хранит worfy, не Profile.** Место — `app-settings.json` папки данных worfy, поле `autoApproval` по id
   Project-а (`src/main/settings/store.ts`); пишет его только меню Modes через IPC. Пока worfy запущен с debugging port
   или Node inspector, действует Off, что бы ни было сохранено.

Вопрос Card-а (`session.ask`) до политики не доходит: unattended Session-у его отклоняет `refuseUnattended`
(`src/main/ipc/card-api.ts`) в любом режиме, со строкой Journal `refused-dialog`.

**Почему своя грамматика.** Разбор команды (`src/main/agent/auto-approve/shell.ts`) — маленькая консервативная
грамматика: простые команды, `&&`, `||`, `;`, `|`, кавычки, `$VAR` с известным значением, `cd`, присваивание литерала
и `X=$(mktemp -d)`, glob в последнем компоненте. Всё прочее (подстановка команды в цели, `eval`, циклы с целью-переменной,
исполняемый here-document, built-in-ы zsh, неизвестная переменная) — «не могу судить», и это deny, никогда не allow.
Готовые парсеры (`shell-quote`, `bash-parser`) решают другую задачу: им не нужно говорить «не знаю», и они читают
больше, чем мы можем проверить. Маленькую грамматику с отказом на остальное можно проверить целиком; differential
test сравнивает её разбор с настоящими `sh`, `bash`, `dash`, `zsh` (и Git Bash на Windows).

**Почему режим не в Profile.** Eco mode пишет Profile через Harness, и Profile агент меняет обычной командой
(`bin/profile-set`), файл в репозитории — коммитом. Настройка, которая разрешает агенту больше, не может лежать там,
где агент её сам переключит. Поэтому режим — в данных worfy, а hard deny от режима не зависит.

**Чего политика не закрывает.** В `bypassPermissions` Claude Code исполняет большинство команд без `canUseTool`:
политика видит только запросы, которые Claude Code сам счёл подозрительными. Значит, Auto-approval не делает Autopilot
опаснее `bypassPermissions`: он только говорит «да» части запросов, которые раньше получали «нет». Закрыть сам
`bypassPermissions` (sandbox Autopilot-а) — не это решение. Не видны разбору и aliases / functions из shell snapshot-а
Claude Code и опции zsh из `~/.zshenv`. Процесс того же пользователя может поправить `app-settings.json`, пока worfy
закрыт, или память работающего worfy: от процессов Machine с правами пользователя worfy себя не защищает. Electron fuses
собранного приложения (Ticket 12) закрывают только путь через Node inspector и `ELECTRON_RUN_AS_NODE`.

**Codex (Ticket 05).** Approval-запрос unattended Session-а Codex судит та же политика (`src/main/vendors/codex/session.ts`,
`judged`): allow → `accept`, deny и hard deny → `decline`, park ждёт владельца на той же карточке. Команда Codex-а
приходит в обёртке login shell (`/bin/zsh -lc '<script>'`). Обёртка `<shell> -lc` или `<shell> -c`, где shell — `zsh`,
`bash` или `sh` по имени или из `/bin`, `/usr/bin`, `/usr/local/bin`, `/opt/homebrew/bin`, со скриптом одним словом в
кавычках и ничем после него, судится как `<shell> -c '<script>'` (`codexScript`); любая другая форма не одобряется. `fileChange` судится по каждому пути, который пишет; запрос с `grantRoot` (запись под папкой до
конца Session-а) политика не принимает никогда. У ответа Codex-а нет поля текста, поэтому подсказка правила остаётся
только в Journal. Пока unattended Codex идёт в Full access (`approvalPolicy: never`), запросов нет; ветка нужна для любого
другого preset-а.

**Последствия.** Переход Shadow → On делает владелец сам, когда просмотрел список `would-allow` в Run history.
Attended Session-ы не меняются. Новое правило allow — правка `ALLOW_RULES` со своим test-ом; ослабить hard deny нельзя
никаким режимом.

## Considered Options

- **Готовый shell-парсер** (`shell-quote`, `bash-parser`) — отклонено: такой парсер читает больше, чем мы можем
  проверить, и не умеет отвечать «не знаю»; ошибка разбора стала бы allow.
- **Режим в Profile, рядом с Eco mode** — отклонено: Profile агент меняет сам, без вопроса.
- **PreToolUse hook, который переписывает команду до проверки Claude Code** (вариант (в) Ticket-а 01) — не выбран:
  перепись не отнесла к нему ни одной категории отказов, и не проверено, видит ли проверка Claude Code изменённую
  команду. Вместо него — правила агента в `harness/hooks/rules/common.md` (Ticket 09).
- **Одобрять всё внутри Project-а без park** — отклонено: часть запросов (push, неизвестный tool, git при активных
  hooks) решает только человек; без park они уходили бы в allow или терялись в deny.
- **Включать сразу On, без Shadow** — отклонено: владелец хочет сначала увидеть, что политика разрешила бы, и
  переключить сам.

## Amendments

- 2026-11-06 — на Codex при суде не известна ни одна переменная окружения команды (ни `TMPDIR`, ни git-окружение Run-а,
  ни `HOME` / `USERPROFILE`): Codex 0.166.0 применяет `include_only` владельца после `shell_environment_policy.set`, и
  закреплённые worfy переменные могут не дойти до shell-а команды. Команда со ссылкой на такую переменную или с
  `mktemp -d` вне macOS не одобряется; `~` по-прежнему судится как `HOME` app-server-а, а bash, zsh и Git Bash без
  `HOME` берут домашнюю папку из базы пользователей — считается, что это одна папка (на Windows со своим `HOME`, например
  `D:\home`, они могут различаться). git на Codex политика не одобряет никогда, а то, что одобрила бы на Claude Code, паркует как
  `git-without-run-environment` (worfy-auto-approve 14, PR #1498).
- 2026-11-29 — **hard deny держит и hook guard, в любом режиме; раздел «Чего политика не закрывает» обновлён** (Epic
  `worfy-harness-guarantees`, Ticket 06, PR #2392; [ADR-0115](0115-harness-guarantees-in-hook-and-land.md)). Раздел 5
  `harness/hooks/guard.mjs` отказывает запись и удаление в областях hard deny (`harness/lib/protected-areas.cjs`: те же
  области и id, что у `roots.ts`, плюс прямая запись в `.git/hooks/` и `.git/config`) и команды правил `os-settings` и
  `run-download` на каждом вызове, и в `bypassPermissions`, и в Codex Full access, где политика запроса не видит.
  Session без человека (`WORFY_UNATTENDED=1`) и любая Session Codex получают отказ, ручная Session Claude Code — `ask`
  (Q2 (в) spec-а). Contract test `test/contract/guard-policy-parity.test.ts` держит списки равными. Поэтому первая
  фраза раздела «Чего политика не закрывает» теперь неполна: в `bypassPermissions` политика по-прежнему видит только
  запросы, которые Claude Code счёл подозрительными, но запись в область hard deny останавливает guard и без запроса.
  Что guard не берёт и остаётся у политики там, где она видит запрос: чтение секретов (guard чтение не отказывает),
  правила, зависящие от корней Run-а (`chmod-outside`, `send-outside`, другие Session-ы и worktree-ы), и force push с
  lease (guard пропускает lease в ветку PR). Память Claude Code (`~/.claude/projects/*/memory/`), его планы, папки
  Card-ов и `TMPDIR` Session-а guard оставляет открытыми. guard лексический: скрипт, который пишет файл сам, проходит.
- 2026-12-02 — **пункт 3: корни scheduled run-а** (`worfy-schedules`, Ticket 01; [ADR-0118](0118-schedules.md);
  принято владельцем 2026-12-03, код — Ticket 13). У scheduled run-а корни — его worktree, его папка для временных
  файлов `<WORFY_DATA_DIR>/schedule-tmp/<run>` (Session получает её как `TMPDIR`) и scratchpad Session-а. Рабочая копия
  Project-а и её `.scratch` — не корни: запись туда — не allow. «Папка Run-а» пункта 5 для него — эта папка; остальная
  папка данных worfy — hard deny, как раньше. Правило git пункта 4 действует в его worktree на
  Claude Code; на Codex git не одобряется никогда (Amendment 2026-11-06). Push по-прежнему никогда не allow, самое
  большее park, и hard deny пункта 5 о push остаётся (Q1 spec-а). Режим — Auto-approval Project-а: park политики бывает
  только при On, в Off и Shadow запрос получает отказ, как у Run-а. Раздел «Чего политика не закрывает» в силе: в
  `bypassPermissions` и в Full access Codex-а push, о котором Vendor не спросил, политика не видит; чем держать его в
  scheduled run-е — ADR-0118, «Как держится Q1 spec-а». Корни Run-а Autopilot не меняются.
- 2026-12-09 — **папки Vendor account-ов — protected areas** (Epic `worfy-accounts`, Ticket 10). К `~/.claude` и
  `~/.codex` пункта о protected areas добавились: папка из `CLAUDE_CONFIG_DIR` и папка из `CODEX_HOME` окружения
  Session-а и каждая папка из списка Vendor account-ов Machine (`<папка данных worfy>/vendor-accounts.json`). Открытые
  места те же и по тем же правилам: `projects/*/memory` и `plans` в папке аккаунта Claude Code. Guard Harness
  (`harness/lib/protected-areas.cjs`) и политика (`src/main/agent/auto-approve/roots.ts`) читают один и тот же список, их
  ответы сверяет test паритета. Папки аккаунтов закрыты для записи и Product Session-у (`productClosedFolders`).
- 2026-12-23 — **пункт 3: несколько корней scheduled run-а** (`worfy-polish` 342; [ADR-0118](0118-schedules.md),
  Amendment того же дня). У run-а в Project-е из нескольких репозиториев корни — все его worktree-ы, его папка для
  временных файлов и scratchpad. Каждый worktree сверен со списком git своего репозитория и остаётся корнем, пока этот
  репозиторий его называет, а другой репозиторий run-а этого пути не называет. Папка run-а над ними, файлы Project-а,
  рабочие копии репозиториев и другие worktree-ы — не корни. Место репозитория проверяется заново при каждом открытии политики: вне папки Project-а или через ссылку — отказ;
  отказ и при `.git` в самой папке run-а.
  - Правила git пунктов 4 и 5 судят по репозиторию, в папке которого идёт команда: основная ветка, занятые ветки, hook-и и
    настройки — его. Push из каждого worktree доходит до владельца; push в основную ветку своего репозитория — hard deny.
    Вне репозиториев run-а закрыты основные ветки всех. Push без имени ветки из самой папки run-а, где нет `.git`, — park, а
    не hard deny: так до владельца доходит и `git push` после `cd api` отдельной строкой. Из любой другой папки без `.git`
    такой push — hard deny, как и прежде: там может быть bare-репозиторий или clone, который эта же команда ещё сделает.
    Папки hook-ов и файлы настроек git закрыты для записи у всех репозиториев run-а.
  - Не прочитался хотя бы один репозиторий — не одобряется ничего, как у Project-а с одним.
  Корни Run-а Autopilot и run-а в одном репозитории не меняются.
- 2026-12-26 — **четвёртое положение, All: «да» на каждый запрос разрешения** (`worfy-polish` 497). Решение владельца
  того же дня: режим, который одобряет «прям вообще все реквесты, для юзеров которые понимают ответственность». Что
  меняется в этом ADR:
  - Пункт 1: положений четыре. Off, Shadow и On не меняются и действуют только в Session без человека. All действует во
    всех Session-ах Project-а на этой Machine: ручных, их Subagent-ах, Run-е Autopilot-а, Schedules, на Claude Code и на
    Codex. Поэтому «Attended Session-ы не меняются» («Последствия») верно для Off, Shadow и On.
  - Пункты 2, 5 и 6 и фраза «ослабить hard deny нельзя никаким режимом»: в All политика не зовётся, её hard deny и park
    не действуют. Правила политики, её корни и порядок проверки прежние, и в On hard deny не снимает ни один ответ.
  - Отклонённый вариант «одобрять всё внутри Project-а без park»: отклонён он остаётся как поведение On. All берёт на себя
    владелец, одним подтверждением в меню Modes, для одного Project-а; по умолчанию Off.
    С 2026-12-28 такое подтверждение даёт и карточка чата Assistant-а (`worfy-polish` 557): на ней тот же список того,
    что изменится, и All включает только нажатый человеком Accept.
  - Пункт 7: строка `auto-approval` есть и у All: у запроса разрешения исход `allow` и правило `mode-all`, у вопроса и
    плана в Run-е — исход и правило политики. В чате — «Auto-approval All: allowed 5», отказы и park названы, только если
    были. В transcript-е у вызова стоит отметка `auto-approved`. У ручной Session и у Schedule это единственный след, и
    живёт он только в открытом окне: ни закрытое и открытое снова окно, ни Schedule без окна его не оставляют.
  - Product Session: запись вне её папки получает «да», как и остальные запросы, на один раз; без All она спрашивает в
    любом permission mode. Чат Product Session вызовов не показывает, поэтому о такой записи в нём отдельная строка.
  - Amendment 2026-12-02 (scheduled run): «Push никогда не allow» верно для Off, Shadow и On. В All вопрос о записи в
    GitHub на Claude Code получает «да». Так же читается [ADR-0118](0118-schedules.md): push scheduled run-а решает
    владелец в каждом режиме, кроме All.

  Чего All не снимает. Отказ hook-а — не запрос: Harness guard с `deny` (все Session-ы Codex-а и Session-ы без человека),
  отказ в push scheduled run-у на Codex, merge мимо `land`. Выбор — не разрешение: вопрос с вариантами, подтверждение
  плана, `profile_propose`, вопрос Card-а, окно Start Autopilot и ввод для MCP server-а остаются человеку, а в Session без человека отвечаются
  как в On. Пункт 8 в силе: режим лежит в данных worfy, агент его не переключает, debugging port и Node inspector держат
  Off. Ответ — на один запрос: ни `updatedPermissions`, ни `acceptForSession`, список Always allow не меняется; у запроса
  Codex-а с `grantRoot` само «да» по смыслу Codex-а действует до конца Session-а, и другого «да» на него нет.

  Место в коде одно: `PermissionGate.approveAll` (`src/main/agent/permissions.ts`), gate Session-а, через который проходит
  каждый запрос обоих Vendor-ов. Session узнаёт режим своего Project-а снаружи (`sessionApprovesAll` в
  `src/main/agent/app-registry.ts`), при каждом запросе; не прочитался — Off. Worfy до этого Ticket-а читает `all` в
  `app-settings.json` как Off для этого Project-а и остальных настроек не теряет.
