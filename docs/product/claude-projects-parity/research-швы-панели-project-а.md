# Где встраивается панель Project-а: факты о коде для spec-а worfy-project-panel

Прочитано на `origin/main` `3169a4273` (2026-12-03 13:27, #2580) командами git, без fetch. Рабочая копия отстаёт (HEAD
`c66e7215a`): с диска взяты только `map.md`, записка `research-маршрут-follow-up-и-граница-с-assistant.md` (читалась
на `5ba6ca669`) и прототип. Путь без корня начинается с `src/`; `test/`, `docs/`, `.scratch/`, `harness/` написаны
целиком. «Вывод» — рассуждение по коду: приложение, build и test-ы не запускались. «Не проверено» — в конце.

**Поправки к карте и прежней записке**

- Esc в Session view на Canvas не ведёт: такого обработчика нет (P3).
- View девять (добавился `schedules`, `renderer/shell/Toolbar.tsx:26`). Кнопки видов: header — Canvas и Session, rail
  sidebar-а — Pull requests и Acceptance, footer — Pipeline, Runs, Schedules (`shared/layout/view-buttons.ts:25-29`).
- Источника `schedule` в ядре внимания на main нет: его добавит открытый worfy-schedules 06 (запуск Schedule-а, P10).
- worfy-schedules сделан на 7 из 15, worfy-memory на 6 из 7. Текста «Start again» в `src` нет (git grep).
- Продолжить после перезапуска можно не только Run: Session Node с `restart` показывает «Interrupted by restart» и
  Continue (`shared/ipc/sessions.ts:118-123`, `renderer/canvas/nodes/SessionNode.tsx:576`). В Needs you его нет.

## P1. Session view и его rail

- Rail стоит справа от чата (`renderer/session/SessionView.tsx:474-479`), у Product Session вместо него
  `ProductSessionPanel` (`:470-473`). Компонент написан дважды: `SessionView.tsx:125-136` и
  `session/SessionRail.tsx:8-19` (комментарий обещает слить); второй берёт `ExternalSessionPanel.tsx:286`, кроме окна
  Subagent-а. Итог: rail есть у Orchestrator-а, Session Node и внешней Session.
- Orchestrator узнаётся по `useOrchestratorView` (`:189`) или по Layout: `savedNode?.kind === 'orchestrator'` (`:271`).
  Заголовок «Orchestrator» стоит и до прихода view Session Node (`:267`). Вывод: решать по Layout, как `product`
  (`:235-237`), иначе панель на мгновение появится у другой Session.
- Блоки собирает glob `session/rail/index.ts:41-46`: Vendor 5 (у Orchestrator-а пуст), Binding 10, Subagents 20
  (`VendorRail.tsx:14`, `BindingRail.tsx:17`, `SubagentsRail.tsx:41`). `SessionPanel` экспортирован для test-ов и
  принимает `blocks` (`:186-187`). Вывод: вкладка Session — тот же `SessionRail` без правок.
- CSS: rail 300 px, `flex: none` (`session/session.css:411-419`); у чата минимума нет (`:319-325`); container queries
  заголовка (`:211,223,236`) rail не меняют. У Product Session полоса 40 px, раскрытая 300 px (`:482-496`).
- Окно 1280×800, минимум 800×520 (`shared/window/bounds.ts:16-17`). В прототипе панель 400 px (строка 568), чат не уже
  360 px (строка 209). Ширина чата при sidebar 264 px, сегодня / с панелью: 1280 — 716/616; 1024 — 460/360 (ровно
  минимум); 800 — 236/136. Сегодня rail ничто не складывает. Вывод: уже 1024 px нужно правило, образец — полоса 40 px.
- Образец ширины — sidebar: `renderer/shell/sidebar-width.ts:1-5,26-28` (узкое окно показывает уже и ничего не пишет),
  `:59-76` (одна запись за жест), схема `shared/settings/app-settings.ts:323-346`, перетаскивание —
  `shell/SidebarResizeHandle.tsx:11-31` на `theme/kit/Divider.tsx`. Divider отвергает неположительный rate (`:67-68`),
  ← уменьшает значение (`:126-131`): для панели справа хранить ширину левой части, как `session/SplitDivider.tsx:33-45`.
