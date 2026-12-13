# Карта находок аудита Guide 2026-12-13

Аудит — раздел «Аудит» в [spec.md](spec.md). Уровни: `stale` — Topic говорит то, что страница изменила; `high` и
`med` — функции на странице, которых в Topic-е нет; `scene` — схеме не хватает главного блока; `page` — страница без
Topic-а. Находки `stale`, `high`, `med`, `scene` и `page` имеют адрес: Ticket или «отложено» с причиной. Находки `low`
перечислены ниже по Ticket-ам как необязательные.

## Находки с адресом

| Находка | Уровень | Что | Адрес |
|---|---|---|---|
| sessions-S1 | stale | «one conversation with Claude Code», «one process per Session», подписи Limits только про Claude | Ticket 01 |
| sessions-S2 | stale | Claude home — только `~/.claude`; теперь и папки `CLAUDE_CONFIG_DIR` | Ticket 01 |
| sessions-S3 | stale | «worfy only reads the transcripts»: Fork from here пишет копию, Codex threads читаются из Codex | Ticket 01 |
| sessions-S4 | stale | выход из worfy: ожидание внешних вызовов до 60 s, «Quitting worfy», kill через 7.5 s | Ticket 01 |
| sessions-H1 | high | Vendor Session-а, бейдж, список «New session on», вход в Settings → Vendors | Ticket 01 |
| sessions-H2 | high | после рестарта Session продолжается сама; чип «Interrupted by restart» и Continue | Ticket 01 |
| sessions-H3 | high | тихий ход: `busy · quiet N min` после 10 минут без признаков жизни | Ticket 01 |
| sessions-M1 | med | инструменты сообщения: Copy, Fork from here, Copy и Run на блоке кода, `/btw`, Draft, Move to background | Ticket 01 |
| sessions-M2 | med | Comments on quotes (⇧⌘M), лоток комментариев | Ticket 01 |
| sessions-M3 | med | Masking в поле ввода: щит на Send, «Send as is», лист проверки длинной вставки, «As the model saw it» | Ticket 01 |
| sessions-M4 | med | шапка Session view: Week, `Transcript \| Sequence`, чип «MCP n/m» | Ticket 01 |
| sessions-M5 | med | Product Session как вид Session-а | Ticket 01 (шаг), Ticket 16 (Topic) |
| sessions-SC | scene | выбор Vendor на блоке процесса, «Limits per Vendor», источник Codex рядом с «Outside worfy»; то же на Flow | Ticket 01 |
| page-mcp-servers | page | чип «MCP n/m» и его popover | Ticket 01 |
| page-claude-memory | page | Settings → Claude memory, блок вкладки Context | Ticket 01; строка правил — Ticket 02 |
| page-limits-ledger | page | поле Week, чип `≈3% · 91% cached`, потери кеша; «Where the Limits went» | Ticket 01; Ticket 20 |
| page-project-panel | page | вкладки Context и Session, раздел Waiting, меню «+», Linked machine | Ticket 01 |
| page-assistant | page | Assistant — агент Machine над всеми Project-ами | Ticket 14 |
| page-orchestrator-modes | page | кнопка «Modes»: Eco mode, Auto-approval, Auto-continue, отсчёт | Ticket 06 |
| page-auto-approval | page | Off, Shadow, On, policy, запрос, отложенный для владельца | Ticket 06 |
| page-masking | page | Masking: уровни, плейсхолдеры, значение остаётся на Machine | Ticket 15 |
| page-product-session | page | Product Session, Mind map, critic, доля принятых советов | Ticket 16 |
| harness-S1 | stale | «the three roles»: теперь четыре агента, с `worfy:critic` | Ticket 02 |
| harness-S2 | stale | строка о hooks неполна: таблица hooks и виды правил | Ticket 02 |
| harness-S3 | stale | Harness только про Orchestrator и Subagent-ов: Codex работает на том же плагине и hooks | Ticket 02 |
| harness-H1 | high | установка в Codex, строка Codex в version popover, одобрение hooks в `/hooks` | Ticket 02 |
| harness-H2 | high | Harness без приложения: две команды Claude Code, `machine-check`, `qmd-install` | Ticket 02 |
| harness-M1 | med | Harness, установленный руками: версия — SHA, Replace | Ticket 02 |
| harness-M2 | med | установка в папку каждого Vendor account | Ticket 02 |
| harness-M3 | med | состояния version chip, форма «Move old Harness…» | Ticket 02 |
| harness-M4 | med | guard: защищённые области, merge только через `land`, отказ `ticket mark` Subagent-у | Ticket 02 |
| harness-SC | scene | Codex — вторая цель установки; четвёртая роль; на Flow — CLI плагина Codex и Codex home | Ticket 02 |
| page-vendors | page | Vendors: Claude Code и Codex | Ticket 11 |
| workflow-S1 | stale | колонки рамки: теперь есть `Needs attention` | Ticket 03 |
| workflow-S2 | stale | правила ready Wave: непустой «Blocked by», blocker done в checkout, прочитанная ветка | Ticket 03 |
| workflow-S3 | stale | Binding: семь сигналов, а не четыре | Ticket 03 |
| workflow-H1 | high | строка статуса агента на карточке Ticket-а | Ticket 03 |
| workflow-H2 | high | действия карточки: Changes, Resolve conflicts, Fix checks, Address comments | Ticket 03 |
| workflow-M1 | med | Stage-и Release, Check, Deploy; чип `Repo:` | Ticket 03 |
| workflow-M2 | med | чип Evidence, матрица Evidence, вид Acceptance | Ticket 03 |
| workflow-M3 | med | ячейка Approvals, `Waits: team · 1/2 approvals`, бейджи review threads | Ticket 03 |
| workflow-SC | scene | подпись строки агента и кнопка Changes на карточке | Ticket 03 |
| gate-S1 | stale | красный main держит merge: `land` ждёт fix, revert или PR только с документами | Ticket 04 |
| gate-S2 | stale | набор чипов шага 4: теперь 11 видов | Ticket 04 |
| gate-H1 | high | чипы из PR inbox: open threads, changes requested, approvals | Ticket 04 |
| gate-M1 | med | чип `GitHub sign-in` и строка GitHub access | Ticket 04 |
| gate-M2 | med | Failure records и `gate-failures`, 60 дней | Ticket 04 |
| gate-M3 | med | очередь gate между Machine-ами, «Process gate queue» | Ticket 04 |
| gate-SC | scene | блок PR inbox, из которого идут чипы threads и approvals | Ticket 04 |
| page-acceptance | page | вид Acceptance | Ticket 19 |
| page-evidence | page | Evidence, privacy check, снимки и клипы | Ticket 19 |
| page-human-review | page | Team reviewer | Ticket 07 |
| page-changes | page | вид Changes Ticket-а | Ticket 18 |
| page-code-stories | page | Code stories | Ticket 17 |
| page-pr-inbox | page | Pull requests | Ticket 18 |
| projects-S1 | stale | шаг 3: список Projects в rail, Project switcher его не фильтрует, вид остаётся на экране | Ticket 07 |
| projects-S2 | stale | `projectsNote`, `adrsNote`: секция ADR следует за Project switcher | Ticket 07 |
| projects-S3 | stale | шаги «Add project»: шаг аккаунта перед Folder | Ticket 07 |
| projects-S4 | stale | Silent mode выбран заранее; смена режима — только в «Edit profile» | Ticket 07 |
| projects-S5 | stale | draft Session: без shell, читает только свои папки, не оставляет транскрипта | Ticket 07 |
| projects-S6 | stale | DocsHub: не рекурсивный watch корня плюс рекурсивные папок | Ticket 07 |
| projects-S7 | stale | 30 минут — теперь ещё и предел переноса workflow files | Ticket 07 |
| projects-H1 | high | пауза Project-а | Ticket 07 |
| projects-H2 | high | перенос между Full и Silent mode | Ticket 07 |
| projects-H3 | high | «Project settings…»: вкладки General и Integrations, новые поля | Ticket 07 |
| projects-H4 | high | «Edit profile…» | Ticket 07 |
| projects-H5 | high | «Remove project…» | Ticket 07 |
| projects-M1 | med | предложение и напоминание построить Team reviewer | Ticket 07 |
| projects-M2 | med | шаг аккаунта GitHub: GitHub Enterprise, gh 2.81, `GH_TOKEN` | Ticket 07 |
| projects-M3 | med | Ticket над несколькими репозиториями | Ticket 07 |
| projects-M4 | med | пауза с Linked machine, раздельные каналы read / write / local | Ticket 07 |
| projects-SC | scene | блоки Pause, Move, Project settings, Remove project, шаг аккаунта | Ticket 07 |
| page-integrations | page | Integrations | Ticket 12; строка в `projects` — Ticket 07 |
| page-schedules | page | Schedules | Ticket 13 |
| page-run-planning | page | Run mode, окно Start Autopilot, Epic forecast | Ticket 06 |
| skeleton-none | stale | ничего устаревшего; страница отстаёт только по `guide-lag` | Ticket 23 (sha) |
| window-S1 | stale | summary и схема без новой раскладки окна | Ticket 05 |
| window-S2 | stale | «Memory in the toolbar» | отброшено: строки нет в Topic-е, см. spec.md «Сверка находок» |
| window-S3 | stale | «a toast at the right edge» | отброшено: строки нет в Topic-е; «At most 3 toasts» верно |
| window-S4 | stale | уведомление Ticket-а ведёт на Pipeline board | отброшено: Topic этого не говорит; клик — в window-S5 |
| window-S5 | stale | шаг 4 знает только Session и Ticket; есть ещё отложенный запрос Autopilot, review request, новый ответ, PR очереди gate | Ticket 05 |
| window-H1 | high | Settings — модальное окно с группами; кнопка Health check в rail | Ticket 05 |
| window-H2 | high | sidebar, семь View buttons в трёх зонах, footer с version chip | Ticket 05 |
| window-H3 | high | «Open worfy on» | Ticket 05 |
| window-M1 | med | утренняя сводка PR inbox | Ticket 05 |
| window-M2 | med | Settings → Diagnostics, логи блоков main thread и долгих кадров | Ticket 05 |
| window-M3 | med | новые папки и файлы data folder | Ticket 05 |
| window-M4 | med | сообщения функций в Health check | Ticket 05 |
| window-SC | scene | блоки Sidebar, Footer с version chip, группы Settings; новые источники уведомлений | Ticket 05 |
| page-flight-recorder | page | Run history | Ticket 20 |
| page-updates | page | Update | Ticket 21 |
| page-onboarding | page | First run, Getting started, Demo project | Ticket 22 |
| autopilot-S1 | stale | «permission requests and questions are refused»: Auto-approval меняет судьбу запроса | Ticket 06 |
| autopilot-H1 | high | рестарт приложения: run продолжается сам или `cut off by restart` с Resume и Discard | Ticket 06 |
| autopilot-H2 | high | отсчёт после ошибки API и ожидание Limits | Ticket 06 |
| autopilot-M1 | med | очередь Epic-ов во время run: Add to queue, `waits-owner`, `Epic 3/3`, Start anyway | Ticket 06 |
| autopilot-M2 | med | строка статуса и чипы run | Ticket 06 |
| autopilot-M3 | med | Resume Ask в Needs you | Ticket 06 |
| autopilot-M4 | med | Run mode в summary | Ticket 06 |
| canvas-H1 | high | двойной клик по рамке Epic-а открывает Epic overview | Ticket 08 |
| canvas-M1 | med | строка статуса агента на карточке Ticket-а | Ticket 08 |
| canvas-M2 | med | действие Returns в шапке рамки | Ticket 08 |
| canvas-M3 | med | Archive на Session Node сразу; Node Product Session сама не архивируется | Ticket 08 |
| map-none | stale | ничего устаревшего; Topic отстаёт только по `guide-lag` | Ticket 25 (sha) |
| map-SC | scene | у каждого нового Topic-а нет блока на Map | Ticket 25 (блоки), Ticket 23 (проверка) |
| cards-M1 | med | Pinned Card | Ticket 10 |
| cards-M2 | med | картинка Card в Results и Library | Ticket 10 |
| cards-M3 | med | Codex получает те же MCP-инструменты по HTTP | Ticket 10 |
| terminal-S1 | stale | «Closing the Node ends the shell»: на Windows закрываются все процессы под shell-ом | Ticket 24 |
| terminal-H1 | high | Snippet terminals: Run на блоке команды в чате | Ticket 24 |
| link-S1 | stale | «Machines section in the sidebar» — теперь внизу rail, с точкой | Ticket 09 |
| link-H1 | high | короткий обрыв связи не перезагружает окно | Ticket 09 |
| link-M1 | med | Acceptance и Schedules в окне Linked machine | Ticket 09 |
| link-M2 | med | картинки Results по связи (`results.file`) | Ticket 09 |
| browser-none | stale | ничего устаревшего; отставание только по `guide-lag` | Ticket 23 (sha) |

