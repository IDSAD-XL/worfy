# Обзор Epic-а в Silent mode — факты

Тема Product Session `epic-overview`, 2026-12-04, checkout `9a86156d4`. Вопрос владельца к схеме правки и материалов:
«обязательно уточни работает ли корректно в silent mode, потому что там репозиторий и так и так не используется»
([map.md](map.md), строка 83).

Термины:

- Silent mode — режим Project-а из ADR-0042 (Full mode и Silent mode). Файлы workflow лежат вне git repository
  Project-а, в Workflow folder.
- Workflow folder — папка с файлами workflow. В Full mode это корень repository.
- Корень Ticket-ов — папка с `<epic>/spec.md` и `<epic>/issues/`. Её называет поле Profile `tickets.root`.

Как собраны факты:

- прочитаны ADR, feature pages, код `src/` и копия Harness в `harness/`;
- `bin/profile` запускался из установленной Stable-копии;
- Silent Project на этой Machine осмотрен только по структуре папок, без чтения файлов;
- приложение не запускалось.

## Итог одной таблицей

| Часть схемы | В Silent mode | Как | Источники |
|---|---|---|---|
| 1. Чтение: шапка, spec, Ticket-ы, материалы, работа | Иначе | Источник — Workflow folder на диске, а не commit main. ADR-0107 (чтение из main-ветки) здесь не действует, строки «As of» нет. Шапка, spec, Ticket-ы, Code story и Evidence читаются оттуда же. ADR лежат в `<Workflow folder>/docs/adr/`, черновики, разборы критика и прототипы — в `<Workflow folder>/product/`. PR связан с Ticket-ом через строку `Branch:`. Сводка возвратов остаётся без GitHub: Flight Recorder в Silent mode его не спрашивает. Файлы папки Epic-а, кроме spec, map, story и Ticket-ов, событий не дают | `src/main/workflow/main-ref.ts:168`, `docs/adr/0107-workflow-read-from-main-branch.md:56-57`, `src/shared/ipc/checks.ts:194-200`, `src/main/flight-recorder/service.ts:574-575`, `src/main/workflow/watch.ts:197-210` |
| 2. Материалы на месте, «Ask about this» | Иначе | Чтение с диска внутри Workflow folder и корня Ticket-ов уже разрешено, у ссылок Ticket-а та же граница. spec целиком, черновик, разбор критика и прототип сейчас не отдаёт ни один канал, в обоих режимах. Относительные ссылки HANDOFF и ADR worfy считает от корня Project-а, и в Silent mode они не находят файл. Строка `Critic:` в Silent mode — абсолютный путь. На Linked machine файл читает Machine Project-а | `src/main/ipc/shell.ts:86-126`, `src/main/docs/watch.ts:125`, `docs/features/projects.md:698-701`, `harness/agents/critic.md:158-159`, `src/shared/ipc/tickets.ts:25` |
| 3. Правка на месте и «Save» | Не работает, как записано | Docs PR в Silent mode нет: repository не получает документов. Guard запрещает следы workflow в commit-ах и PR. `product_save` здесь отвечает `Silent mode: nothing to save`. Запись в Workflow folder сразу становится правдой, поэтому пометке «not in main yet» не к чему относиться. Истории может не быть: Workflow folder бывает без git. У Ticket-а одна копия, и её же пишут `bin/ticket` (весь файл через rename) и агенты. Исключение в ADR-0005 должно назвать Workflow folder | `harness/skills/epic-wave/step-4-order-deploy-and-documents.md:128-131`, `docs/features/projects.md:28-31`, `src/main/product/save-signal.ts:334`, `harness/bin/ticket:400-422`, `docs/adr/0005-worfy-own-state-inventory.md:41-45` |
| 4. Входы | Так же | Все входы — UI worfy. Рамки Epic-ов Silent Project-а worfy уже строит из Workflow folder. Session привязывается к Ticket-у в том числе по строке `Branch:`. Черновик панели Project-а Silent mode не упоминает | `test/e2e/silent-project.spec.ts:196`, `src/shared/binding/resolve.ts:11-14` |
| 5. Результаты: плитки и фильтр Library | Иначе | Черновик `worfy-results` датирует скриншот, клип и Code story commit-ом, который добавил файл в main. В Silent mode такого commit-а нет. Что Evidence в Silent mode читается с диска, черновик уже говорит. Прототип по ссылке из spec-а лежит в `<Workflow folder>/product/<тема>/`. Card-ы — состояние worfy, от режима не зависят | `docs/product/claude-projects-parity/drafts/worfy-results.md:114`, `docs/product/claude-projects-parity/drafts/worfy-results.md:227-228`, `docs/adr/0101-product-session-folder-and-mind-map.md:13-14`, `docs/adr/0005-worfy-own-state-inventory.md:5` |