- Test-ы rail-а: unit `session-view`, `session-rail-discovery`, `product-session-panel`, `subagent-nodes`; e2e —
  `session-back.spec.ts:125-150`, `subagent-tree.spec.ts:171-180`. Эталонных картинок с rail нет (снимки
  `session-view.spec.ts` идут в outputPath); axe проходит этот вид (`test/e2e/a11y.spec.ts:86-93`).
- Поверх правого края рисуются Getting started (`shell/AppShell.tsx:187-189`) и toast-ы (`toast/placement.ts:1-6`).

## P2. Стартовый вид

- Задан в `renderer/session/navigation.ts:44` (`view: 'canvas'`, `opened: {}`), `main.tsx:81-90` даёт его AppShell.
  При `view: 'session'` и пустом `opened` виден Orchestrator (`SessionView.tsx:498-501`).
- View один на окно, не на Project (`navigation.ts:5-8`): смена Project-а на той же Machine его не меняет
  (`projects/useProjects.ts:148-169`), а Session view вернёт последнюю Session Project-а (`navigation.ts:111-115`).
  Вход в Project Linked machine и возврат загружают окно заново (`useProjects.ts:158,162,236`). Вывод: spec должен
  сказать, «Project открывается на Orchestrator-е» — это старт окна или каждый вход в Project.
- Все девять view смонтированы, неактивный скрыт (`AppShell.tsx:126-178`). В overlays Canvas лежит общая логика
  (NotificationTarget, CardBridge, BrowserLayer, SessionNodes): Canvas размонтировать нельзя.
- **Видно только на Canvas:** «Plan your first epic →» (`canvas/overlays/FirstEpic.tsx:1-10`); причина, по которой
  Linked machine недоступна (`main.tsx:92-104`, у Session view её нет, `:107`); Resume и Discard Run-а
  (`canvas/actions/AutopilotAction.tsx:526-536`). Новый стартовый вид их скроет.
- e2e: 184 spec-а; `canvasReady` зовут 88, признак Canvas есть в 135, кнопку «Session» нажимают 10 (git grep).
  `canvasReady` (`test/e2e/helpers.ts:581-675`) ждёт `.react-flow__viewport` и неподвижных Node-ов. Вывод: при скрытом
  Canvas он пройдёт, ничего не проверив. Вход один — `launchApp` (`helpers.ts:306`); образец переключателя — три env
  `WORFY_*_AUTO=0` (`test/e2e/launch-env.ts:96-106`). Старт Canvas меряют `start-budget.ts` и `frame-budget.spec.ts`.
- First run ставит Canvas сам (`shell/FirstRunChecks.tsx:341,512`). Guide и Update Canvas не предполагают (git grep).
  Уведомление открывает цель из любого view (`canvas/overlays/NotificationTarget.tsx:26-43`).
- Orchestrator ни разу не запускался: main сам открывает его у активного Project-а
  (`main/agent/app-orchestrators.ts:211-222`), view зовёт `orchestrator.open` (`SessionView.tsx:79-85`), тот создаёт
  Node и Session (`main/agent/orchestrator.ts:303-320`). До ответа — «Starting the Orchestrator…» (`:508-514`), потом
  «No messages yet». Отказ пишется только в console (`SessionView.tsx:84`): строка «Starting…» остаётся без причины.
- Read-only Linked machine: «No Orchestrator yet. <причина>» (`:97-108`); нет Project-а: «No project» (`:486-491`).

## P3. Переходы между Canvas и Session view

- На Canvas ведёт 21 вызов: `acceptance/open.ts:34`, `changes/ChangesView.tsx:235`, `RunHistoryView.tsx:189,211`,
  `palette/commands.ts:159` (Go to) и ещё шесть там же, `pipeline/PipelineBoard.tsx:253`, `HistoryPopover.tsx:170`,
  `BindingRail.tsx:113`, `shell/FirstRunChecks.tsx:341,512`, `SessionsSection.tsx:172,197,208`,
  `stories/StoryView.tsx:776,795`. Двойной щелчок по Node — `navigation.ts:134-144`, открыть Session — `:92-102`,
  назад к Orchestrator-у — `openOrchestrator` (`:153-159`). Правки не нужны.
