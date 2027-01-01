# Собственное состояние worfy шире Layout и Card-ов

Дата: 2026-10-05. Статус: принят.

ADR 0002 называет собственным состоянием worfy только Layout и Card-ы. При нарезке Epic-а `worfy-mvp` выяснилось, что приложению нужно хранить ещё: список Project-ов, ручные Binding-и (автоматические вычисляются заново), вложения к сообщениям, последние известные Limits, корзину удалённых Node-ов. Всё это — состояние самого приложения, а не workflow: оно живёт в `~/Library/Application Support/worfy/`, не попадает в репозитории Project-ов и не дублирует ничего, что уже хранят Ticket-ы, `HANDOFF.md`, транскрипты или Gate. Правило ADR 0002 остаётся в силе: если факт о работе где-то уже записан workflow, worfy его читает, а не копирует.

worfy ничего не пишет в репозитории Project-ов — ни Card-ы, ни Layout, ни свои настройки: для остальных участников репозитория worfy невидим. Единственная запись вне `Application Support` — регистрация Project в общем конфиге Gate (`~/.claude/gate/config.json`). Синхронизация состояния worfy между машинами или с облаком — отдельное будущее решение.

## Considered Options

- Кнопка «вынести Card в репозиторий» (`<repo>/.worfy/cards/`). Отвергнуто владельцем: worfy не оставляет следов в репозиториях.

## Amendments

- 2026-11-04 — в `app-settings.json` папки данных worfy (`WORFY_DATA_DIR`) появилось поле `autoApproval`: режим
  Auto-approval (Off / Shadow / On) по id Project-а, нет записи — Off (worfy-auto-approve, Ticket 06). Режим —
  настройка Machine, а не Profile и не файл репозитория: Profile и репозиторий агент меняет обычной командой, а режим
  решает, отвечает ли worfy на запросы разрешения агента. Пишет его только переключатель под полем ввода
  Orchestrator-а через IPC `autoApproval.set` (канал `local`, с Linked machine не доступен). Пока worfy запущен с
  открытым debugging port или pipe (`--remote-debugging-port`, `--remote-debugging-pipe`) или с Node inspector
  (`--inspect`), окно worfy может вести любой процесс Machine, в том числе Bash агента, поэтому debugging port —
  это Auto-approval Off: `autoApprovalMode()` отвечает Off, `autoApproval.set` отказывает в Shadow и On, сохранённый
  режим действует снова после запуска без них. `app-settings.json` читается один раз при первом обращении; правка
  файла извне видна только после рестарта worfy, а следующая запись любой настройки Machine кладёт поверх неё
  состояние из памяти.
- 2026-11-05 — в том же `app-settings.json` появилось поле `autoContinue`: `{<id Project-а>: true}` для Project-ов, где
  worfy сам продолжает Run после ошибки API или Limits; нет записи или мусор в поле — Off (worfy-retry, Ticket 02).
  Как и `autoApproval`, это настройка Machine: пишет её только пункт Auto-continue в меню Modes Orchestrator-а через
  IPC `autoContinue.set` (каналы `local`, с Linked machine не доступны); Off удаляет запись Project-а.
- 2026-11-05 — поля `autoApproval` и `autoContinue` в `app-settings.json` и Eco mode в Profile теперь доступны Linked
  machine (worfy-retry, Ticket 13; решение владельца Q15–Q18 спеки worfy-retry: «полный доступ — значит действительно
  полный»). Каналы `autoApproval.*`, `autoContinue.*` и `ecoMode.*` помечены `project`: чтение и события смены — `read`,
  запись — `write`. Linked machine с Full access меняет все три режима, и запись идёт на Machine Project-а — в её
  `app-settings.json` и её Profile; на вызывающей Machine ничего не пишется. С Read only она видит режимы, а запись
  отклоняется на Machine Project-а до handler-а. Смена рассылается всем клиентам Machine Project-а (`autoApproval.changed`,
  `autoContinue.changed`, `ecoMode.changed`), так что открытое меню на обеих Machine обновляется сразу. Запрет debugging
  port остаётся и действует с обеих сторон: Machine Project-а по-прежнему отказывает в Shadow и On при своём debugging
  port; вызывающая Machine при своём debugging port или inspector-е пропускает через `linked.invoke` только Off (тот же
  текст отказа), потому что Machine Project-а не может знать, что окно вызывающей ведёт скрипт. Окно узнаёт причину по
  каналу `autoApproval.blockedHere` (`local`).
- 2026-11-07 — исключение для Product Session (ADR-0101, Epic `worfy-product-session`, Ticket 03): main пишет файл
  Mind map `mind-map.json` в папку Product Session Project-а — `docs/product/<тема>/` в Full mode,
  `<Workflow folder>/product/<тема>/` в Silent mode. Пишут его только tools `mind_map_*` и перетаскивание узла на
  экране (Ticket-ы 04, 09). Остальное собственное состояние worfy по-прежнему только в `WORFY_DATA_DIR`; в
  репозиторий эти файлы попадают docs PR-ом Orchestrator-а, сам worfy их не коммитит.
- 2026-11-09 — ADR-0105 (принят Orchestrator-ом под карт-бланш владельца 2026-11-09, владелец подтверждает при
  приёмке; Epic `worfy-pr-inbox`) добавляет два места состояния PR inbox:
  `<Project data folder>/pr-inbox.json` в `WORFY_DATA_DIR` (что пользователь видел: id, sha, время; без текстов
  коллег) и черновики ответов в `<Profile folder>/state/pr-inbox/drafts/` на этой машине, вне истории git Harness home:
  их пишет Session, main дописывает правку пользователя и отметку `sent`.
- 2026-11-20 — Epic `worfy-pr-review`, Ticket 07: новое место состояния — черновик ревью чужого PR,
  `<Profile folder>/state/pr-review/<owner>-<name>-<N>.json` на этой машине, рядом с черновиками ответов
  (`state/pr-inbox/drafts/`), вне репозиториев Project-а и вне истории git Harness home. Один файл на PR: `payload` —
  тело `POST /repos/{o}/{r}/pulls/{n}/reviews` (то, что проверяет `review-draft-lint`), плюс поля worfy — `anchors`
  (текст строк комментария и кто написал его последним), `suggestedEvent`, `agent`, `viewed`, `state`, `reviewUrl`,
  `submittedAt`, `error`. Пишет main (`src/main/github/pr-review-draft.ts`) через временный файл и rename, не чаще раза в
  500 ms на файл; с Ticket-а 08 — ещё Session Agent review через `bin/pr-review-draft`. Discard review удаляет файл;
  отправленный черновик хранится 30 дней и удаляется при первом обращении к черновикам Project-а после запуска worfy.
  Каналы `prReview.*` — `local`: Linked machine черновик не читает и не пишет. На GitHub worfy pending review не
  создаёт (ADR-0105).
- 2026-11-20 — ещё одно место состояния PR inbox (worfy-pr-review 04): `<Project data folder>/pr-searches.json` в
  `WORFY_DATA_DIR`, рядом с `pr-inbox.json` — сохранённые поиски PR вкладки Pull requests: имя, строка поиска и
  область каждого (This Project, организации Project-а, All of GitHub), не больше 20. Результаты поиска и тексты PR в
  файл не пишутся. Два встроенных поиска («Review requested from me · All of GitHub», «Reviewed by me · open») в файле
  не хранятся и не удаляются. Пишут файл только каналы `prSearch.save` и `prSearch.forget` (`'project', 'write'`):
  Linked machine с доступом Read only их не вызовет, `prSearch.saved` (`'project', 'read'`) ей открыт.
- 2026-11-21 — Epic `worfy-pr-review`, Ticket 11 (ADR-0112): в черновике ревью чужого PR новое поле `submittingAt` —
  время отметки `submitting`, ISO 8601. Оно остаётся после Submit-а, который GitHub не подтвердил: следующий Submit ищет
  ревью, данное не раньше него, и первые 5 минут после него не отправляет ревью снова. Заменяет его только отметка
  следующего POST; 4xx его удаляет. Пишет main (`src/main/github/pr-review-submit.ts`).
