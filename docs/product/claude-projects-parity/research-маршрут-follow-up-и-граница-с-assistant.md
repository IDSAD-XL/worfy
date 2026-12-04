# Заметка: как follow-up находит свою Session и где граница Assistant-а с панелью Project-а

Собрана 2026-12-02, тема `claude-projects-parity`; продолжает `research-что-уже-есть-разговор-library-удобства.md`
(2026-11-28) и её не повторяет. Прочитано через git на `origin/main` = **`5ba6ca669`** (локальная ссылка, без fetch);
ничего не запускалось. Пути `main/`, `shared/`, `renderer/` — в `src/`; полный путь — при первом упоминании, дальше имя
файла; страница без папки — в `docs/features/`; `:12` — строка последнего названного файла. Binding — связь Session с
Ticket-ом или Epic-ом; Run — один запуск Autopilot, идёт Wave-ами (пачками Ticket-ов); Attention item — пункт списка
Assistant-а; notice — строка worfy в разговоре, модель её не видит; Stage — место Ticket-а в Pipeline.

## Что устарело в прежней заметке
- `assistant.md` сдвинулась: Work stands — `assistant.md:243` (было 225, так и в `map.md`), закрытый список —
  `:270-283`, кнопки item-а — `:107-115`, уведомления — `:488-513`, «starts no Session the user has not read» — `:538`.
- Week, доля 7-дневного окна Limits, есть у каждой Session (`sessions.md:285-289`). Новая Session Orchestrator-а — не
  «перед каждой Wave», а после первой и только если он свободен (`autopilot.md:236-239`).
- Новое: Claude memory (`claude-memory.md`); item-ы PR и «Harness plugin» worfy закрывает сам (`assistant.md:188-198`).

## A1. Где worfy кладёт текст в существующую Session по щелчку
- Дно одно — `Session.send` (`main/agent/session.ts:473-488`): Session свободна — `sent`; ход, открытый запрос или
  удержание — `queued`; `error` — новый process того же разговора (`:469-471`). Снять можно только queued (`:496-499`).
- Остался только transcript — `NodeSessions.started` продолжает Session (`main/agent/node-sessions.ts:323-328`); отказы:
  открыта в worfy, живёт в terminal или Claude desktop, нет transcript-а или папки (`sessions.md:161-170`).
- Linked machine: каналы отправки — `project`, `write`; исполняет Machine, где живёт Project, при Read only отказ
  (`main/link/ipc-adapter.ts:14-19`). Vendor проверяет только вход 4, прочие шлют и в Codex.
- Функции «выбрать адресата» нет, у каждого входа своя; `storedTargets` написана дважды
  (`main/actions/launch.ts:200-204`, `main/changes/targets.ts:60-63`). Subagent адресатом не бывает: «a message cannot
  reach them» (`targets.ts:9-10`); каналы `agent.*` знают только `sessionId` (`shared/ipc/agent.ts:74-82`).
- Цена «Not cached any more: … re-reads ≈210K tokens» видна только над полем самой Session (`sessions.md:321-324`).
1. **Поле Session view и Session Node** → показанная Session (`main/ipc/agent.ts:275-317`). Ход: chip «N queued»
   (`sessions.md:139-144`). Закрытая Session Node сначала Resume (`:157-159`). Run: не отказ, а `human-input` в journal
   (`autopilot.md:188-191`). Ушло или в очереди, канал не отвечает (`shared/ipc/agent.ts:79`). Здесь единственный разбор
   текста в main: `/worfy:epic-wave …` до агента не доходит (`main/ipc/agent.ts:278`).
2. **Changes → Send** → «To»: Session Node с сохранённым Binding (manual, launch) к Ticket-у, любой Vendor и давность,
   или Orchestrator; по умолчанию новейшая запись (`targets.ts:68-106`). Не идёт — окно стартует
   (`renderer/changes/line-comments.tsx:393-398`). Toast `Sent N comments to <title>`, и для queued тоже (`:494-509`).
   Run: «Autopilot is running» (`renderer/changes/Tray.tsx:113-117`).