## 1. Где что лежит и что в git

В Silent mode файлы workflow лежат вне git repository Project-а. В repository от workflow ничего не остаётся
(`docs/adr/0042-profile-on-machine-full-and-silent-modes.md:55-56`, `:63-69`).

| Что | Где в Silent mode | Источник |
|---|---|---|
| spec | `<корень Ticket-ов>/<epic>/spec.md`. Относительный `tickets.root` берётся от Workflow folder, по умолчанию `<Workflow folder>/.scratch` | `harness/bin/ticket:72-74`, `:355-364`; `harness/skills/ship-ticket/implementer-silent-mode.md:5-10` |
| Ticket-ы | `<корень Ticket-ов>/<epic>/issues/NN-*.md` | `src/shared/ipc/tickets.ts:13-16` |
| `HANDOFF.md`, ADR | `<Workflow folder>/HANDOFF.md`, `<Workflow folder>/docs/adr/NNNN-*.md`. Одноимённые файлы repository worfy не читает | `docs/features/projects.md:643-647` |
| Темы Product Session | `<Workflow folder>/product/<тема>/` | `docs/adr/0101-product-session-folder-and-mind-map.md:13-14`, `src/shared/product/paths.ts:40-41` |
| Разборы критика | `<Workflow folder>/product/critic/<epic>-<дата>.md` | `harness/agents/critic.md:42-43` |
| Прототипы, заметки темы | в папке темы | `harness/hooks/rules/product.md:17-23` |
| Evidence | строки — в файле Ticket-а; снимки — в Workflow folder | `docs/features/evidence.md:121-123`, `harness/skills/ship-ticket/implementer-silent-mode.md:5-8` |
| Code stories | `<корень Ticket-ов>/<epic>/story.md`, `stories/NN-<slug>.md`. Ветка их не получает | `docs/features/code-stories.md:89-91`, `docs/features/workflow.md:187-188` |
| Отметки агентов (`review`, `check/<name>`) | `<Harness home>/runs/<project>/marks/<epic>-<NN>.json` | `harness/bin/ticket:41-47`, `docs/features/projects.md:22` |

Свой ли git repository у Workflow folder — зависит от того, как его выбрали:

- По умолчанию у Project-а из одного repository — да. Это `<Harness home>/projects/<name>/workflow/` с `git init`. История
  Harness home его не включает (`docs/adr/0042-profile-on-machine-full-and-silent-modes.md:58-60`,
  `harness/bin/project-connect:15-16`, `:651-652`, `docs/features/projects.md:112-113`).
- У Project-а над несколькими repository Workflow folder по умолчанию — сама папка над ними
  (`docs/adr/0042-profile-on-machine-full-and-silent-modes.md:60-62`, `docs/features/projects.md:112-114`). Эта папка вне git
  (`docs/features/projects.md:104`).
- Папку, которую выбрал пользователь, worfy берёт как есть (`docs/features/projects.md:114-115`,
  `harness/bin/project-connect:16`). git там может не быть.
- Remote появляется, только если пользователь добавит его сам. До того история есть только на этой Machine
  (`docs/adr/0042-profile-on-machine-full-and-silent-modes.md:59-60`, `:122-123`).
- В Workflow folder commit-ит только волна. В конце волны идёт локальный commit без push, если Workflow folder — свой git
  repository. Иначе — «nothing to commit» (`harness/skills/epic-wave/step-4-order-deploy-and-documents.md:128-138`,
  `harness/skills/ship-ticket/step-11-close.md:108-111`).

Для этого repository (Full mode) `bin/profile --field _resolved.workflow_folder` печатает корень repository, а
`--field tickets` даёт корень `.scratch/` и ветку `<epic>/<NN>`.

## 2. Как читает worfy

- В Silent mode reader читает рабочее дерево Workflow folder с диска (`src/main/workflow/main-ref.ts:12-13`, `:168`;
  `src/main/workflow/reader.ts:17-21`).