## Low — необязательно, по Ticket-ам

Low-находки Ticket-ами не становятся. Агент Ticket-а берёт их, если они ложатся в Topic без лишнего текста, и
пишет в «Итог», какие взял.

- **01 sessions:** sessions-L1 — меню ⋯ в шапке узкого Session Node (`sessions.md:19-22`); sessions-L2 — история:
  Resume прошлой Session, Codex threads с метками `codex` (`sessions.md:292`), поиск по обоим Vendor-ам;
  sessions-L3 — Work track следит за Day или Week по связи, Open in Sequence там без хода (`work-track.md`).
- **02 harness:** harness-L1 — двадцать скопированных skills; skills «только руками» или по выбору модели
  (`skills-agents-and-hooks.md:7-60`); harness-L2 — Session с `skills.allowed` оставляет только `worfy`
  (`harness.md:527`); harness-L3 — Windows повторяет переименование до 60 s (`harness.md:273`); harness-L4 — числа
  skills на двух страницах расходятся (`harness.md:511` против `skills-agents-and-hooks.md:13`): Topic чисел не
  называет.
- **03 workflow:** workflow-L1 — workflow читается из main branch Project-а в Full mode (`workflow.md:167`);
  workflow-L2 — Epics в sidebar по последней работе, старые в «Older».