3. **Ask the Session to rewrite** → Session черновика; закрыта — отказ (`renderer/pr-inbox/DraftThread.tsx:544-550`).
4. **Fix checks, Resolve conflicts, Address comments** → `ticketSession` (`launch.ts:443-462`): сохранённый Binding к
   Ticket-у PR, только Claude Code, запись моложе 24 часов (`:182`), новейшая; не идёт — продолжает (`:419`), нет —
   новая Session (`:427-431`). Отказ при Autopilot (`:389`) и пока Orchestrator занят Wave этого Epic-а (`:411-415`).
   Видно: notice «worfy: Fix checks for repo#N sent to (queued in) this Session» (`:195-197`), toast «Sent to / Queued
   for the Session of epic NN» или «Started a Session» (`renderer/pr-inbox/PrFollowButton.tsx:35-39`). Только этот
   toast различает sent и queued.
5. **Run wave, Process gate queue, Record owner check** → Orchestrator, при Autopilot отказ (`launch.ts:470-519`).
6. **Card, `worfy.ask`** → живой последний редактор, иначе Orchestrator (`main/cards/ask.ts:117-124`); окно с адресатом
   и точным текстом, адресат без человека — отказ (`cards.md:175-186`).
7. **Save в Product Session** → Orchestrator, при Autopilot ничего (`main/product/save-signal.ts:158-162`). **Continue**
   после restart-а и **Stop** у Autopilot → та же Session (`node-sessions.ts:366-372`, `main/autopilot/run.ts:3643`).
8. Без щелчка: Run, Auto-continue (`main/agent/orchestrator-continue.ts:355-384`), restart
   (`main/agent/continuity.ts:412-414`), Update (`main/update/wave-boundary.ts:162`), закрытый список (B4).

## A2. Binding
- У агента один, у Ticket-а агентов сколько угодно (`CONTEXT.md:503`). При Wave Orchestrator связан с Epic-ом,
  исполнители — с Ticket-ами (`workflow.md:541`).
- Виды, сильный первым: manual, launch, claim, skill epic-wave, branch или worktree, skill ship-ticket, task
  (`shared/binding/resolve.ts:239-248`). Хранятся два первых, прочие — из transcript-а (`workflow.md:571-574`).
- Карты «Ticket → Session-ы» в main нет, её строит окно (`renderer/binding/store.ts:262`); main выводит Binding-и для
  Limits ledger, Archive и restart-а (`main/usage/service.ts:140`, `main/layout/archive.ts:818`, `continuity.ts:119`).
- Из нескольких побеждает новейшая запись: у кнопок PR до 24 часов и только Claude Code (`launch.ts:455-461`), в Changes
  без срока. Автоматических Binding-ов оба не видят: Wave, набранная руками, для них без Epic-а (`launch.ts:411`).

## A3. Что main знает о живой Session без модели
- В памяти: `SessionNodeView` — Project, Vendor, state, cwd, без title и Ticket-а (`shared/ipc/sessions.ts:100-127`);
  история — title или первый prompt, cwd, branch, время (`shared/ipc/claude-home.ts:41-67`); сигналы Binding-а
  (`main/claude-home/binding-signals.ts:20-37`); Ticket — title, state, Waits, PR, branch
  (`shared/workflow/types.ts:53-89`); PR по ветке, worktree по cwd (`shared/ipc/checks.ts:244`, `:263`).
- Последний статус-блок — только у Orchestrator-а (`main/agent/orchestrator.ts:855-860`), Live summary — только у
  Product Session (`shared/agent/events.ts:166-172`). Изменённых файлов нет: Changes читает git по запросу.