- ADR-0107 здесь не действует: «рабочее дерево и есть правда», строки «As of» нет
  (`docs/adr/0107-workflow-read-from-main-branch.md:56-57`, `src/main/workflow/main-ref.ts:75`).
- Status из веток в Silent mode не читается (`src/main/workflow/reader.ts:13-14`, `:951-952`).
- HANDOFF и ADR читаются от корня Workflow folder, без чтения commit-а (`src/main/ipc/docs.ts:38-47`).
- Время spec-а — mtime файла (`src/main/workflow/reader.ts:538-542`, `docs/adr/0107-workflow-read-from-main-branch.md:71-72`).

Watchers покрывают Workflow folder не целиком:

- Watcher workflow следит за корнем Ticket-ов. Из него он берёт только `<epic>/spec.md`, `map.md`, `story.md`,
  `issues/*.md` и `stories/*.md`. Refs в Silent mode он не смотрит (`src/main/workflow/watch.ts:3-13`, `:197-210`, `:593`).
- Watcher документов следит за корнем Workflow folder без рекурсии. Рекурсивно он следит только за `docs/` и `product/`
  (`docs/features/projects.md:726-731`, `src/main/docs/watch.ts:276-280`, `:793-797`).
- Остальные файлы Workflow folder и папки Epic-а событий не дают: заметки, снимки Evidence, прочие материалы.
- В Full mode новое состояние приносит сдвиг main-ветки, по нему перечитываются и документы
  (`docs/adr/0107-workflow-read-from-main-branch.md:29-30`). В Silent mode, кроме событий файлов, сигнала нет.

## 3. Текст и ссылки

- `tickets.read` в Silent mode работает. Файл ищется в `<корень Ticket-ов>/<epic>/issues/` и читается с диска. Граница —
  корень Project-а, корень Ticket-ов и Workflow folder (`src/shared/ipc/tickets.ts:13-18`,
  `src/main/ipc/tickets.ts:58-73`).
- `docs.read` работает для `HANDOFF.md` и `docs/adr/NNNN-*.md` в Workflow folder. На любой другой файл он отвечает
  отказом «only HANDOFF.md and docs/adr/NNNN-*.md of the Project are read» (`src/main/docs/watch.ts:107-126`,
  `src/shared/ipc/docs.ts:68-74`, `src/main/ipc/docs.ts:40`).
- spec целиком, черновики, разборы критика, прототипы и прочие файлы папки Epic-а не читает сейчас ни один канал, в
  обоих режимах. Reader берёт из spec-а только заголовок (`src/main/workflow/reader.ts:528-530`). Тема Product Session
  читается без черновиков: `map.md`, `issues/` и `mind-map.json` (`src/main/product/topic.ts:1-3`).
- Относительные ссылки Ticket-а renderer считает от папки файла. Эта папка записана относительно корня Project-а (поле
  `relative`). Для Workflow folder рядом с корнем это `../workflow/.scratch/…` (`src/shared/ipc/tickets.ts:18-21`,
  `src/renderer/canvas/nodes/ticket-text.ts:64-74`).
- main открывает файл по ссылке, если он лежит внутри корня Project-а, его worktree, корня Ticket-ов или Workflow folder.
  Папка, которая содержит home или является корнем диска, исключается (`src/main/ipc/shell.ts:86-126`, `:303-307`,
  `docs/features/projects.md:269-271`). Значит, ссылка между файлами workflow открывается, например Ticket → ADR в
  `<Workflow folder>/docs/adr/`.
- Ссылка из Ticket-а на код repository, записанная от папки Ticket-а, попадёт в Workflow folder. Исключение — Project
  над несколькими repository: там Workflow folder и есть корень Project-а. Это вывод из кода, в приложении не проверено.
- Ссылки HANDOFF и ADR worfy считает от корня Project-а, а не от Workflow folder. Файл обычно не находится, ошибка уходит
  только в console (`docs/features/projects.md:698-701`, `src/renderer/shell/sidebar/AdrSection.tsx:165`).
- Строка `Critic:` в spec-е Silent Project-а — абсолютный путь (`harness/agents/critic.md:142-143`, `:158-159`).
  Абсолютный путь внутри Workflow folder или корня Ticket-ов открывается (`docs/features/projects.md:681-684`).