- **Esc** в Session view только прерывает turn из поля ввода (`session/MessageInput.tsx:360-364`,
  `docs/features/app-shell.md:530`). На Canvas он ведёт из Runs (`RunHistoryView.tsx:205-211`) и Code story
  (`StoryView.tsx:790-795`), а Changes возвращает туда, откуда открыт (`changes/open.ts:73-82`).
- Без правки кода изменится то, что зависит от вида. Щелчок по Session в sidebar на Session view открывает её там, на
  Canvas — центрирует Node (`SessionsSection.tsx:194-210`): после старта он уведёт от панели. Так же Resume из истории
  (`HistoryPopover.tsx:189-223`). Question toast не показывается для Session на экране
  (`session/question-toast.ts:25-28,85`). Focus mode закрывается вне Canvas (`canvas/overlays/FocusEntry.tsx:43-44`).
- Code story и Run, открытые из панели, вернут на Canvas; нужен «back» — образец Changes (`changes/open.ts:70-82`).

## P4. Claude memory

- `ClaudeMemoryPanel({ projectId, onSessionOpened? })` — `renderer/claude-memory/ClaudeMemoryPanel.tsx:24-29,204-265`;
  комментарий `:7-10` говорит, что вкладка Context возьмёт его как есть. Сегодня его ставит
  `renderer/settings/ClaudeMemorySection.tsx:17-22` (Linked machine и «нет Project-а» — текст, `key={project.id}`).
- Каналы `claudeMemory.read/reveal/save/deletePreview/delete` — все `local`
  (`shared/ipc/claude-memory.ts:67-131`): у Project-а Linked machine раздела памяти не будет. Читается при показе, по
  Reload и после записи, файлы не отслеживаются (`docs/features/claude-memory.md:17-18`).
- Второе место: повторить ветки Settings; монтировать только открытую вкладку; `data-testid="claude-memory"`
  встретится дважды, когда Settings открыт поверх; щелчок по автору записи открывает его Session
  (`ClaudeMemoryPanel.tsx:78-81`) и уводит с Orchestrator-а.

## P5. Вкладка Context

- **Instructions.** CLAUDE.md и AGENTS.md worfy не показывает: CLAUDE.md в `src` есть лишь в переносе Harness-а
  (`main/harness/migrate/plan.ts:361-362`), AGENTS.md нет совсем. `rules.md` Profile-а виден только черновиком в Connect
  project (`renderer/projects/ConnectProject.tsx:632-634`), правила Harness-а (`harness/hooks/rules/*.md`) не видны.
  Список и его канал — новые.
- Что читает Session: `rules.md` подмешивает `harness/hooks/session-start.mjs:170-190`, личный `user/rules.md` —
  `harness/hooks/inject-rules.mjs:187-192`. Прототип (строки 870-875): CLAUDE.md, личный CLAUDE.md, rules.md, Profile.
- **Тексты.** `docs.read` отдаёт только HANDOFF.md и ADR (`shared/ipc/docs.ts:9-13,69-81`), в Full mode — с main-ветки
  (`main/ipc/docs.ts:51-61`). `shell.openInEditor` открывает `.md` сразу, на Linked machine не работает
  (`main/ipc/shell.ts:303-322`). Glossary — поле Profile-а `docs.context.path` (`shared/ipc/profile-edit.ts:46`).
- **Files.** Списка файлов Project-а нет. Вложения: картинки — в общей папке данных (`main/agent/attachments.ts:16-21`),
  прочие файлы извне — в `<папка данных Project-а>/attachments/<id>/` (`:9-11`), файл внутри Project-а идёт путём
  (`:7-9`); канала списка нет. «Drop a file here…» из прототипа (`filesBody`) в коде нет: это новая работа.