- Поиск: Command palette ищет короткий запрос в заголовке (`renderer/find/search-index.ts:63-104`), поиск по
  transcript-ам — подстроку (`main/claude-home/search.ts:133-136`). Сообщению нужно обратное: найти в нём `epic/NN`,
  `#PR`, branch, слова title. Целиком этого нет, есть куски: аргументы skill-ов (`resolve.ts:133-152`), путь Ticket-а
  (`shared/binding/signals.ts:71-74`), `#N` в комментариях PR (`renderer/markdown/github.ts:36`).
- `@` в `renderer/session/` не разбирают (git grep). Session picker — Session-ы с Node-ом на Canvas, title и статус, без
  Ticket-а и Subagent-ов (`renderer/session/session-picker.ts:12-29`).

## A4. Вызовы модели, которые main делает сам
- Live summary: Haiku 5.5, effort low, без tools, process на вызов, не чаще 30 с
  (`main/vendors/claude/narrator.ts:58-70`, `main/agent/narrator.ts:24-26`). Terminal AI: Haiku 5.5 или Sonnet
  (`main/vendors/claude/terminal-ai.ts:37-82`). Проверки Slack и Jira: Haiku
  (`main/vendors/claude/connector-check.ts:42`). Session Assistant-а: `opus`, до 40 ходов (`assistant.md:431-432`).
  `oneShot`: черновик Profile-а, Code stories (`main/projects/connect.ts:543`, `main/stories/ask.ts:321`), на Codex
  ошибка (`main/vendors/codex/one-shot.ts:7`).
- Числа есть только у Terminal AI: Haiku 5.5 low — 20 из 20 за 5 с, медиана 1864 мс, p90 2558, max 2835
  (`.scratch/worfy-polish/issues/135-одноразовые-вызовы-haiku-на-haiku-5-5.md:92-99`), $0,10 / $0,50 за 1M token-ов
  (`:23`); 34 запроса не сдвинули 5-часовое окно на 1 % (`docs/adr/0058-terminal-ai-assist-process.md:154-155`).
- Limits: вызов по своей воле стоит при 80 % 5-часового окна, вызов по просьбе — только при отказе
  (`main/agent/limits-gate.ts:19-48`). Проверяют Assistant и Terminal AI (`main/assistant/actions/closed-list.ts:201`,
  `main/assistant/budget/wake-gate.ts:36`, `main/terminal-ai/limits-gate.ts:13`); narrator и `oneShot` — нет (git grep).
- Ключи API убираются (`main/agent/env.ts:38`); подписка вместо ключа — принятый риск только владельца
  (`docs/adr/0058-terminal-ai-assist-process.md:135-142`). Правила о вызове на каждое сообщение нет.

## A5. Сообщения между Session-ами средствами Claude Code
- worfy их не выключает: у обычной Session `disallowedTools` не задан (`main/vendors/claude/query.ts:459-500`), в списке
  `oneShot` нет SendMessage и ListAgents (`main/vendors/claude/one-shot.ts:93-105`), hook-и worfy о другом
  (`main/vendors/claude/options.ts:956-966`).
- Process виден другим через messaging socket — «accepted risk» владельца (`main/vendors/claude/limits.ts:14-17`); чужое
  письмо рисуется служебной строкой (`shared/transcript/parse.ts:279-283`).
- Правила Harness молчат (`harness/hooks/rules/`, git grep). Skill epic-wave пишет только своим Subagent-ам: исполнителю
  с отчётом моложе часа, агенту Workflow никогда (`harness/skills/epic-wave/SKILL.md:918-929`).
- По исследованию (`docs/research/2026-11-13-competitors/claude-code-agent-view.md:495-506`): на одной Machine письмо
  идёт через socket, на другую — через Remote Control; простаивающая Session начинает ход; приём accept, hold или refuse
  по режимам обеих; письмо не одобряет разрешение.

## A6. Сообщение Orchestrator-у в ходе и при Autopilot
- Ход: очередь, по одному на ход; Interrupt и crash её держат (`sessions.md:139-144`, `main/agent/queue.ts:1-8`).
- Run: писать можно, journal получает `human-input` (`run.ts:2607-2610`). Вопросы и запросы отклоняются сразу
  (`autopilot.md:181-183`); с Auto-approval On часть ждёт человека (`auto-approval.md:62-69`).