- 2026-11-24 — Epic `worfy-acceptance`, Ticket 09 (место добавил Ticket 01, запись в него — Ticket 03): отметки «Sent»
  вида Acceptance, `<Project data folder>/acceptance-sent.json` в `WORFY_DATA_DIR`, рядом с `pr-inbox.json`. Одна
  запись на пункт: Project, Epic, номер Ticket-а, номер пункта, hash его текста (16 знаков SHA-256), вердикт `pass` или
  `fail`, время отправки и число строк `owner-check` с этим вердиктом у пункта в тот момент. Слов владельца и текста
  пункта там нет. Пишет main (`src/main/acceptance/sent-store.ts`) через временный файл и rename: запись появляется,
  когда текст решения ушёл Orchestrator-у по каналу `actions.ownerCheck` (`'project', 'write'`), второе решение на тот
  же пункт заменяет первое, а запись удаляется, когда в checkout-е появилась новая строка `owner-check` с тем же
  вердиктом, пункт больше не ждёт владельца или его текст переписан. В Ticket и в репозиторий Project-а worfy ничего
  не пишет: строку пишет skill `owner-check` Harness-а (ADR-0002).
- 2026-11-25 — Epic `worfy-assistant`, Ticket-ы 03, 04 и 05 (ADR-0114): четыре места состояния Assistant-а, все в
  `WORFY_DATA_DIR`, вне репозиториев Project-а. Пишет только main, через `src/main/storage/json-file.ts`.
  - `<Project data folder>/assistant-items.json` — пункты ядра внимания одного Project-а (Ticket 03,
    `src/main/assistant/core/store.ts`): источник, Project, предмет, вид, начало, ревизия, состояние, обязанность.
    Пункт, по которому 14 дней не было события, удаляется, открытый тоже.
  - `<WORFY_DATA_DIR>/assistant/items.json` — такие же пункты, но не одного Project-а, а всей машины: Limits,
    строка Health check.
  - `<WORFY_DATA_DIR>/assistant-check-marks.json` — отметки планировщика проверок (Ticket 04,
    `src/main/assistant/schedule/app.ts`): по виду проверки (Slack, Jira) время последнего старта и последнего
    успеха и число неудач подряд (Ticket 22 эпика worfy-assistant). Файла нет, пока ни одна проверка не включена.
  - `<WORFY_DATA_DIR>/assistant/usage.json` — журнал расхода Assistant-а (Ticket 05,
    `src/main/assistant/budget/ledger.ts`): его вызовы с `usage` и `costUsd`, его автоматические пробуждения и цена
    остальных ходов worfy, чтобы оценить долю Assistant-а. Записи старше 8 дней удаляются.
- 2026-11-25 — Epic `worfy-assistant`, Ticket 07 (ADR-0114): два новых места состояния Assistant-а, оба в
  `WORFY_DATA_DIR`, вне репозиториев Project-а. Пишет только main, через `src/main/storage/json-file.ts`.
  - `<WORFY_DATA_DIR>/assistant/memory.json` — файл памяти Assistant-а (`src/main/assistant/duties/memory.ts`):
    обязанности, как их настроил пользователь (режим каждого действия, Project-ы, порог, включена ли), их счётчики
    (показано, принято, отклонено, проигнорировано, like, dislike) и пауза; правила, выведенные из dislike; и какие
    пункты счётчики уже учли. Учтённый пункт старше 14 дней удаляется. Файла нет, пока ни одна обязанность не
    менялась и ни один пункт не показан.
  - Поле `assistantRules` в `<Project data folder>/settings.json` — правила Assistant-а для процесса этого Project-а
    (например «land закончился, а Orchestrator спит»). Пишет только `writeProjectAssistantRules`
    (`src/main/projects/settings.ts`); Save диалога настроек Project-а это поле сохраняет как было.
- 2026-11-25 — Epic `worfy-assistant`, Ticket 06 (ADR-0114): ещё одно место состояния Assistant-а —
  `<WORFY_DATA_DIR>/assistant/wake.json`, файл решения о пробуждении. Пишет `src/main/assistant/wake/planner.ts`
  через `src/main/storage/json-file.ts` (`fileWakeStore` в `src/main/assistant/wake/loop.ts`): какие пункты переданы
  модели и сколько событий каждого (`delivered`), с какого момента ждёт каждый ещё не переданный пункт
  (`pendingSince`), пункты, по которым закрытый список не помог (`escalated`), время последнего пробуждения
  (`lastWakeAt`), день последней утренней сводки (`morningDay`) и время первого запуска (`since`). Пункты, которых ядро
  внимания больше не держит, уходят из файла при следующем пробуждении.
- 2026-11-25 — Epic `worfy-assistant`, Ticket 08 (ADR-0114): ещё одно место состояния Assistant-а —
  `<WORFY_DATA_DIR>/assistant/journal.json`, журнал действий закрытого списка. Пишет только
  `src/main/assistant/actions/closed-list.ts` через `src/main/storage/json-file.ts` (`actionJournalFile` в
  `src/main/assistant/actions/journal.ts`): по строке на каждое действие — какое, кто попросил (main, Assistant,
  пользователь), пункт ядра внимания, который его вызвал, и его обязанность, режим, Session, исход (сделано, отказ с
  причиной, передано модели) и точный текст, который ушёл. Строки старше 14 дней удаляются при следующей записи. В
  репозиторий Project-а и в Session-ы файл не пишется; ожидание сброса Limits у Session-ов на Canvas живёт только в
  памяти main.
- 2026-11-26 — Epic `worfy-assistant`, Ticket 10 (ADR-0114): Session Assistant-а и её память, всё в `WORFY_DATA_DIR`,
  вне репозиториев Project-а.
  - `<WORFY_DATA_DIR>/assistant/memory.json` (файл Ticket-а 07) теперь хранит и часть Session Assistant-а: открытые
    предложения (`proposals`, пишет `src/main/assistant/proposals/book.ts`), обязательства Assistant-а
    (`commitments`, не больше 50) и ответы пользователя (`answers`, по одному на тему, не больше 100) — их пишет
    `src/main/assistant/session/memory.ts` по tools `memory_note` и `memory_forget` сервера `worfy-app`. Два писателя
    одного файла: каждая запись читает файл и оставляет часть другого писателя как есть (`memoryFileStore` и
    `sessionMemoryStore` в `src/main/assistant/duties/memory.ts`). Каждая новая Session Assistant-а получает файл в
    первом сообщении.
  - `<WORFY_DATA_DIR>/assistant/session/` — пустая папка, cwd каждой Session Assistant-а
    (`src/main/vendors/claude/assistant-session.ts`): вне всех Project-ов, без файлов настроек. worfy в неё ничего не
    пишет; транскрипта Claude Code этой Session не хранит (`persistSession: false`), так что и в `~/.claude/projects`
    она ничего не оставляет.
- 2026-11-26 — Epic `worfy-assistant`, Ticket-ы 11, 14 и 16 (ADR-0114): три места состояния Assistant-а, которые эти
  Ticket-ы завели, а инвентарь пропустил. Все в `WORFY_DATA_DIR`, вне репозиториев Project-а; файлы пишет только main,
  через `src/main/storage/json-file.ts`.
  - `<WORFY_DATA_DIR>/assistant/window.json` — состояние раздела Assistant-а (Ticket 14,
    `src/main/assistant/window/store.ts`): отложенные пункты (пункт, его Project, до какого времени или до новой
    ревизии пункта), like и dislike сообщений Assistant-а с правилом, которое записал dislike, и разговор с
    пользователем. Разговор хранит не больше 200 сообщений, оценки — не больше 1000; старые уходят первыми. Сами
    пункты, обязанности и предложения остаются там, где их держат Ticket-ы 03, 07 и 09.
  - `<WORFY_DATA_DIR>/assistant/intro.json` — знакомство с Assistant-ом (Ticket 16, `src/main/assistant/intro/intro.ts`):
    что человек сделал с единственным предложением включить Assistant (принял, отказался или ещё нет), показано ли
    сообщение после обновления и должно ли знакомство или уже прошло.
  - `<WORFY_DATA_DIR>/assistant-sources/` — пустая папка, cwd каждой проверки источника через connector claude.ai
    (Ticket 11, `src/main/vendors/claude/connector-check.ts`, `CONNECTOR_CHECK_DIR`): вне всех Project-ов, без файлов
    настроек; main создаёт её перед проверкой. worfy в неё ничего не пишет; транскрипта Claude Code проверки не
    хранит (`persistSession: false`), так что и в `~/.claude/projects` она ничего не оставляет.