- ADR по номеру `ADR-NNNN`. В Silent mode Harness пишет ADR только в Workflow folder
  (`docs/adr/0042-profile-on-machine-full-and-silent-modes.md:67-68`). worfy читает ADR только из
  `<Workflow folder>/docs/adr/` (`docs/features/projects.md:643-647`). ADR команды в repository worfy не читает.

## 4. Сохранение и кто ещё пишет эти файлы

- `product_save` в Silent mode ничего не отправляет и отвечает `Silent mode: nothing to save`
  (`docs/features/product-session.md:182`, `src/main/product/save-signal.ts:300-301`, `:334`,
  `harness/hooks/rules/product.md:92-93`).
- Docs PR в Silent mode нет: «the repository gets no documents PR and no documents commit»
  (`harness/skills/epic-wave/step-4-order-deploy-and-documents.md:128-131`,
  `harness/skills/epic-wave/step-4-land-run-and-set.md:5-9`).
- Guard Harness-а отказывает commit-у, имени ветки и тексту PR со следом workflow. След — это имя Epic-а, `<epic>/<NN>`,
  номер ADR или Ticket-а, путь Workflow folder, `.scratch` или `HANDOFF` (`docs/features/projects.md:28-31`).

Пути сохранения для файлов Workflow folder:

- Локальный commit в конце волны: `git -C "$W" add -A . && git commit`, без push, только когда Workflow folder — свой
  git repository (`harness/skills/epic-wave/step-4-order-deploy-and-documents.md:131-138`).
- Переход между режимами commit-ит перенесённые файлы на обеих сторонах (`docs/features/projects.md:47-50`). Это не путь
  для правки.
- Сам worfy ничего не commit-ит. `mind-map.json` он пишет, но «сам worfy их не коммитит»
  (`docs/adr/0005-worfy-own-state-inventory.md:41-45`).

Кто пишет файлы Workflow folder:

- `bin/ticket` — Harness-скрипт статуса Ticket-а. Пишет строки шапки (`Status:`, `Blocked reason:`, `Waits:`, `PR:`,
  `Release:`, `Branch:`, `Repo:`) и строки Evidence. В Silent mode — прямо в Workflow folder (`harness/bin/ticket:2-35`,
  `:53-65`, `:72-74`; `docs/adr/0042-profile-on-machine-full-and-silent-modes.md:70-71`).
- `bin/ticket` пишет файл целиком. Он читает файл, правит строки, пишет временный файл и делает rename поверх
  (`harness/bin/ticket:400-422`). Блокировки файла в скрипте не нашёл.
- Implementer пишет раздел результата Ticket-а и Code story PR в Workflow folder
  (`harness/skills/ship-ticket/implementer-silent-mode.md:10-11`, `:18-21`).
- Orchestrator пишет `ticket done` и строки Evidence (`harness/skills/epic-wave/step-4-land-run-and-set.md:5-9`). Он же
  дописывает шаг ревью в Code story (`docs/features/code-stories.md:89-91`), правит файл состояния, уроки и ADR
  (`harness/skills/ship-ticket/step-11-close.md:108-111`).
- `land` — Harness-скрипт merge PR. Он копирует Code story Epic-а в Workflow folder (`docs/features/code-stories.md:90-91`).
- Product Session и критик пишут в `<Workflow folder>/product/…`. worfy main пишет туда `mind-map.json`
  (`harness/agents/critic.md:42-43`, `docs/adr/0005-worfy-own-state-inventory.md:41-45`).

Гонка с правкой worfy возможна:

- В Silent mode у Ticket-а одна копия и один Status. Копий в ветках нет
  (`docs/adr/0042-profile-on-machine-full-and-silent-modes.md:70-71`, `docs/features/projects.md:19`).
- `bin/ticket` заменяет файл целиком (`harness/bin/ticket:400-422`). Правка worfy между его чтением и rename пропадёт.
  Если worfy запишет файл, прочитанный до записи `bin/ticket`, вернётся старый Status.
- В конце волны `git add -A .` заберёт и правку worfy в commit волны, с сообщением волны
  (`harness/skills/epic-wave/step-4-order-deploy-and-documents.md:137`).
- Mind map в worfy пишется так: прочитать, изменить, записать. Записи стоят в очереди, но только среди вызовов самого
  worfy (`src/main/mcp/mind-map-server.ts:13-21`).

## 5. Ветки, PR и сводка возвратов