## P6. Cards

- Element: iframe, `sandbox="allow-scripts allow-same-origin"`, ключ url#revision, без preload
  (`renderer/canvas/nodes/CardNode.tsx:38,131-145`). Загружен при zoom ≥ 0.4, у закреплённого и в Focus mode
  (`:31,114-116`); Node вне экрана размонтирован (`canvas/Canvas.tsx:481`). CardNode держится на hook-ах React Flow
  (`:110,114,117`) и вне Canvas не годится; `useCard`, `frameUrl` и sandbox годятся.
- Protocol и CSP: `main/cards/protocol.ts:53-71` (сеть — только `https:`, без frame-ов и форм, no-store), runtime
  вставляется `:101-125`, обработчик — на session по умолчанию `:364-366`. Окно открыть нельзя
  (`main/window.ts:270-276`), разрешений нет (`:401-403`). ADR: 0012 (origin, sandbox, CSP), 0015 (закрытый набор
  `window.worfy`), 0003 (Cards — файлы), 0005 (что worfy хранит сам).
- Bridge ищет `[data-card-id] iframe` во всём document, только активный Project
  (`canvas/overlays/CardBridge.tsx:27-37,94-146`). Вывод: Pinned Card в панели с `data-card-id` обслужит он же; но
  `cardText` берёт первый frame (`canvas/card-bridge.ts:168-170`), а два frame одной Card делят localStorage и могут
  оба звать `data.set`.
- Код Card в скрытом показе. Без bridge `data.get` и workflow не ответят (у `request()` нет timeout,
  `card-runtime/worfy-card.ts:51-59,78-99`), сеть https доступна. С bridge `data.set` пишет файл без вопроса
  (`main/cards/data.ts:1-34`), `ask` показывает диалог (`main/ipc/card-api.ts:51-64`, отказ только без человека
  `:40-45`). Read-only экран пишущие вызовы отклоняет (`CardBridge.tsx:67-70`) — образец.
- Файлы: `main/cards/store.ts` — `list` `:208-219` (канала и времени нет), `onChange` `:222-225`, revision в памяти
  (`:139`), слежение с первого `info()` (`:227-280`). Каналы — `shared/ipc/cards.ts:33,36,75-87`.
- PNG: `capturePage` и `nativeImage` в `src` нет; CDP-снимок есть только у Browser-а (`main/browser/cdp.ts:611-615`), в
  памяти (`main/browser/live.ts:64-69`). Пути: (а) снять видимую Card с окна — скрытого показа нет, но Card должна быть
  на экране и ничем не закрыта; (б) скрытое окно; (в) offscreen — в репозитории не применялся.
- Запрета скрытых окон в ADR и features не нашёл; ADR-0078 (Browser Node) отверг offscreen-кадры на CPU
  (`docs/adr/0078-browser-node.md:120`). Замысел — одно окно (`window.ts:271-272`). Прецедент второго — окно входа
  Integration-а: своя partition, без preload (`main/integrations/auth/oauth.ts:134-142`), вне рассылки событий
  (`main/broadcast.ts:12-21`), но не вне `window-all-closed` (`main/index.ts:354-356`): вне macOS скрытое окно не даст
  приложению завершиться. Protocol `worfy-card` есть только у session по умолчанию.

## P7. HTML-прототипы

- На main пять файлов `docs/product/<тема>/prototype-*.html`, в `.scratch` ни одного. Правило — один самодостаточный
  HTML в папке темы (`harness/hooks/rules/product.md:31-33`), имя не задано; в Silent mode тема лежит в Workflow folder.
- Своего показа нет: `shell.openInEditor` для `.html` сперва спрашивает (`main/ipc/shell.ts:168-186,275-289`).
- Watcher `docs/` открытого Project-а сообщает о любом изменении в теме (`main/docs/watch.ts:240-245,315-342`) событием
  `product.changed` (`shared/ipc/product.ts:45-46`). Списка файлов темы нет (`:15-31`): список `.html` — новый.