- Сообщение меняет Run. С ним в очереди Wave остаётся в старой Session (`orchestrator.ts:482-483`) или встаёт за ним
  (`autopilot.md:295-296`); ждущий Run ждёт дольше (`:67-71`); Start now вернёт его после Run-а (`:74-78`).
- «New Orchestrator Session» отклоняется в ходе и при Autopilot (`orchestrator.ts:327-333`). Действий в других
  Session-ах journal не пишет (`autopilot.md:190-191`): маршрут мимо Orchestrator-а Run не задевает.

## A7. Итог хода
- `result` несёт `text` — «The final answer of a successful turn» (`events.ts:385-406`); Codex шлёт такой же
  (`main/vendors/codex/session.ts:686-689`). Раздаёт `observe` (`main/agent/session/registry.ts:96-100`).
- `text` берут уведомление, до 160 знаков (`main/notify.ts:329-333`), и Run (`run.ts:2642`). Конец хода слушают ещё ядро
  внимания (`main/assistant/core/sources.ts:109-113`), narrator (`main/agent/narrator.ts:214`), Auto-continue
  (`orchestrator-continue.ts:269`), окно (`renderer/session/fold.ts:238`).
- Связи «сообщение → ответ» нет: у `prompt` нет id (`events.ts:131`), id есть только в очереди (`:30`); ход начинает и
  сам Claude Code, без `prompt` (`orchestrator-continue.ts:22-24`).
- Показать в чужом разговоре нечем: вид рисует `prompt` своей Session (`renderer/session/SessionView.tsx:285-289`),
  notice не переживает restart (`orchestrator-continue.ts:30-31`). Строке маршрута и карточке ответа нужен свой файл.
- Карточки Answer и Allow готовы, ждут запрос и `sessionId` (`renderer/session/QuestionCard.tsx:34-39`,
  `renderer/session/PermissionCard.tsx:26-30`); каналы — `shared/ipc/agent.ts:138`, `:164`, `:178`.

## B1. Attention item-ы
- Источники: session, ticket-waits, pr-inbox, workflow, autopilot, health, limits, ci, rule, slack, jira; предметы,
  состояния, поля — `shared/assistant/attention.ts:15-34`, `:90-131`. `text` до 160 знаков: первый вопрос или имя tool-а
  (`sources.ts:59`, `:94-97`). Вариантов ответа и title Session нет; `revision` там — `requestId`.
- Один item на предмет за сутки, kind и text последнего события (`main/assistant/core/attention-core.ts:195-207`). Ответ
  на один запрос закрывает item, даже если у Session открыт второй (`sources.ts:114-118`).
- Лежат в данных Project-а (`main/assistant/core/store.ts:11`, `:55`), 14 дней (`assistant.md:205-206`). Окно берёт вид
  всех Project-ов каналами `local` (`shared/ipc/assistant.ts:23-25`), Linked machine — слова и время (`:93-98`).
- При выключенном Assistant-е ядро и список работают (`main/index.ts:287-302`, `assistant.md:60-63`); встают
  пробуждения, закрытый список, проверки источников, карточка и системные уведомления (`:22-23`).
- Скрывают item: обязанность (off, пауза, сужение), порог 15 минут, dislike (`main/assistant/duties/duties.ts:362-374`).
- Принятый Epic `worfy-schedules` (Session по расписанию; done 1 Ticket из 14) кладёт «нужен человек» в item источника
  `schedule`, без оглядки на выключатель (`.scratch/worfy-schedules/spec.md:121-124`, `:310-311`).