- Ветки называются по смыслу, например `fix/lot-withdraw-button`. В них нет номеров Ticket-ов и ADR, имён Epic-ов и путей
  Workflow folder. PR описывает само изменение (`docs/adr/0042-profile-on-machine-full-and-silent-modes.md:63-66`).
- Ветку Ticket-а называет его строка `Branch:`. Её пишет `ticket claim --branch` (`docs/features/projects.md:21`,
  `harness/skills/ship-ticket/implementer-silent-mode.md:13-15`).
- Строки `PR:` в Silent mode есть. `ticket done --pr <N>` и `ticket pr` пишут `PR: #N`. У Ticket-а нескольких repository —
  `PR: <repo>#N` (`harness/bin/ticket:8-9`, `:25-27`, `harness/skills/epic-wave/step-4-order-deploy-and-documents.md:143-144`).
- PR tracker и Pipeline связывают PR с Ticket-ом по строке `Branch:` или по `<epic>/<NN>` (`src/shared/ipc/checks.ts:194-200`,
  `src/main/ipc/checks.ts:4-7`, `src/main/workflow/stages.ts:93`). Pipeline спрашивает PR и CI только у Ticket-ов в работе:
  `claimed` и `blocked` (`src/main/workflow/stages.ts:19-20`). Badges карточек спрашивают PR запрошенных веток и веток
  worktree (`src/main/ipc/checks.ts:50-53`).
- Code story в Silent mode берёт код из merge commit-а PR через `gh pr view`. PR она берёт из строки `PR:` Ticket-а
  (`docs/features/workflow.md:190-194`).
- Flight Recorder — reader Run history. В Silent mode он GitHub не спрашивает: «Silent mode: the Tickets end without a PR»
  (`src/main/flight-recorder/service.ts:14-20`, `:574-575`; `docs/features/flight-recorder.md:245-246`).
- Все Ticket-ы Silent Project-а Flight Recorder считает Ticket-ами без PR. Отметки он берёт из marks file, новые head-ы —
  из reflog ветки (`src/main/flight-recorder/local-verdicts.ts:1-11`).
- Это расходится с Silent Project-ом, где Ticket заканчивается PR-ом (`workflow.finish` = `pr-green-ci`). Такой Project на
  этой Machine есть (раздел 9).

Черновик `worfy-ticket-path` строит путь Ticket-а на источниках Flight Recorder: GitHub по ветке Ticket-а, marks file,
reflog и история строки `Status:` в git (`docs/product/affectui/drafts/worfy-ticket-path.md:38-41`). Что из этого есть в
Silent mode:

- есть: отметки `review` и `check/<name>` из marks file и новые head-ы ветки из reflog
  (`src/main/flight-recorder/local-verdicts.ts:3-11`);
- нет: открытие PR, CI, approval и merge на GitHub (`src/main/flight-recorder/service.ts:574-575`);
- история строки `Status:` есть, только когда Workflow folder — свой git repository. Тогда она состоит из локальных commit-ов
  в конце волн. Без своего git истории нет (`harness/skills/epic-wave/step-4-order-deploy-and-documents.md:128-138`);
- reflog есть только в checkout этой Machine. Удалённая ветка даёт факт «branch deleted»
  (`src/main/flight-recorder/local-verdicts.ts:12`).

## 6. Этап Epic-а

- `epic-status` — Harness-скрипт со списком Epic-ов и их этапом. В Silent mode он работает и читает рабочее дерево корня
  Ticket-ов. С `--ref` отвечает exit 3: статус не живёт в ветках (`harness/bin/epic-status:7`, `:21`;
  `src/main/workflow/reader.ts:951`).
- Этап и прогресс считаются из файлов. Epic без Ticket-ов получает `/to-spec`, если есть `spec.md`, и `/wayfinder`, если
  есть `map.md`. Иначе этап — `closed`, `/implement` или `/to-tickets` (`harness/bin/epic-status:616-647`).
- Дата принятия — поле `acceptedAt` из строки Status в `spec.md`. У Epic-а без `spec.md` её нет
  (`harness/bin/epic-status:19-20`).

## 7. Linked machine

- Workflow folder читает Machine, где лежит Project. Каналы `tickets.read` и `docs.*` помечены `project`/`read`: окно Linked
  machine получает текст с той Machine (`src/shared/ipc/tickets.ts:25`, `src/shared/ipc/docs.ts:57-84`,
  `docs/features/projects.md:716-718`).