- Вывод: показ прототипа внутри worfy требует protocol-а с sandbox и CSP, как у Card; картинка — те же пути, что в P6.

## P8. Evidence

- Миниатюра — `<img>` с целым файлом, уменьшенной копии нет (`renderer/canvas/nodes/EvidencePreview.tsx:80-83`, props
  `:32-43`); адрес `evidenceFileUrl` (`shared/images.ts:124`), лимит 8 MB (`:105`), Linked machine не показывает
  (`main/images/stores.ts:3-6`). Матрицу уже использует вид Acceptance (`AcceptanceView.tsx:24,276`).
- **Несовпадение.** В Full mode строки Evidence читаются с main-ветки (`main/workflow/reader.ts:488-506`), а файлы — с
  диска, из папки Project-а (`main/images/stores.ts:40-47`). Если папка отстаёт от main, у новейших миниатюр будет «File
  not found», а Results показывает именно новейшие.
- **Времени нет** (`shared/workflow/types.ts:180-195`). Варианты: `statusAt` Ticket-а (`:65`), mtime (меняется при
  checkout), commit, добавивший файл, — `tree.addedAt(pattern)` (`main/workflow/main-ref.ts:382-394`, один `git log`),
  так получено время spec-ов (`reader.ts:524-543`). Последнее вернее; цену на `.scratch/*/evidence` не мерил.
- Объём на main: 1146 файлов, 172 MB, крупнейший 819 KB; строк `screenshot` и `video` 276 в 82 Ticket-ах.

## P9. Code stories

- Файловые (на main 285): `storyEntrySchema` без времени (`shared/workflow/types.ts:135-145`), список `epic.stories`
  строит `reader.ts:512-522`. Сделанные кнопкой: `stories.json` в папке данных Project-а, main их перечисляет
  (`readSavedStories`, `main/stories/store.ts:62-69`, есть `savedAt`), но канал один — по ключу
  (`shared/ipc/stories.ts:241`). Список для панели — новый канал; время файловых — тем же `addedAt`.
- Открыть откуда угодно: `openStoryFile(projectId, path)` `renderer/stories/open.ts:95-102`, `openMadeStory` `:130`.

## P10. Источники Needs you

- **Открытые запросы.** `Session.openRequests()` `main/agent/session.ts:411-414`; Session-ы — `registry.list()`
  (`main/agent/session/registry.ts:161-163`, Project-а нет); события (`permission_request`, `question_request`,
  `…_resolved`) — `registry.observe` (`:96-100`). Session → Project: cwd из `init` и `projectOfPath`
  (`main/assistant/core/sources.ts:36-57,78-81`) или owner из view (`main/agent/live-sessions.ts:70-76`, private).
  Каналы `agent.requests` read, `agent.permission` и `agent.answerQuestion` write (`shared/ipc/agent.ts:174,200,214`).
  Карточки `session/QuestionCard.tsx:34-39` и `session/PermissionCard.tsx:26-30` узнают ответ по логу окна и свёрстаны
  классами transcript-а; запрос самого Orchestrator-а нарисуется дважды — в чате и в панели.
- **Acceptance.** `AcceptanceService` (`main/acceptance/service.ts:105-335`) следит за всеми Project-ами (`subscribe`
  `:160`). Правило — чистая `acceptanceQueue` (`shared/acceptance/queue.ts:88-118`); «Waits for you» — строка Ticket-а с
  `blockedReason` (`:94-96`). Число «Ready to check» без отправленных (`renderer/acceptance/useAcceptance.ts:59-67`)
  учитывает и отметки самого окна. Каналы `acceptance.get/changed` — `project` read, без Project-а в запросе.
- **Ответ Orchestrator-у.** Готового нет. Образцы: launcher (`main/actions/launch.ts:499-519`) открывает Orchestrator-а,
  шлёт текст и ставит «Sent», но отказывает, пока в Project-е идёт Autopilot (`:500,510`); `agent.send`
  (`shared/ipc/agent.ts:78-86`, write) не отказывает. Spec решает путь, текст и где хранится «отправлено».