## B2. Пять глаголов и Attention item-ы Project-а
- **Answer** — частично: вопрос Session без вариантов; Ticket, который ждёт человека, — шире «Waits for you», и Machine
  тоже (`sources.ts:139-157`, `main/workflow/waits-notify.ts:51`). Ответить Ticket-у нечем: в Acceptance только Open
  Ticket и Open Orchestrator (`acceptance.md:93-94`).
- **Allow** — частично: имя tool-а без команды. Parked-запрос Run-а — тот же `permission_request` Session-ы
  Orchestrator-а, 60 минут (`events.ts:85-106`, `auto-approval.md:62-69`).
- **Accept** — нет: `acceptance` в `main/assistant`, `shared/assistant`, `main/mcp/app-server.ts` встречается один раз,
  в комментарии (git grep).
- **Review** — есть, шире: needs-review, needs-answer, needs-fix (`shared/ipc/pr-inbox.ts:20`, `sources.ts:173-182`).
- **Resume** — частично: остановка Run-а и ошибка Session есть (`sources.ts:29`, `:99`, `:111`), Run, прерванный
  restart-ом, — нет. Кнопки Resume и Discard только у него (`shared/ipc/autopilot.ts:168-176`, `:273`, `:280`);
  остановленный Run начинают заново (`:107-117`), Session в `error` — следующим сообщением (`sessions.md:151-155`).
- Без глагола и без item-а: «unknown side effects» Run-а с «Checked, include» (`shared/ipc/autopilot.ts:177-186`).
  Кнопки item-а (`assistant.md:107-115`) не отвечают и не разрешают.

## B3. Где считают «что ждёт владельца»
Общего расчёта нет. Строку Waiting статус-блока Orchestrator-а не считает никто (`shared/agent/status-block.ts:4-18`).
1. Карточка Project-а — `ProjectPulseHub` (`main/claude-home/pulse.ts:86`); `waitsForPerson` — blocked или ждёт не
   агента, с командой (`shared/ipc/project-pulse.ts:49-52`); null, пока Pipeline никто не показывает (`:20-24`).
2. Acceptance — `acceptanceQueue` (`shared/acceptance/queue.ts:88-118`), все Project-ы одним ответом
   (`shared/ipc/acceptance.ts:122`); badge (`renderer/acceptance/useAcceptance.ts:59-62`).
3. PR — набор `PR_NEED_YOU` один, считают четыре места (`main/ipc/project-pulse.ts:58`, `sources.ts:176`,
   `renderer/shell/sidebar/PullRequestsSection.tsx:49`, `renderer/shell/views.tsx:84`).
4. Секция и badge Pipeline — функция карточки (`renderer/shell/sidebar/PipelineSection.tsx:54`, `views.tsx:91`).
5. Уведомления и ядро внимания — другая `waitsForPerson`, без команды (`waits-notify.ts:51`, `sources.ts:141`).
6. Запросы Session — окно (`renderer/session/open-requests.ts:22-32`) и main (`main/agent/session.ts:399-401`) порознь.

## B4. Что Assistant делает внутри Project-а
- Закрытый список — `wake-orchestrator` и `continue-session`, текст задаёт main (`shared/assistant/actions.ts:17`,
  `:30-42`). Проверки: обязанность, режим, Session свободна и не у Run-а, Limits, до 6 пробуждений за 24 часа
  (`closed-list.ts:57`, `:178-208`). Ещё модели доступно окно Start Autopilot; из 17 tools ни один не шлёт в Session
  свой текст (`shared/assistant/app-tools.ts:18-24`, `:62-93`).
- ADR-0114 (устройство Assistant-а): «Исполнители прежние: Orchestrator, Session-ы, Autopilot…»
  (`docs/adr/0114-assistant-app-session.md:39`), шесть границ (`:74-81`), Epic-и в очередь не ставит (`:165-166`).
  Деления с Orchestrator-ом внутри Project-а там нет.
- Комментарии и код расходятся: по ним окно зовёт закрытый список с `by: 'user'` (`shared/assistant/actions.ts:6-8`,
  `main/assistant/actions/app.ts:6-7`), в `main/assistant/window/` такого вызова нет (git grep).