- 2026-11-29 — Epic `worfy-harness-guarantees`, Ticket-ы 09 и 10 (ADR-0115): два места состояния в `WORFY_DATA_DIR`.
  - `<WORFY_DATA_DIR>/guard-log/<id>.jsonl` — по файлу на Session, которую запустил worfy (Claude Code и Codex): worfy
    передаёт путь Session-у в `WORFY_GUARD_LOG`, а hook guard Harness-а дописывает туда строку JSON на каждый отказ
    (`src/main/agent/guard-log.ts`). Run Autopilot переносит отказы своей Session в свой Journal (`guard-deny`). Правило
    хранения: worfy создаёт папку и файлы не удаляет и не чистит; блок Guard в Run history читает Journal, а не эти
    файлы (`docs/features/storage-and-diagnostics.md`, `docs/features/flight-recorder.md`).
  - `<WORFY_DATA_DIR>/harness-claude.json` — итог contract set-а Harness на Claude Code для строк Health, последние 12
    пар версии Claude Code и версии Harness (`src/main/first-run/harness-claude.ts`); Run again меняет только его.
- 2026-12-01 — `worfy-polish` Ticket 193 (зависание главного процесса 2026-12-01, ADR-0092 Amendment того же дня): одно
  место состояния в `WORFY_DATA_DIR`.
  - `<WORFY_DATA_DIR>/usage-index/` — индекс transcript-ов учёта лимитов и Work track
    (`src/main/usage/transcript-index/store.ts`): `files/<hash пути>.json`, по файлу на файл transcript-а из
    `<Claude home>/projects/` — где остановилось чтение (смещение, `dev:ino` строкой, hash первых 4 KB) и сжатые записи
    разбора без текста prompt-ов и ответов. Из строки остаются: тип, время, `cwd`, признаки Subagent-а, служебной строки
    и сжатия контекста; у ответа модели — id, модель и числа токенов, у отказа по лимитам — только отметка; у вызова
    Agent — его id, `name`, `description` и `subagent_type`; у вызова SendMessage — получатель (`to`, `recipient`); у
    результата вызова Agent — `agentId`, `status`, `description`, `agentType` и вердикт отчёта; у
    `<task-notification>` — id задачи и вызова, статус и вердикт. Ответы других папок — id, время, модель, числа токенов,
    Session и Subagent, и `cwd` там, где по нему отделяют Project. `set-aside/` — сохранённые файлы, которые не
    разобрались или другой версии. Пишет Worker индекса атомарно (временный файл и rename) после затишья 5 с, не реже
    раза в 2 минуты и при выходе. Правило хранения: файл transcript-а, последний раз записанный больше 35 дней назад,
    выпадает; отложенные файлы и оставшиеся временные удаляются при запуске, когда им больше 3 дней; удалить папку можно
    в любой момент — следующее чтение разберёт transcript-ы заново. В `~/.claude` индекс ничего не пишет.