- **PR.** `PR_NEED_YOU` (`shared/ipc/pr-inbox.ts:20`), чтение и `onChange` — `main/ipc/pr-inbox.ts:124-147`, счёт —
  `main/ipc/project-pulse.ts:54-63`.
- **Autopilot.** Схема (`reason`, `resumable`, `cutOff`, `unknownSideEffects`) — `shared/ipc/autopilot.ts:105-187`;
  каналы start, resume, discard, include — write, state и changed — read (`:228-339`). Состояние —
  `main/autopilot/run.ts:1229-1254`; изменения внутри main выходят только через `onChange`
  (`main/ipc/autopilot.ts:267-272`): hub-у нужна строка там. После перезапуска `cutOff` восстановится из journal-а, а
  снимок остановленного Run-а (`this.last`, `run.ts:1235`) — нет: карточка «Start again…» пропадёт. Отметки «прочитано»
  нет: любая из 24 причин (`shared/autopilot/cycle.ts:78-103`, среди них `tickets-done` и `user-stop`) держится до
  следующего Run-а. Окно старта — `askStart` (`renderer/autopilot/start-modal.ts:93-110`).
- **Session в `error`.** Session Node — `sharedNodeSessions().list(projectId)` (`shared/ipc/sessions.ts:100-126`),
  Orchestrator — `orchestratorViewSchema` (`shared/ipc/orchestrator.ts:67-92`). Сообщение запускает Session снова
  (`main/agent/session.ts:481-500,1008-1010`), но её очередь ждёт «Send queued» (`:1210-1211`). Изменения в main —
  `publish` (`main/agent/app-node-sessions.ts:72-76`, `app-orchestrators.ts:134-143`) и событие `state`.
- **Ticket-ы, которые ждут владельца.** За моделью всех Project-ов в main следит `followWorkflows`
  (`main/workflow/waits-notify.ts:132`). Правил «ждёт человека» два: `waits-notify.ts:51` (владелец или Machine) и
  `shared/ipc/project-pulse.ts:49-52` (blocked или кто угодно, кроме агента).
- **Schedule.** `ATTENTION_SOURCES` (`shared/assistant/attention.ts:15`) без `schedule`; виды — в spec-е
  (`.scratch/worfy-schedules/spec.md:310-313`, таблица `:398-416`), код — Ticket-ы 05 и 06. API ядра: `items(scope)` и
  `subscribe` (`main/assistant/core/attention-core.ts:161-176`), `appAttentionCore()` — null до старта
  (`core/app.ts:24-26`); каналы ядра `local`, поэтому hub читает его в процессе. Сегодня есть только счётчик окна
  `useSchedulesNeedYou` (`renderer/schedules/useSchedules.ts:69-74`) по каналу `schedules.list`.
- **Образцы hub-а.** `ProjectPulseHub` (`main/claude-home/pulse.ts:32-65,86-258`): источники объектом, слияние чтений,
  сравнение JSON; handlers с фильтром `localOnly` для Linked machine — `main/ipc/project-pulse.ts:35-51`. Scheduler
  push-а — `main/push/scheduler.ts:26-42` (сбор 950 мс, пауза 1 с). Вывод: подходит первый, все источники уже в main.
- **Перевод sidebar-а** трогает `renderer/projects/useProjectPulse.ts:81-91` («N busy», «N PR need you», «N waits»),
  `shell/sidebar/ProjectsSection.tsx`, badge-и `shell/views.tsx:72-100` (охват разный: Acceptance и Schedules — все
  Project-ы, Pull requests и Pipeline — открытый). `live` и `busy` нужны `SessionsSection.tsx`: pulse остаётся. Test-ы:
  `test/contract/project-pulse.test.ts`, unit `project-pulse-line`, `sidebar-all-projects`; четыре e2e (`sidebar-rail`,
  `sidebar-sections`, `linked-machines`, `getting-started-highlight`).

## P11. In work