- Epic `worfy-assistant`: done 26 из 27, открыт 20 — приёмка владельцем
  (`.scratch/worfy-assistant/issues/20-приёмка-владельцем.md:4-6`).

## B5. Если владелец ответил в другом месте
- Закрывается сам, по причине: сообщение, ответ, закрытие Session (`sources.ts:100-118`); Ticket больше не ждёт
  (`:142-145`); PR ушёл (`:176-178`, `:184-189`). Item-ы Autopilot, Slack и Jira закрывает Assistant на пробуждении или
  Dismiss (`assistant.md:200-204`): при выключенном Assistant-е остановка Run-а висит до Dismiss или 14 дней.
- Dismiss липнет к предмету: новое событие тех же суток скрыто (`attention-core.ts:213`); Snooze — до срока или
  следующего события (`main/assistant/window/view.ts:571-576`). Dislike прячет такие же item-ы Project-а
  (`assistant.md:122-127`). Leave to me — не делать и не предлагать (`:262`). Пауза — 5 проигнорированных (`:292-296`).
- Значит, второе место берёт видимость только от причины; Dismiss в нём был бы Dismiss-ом у Assistant-а.

## B6. Данные для In work
- Stage: `ticketStageSchema` (`shared/workflow/pipeline.ts:227-268`); считает `StageHub`, пока есть подписчик
  (`main/workflow/stages.ts:474`, `:513`), факты только у claimed и blocked (`:19-20`); канал `pipeline.get`
  (`shared/ipc/pipeline.ts:50`). Предложение заметки: Working — implementing; PR — ci, agent-review, human-review,
  check, release; Landing — gate-merge, awaiting-merge, deploy, closing.
- Title — `titlesOf` (`renderer/pipeline/board.ts:52`); PR — строка `PR:` или ветка (`types.ts:73`, `checks.ts:244`);
  Session-ы — Binding-и, сейчас только в окне (A2).
- В Wave своей Session у Ticket-а нет: `impl-<NN>` — Subagent (`skills-agents-and-hooks.md:92-93`), его transcript
  только читают (`sessions.md:546-547`). В прототипе у каждого Ticket-а Wave Session своя.
- «Wave N» даёт состояние Run-а (`shared/ipc/autopilot.ts:39-41`); без Run-а номера нет: `waveNumbers` считает не
  начатые (`shared/workflow/waves.ts:244-252`).
- Session без Ticket-а: модели нет. Живые есть в `projectPulse` (`shared/ipc/project-pulse.ts:14-15`), вычесть связанные
  может только окно. Work track за работой не следит (`work-track.md:25-26`).

## B7. Данные для Results
- Общего списка нет. Card: `cards.get` по одному id, без времени (`shared/ipc/cards.ts:18-33`), происхождение —
  `lastEditor` (`main/mcp/canvas-server.ts:362-372`). Evidence: строки с sha, без времени (`types.ts:180-195`). Code
  stories: path, Ticket, version (`types.ts:135-144`); у истории от кнопки есть `savedAt`
  (`shared/ipc/stories.ts:228-230`). Прототипы: кода нет.
- Картинок Card-а или страницы main не делает: `capturePage`, `nativeImage` в `src` нет (git grep);
  `Page.captureScreenshot` — только Browser Node (`main/browser/cdp.ts:611-615`, `:681-690`). Превью Evidence — сам файл
  до 8 MB, не на Linked machine (`renderer/canvas/nodes/EvidencePreview.tsx:15-22`).
- С 2026-11-28 превью не добавилось: `git log c66e7215a..5ba6ca669` по `main/cards`, `images`, `stories`,
  `renderer/canvas/nodes` — #2444 (доля недели) и #2360 (полоса прокрутки).