- 2026-12-01 — `worfy-perf` Ticket 03 (PR #2490), [ADR-0116](0116-main-thread-budget.md): одно место состояния в
  `WORFY_DATA_DIR`.
  - `<WORFY_DATA_DIR>/diagnostics/main-thread.log` — log блоков main thread длиннее 200 ms (`diagnosticsDir()` в
    `src/main/storage/paths.ts`, пишет `src/main/perf/watchdog.ts`): строка `<ISO-время> <ms> <метка задачи>` на блок.
    Ротация на 1 MiB в `main-thread.log.1`…`.3`, всего не больше 4 MiB. Читает его Settings → Diagnostics (число блоков
    по дням за 14 дней); сам файл по сети не отправляется (метки и длины долгих блоков входят в ежедневный Report, `worfy-insights`), в репозитории Project-ов и в `~/.claude` watchdog не пишет.
- 2026-12-02 — Epic `worfy-memory`, Ticket 05 ([ADR-0117](0117-claude-memory.md)): исключение — файлы Claude memory. Это
  не состояние worfy, а файлы auto memory Claude Code (по умолчанию `~/.claude/projects/<имя>/memory/`); worfy пишет их
  только по действию пользователя в Settings → Claude memory: Save, Save over it и подтверждённое Delete. Сам, без
  действия пользователя, worfy их не пишет, и ни одного своего файла в этих папках не хранит.
  - Save заменяет файл записи через временный файл `.worfy-<uuid>.tmp` в той же папке и rename; временный файл остаётся,
    только если worfy убили посреди записи или сам файл не удалось убрать. Delete убирает свою строку записи из
    `MEMORY.md` тем же способом и переносит файл записи в Trash; unlink записи нет.
  - worfy пишет папку по умолчанию и ту, что назвал `autoMemoryDirectory` в `settings.json` самого пользователя. Папка
    из `.claude/settings.json` или `.claude/settings.local.json` репозитория и папка из
    `CLAUDE_COWORK_MEMORY_PATH_OVERRIDE` — только для чтения.
  - Правило «worfy ничего не пишет в репозитории Project-ов» остаётся: папка памяти по умолчанию лежит вне их. Если
    пользователь в своём `settings.json` сам назвал папку внутри репозитория, его Save и Delete пишут туда.
  - Linked machine не участвует: каналы раздела — `local`, память Project-а другой Machine не читается и не пишется.
- 2026-12-02 — **исключение для scheduled run-а и два файла** (`worfy-schedules`, Ticket 01;
  [ADR-0118](0118-schedules.md); принято владельцем 2026-12-03). Исключение: для scheduled run-а main worfy сам
  делает `git fetch` основной ветки, `git worktree add` на ветке `schedule/<slug>/<YYYY-MM-DD-HHmm>` в
  `<Project>/.claude/worktrees/schedule-<slug>-<YYYYMMDD-HHmm>` и после run-а удаляет такой worktree вместе с веткой,
  только если в нём нет правок и коммитов сверх базы. Другие ветки и worktree-ы worfy не трогает; ветку с коммитами не
  удаляет никогда; запрет `worktree add` у экрана Changes (`src/main/changes/git.ts`) остаётся.
  - «Нет правок» — `git status` пуст, untracked тоже правка; «нет коммитов» — ни на ветке, ни на HEAD worktree-а.
    Не ясно — worktree остаётся. Оставленный worktree убирает только кнопка Remove worktree в истории, после
    подтверждения пользователя; ветка с коммитами остаётся и тогда.
  - Такой же fetch main уже делает, но только у Project-а, который показывает окно (ADR-0107, пункты 3 и 6). Новое здесь —
    fetch Project-а, которого не показывает ни одно окно, worktree-ы и ветки.
  - Инвентарь: `<WORFY_DATA_DIR>/schedules/schedules.json` — все Schedule-ы Machine с согласием и последней обработанной
    датой; `<WORFY_DATA_DIR>/schedules/runs/<id>.json` — 50 последних run-ов одного Schedule, файл уходит вместе с ним
    по Delete. Писать их будет только main, через `src/main/storage/json-file.ts`. В репозиторий Project-а эти файлы не
    попадают, на другие Machine не синхронизируются; Linked machine читает их по каналам `read`, а с Full access ставит
    Schedule на паузу (ADR-0066).
- 2026-12-03 — `worfy-polish` Ticket 180: исключение — новый transcript от «Fork from here». По нажатию человека main
  создаёт один файл `<Claude home>/projects/<папка transcript-а источника>/<новый uuid>.jsonl` функцией `forkSession`
  Agent SDK через `sessionStore` worfy (`src/main/vendors/claude/fork-copy.ts`). Сам, без действия человека, worfy
  transcript-ов не пишет.
  - Только новое имя (флаг `wx`, права 0600): ни один существующий файл не пишется, исходный transcript только читается.
  - Это не состояние worfy, а файл в формате Claude Code: дальше, после Resume, его пишет Claude Code, worfy — нет.
  - Читает и пишет worker thread одного fork-а (`src/main/vendors/claude/fork-worker.ts`, ADR-0116 п. 7), main получает id
    новой Session или текст отказа.
  - Запись, которая не удалась, убирает свой недописанный файл; если worker умер или не ответил за 60 секунд, его файл
    убирает main. Файл остаётся, только если worfy закрыли или убили посреди записи, если worker остановили между
    созданием файла и сообщением о нём (тогда файл пустой) или если сам файл не удалось убрать.
  - Linked machine с доступом Full вызывает это на той Machine, где Project; с доступом Read only — нет.
- 2026-12-03 — `worfy-polish` Ticket 183: ещё один файл инвентаря, `<Project data folder>/pause.json` — пауза Project-а
  (`src/main/projects/pause.ts`). Пишет только main, через `src/main/storage/json-file.ts`, по действию человека; снятие
  паузы удаляет файл. Значит то, что файл есть: содержимое (версия и время нажатия) — для читателя. В репозиторий
  Project-а файл не попадает; Linked machine с доступом Full ставит и снимает паузу на той Machine, где Project.
- 2026-12-04 — Epic `worfy-project-panel`, Ticket 01 ([ADR-0119](0119-window-start-and-project-panel.md), пункты 3–5):
  две новые записи в `<Project data folder>` в `WORFY_DATA_DIR`. Имена файлов и код записи — за Ticket-ом 04 (hub просьб).
  - «Sent» ответа на Ticket группы Waits for you: Ticket, его `Status:` и `Blocked reason:` в момент отправки и время.
    Запись появляется, когда ответ ушёл сообщением Orchestrator-у, и уходит, когда у Ticket-а поменялись `Status:` или
    `Blocked reason:`; через 24 часа без перемены просьба читается «Not recorded yet». Слов владельца там нет: они в
    сообщении Orchestrator-у, а в Ticket ответ записывает он сам (ADR-0002).
  - Dismiss остановленного Run-а: id Run-а, который кончился сбоем, и время щелчка. Просьба Resume этого Run-а больше не
    показывается; новый Run Project-а снимает её и без Dismiss.
  - Пишет только main, по действию человека в Project panel. В репозиторий Project-а файлы не попадают, на другие Machine
    не синхронизируются; Linked machine с доступом Full пишет их на той Machine, где Project, с Read only — нет (ADR-0066).
- 2026-12-04 — Epic `worfy-results`, Ticket 01 ([ADR-0120](0120-results-and-library.md), пункты 6 и 7): ещё две записи в
  `<Project data folder>` в `WORFY_DATA_DIR`. Имена файлов и код записи — за Ticket-ами 07, 08 (картинки) и 09 (Pinned
  Card); как снимается картинка, решает ADR spike-а, Ticket 02.
  - **Pinned Card** — одна на Project: какая Card закреплена вкладкой Project panel. Пишет только main, по Pin в деталях
    Card-а или «+» → Pin a Card; Node-ы Card-а на Canvas не меняются. Из окна Linked machine закрепить Card нельзя
    ни при каком уровне доступа: Pin — канал `project`, handler которого отказывает с причиной каждому вызову через
    Link (`isRemoteCall`), и Linked machine с Full access этот файл тоже не пишет.
  - **Картинки Card-ов и прототипов** — снимки для плиток Results и Library. Пишет только main, после снимка; лежат
    рядом с данными Card-а и уходят вместе с Card-ой и с Project-ом. Отдаются только своей Machine: Linked machine
    вместо них видит плитку «Preview on the other Machine».
  - В репозиторий Project-а ни одна из записей не попадает, на другие Machine не синхронизируется.
- 2026-12-06 — `worfy-polish` Ticket 226 (PR #2741): ещё два вида файлов в `<WORFY_DATA_DIR>/diagnostics/`.
  - `renderer-frames.log` — долгие кадры окна от 100 ms (`src/renderer/perf/long-frames.ts` отдаёт их пачками по
    локальному каналу `diagnostics.rendererLog`, пишет main через тот же `BlockLog`, `src/main/perf/watchdog.ts`):
    строка `<ISO-время> <ms> <метка>`, в метке нет путей и URL. Ротация, как у `main-thread.log`: 1 MiB, файлы
    `.1`…`.3`, всего не больше 4 MiB. Читает его Settings → Diagnostics.
  - `cpu-<время>-main.cpuprofile` и `cpu-<время>-renderer.cpuprofile` — CPU profile main и окна за 30 s, только по
    команде пользователя в Settings → Diagnostics (`src/main/perf/cpu-profile.ts`), права 0600. Внутри — функции и URL
    скриптов приложения, без строк из памяти. worfy их сам не удаляет; удалить их можно в любой момент.
  - Linked machine не участвует: каналы `local`. По сети, в репозитории Project-ов и в `~/.claude` ничего не пишется.
- 2026-12-08 — Epic `worfy-epic-overview`, Ticket 03 ([ADR-0123](0123-epic-overview-and-hand-edit.md)): исключение только
  для Silent mode — worfy пишет в Workflow folder правку человека, сделанную в обзоре Epic-а: по «Save» и «Undo» main
  пишет поправленный файл (spec, Ticket или материал-документ), только если файл на диске совпал с прочитанной версией, и
  без строк шапки Ticket-а. Больше ничего: других файлов Workflow folder, кроме `mind-map.json` по исключению 2026-11-07
  (ADR-0101), worfy не пишет, commit-ов и PR не делает.
  - Для Full mode исключения нет: в checkout и в репозиторий Project-а worfy не пишет, ADR-0107 не меняется. Несохранённая
    правка (путь, blob версии main, текст) — новое место состояния в `WORFY_DATA_DIR`; в репозиторий её приносит docs PR
    Orchestrator-а по «Save».
  - В обоих режимах прежнюю версию файла перед записью worfy кладёт в `WORFY_DATA_DIR`, для «Undo». Имена файлов и код
    записи — за Ticket-ом 10. На другие Machine эти записи не синхронизируются; Linked machine правит только при Full
    access, на Machine Project-а (ADR-0066).
- 2026-12-08 — Epic `worfy-agent-turn`, Ticket 02: ещё одно место состояния в `WORFY_DATA_DIR` — журнал состояний Session.
  - `<WORFY_DATA_DIR>/session-states/<sessionId>.jsonl` — файл на Session, для Claude Code и Codex
    (`src/main/agent/session-states.ts`). Строка JSON на факт: смена состояния Session; ожидание ответа человека —
    начало, конец, id запроса и `toolUseId` вызова; `status` requesting и compacting; итог раздела хода из `result` —
    длительность, число ходов, токены и цена раздела (прирост нарастающего `costUsd` с прошлого `result`) вместе с
    самим итогом. Время — когда событие услышал main.
  - Текста нет: ни prompt-ов, ни аргументов и результатов tools, ни ответов модели, ни текста ошибок, ни решений по
    permission и ответов на вопросы. Решения уже записаны в transcript-е, и копировать их запрещает этот ADR.
  - Пишет только main: один observer реестра Session-ов (`journalSessionStates`, `src/main/agent/app-registry.ts`).
    Session, начатая под временным id, после `renamed` переносит строки в файл нового id. Читает main, функцией
    `readSessionStates` модуля, без IPC; в окно файл как есть не уходит.
  - Хранение 35 дней: при запуске worfy файлы, последний раз записанные раньше, удаляются (`pruneSessionStates`,
    `src/main/index.ts`). Удалить папку можно в любой момент: пропадут только цифры журнала старых ходов. По сети, в
    репозитории Project-ов и в `~/.claude` ничего не пишется.
- 2026-12-08 — Epic `worfy-accounts`, Ticket 03: новое хранилище — список Vendor account Machine (`CONTEXT.md`, Vendor
  account), файл `<WORFY_DATA_DIR>/vendor-accounts.json` рядом с папкой Integration-ов (`src/main/vendors/accounts-store.ts`,
  запись через временный файл и rename, как у списка Integration-ов).
  - В записи: id, Vendor, метка (уникальна на Machine без учёта регистра и пробелов по краям), путь папки аккаунта той
    же строкой, какой его дали (абсолютный, без `~` и `/` на конце), вход — email и организация (у Codex — email и
    workspace, `userId` — только если Codex его отдаёт, с 0.169) — и время добавления. Email и организация — личные
    данные: они лежат только в папке данных worfy на этой Machine, не попадают ни в репозиторий, ни в `~/.claude`, ни
    в log-и и тексты ошибок. Session о входе хранит только id аккаунта и отпечаток — `sha256:` от Vendor-а, email и
    организации (`signInFingerprint`), не сам email.
  - Первый аккаунт Vendor-а — папка, которой Vendor пользуется сейчас, без своей переменной; в файле он появляется,
    только когда у него есть метка или вход. Секретов в файле нет: вход хранит Vendor в папке аккаунта, worfy туда,
    в `~/.claude`, в `CODEX_HOME` и в репозитории Project-ов ничего не пишет.
  - Пишет только main. Канал чтения `vendors.accounts` — `local`, email и организацию отдаёт окну для Settings →
    Vendors (Ticket 04); добавление из интерфейса
    появится вместе с запуском Session-ов в папке аккаунта (Ticket 08 Epic-а). На другие Machine список не
    синхронизируется.
- 2026-12-09 — Epic `worfy-accounts`, Ticket 07: состояние Limits — своё у каждого Vendor account. Первый аккаунт Vendor-а
  (`claude-first`, `codex-first`) хранит его, как прежде, в `<WORFY_DATA_DIR>/limits.json` и
  `<WORFY_DATA_DIR>/statusline-limits.json`. Аккаунт, добавленный в список Machine, — в `limits-<id>.json` и
  `statusline-limits-<id>.json` рядом (`src/main/agent/limits.ts`, `limitsFileOf`, `statuslineFileOf`).
  - В имени файла — только id аккаунта из `vendor-accounts.json` (строчные латинские буквы, цифры и `-`), никогда email,
    метка или token; id другой формы файла не получает. В самих файлах — только окна Limits (доля, сброс, статус), как
    в файлах первого аккаунта.
  - `statusline-limits-<id>.json` пишет bridge status line (`scripts/statusline-bridge.mjs` и `.sh`), когда
    `statusLine` папки аккаунта называет его: `--worfy-account <id>`. В `settings.json` папки аккаунта эту строку
    ставит только «Set up…» строки «Limits from terminal» после согласия, как для папки первого аккаунта (ADR-0040,
    ADR-0047); других записей в папку аккаунта нет.
  - Удалить файлы аккаунта можно в любой момент: окна прочтутся заново при следующем ответе Vendor-а или запросе Limits.
    По сети и в репозитории Project-ов ничего не пишется.
- 2026-12-20 — Epic `worfy-habits`, Ticket 02: Habit-ы владельца — `<папка данных Project-а>/habits.json` (Habit-ы
  Project-а) и `<WORFY_DATA_DIR>/habits.json` (Habit-ы всех Project-ов), `src/main/habits/store.ts`; запись через
  временный файл и rename, пишет только IPC `habits.*` окна (каналы `local`), в репозитории и `~/.claude` ничего не пишется.
- 2026-12-23 — **исключение для scheduled run-а: worktree-ы и ветки в нескольких репозиториях** (`worfy-polish` 342;
  [ADR-0118](0118-schedules.md), Amendment того же дня). Расширяет Amendment 2026-12-02. У Project-а, папка которого не
  git-репозиторий, main делает для run-а папку `<Project>/.claude/worktrees/schedule-<slug>-<YYYYMMDD-HHmm>/` и в ней по
  worktree на каждый репозиторий Profile-а, в каждом — ветку `schedule/<slug>/<YYYY-MM-DD-HHmm>`. Правила те же и
  действуют в каждом репозитории отдельно: чужих веток и worktree-ов worfy не трогает, ветку с коммитами сверх базы не
  удаляет никогда.
  - Ветку run занимает командой, которая не проходит, если ветка уже есть (`git update-ref` с пустым старым значением),
    поэтому откат неудачного старта удаляет только сделанное этим run-ом, а папку — только пустую. Ветка не удаляется,
    пока на месте папка её worktree.
  - В папку run-а на Codex main кладёт копии `AGENTS.override.md` и `AGENTS.md` (или `CLAUDE.md`) Project-а и убирает
    их, пока они не изменены. В рабочие копии и в папку Project-а вне `.claude/worktrees/` ничего не пишется.
  - Remove worktree, после подтверждения человека, убирает worktree-ы run-а и всё, что лежит в папке run-а рядом с ними;
    папка, в которой есть чужой git-репозиторий, остаётся.
- 2026-12-24 — `worfy-polish` Ticket 370 ([ADR-0114](0114-assistant-app-session.md), Amendment того же дня): в
  `<WORFY_DATA_DIR>/assistant/window.json` новое поле `summary` — последний текст Summary, момент, на который он верен, и
  hash-и состояния, о котором он написан. Скрытые Masking-ом значения лежат там только placeholder-ами. `morningDay` в
  `assistant/wake.json` — теперь день последнего утреннего пробуждения. В `assistant/usage.json` новый вид вызова
  `summary`; версия worfy старше этой такой файл отложит и начнёт счёт заново.
- 2026-12-24 — `worfy-polish` Ticket 371 ([ADR-0114](0114-assistant-app-session.md), Amendment того же дня): новый файл
  `<WORFY_DATA_DIR>/assistant/chat.json` — чат с Assistant-ом, кроме его сообщений. Пишет только
  `src/main/assistant/session/chat.ts` через `src/main/storage/json-file.ts` (`chat-store.ts`): id Session Claude Code,
  сколько она уже стоила, размер её контекста, время последнего сообщения человека, было ли после него сжатие, digest-ы
  записей памяти, о которых она знает, и до 20 текстов пробуждений, о которых ей ещё не сказано. Слов человека там нет.
  Версия worfy старше этой файла не читает. В `assistant/window.json` у сообщения новое необязательное поле `line` —
  черта поперёк разговора; старая версия показывает её обычным сообщением. Session чата хранит transcript в папке
  Claude Code (`persistSession: true`), его пишет и чистит сам Claude Code; у Session-ов пробуждений transcript-а
  по-прежнему нет.
- 2026-12-25 — Новый файл `<WORFY_DATA_DIR>/autopilot/<run>.alive`: одно время ISO, когда worfy последний раз видела Run
  живым (`worfy-polish` 444). Run пишет его раз в 5 минут, пока идёт или ждёт, и удаляет вместе со своим `run-stopped`.
  Читает его только старт worfy после crash-а, чтобы узнать время обрыва (ADR-0108). Это не строка журнала; старая версия
  worfy его не читает и не трогает.
- 2026-12-27 — Epic `worfy-jira`, Ticket 02 ([ADR-0128](0128-where-jira-text-lives-and-who-sees-it.md)): новая папка
  `<Project data folder>/jira/` в `WORFY_DATA_DIR`, одинаково в Full mode и в Silent mode. Пишет её только main
  (`src/main/jira/`); код и имена полей — за Ticket-ами Epic-а, на дату поправки файлов ещё нет. `<id>` — id задачи Jira, а не
  ключ: ключ меняется при переносе.

  | Файл | Что в нём | Текст команды |
  |---|---|---|
  | `settings.json` | id Integration, id и адрес сайта, прежние адреса переименованного сайта (Ticket 20), выключенные поля по проектам Jira, отметка «Read only уже поставлен» | нет |
  | `watch.json` | до какого времени Jira прочитана, пауза и её причина | нет |
  | `epics/<id>/link.json` | ключ, название, имена Epic-ов, время «Plan it», решение «Not now» и причина; выбранные story; ключ epic-а, выключенные поля которого уже перенесены в его нынешний проект (Ticket 20) | только название |
  | `epics/<id>/snapshot.json` | последнее прочитанное | да |
  | `epics/<id>/base.json` | snapshot, по которому сделан Scoping | да |
  | `epics/<id>/plans/<Epic>.json` | один план: его story, их основа, его Session, отметки «Ignore» | да |
  | `epics/<id>/placeholders.json` | таблица placeholder-ов Jira link-а: номер и значение; права 0600 в папке 0700 | да, настоящие значения |
  | `epics/<id>/scoping.json`, `scoping.md` | разбор полями и текстом | да, цитаты |
  | `epics/<id>/answers.json` | номер записи; ответы человека, каждый с вопросом, его story и текстами вариантов; story, которые человек вывел из плана. «Research again» пишет файл, только когда story ответа ушла из epic-а или Masking изменила в нём текст, одним шагом со `scoping.json` (Ticket 19); чтение epic-а — когда у story сменился ключ, тоже вместе со `scoping.json` и `scoping.md` (Ticket 20) | да, тексты вопросов и вариантов от модели и свой текст человека, после Masking |

  - **Удаление.** «Unlink» удаляет папку `epics/<id>/` целиком. Удаление Project-а из worfy удаляет всю `jira/`, хотя остальные
    данные Project-а при этом остаются (кроме картинок Card, ADR-0120): это чужой текст, и без Project-а он не нужен.
  - В репозиторий Project-а отсюда ничего не пишется, на другие Machine файлы не синхронизируются. Linked machine получает только
    показанное на экране, с Masking по правилам истории Session-а ([ADR-0128](0128-where-jira-text-lives-and-who-sees-it.md), п. 7).
- 2026-12-27 — Epic `worfy-assistant-home` ([ADR-0129](0129-one-assistant-for-a-pair-of-machines.md)): три места в
  `<WORFY_DATA_DIR>/assistant/`, пишет только main. Они есть лишь у Machine, которая делит Assistant с Linked machine.

  | Файл | Что в нём | Кто пишет |
  |---|---|---|
  | `home.json` | запись пары: id другой Machine, id Machine, где работает Assistant, включён ли он, номер записи; у Machine, которая отдала Assistant, — отметка `moving`, пока другая Machine не подтвердила ту же запись (Ticket 03). Отметка на другую Machine не уходит | Ticket 01, `src/main/assistant/home/`; конец пары и Remove связи его удаляют |
  | `partner-items.json` | последний снимок пунктов другой Machine, её тексты закрыты Masking-ом там | Ticket 02, `src/main/assistant/home/joined-app.ts`; конец пары его удаляет |
  | `served.json` | id Machine, чьи Duties и проверки действуют здесь, и `version` записи, с которой они пришли: по ним закрытый список идёт и после перезапуска без связи с ней | Ticket 04, `src/main/assistant/home/serve-app.ts`; есть только у второй Machine пары, удаляется с концом пары и с переездом Assistant-а сюда |
  | `before-pair/`, а если она есть — `before-pair-<дата>/` | прежнее своё второй Machine на момент создания пары: копии `memory.json`, `window.json`, `wake.json`, `assistant-check-marks.json`, пункты без Project-а от Slack и Jira из `items.json`, `assistantSchedule` и `dailyWakeLimit` из `app-settings.json`; не удаляются | Ticket 05, `src/main/assistant/home/set.ts` |

  Между двумя Machine идёт только запись и то, что переезжает с Assistant-ом; файлы сами не синхронизируются.
  Переезд (Ticket 05) пишет `memory.json`, `window.json`, `wake.json`, отметки Slack и Jira в `assistant-check-marks.json`, отметки сайтов в
  `jira-sites.json`, `dailyWakeLimit` и `assistantSchedule` в `app-settings.json` поверх того, что было. Остальные файлы у каждой Machine свои;
  таблица — в `docs/features/assistant.md`, «One Assistant for two machines». Второй Machine новой пары Ticket 05 добавляет в `home.json` отметку
  `unconfirmed`, пока `home` не назвала ту же запись; на другую Machine она не уходит. Ticket `worfy-polish/591` добавляет туда ещё три
  поля, и на другую Machine они тоже не уходят: `wasOn` рядом с `unconfirmed` — здешний Assistant до согласия был включён; `left` у Machine, где
  Assistant не работает, — id того, что она оставила у себя (правила, карточки, отложенное, Duty, пункты, оценки); `offFor` — id Machine, ради пары с
  которой Assistant здесь выключен, хотя пары не вышло. С `offFor` в файле нет записи: он остаётся после конца такой пары и уходит, когда человек
  включил Assistant или создал пару.
- 2026-12-28 — Epic `worfy-insights`, Ticket 01: новый файл `<WORFY_DATA_DIR>/diagnostics/app.log` — собственный log worfy
  (`src/main/diagnostics/app-log.ts`). Пишет только main: предупреждения и ошибки своей консоли с меткой в начале,
  необработанные исключения и rejection-ы, ошибки окон (локальный канал `diagnostics.windowError`), сбой сборки Update.
  - Форма: `<ISO-время> <сборка> <уровень> <текст>`, следующие строки записи начинаются с двух пробелов. Ротация 1 MiB, файлы
    `.1`…`.3`, всего не больше 4 MiB, права 0600; на время ротации текущий файл называется `app.log.next`. Удалить файлы можно в любой момент.
  - Секреты известного вида, объекты целиком (в них может быть окружение или prompt), аргументы упавшей команды, а из URL —
    пользователь, пароль, query и fragment в файл не пишутся. Пути и имена Project-ов остаются: файл не покидает Machine. Строки без метки только считаются.
  - Строка `logs/process-gone.jsonl` получила поле `build`; файл больше 256 KB при старте обрезается до последних 500 строк.
  - По сети, в репозитории Project-ов и в `~/.claude` ничего не пишется. Linked machine не участвует: канал `local`.
- 2026-12-28 — Ticket `worfy-polish/519`: форма `<WORFY_DATA_DIR>/assistant/wake.json` (запись 2026-11-25, Ticket 06).
  `delivered` значит теперь «рассказано»: пункт попадает туда, когда Session ответила на пробуждение, которое его несло,
  а не когда пробуждение ушло.
  `morningDay` пишется тогда же. Три новых необязательных поля: `underWay` — пробуждения без ответа (id, причина, пункты
  с числом событий, для утреннего — его день, идёт ли оно мимо дневного предела); `again` — пункты, которые рассказать не
  вышло: сколько Session-ов сломалось на каждом в одиночку, когда в последний раз и сколько пунктов самое большее может идти
  вместе с ним; `trouble` — неудачи с последнего ответа: когда была последняя, до какого времени эти пункты ждут, внешняя ли
  причина, сколько Session-ов сломалось подряд и сказано ли об этом человеку. Файл
  без этих полей читается как прежде. Прежняя версия worfy этих полей не знает и при записи их убирает: пункты
  пробуждения без ответа для неё ждут снова.
- 2026-12-28 — Epic `worfy-insights`, Ticket 02 ([ADR-0130](0130-first-data-that-leaves-the-machine.md)): новая папка `<WORFY_DATA_DIR>/insights/`
  (права 0700, файлы 0600). Пишет только main (`src/main/insights/`). Папки нет, пока сбор выключен, а включает его только адрес сервера в
  `WORFY_INSIGHTS_URL` (Ticket 05 положит его в код).

  | Файл | Что в нём |
  |---|---|
  | `day.json` | счёт ошибок worfy за текущий день (UTC) и за вчерашний, пока он не закрыт: fingerprint, метка, шаблон, до трёх очищенных примеров, номера сборок, ID будущего Report; `closed` — последний закрытый день. Пишется не чаще раза в минуту и при выходе |
  | `day.json.unreadable-<time>` | `day.json`, который не удалось прочитать: worfy откладывает его и начинает счёт заново. Удаляется вручную |
  | `outbox/<day>-<id>.json` | готовый Report одного дня, до 64 KB; не больше 30 файлов и 14 дней, старые удаляются |

  - Текст строк log-а попадает сюда только после очистки: без имён Project-ов, веток, пользователя и компьютера, без путей, адресов и секретов.
    Сами имена живут только в памяти. Что очистить не удалось, не пишется.
  - Чтобы узнать имена, worfy спрашивает git (`for-each-ref`, `config --get-regexp`) в папках Project-ов и смотрит имена папок в их `.scratch/`
    (это Epic-и). Там ничего не пишется, файлы не читаются.
  - По сети ничего не уходит. Папку можно удалить в любой момент: потеряется счёт дня и Report-ы, которые ждут отправки. Версия worfy старше этой её не
    читает. Linked machine не участвует: каждая Machine считает только свои ошибки.
- 2026-12-28 — `worfy-polish` Ticket 556 ([ADR-0114](0114-assistant-app-session.md), Amendment того же дня): в
  `<WORFY_DATA_DIR>/assistant/chat.json` три новых необязательных поля: `rights` — с какими правами ушло последнее
  сообщение чата, `baseTokens` — сколько token-ов ушло с первым запросом разговора, и digest фактов о Machine и её Project-ах, о которых чату уже сказано. Самих фактов, логинов и token-ов
  там нет. В настройках приложения у `assistant` новое поле `chat`: `everything` или `own-data`; нечитаемое значение —
  `own-data`. В `assistant/window.json` у сообщения новое необязательное поле `note` — строка worfy.
- 2026-12-28 — `worfy-polish` Ticket 557: новый файл `<WORFY_DATA_DIR>/assistant/change-cards.json` — карточки изменений чата
  Assistant-а. Пишет только `src/main/assistant/calls/cards.ts` через `src/main/storage/json-file.ts`: до 40 последних карточек, у
  каждого изменения — функция worfy с её входом, Machine, что показывает карточка, состояние, причина отказа и вызов для Undo; у
  карточки — сообщение человека, на которое она отвечает; и исходы, о которых разговору ещё не сказано. Вход хранится как есть,
  так как по Accept выполняется именно он; у функции без входа поля нет. Файл читается по карточкам: нечитаемая выпадает,
  копия файла откладывается рядом, остальные карточки целы. New chat убирает ждущие. В `assistant/journal.json` у строки новое необязательное поле
  `change` — что изменила функция; в `assistant/chat.json` у новости новая причина `change`: версия worfy старше этой такой
  `chat.json` отложит и начнёт новый разговор.
- 2026-12-28 — `worfy-polish` Ticket 558: новая папка `<WORFY_DATA_DIR>/assistant/chat-steps/` — шаги ответов чата Assistant-а,
  файл `<id ответа>.jsonl` на ответ, событие Session на строку. Пишет только `src/main/assistant/window/steps.ts`: дописывает по
  мере работы, права 0600, секреты вырезаны, длинный текст обрезан на 20 000 знаков; тексты команд и их вывод там есть. Файл
  уходит вместе с ответом: при запуске и при каждом сообщении остаются только ответы, которые ещё есть в разговоре. В
  `assistant/chat.json` новое необязательное поле `cut` — последний ответ оборвали Stop (`user`) или предел тишины
  (`silence`). В `assistant/window.json` у сообщения новые необязательные поля `waiting` и `steps`; версия worfy старше этой их
  не замечает и папку не читает. Linked machine пары получает по каналу `assistantHome.steps` только имя, состояние и время шага,
  без команд и вывода, и у себя их не хранит.
- 2026-12-28 — `worfy-guided-acceptance` Ticket 08: два новых файла. `<WORFY_DATA_DIR>/stable-builds.json` — какими сборками Stable
  copy пользовались и в какие местные дни: commit и дни, когда окно worfy получало фокус. Пишет только упакованная Stable copy,
  `src/main/acceptance/stable-builds.ts` через `src/main/storage/json-file.ts`, раз в день на сборку; дни старше 90 удаляются, если worfy пользовались в
  последние 30 дней; дни неверных часов остаются и не считаются.
  Файл испорчен — отложен рядом, счёт с начала; задним числом история не заполняется. `<Project data folder>/acceptance-by-use.json` —
  ответы «Not yet» на карточки «Accept by use»: Epic, день, с которого карточка может вернуться, и номера Ticket-ов, сделанных к
  тому времени; пишет только `src/main/acceptance/not-yet-store.ts`. Текста пунктов и слов владельца в обоих нет. Что Epic есть
  в сборке, worfy читает из git и нигде не хранит.
- 2026-12-28 — `worfy-polish` Ticket 569 ([ADR-0123](0123-epic-overview-and-hand-edit.md), Amendment того же дня): на время правки или Undo
  Ticket-а в Silent mode worfy создаёт и сам удаляет папку-lock `<HARNESS_HOME>/ticket-locks/<hash пути>.lock` с файлом `owner` (номер
  процесса и случайная строка). Саму `ticket-locks/` создаёт тот, кто пишет первым, worfy или `bin/ticket`. Пишет `src/main/workflow/ticket-lock.ts`
  кодом Harness-а (`harness/lib/ticket-lock.cjs`). Если Harness home закрыт для записи, тот же lock на время записи лежит рядом с Ticket-ом.
  Это не состояние: lock упавшего процесса забирает следующая запись, и папку можно удалить, когда никто не пишет.
- 2026-12-28 — `worfy-polish` Ticket-ы 566 и 573: в `<WORFY_DATA_DIR>/assistant/partner-items.json` у снимка новое необязательное поле
  `notRead` — id Project-ов, пункты которых другая Machine не смогла прочитать; их последние известные пункты остаются в снимке. В
  `assistant/window.json` новое необязательное поле `starts` — предложения и пункты, по которым Session уже создана: вид, id, версия и её
  Node. Текста там нет. Версия worfy старше этой обоих полей не знает и при записи `window.json` убирает `starts`: Start снова доступен.
- 2026-12-28 — Epic `worfy-insights`, Ticket 03: в папке `<WORFY_DATA_DIR>/insights/` новый файл `merged.json` (0600) и два новых поля дня в
  `day.json`. Пишет только main, и только пока сбор включён.
  - `day.json`: `usage` — сколько раз за день пользовались каждой из 15 Feature; `once` — hash-и того, что считается один раз за день (PR, по которому
    открыли review). Hash сделан вместе с ID дня, имён в файле нет. И поле всего файла `mergedAsked` — с какого момента закончившиеся дни ждут
    первого ответа GitHub, `null`, когда не ждут. Файл без этих полей читается как прежде, незнакомые поля пропускаются.
  - `merged.json`: по каждому репозиторию (hash от Project-а и папки) — до какого момента слитые PR просмотрены, посчитанные PR (hash адреса, день, hash ветки,
    есть ли Ticket, метка rebase merge, суммы строк; 90 дней) и отложенные (ещё и SHA merge commit-а и head-а; 7 дней).
  - Для счёта worfy читает git Project-а (`diff`, `check-attr`, `log`) и историю Session-ов так же, как для Binding-ов. В Project-ах ничего не пишется,
    `git fetch` и новых запросов к GitHub нет.
  - `merged.json` можно удалить в любой момент: счёт начнётся с текущего дня.
- 2026-12-28 — `worfy-polish` Ticket 564: новый файл `<WORFY_DATA_DIR>/assistant/jira-sites.json` — сайты Jira из connectors claude.ai: id и адрес
  каждого, включён ли он, до какого времени проверен, сколько проверок подряд не удалось и почему. Пишет только
  `src/main/assistant/sources/jira-sites.ts`. Без файла все сайты снова включены, а проверка начинается с последних суток.
- 2026-12-28 — `worfy-polish` Ticket-ы 570 и 576: у Schedule в `schedules/schedules.json` новое необязательное поле `clickedAt` — когда человек
  последний раз создал, изменил или включил его; у окна в `limits.json` — `liftedUntil`, до какого времени длился бы снятый отказ. Файлы без этих
  полей читаются как прежде.
- 2026-12-29 — `worfy-polish` Ticket-ы 581, 583, 584 и `worfy-jira` Ticket 22, новые необязательные поля. У окна в `limits.json` — `replacedResets`: сбросы
  до пяти окон, которые заменил ответ или Session, чтобы старый терминал их не вернул. У изменения в `assistant/change-cards.json` — `projects`: id
  Project-ов, которых оно касается. У сообщения в `live-sessions.json` — `gateQueue`: это текст «Process gate queue». У связи с Epic-ом Jira — `startLost`: связь
  сделана заново из снимка, поэтому `startedAt` — время чтения, а когда работа началась, неизвестно. Файлы без этих полей читаются как прежде, версии worfy старше их не знают.
- 2026-12-29 — Epic `worfy-insights`, Ticket 05 ([ADR-0130](0130-first-data-that-leaves-the-machine.md)): в папке `<WORFY_DATA_DIR>/insights/` новые
  файлы, все 0600, пишет только main (`src/main/insights/service.ts`, `src/main/insights/send.ts`), и только пока задан адрес сервера.
  - `notice.json` — имена групп данных, о которых человека предупредили. Имена, а не номер: номер разработчик должен не забыть увеличить, а новое имя
    замечает сам код. Нет хотя бы одной группы — worfy не считает и не отправляет ничего и показывает notice снова.
    Там же `refused: true` — человек выключил Report-ы. Пока отказ стоит, они выключены, что бы ни говорили настройки: `app-settings.json` может
    потеряться, а отсутствие поля значит «включено». Снимает его только switch, который нажал человек. Нечитаемое значение — отказ.
  - `install.json` — случайный ID установки и token, которые дал сервер. ID не от Link. Файл удалён — следующий Report уйдёт под новым ID.
  - `sending.json` — когда worfy регистрировался (не чаще раза в сутки; пишется до запроса, чтобы полный диск не дал регистрации каждый час), до
    какого дня UTC сервер просил не отправлять, последний отклонённый Report (`refused`: день и код ответа) — до следующего принятого, и
    ушёл ли последний принятый без текстов ошибок (`withoutTexts`): имена, которые в них надо скрыть, не прочитались.
  - `sent/last.json` — тело последнего принятого Report-а байт в байт; его показывает Settings → Diagnostics.
  - `answers.json` — последний ответ сервера и сборка, которой он дан: `stop` действует, пока номер сборки тот же.
  - В `day.json` у дня новое поле `since` — с какого момента он считается. Строки log-ов и pull request-ы, влитые раньше, в Report не входят. Файл без
    поля читается как прежде. `since` из будущего (часы спешили) возвращается к текущему времени.
  - В `day.json` у ошибки новое необязательное поле `context` — до 40 очищенных строк log-а вокруг последнего случая, только для fingerprint-ов, о
    которых спросил сервер. Они очищаются и пишутся вместе со счётом; `app.log` при закрытии дня больше не читается.
  - В `app-settings.json` новое необязательное поле `insights` — switch «Send daily reports». Поля нет — включено, нечитаемое значение — выключено.
    Выключение удаляет `day.json`, `merged.json` и `outbox/` вместе с их `.tmp` и `.unreadable-<time>`, каждый файл отдельно; остальные файлы остаются. Первый показ notice-а удаляет то же самое.
- 2026-12-30 — Epic `worfy-insights`, Ticket 11: в папке `<WORFY_DATA_DIR>/insights/` новый файл `fixed.json` (0600), пишет только main (`src/main/insights/fixed/store.ts`):
  fingerprint ошибки, число случаев на этом компьютере, самая новая сборка со случаем, день последнего, какое исправление уже показано, и id посчитанных дней. Текстов в нём нет, и он не
  отправляется. Растёт при закрытии дня; ошибка удаляется через 90 дней после последнего случая, записей не больше 500. Выключение «Send daily reports» удаляет его, показ notice-а — нет.
- 2026-12-30 — Epic `worfy-insights`, Ticket 06 ([ADR-0132](0132-where-the-diagnosis-runs.md), Amendment): в папке `<WORFY_DATA_DIR>/insights/` файлы (0600) и папки (0700) поиска причин на этой машине, пишет
  только main (`src/main/insights/diagnose/`), и только пока последний ответ сервера — `diagnosis: 'local'`. `diagnose.json` — ошибки, о которых спросил сервер, время вызовов модели и день, до которого исходники не просят снова. `lines.jsonl` и `lines.jsonl.1` —
  очищенные строки последних ошибок, до 1 MiB каждый (`lines.jsonl.next` — остаток ротации, которую не дал закончить Windows). `run/packet/` — что читает модель; удаляется после вызова и при старте. `source/<commit>/` — публичные
  исходники работающей сборки, один commit. `outbox/<day>-<id>.diagnosis.json` — ответ, который ждёт отправки, в общем пределе `outbox/`. `sent/diagnosis.json` — тело последнего принятого. Switch выключен, `stop` или
  сервер больше не говорит `local` — всё это удаляется, кроме времени вызовов за последние сутки и `sent/`; `outbox/` очищают только switch и первый показ notice-а.
- 2026-12-30 — Epic `worfy-live-blocks`, Ticket 04: в `localStorage` окна новые записи `worfy.polls:<Project>/<Node>/<Session>:<anchor>` — что
  человек заполнил в опросе (раунде вопросов агента) и ещё не отправил, по записи на опрос. Поля: `v: 1`, `at` — когда изменено, `picks` — нажатые
  кнопки, `words` — слова человека, `editing` — всегда `{}`, не читается (до Ticket-а 13 — открытые вопросы; прежняя версия без него запись не прочтёт), `reopened`, `message` — текст, который взял main, пока его нет в истории,
  необязательное `copy: true` — неотправленная копия, которую `/clear` оставил у прежней Session. Слова лежат такими, какими их набрали, как в `worfy.quotes:`. Запись пишется через 300 ms после изменения и при уходе страницы. Она уходит, когда
  ответ есть в истории, вместе с Node и у Session, которая на своём Node не среди трёх изменённых последними (Session с одними копиями считаются отдельно, тоже три);
  запись, чьё сообщение ещё ждёт, остаётся. Node в архиве её сохраняет. Session продолжили на другом Node того же Project — запись переезжает туда.
  Запись, которая не читается, и незнакомая версия — пустой выбор. На другую Machine запись не переходит.
- 2026-12-30 — `worfy-polish` Ticket 602: новая папка `<Project data folder>/owner-checks/` — списки «Accept by use», файл
  `<время>-<случайное>.json` на щелчок. Поля: `version: 1`, `date` — местный день щелчка, `verdict: "pass"`, `platform`, `copy`, `sha`, `words` —
  всегда одни и те же слова «accepted by use, not checked: …», и `items`: Epic, номер Ticket-а, номер пункта и его текст. Пишет только
  `src/main/acceptance/list-file.ts`. Читает skill `owner-check` Harness-а: сообщение Orchestrator-у называет путь файла, поэтому текст
  пункта не идёт ни через агента, ни через shell. Список старше 30 дней удаляется, когда пишется следующий. В Ticket по-прежнему пишет
  skill, не worfy (ADR-0002). День в `stable-builds.json` теперь засчитывает клавиша, щелчок, прокрутка или фокус окна, но не первый
  фокус после старта: его берёт само окно, например после ночного Update.
- 2026-12-30 — Epic `worfy-insights`, Ticket 12: новая папка `<WORFY_DATA_DIR>/insights/week/` (0700, файлы 0600), пишет только main (`src/main/insights/week/weeks.ts`). Она есть
  только у разработчика worfy, пока в ней лежит ключ сервера; адрес сервера для неё не нужен. `key.json` — этот ключ, в своём `FileSecretStore`, как остальные ключи worfy (ADR-0052, ADR-0111). `numbers.json` —
  последний ответ сервера о каждой прочитанной неделе и время ответа, не больше 26 недель: суммы по всем установкам, тексты ошибок и имя приватного репозитория, без ID установок. «Remove» в Settings удаляет папку целиком.
- 2026-12-30 — `worfy-polish` Ticket 610: новые необязательные поля. У окна в `limits.json` — `roomToldAt`: когда SDK или usage-запрос последний раз сказали, что место есть. У сообщения в `assistant/window.json` — `time`: момент, названный в тексте, и его слова. У ожидания `limitsWaits` в `update/state.json` — `triedAt`: первая отклонённая попытка. У строки пробуждения в `assistant/journal.json` — `modelsWaitUntil`: когда сбросится первое исчерпанное окно другой модели, а с Ticket-а 615 и `modelResets`: сбросы других моделей, которых ждёт следующее пробуждение. Файлы без этих полей читаются как прежде.
- 2026-12-30 — `worfy-polish` Ticket 611: этот список не называл `<WORFY_DATA_DIR>/update/state.json`, состояние Update: последняя проверка, доступная и собранная сборка, прежняя копия, коммит, от которого вернулись, исход последнего перезапуска, ожидание конца Wave и процессы, запущенные из копии worfy. Пишет только main (`src/main/update/state.ts`), поля — `updateStateSchema` в `src/shared/ipc/update.ts`; нечитаемый файл откладывается, и состояние начинается пустым.
- 2026-12-31 — `worfy-guided-acceptance` Ticket 03: новый файл `<Project data folder>/acceptance-sitting.json` — ответы Sitting-а, которые ещё не отправлены. Слова
  владельца теперь лежат на диске: до отправки и не дольше; в `acceptance-sent.json` их по-прежнему нет. Поля: `version: 1`, `sitting` — id подхода, один у файлов всех его Project-ов,
  `startedAt`, `checks` и `held` (ответы, которые ждут конца Run-а Autopilot-а). У проверки — `id` (её имя в подходе), `order`, Epic, номера Ticket-а и пункта, `text` — текст пункта, по которому ответ находит свой пункт, `commit` и `shown` (что показано),
  `answer`, `words`, `step`, `problem` и `sendingAt` — отметка до отправки, чтобы после обрыва ответ не ушёл второй раз. Пишет только main (`src/main/acceptance/sitting-store.ts`), права 0600.
  Ушедший ответ сразу уходит из файла вместе со словами, пустой файл удаляется. Project, убранный из списка, забирает свои ответы: его файл удаляется, хотя остальная папка данных остаётся. Нечитаемый откладывается рядом как `.unreadable-…`: в этой копии слова остаются, пока её не удалят.
- 2026-12-31 — `worfy-guided-acceptance` Ticket 06, Check copy — второй экземпляр worfy на выдуманных данных, который worfy открывает для проверки экрана. Два новых места в папке данных Project-а,
  в репозиториях по-прежнему ничего.
  - `<Project data folder>/check-copy/<id>/` (0700) — всё, что есть у копии: её `WORFY_DATA_DIR`, Claude home, `CODEX_HOME`, домашняя папка, выдуманный Project, сценарии stand-in агента и два файла
    разговора, `ask.json` и `answer.json`. Пишут обе worfy, каждая свой файл. Папка живёт, пока открыто окно проверки: её удаляет worfy, которая её сделала, а после сбоя — следующий старт worfy,
    завершив сначала процесс, в command line которого стоят эта программа и id папки.
  - `<Project data folder>/acceptance-pictures/` (0700, файлы 0600) — снимки окна копии, которые человек оставил при «Something is wrong»: `<16 знаков hex>.png` и `index.json` (`version: 1`, у снимка —
    имя, Epic, номер Ticket-а, hash текста пункта и время; ни слов, ни текста пункта). Пишет только main (`src/main/acceptance/pictures.ts`). Путь снимка получает Orchestrator в сообщении с
    решением, в Ticket идёт только имя; ни одна Linked machine и ни один телефон снимок не получают. Снимок удаляется, когда ответ стал Yes или Skip, когда
    новый ответ «Something is wrong» из окна копии пришёл с другим снимком или без снимка, когда у пункта есть Pass, через 30 дней и вместе с Project-ом; слова, исправленные во вкладке Acceptance, его оставляют.
  - У проверки в `acceptance-sitting.json` — необязательные `picture`, имя снимка, и `copy` — какой была worfy (`stable`, `installed` или `dev`), когда ответили про её экран. Файлы без них читаются как прежде.