- Всё запускается на Machine Project-а, Orchestrator тоже (`docs/features/link.md:277-279`).
- «Open in Editor» и ссылки на файл показывают `File is on <Machine>` (`docs/features/projects.md:717-718`,
  `docs/features/link.md:302`).
- Запись из окна Linked machine возможна только с Full access. Read only отказывает в любом изменении
  (`docs/features/link.md:209-210`). Уже есть запись в Workflow folder с Linked machine: раскладка Mind map, канал
  `product.layout` с уровнем `project`/`write` (`src/shared/ipc/product.ts:73`).
- Отдельных правил для Silent mode на Linked machine `docs/features/link.md` не содержит.

## 8. ADR-0005

ADR-0005 — инвентарь собственного состояния worfy.

- Основной текст ADR-0005 (2026-10-05) старше ADR-0042 (2026-10-07). Workflow folder он не знает. Он говорит: worfy ничего
  не пишет в repository Project-ов. Единственная запись вне `Application Support` — регистрация в конфиге Gate
  (`docs/adr/0005-worfy-own-state-inventory.md:7`).
- ADR-0042 Workflow folder repository-ем Project-а не называет. Про ADR-0005 он говорит: в Silent mode участники repository
  от worfy ничего не видят (`docs/adr/0042-profile-on-machine-full-and-silent-modes.md:106-108`).
- Workflow folder назван только в одном Amendment, от 2026-11-07. main пишет `mind-map.json` в `docs/product/<тема>/` в
  Full mode и в `<Workflow folder>/product/<тема>/` в Silent mode. Сам worfy эти файлы не commit-ит
  (`docs/adr/0005-worfy-own-state-inventory.md:41-45`).
- Значит, сейчас ADR-0005 разрешает worfy в Workflow folder только `mind-map.json`. Исключению для правки нужно назвать оба
  места, как это сделано в Amendment 2026-11-07.
- ADR-0002 — worfy как вид на workflow. По нему worfy меняет состояние workflow только инструментами workflow:
  `ticket claim/done` и skills (`docs/adr/0002-worfy-is-a-view-over-the-workflow.md:5`). В Silent mode Workflow folder —
  источник правды (`docs/adr/0042-profile-on-machine-full-and-silent-modes.md:112-113`). Правка worfy меняет его сразу,
  без PR.
- e2e test Silent Project-а сейчас требует, чтобы worfy ничего не писал в Workflow folder
  (`test/e2e/silent-project.spec.ts:17`).

## 9. Silent Project на этой Machine

Реестр `~/.claude/worfy-harness/projects/` держит 4 Project-а. Один из них в Silent mode. Осмотрена только структура:
имена файлов и папок не выписаны, файлы не открывались.

- Это Project над несколькими repository. Workflow folder — папка над ними, и она не git repository: `git rev-parse` там
  отвечает «not a git repository».
- Корень Ticket-ов — `<Workflow folder>/.scratch/`. Ticket-ы лежат в `<Workflow folder>/.scratch/<epic>/issues/`.
  `HANDOFF.md` — в корне Workflow folder.
- Папок `docs/` и `product/` в Workflow folder нет. Значит, нет ADR, тем Product Session и разборов критика.
- Профиль: `workflow.finish` = `pr-green-ci`, `parallel` = `single`, `tickets.branch` = `null`.
- В корне Ticket-ов 5 папок Epic-ов. Ни в одной нет `spec.md`. В 4 есть `map.md`, в 3 есть `issues/`. Нет `story.md`,
  `stories/` и `evidence/`.
- В папках Epic-ов, кроме Ticket-ов, лежат заметки `.md` и подпапки с рабочими файлами: `.txt`, `.json`, `.tsv`, `.sql`,
  `.sh`, `.md`, `.png`, `.log` — 83 файла.
- Ticket-ов 46. У 20 есть строка `PR: #N`, у 19 — `Branch:`, у 17 — `Repo:`. 4 Ticket-а с `PR:` не имеют строки `Repo:`.
  Ветки имеют вид `feat/<slug>` и `fix/<slug>`.
- Раздела `## Итог` нет ни в одном Ticket-е. Заголовки английские, например `## Done when`. Раздел результата Profile не
  называет (`src/shared/workflow/doc-headings.ts:1-22`). Это не свойство Silent mode, но на этом Project-е заметно.
- В Ticket-ах 9 относительных ссылок `](../…)`. 8 ведут внутрь корня Ticket-ов, 1 — в другое место Workflow folder. Все
  файлы на месте.