## Выводы
### A. Кто выбирает Session
Всегда нужны: id у `prompt` и `result` (`Session.send`, `events.ts`, оба Vendor-а); файл для строк маршрута и карточек
ответа; вид Orchestrator-а, который вставляет их между событиями; «change»: queued снять, sent послать ещё раз.
- **A-1. Правила в main, без модели:** `@Session`, `epic/NN`, `#PR`, branch, слова title, Binding; неясно —
  Orchestrator. Стоит: одна функция адресата вместо `ticketSession`, `boundSessions`, `CardAsk.recipient`;
  автоматические Binding-и в main; поиск ссылок в тексте; новый канал с ответом «куда, sent или queued, id». Ломает:
  старая сборка на Linked machine новый канал не знает, а ответ `agent.send` расширяется только optional-полем
  (`main/link/remote-calls.ts:8-13`); одно правило про Autopilot вместо трёх; вложения и Comments on quotes привязаны к
  своей Session (`main/ipc/agent.ts:297`, `SessionView.tsx:271-283`).
- **A-2. Решает Orchestrator:** новый tool в `canvas-server.ts` (образец — `autopilot_start`, `autopilot-chat.md:3-5`)
  или SendMessage Claude Code. Стоит: tool, правило Harness, показ письма словами владельца. Ломает: ответ ждёт его хода
  и мешается с Wave; тратит его контекст; письмо не одобряет разрешение; Session на Codex не достать (не проверено).
- **A-3. Haiku на каждое сообщение:** вызов по образцу narrator-а. Стоит: около 2 с до отправки, проверка Limits,
  настройка. Ломает: sent не отозвать; без входа Claude Code вызвать нечего; title и тексты Session уходят в модель.
- **Факты за A-1** с Orchestrator-ом по умолчанию: все нынешние входы — правила; для Wave он и так единственный адресат,
  своя Session есть у Ship ticket, pr-fix, Product Session и «New session»; без совпадения сообщение у Orchestrator-а,
  он передаст дальше. Риск — ложное совпадение по словам title; промах A-3 сразу в чужой Session.
### B. Откуда Needs you
- **B-1. Читать Attention item-ы.** Стоит: канал `project`, `read` на Project и добор запросов через `agent.requests`.
  Ломает: нет Accept, прерванного Run-а и unknown side effects; один item на предмет; Dismiss прячет живую просьбу.
- **B-2. Свой источник на Project.** Стоит: hub в main по образцу `ProjectPulseHub` из `openRequests`, Acceptance, групп
  PR, состояния Run-а и Session-ов в `error`; карточки и каналы ответа готовы. Ломает: ещё один расчёт, если карточка
  Project-а и badge не перейдут на него; item-ы `schedule` читать отдельно.
- **B-3. Расширить ядро внимания.** Стоит: источники Acceptance и Run-а, item на запрос, варианты ответа, видимость
  отдельно от обязанностей (`attention.ts`, `attention-core.ts`, `sources.ts`, `duties.ts`, файл item-ов). Ломает:
  счётчики и пробуждения Assistant-а, пока его Ticket 20 на приёмке. Плюс: один список, `worfy-schedules` уже идёт сюда.
- **Факты за B-2:** из одних item-ов Needs you не собрать: Accept, варианты ответа и состояние без отметок есть только
  в первичных источниках. Граница: Assistant напоминает и предлагает по всем Project-ам; панель и Orchestrator
  показывают, что открыто сейчас в одном, и принимают ответ; оба закрываются по причине. Против B-2 —
  `worfy-schedules`: его item-ы придётся брать из ядра.

## Не проверено
- Сообщения между Session-ами на SDK 0.3.332 (`package.json:32`): список tools в Session worfy, приём при Bypass
  permissions, Windows; достаёт ли SendMessage законченный Subagent позже часа; как Claude Code разбирает `@…` в тексте.
- Задержка и цена модели на выборе Session; доля ложных совпадений по словам title; как часто у Session открыты два
  запроса сразу; есть ли Session на Codex в `pulse.live`. Локальный `origin/main` может отставать от GitHub.