- `StageHub` (`main/workflow/stages.ts:466-552`): `open`, `current` без запуска, `onChange`; gh и git раз в минуту при
  подписке. Каналы `pipeline.get/close/changed` (`shared/ipc/pipeline.ts:50-56`) — `project` read. На активный Project
  уже подписаны Canvas (`canvas/sources/epics.ts:785`), `views.tsx:91` и `PipelineSection.tsx:47`.
- Строка: `shared/workflow/pipeline.ts:227-268` (Stage, `kind`, `blocked`, `waits`, `enteredAt`); PR одного
  репозитория — поле модели (`types.ts:73`). Образец списка — `shell/sidebar/PipelineSection.tsx:46-113`,
  `renderer/pipeline/board.ts:52-59`. Вывод, соответствие Stage-ей: implementing → Working; ci, agent-review,
  human-review, check, release → PR; gate-merge, awaiting-merge, deploy, closing → Landing.
- **Wave N** неоткуда взять, кроме Run-а: `AutopilotState.wave` только для его Epic-а (`shared/ipc/autopilot.ts:57`);
  `waveNumbers` (`shared/workflow/waves.ts:244-265`) не даёт номера сделанным и взятым Ticket-ам; таблица Waves spec-а —
  `parseWavePlan` (`shared/workflow/wave-plan.ts:76-98`, нужен текст `spec.md`). Work track берёт номер из journal-а
  (`main/work-track/service.ts:248-280`). Spec должен назвать источник и вид строки без номера.
- Ticket → Subagent: `resolveAgentBindings` (`shared/binding/agents.ts:19-42`, признаки `resolve.ts:6-24`). Путь задачи
  узнаётся по `.scratch` (`shared/binding/signals.ts:42`): в Silent mode Subagent-а связывает только `ticket claim`.
- Открыть Subagent-а: `openSession({ nodeId, projectId, external: { sessionId, agentId } })`
  (`session/rail/SubagentsRail.tsx:242-245`). Он сменяет view Orchestrator-а (панели там нет) и запоминается как
  последняя Session Project-а (`navigation.ts:92-102`); Back ведёт к родителю (`:181-184`).

## P12. Бюджеты и правила

- ADR-0116 (бюджет main-потока): p99 ≤ 50 мс и ни одной остановки дольше 200 мс
  (`docs/adr/0116-main-thread-budget.md:17-21`). Test `test/contract/main-thread-budget.test.ts:128-200` видит только
  источники со сценарием: новому hub-у нужен свой. Правило 7 (`:69-81`): тяжёлое чтение в worker-е, push вместо опроса,
  слияние ≤ 1 раза в секунду на ключ, без повторной отправки того же.
- Кадры: 16 мс и 200 мс (`test/e2e/frame-budget.ts:20`, в CI только 200, `:43-52`), измеряются при видимом Canvas
  (`frame-budget.spec.ts:14-30`): test-а кадров Session view нет, смена стартового вида поменяет измеряемое. Окно
  (worfy-perf 06): store на Session, delta-ы на кадр (`.scratch/worfy-perf/spec.md:57-69`).
- Вывод: панель видна почти всегда, поэтому скрытая вкладка не рисуется, а картинки грузятся только видимые.

## P13. Test-ы и process

- Contract hub-а: `test/contract/project-pulse.test.ts:1-110` (FakeWindow, клиент Linked machine, local-only). Секция и
  панель: `acceptance-section.test.tsx`, `product-session-panel.test.tsx`. e2e — `session-view.spec.ts`; снимки двух тем
  `test/e2e/snapshots.ts:36-53`; новый spec — строка в `scripts/e2e-specs.table.json`.
- UI-Ticket сдаёт: падающий test первым, unit, снимки двух тем, строки Evidence, Code story
  (`harness/skills/ship-ticket/implementer-finish.md:27-29`), английскую страницу features в том же PR; новая выходит EN
  и RU вместе, старая русская может отстать (`docs/features/README.md:95-122`), статья Guide тоже (ADR-0090, Guide).
  Документация обычно идёт отдельным Ticket-ом перед приёмкой.