## Что черновик должен сказать про Silent mode

1. Источник чтения. Full mode — один commit main (ADR-0107). Silent mode — Workflow folder на диске, без строки «As of».
   Фразу «Всё берётся из файлов main» (`map.md:53`) дополнить этим.
2. Места файлов брать из Profile и из ответа Harness:
   - корень Ticket-ов — `tickets.root` или `ticket root`;
   - ADR — `<Workflow folder>/docs/adr/`;
   - черновики, разборы критика и прототипы — `<Workflow folder>/product/`.

   `docs/…` repository для этого не годится.
3. Ссылки:
   - относительную ссылку считать от папки самого файла, как это делает `tickets.read`, а не от корня Project-а, как
     сейчас у HANDOFF и ADR;
   - абсолютный путь, например в строке `Critic:`, принимать внутри Workflow folder и корня Ticket-ов;
   - граница чтения — та же, что у `workflowPlaces`.
4. Обновление. Назвать, откуда обзор узнаёт об изменении материалов Epic-а в Silent mode. Сейчас события дают только spec,
   map, story, Ticket-ы, HANDOFF, `docs/` и `product/`.
5. PR:
   - PR Ticket-а искать по строке `Branch:`, а не по `<epic>/<NN>`;
   - в Project-е над несколькими repository `PR: #N` относить к repository из строки `Repo:`;
   - сказать, что показывать, когда строки `Repo:` нет.
6. Сводка возвратов. Сказать, спрашивает ли она в Silent mode GitHub по ветке из `Branch:`, как это делают Pipeline и Code
   story. На Flight Recorder в его нынешнем виде в ней не будет PR, CI, approval и merge, и экран должен это сказать.
7. «Save» в Silent mode:
   - docs PR нет и быть не может: этого не дают ADR-0042 и guard;
   - правка в Workflow folder сразу видна и сразу правда, поэтому пометки «not in main yet» нет;
   - если Workflow folder — свой git repository, единственный существующий путь в историю — локальный commit без push,
     как в конце волны;
   - без своего git отменить правку нечем, и черновик должен это сказать.
8. Гонка. Перед записью сверять файл с прочитанной версией и не писать поверх изменённого. Ticket в работе одновременно
   пишут `bin/ticket` и агенты.
9. ADR и test-ы:
   - исключение в ADR-0005 назвать для обоих мест: checkout в Full mode и Workflow folder в Silent mode, как в Amendment
     2026-11-07;
   - сказать, что e2e test `test/e2e/silent-project.spec.ts` («ничего не пишется в Workflow folder») меняется.
10. Linked machine. Чтение и запись идут на Machine Project-а. Канал записи — `project`/`write`, только с Full access.
11. Пустые части. Если у Epic-а нет `spec.md` или у Ticket-ов нет раздела результата, показывать, что их нет. Так устроен
    Silent Project этой Machine.
12. Результаты. Черновику `worfy-results` сказать, какое время у результата в Silent mode: commit-а main там нет. Для spec-а
    reader в таком случае берёт mtime (`docs/adr/0107-workflow-read-from-main-branch.md:71-72`).

## Что не удалось проверить

- Приложение не запускалось. Всё собрано по коду, feature pages, ADR и структуре папок.
- Silent Project с Workflow folder по умолчанию (свой git) на этой Machine нет. Локальный commit волны известен только по
  тексту skill-а.
- Пишет ли Orchestrator строку `Source:` spec-а в Silent mode относительным или абсолютным путём — правила не нашёл. На
  Silent Project-е этой Machine spec-ов нет.
- Точная папка снимков Evidence в Silent mode. Правила говорят «в Workflow folder, рядом с Ticket-ом». Папок `evidence/` на
  Silent Project-е этой Machine нет.
- Какой repository читает `local-verdicts` у Silent Project-а над несколькими repository.
- Ссылка из Ticket-а на код repository в Silent mode — вывод из кода, в приложении не проверен.
- Linked machine с Silent Project-ом и Windows не проверялись.
- Скрипты Harness процитированы по копии `harness/` в checkout `9a86156d4`, а `bin/profile` запускался из Stable-копии.
  Версии могут расходиться.
- Блокировку файла Ticket-а не нашёл ни в `bin/ticket`, ни у других писателей. Есть ли она где-то ещё — не проверено.