- **04 gate-and-github:** gate-L1 — действие Open PR (`gate-and-github.md:615`); gate-L2 — Stop hook на Codex сначала
  гонит profile `fast` (`gate-and-github.md:90`).
- **05 the-window-and-your-data:** window-L1 — свободные схемы трёх файлов для отката (`storage-and-diagnostics.md:101`);
  window-L2 — свои уведомления Assistant-а (`notifications.md:6`); window-L3 — «This section failed to render» и Reload
  (`app-shell.md:20-22`); window-L4 — место toast-ов: правый край беседы Orchestrator-а вне focus mode
  (`notifications.md:59-60`).
- **06 autopilot:** autopilot-L1 — проверка Harness hooks перед стартом на Codex (`autopilot.md:168-174`);
  autopilot-L2 — блок Guard в Run history (`flight-recorder.md:236-238`); autopilot-L3 — Ticket-ы после Force stop идут в
  первую Wave следующего run (`autopilot-faults.md:99`).
- **07 projects:** projects-L1 — голые адреса в HANDOFF и ADR стали ссылками (`projects.md:725`); projects-L2 — watch тем
  Product Session; projects-L3 — поле Epic в фильтре Library и «View all in Library» (`results.md`).
- **08 canvas:** canvas-L1 — Trash, Archive и история как popover-ы (`canvas.md:156`); canvas-L2 — окно открывается на
  Orchestrator, если «Open worfy on» не Canvas (`canvas.md:8`); canvas-L3 — в focus mode View buttons неактивны,
  version chip работает (`focus-mode.md:23-24`).
- **09 link:** link-L1 — строка «Linked machine» в Health check (`link.md:193`); link-L2 — причина обрыва в журнале
  (`link.md:173`); link-L3 — файл Result по связи до 8 MB (`link.md:441`).
- **10 cards:** cards-L1 — `autopilot_start` подтверждается в окне Start Autopilot; cards-L2 — навигация окна на чужой
  адрес отменяется (`cards.md:96-97`).
- **24 terminal:** terminal-L1 — Terminal AI на Haiku 5.5 с low effort (`terminal.md:332`).
- **23 (browser, skeleton):** browser-L1 — Codex Session получает `worfy-browser` по HTTP (`browser.md:133`);
  browser-L2 — строка «Browser profile» в Health check (`browser.md:364`); skeleton-L1 — пункт «Diagrams» раздела
  Guide (`app-shell.md:848-850`).

Карта закрыта: у каждой находки `stale`, `high`, `med`, `scene` и `page` есть адрес, три отброшены с причиной.