- ADR: последний 0118 (Schedules), 0119 свободен; номера не бронируют (`.scratch/worfy-schedules/spec.md:378`),
  `preflight` печатает свободный (`docs/features/harness.md:432`).
- Ticket-ов в Epic-е: layout 8, memory 7, acceptance 10, perf 15, schedules 15, assistant 27; один Ticket — один PR,
  чаще 200–900 строк `src` в 5–15 файлах; Waves — таблица в spec-е, последний Ticket — приёмка владельца.

## P14. Что в работе рядом

- **worfy-schedules** (7 из 15): открыты 05 (планировщик, `main/index.ts`), 06 (`main/assistant/core/sources.ts`,
  `main/notify.ts`, `main/agent/session.ts`), 08, 09, 11 (`window-all-closed`), 12 (документация), 14 (приёмка), 15.
- **worfy-polish**: открыты 197, 201 (вопрос по строке Code story), 202–204, 208 (Run у фрагмента кода в чате:
  `renderer/markdown/`, Terminal). 183 (пауза Project-а) и 205–207 (кнопки чата) уже на main, меняли `renderer/session`.
- **worfy-layout** сделан весь. Ждут приёмки владельца memory, perf, assistant, acceptance, changes-view, code-stories,
  limits-ledger, integrations, mcp-live, pr-review: их код на main. Остальные открытые Epic-и подробно не смотрел.
  **worfy-prompt-privacy** — принятый черновик без Ticket-ов (поле ввода и вложения, не панель).

## Выводы

**Seam-ы, на которых тестировать (четыре).** (1) Чистые функции в `shared`: Needs you, порядок Results, Stage → Working,
PR, Landing (как `acceptanceQueue`). (2) Один hub в main: contract-test как у project-pulse и сценарий бюджета.
(3) Панель через экспортированный `SessionPanel`. (4) Один e2e вида Orchestrator-а; axe уже проходит.

**Самое рискованное — картинки в Results.** Снимать нечем, а Card и прототип — код агента, который при скрытом показе
выполняется, когда на него никто не смотрит: сеть https открыта, bridge пишет файлы и показывает диалоги, скрытое окно
мешает завершению приложения, protocol есть только у session по умолчанию. Плюс файлы Evidence с диска против строк с
main-ветки. Предлагаю снимать видимую Card, для остальных — рисованный placeholder, скрытое окно — только со своим ADR.
Самая большая механическая работа — стартовый вид: 135 из 184 e2e рассчитаны на Canvas.

**Spec должен решить:** какие из 24 причин остановки дают карточку и когда она уходит; входит ли Continue Session-ы;
одно правило «ждёт человека»; путь и текст Answer, пока идёт Autopilot; кто рисует запрос Orchestrator-а; что видно при
800–1024 px; где Resume, Discard, причина недоступности Linked machine и первый Epic; время и источник файлов Evidence;
источник «Wave N»; возврат к панели из Subagent-а, Code story и Run-а; старт окна или каждый вход в Project.

**Waves.** 1 (параллельно): ADR-0119 и термины; чистые функции и hub с каналом и сценарием; каркас панели с вкладкой
Session, шириной и правилом узкого окна. 2: Needs you; sidebar на hub; In work; Context. 3: список Results со временем,
плитки (Evidence, рисованные), Library. 4: картинки Card и прототипов, Pinned Card, «+». 5: стартовый вид с
переключателем e2e, документация EN и RU, Guide, приёмка. Сами по себе полезны: hub с sidebar-ом, каркас, In work,
Context, стартовый вид. Пункты Schedule — после worfy-schedules 06, до него их даёт `schedules.list`.

## Не проверено

- React Flow, Terminal и Browser (`<webview>`) в Canvas, скрытом с самого старта; цена `git log` для времён.
- `theme.spec.ts`, `theme-shadows.spec.ts` и четыре e2e из P10 открыты не были (найдены git grep-ом).
- Что Codex читает из AGENTS.md; что даёт `projectPulse` для Project-ов Linked machine; равен ли `origin/main` GitHub-у.
- Любое измерение: кадры Session view, память второй копии Card, время первого `acceptance.get`.
