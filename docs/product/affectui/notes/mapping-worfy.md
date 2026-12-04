# worfy и affectUI: пара для каждой поверхности UI

Заметка темы [affectui](../map.md), 2026-12-04. Она проверяет слова владельца: «здесь буквально есть абсолютно всё,
что у нас имплементировано».

Источники:

- 41 страница `docs/features/*.md` на main `2592c55aa` (без `docs/features/ru/`);
- список 169 компонентов с https://www.affectui.com/components и страницы категорий `/category/<name>`, прочитанные
  2026-12-04;
- 31 страница отдельных компонентов affectUI: у 20 прочитаны «When to use» и Props, у 11 — только пометка Pro или
  MIT (список — в «Что не проверено»).

Поверхность — то, что пользователь видит и с чем работает: вид, панель, Node на Canvas, окно, chip, menu, popover,
toast, раздел Settings. Поверхность считается один раз, на странице, которая описывает её подробнее.

Оценки:

- «то же самое» — компонент affectUI рисует эту поверхность для той же цели и с теми же данными;
- «то же самое (primitive)» — поверхность целиком состоит из одного общего компонента: toast, chip, menu, switch,
  дерево файлов, confirm-окно;
- «похоже» — та же идея, другая форма или другие данные;
- «нет (из primitives: …)» — такого компонента нет, но поверхность собирается из общих компонентов affectUI;
- «нет: <чего не хватает>» — нужна часть, которой в affectUI нет совсем: Canvas, terminal, встроенная web-страница,
  code diff, просмотр Markdown, раскладка графа;
- «нет (ОС)» — native элемент операционной системы: меню приложения, системное уведомление, native окно. Его не рисует
  ни одна React-библиотека.

## Коротко

- Поверхностей 212, на 39 страницах. У `docs/features/concepts.md` и `docs/features/skills-agents-and-hooks.md` своих
  поверхностей нет.
- «то же самое» — 49 (23 %). Из них 14 закрывают компоненты для агентов, чата и команд: Run Controls, Chat Composer,
  Model Picker, Permission Request, Decision Card, Approval Card, Agent Tree, Memory Panel, Thinking State, Command Menu,
  AI Answer. Остальные 35 — общие primitives: 11 toasts, 9 chips, menus, switches, дерево файлов, code block.
- «похоже» — 72 (34 %). Идея та же, форма или данные другие.
- «нет» — 91 (43 %). Из них 67 собираются из primitives affectUI так же, как worfy собрал их из своего kit. 19 требуют
  части, которой в affectUI нет. 5 — native элементы ОС.
- Слова «покрывает 100 %» данные не подтверждают. Компонент, который рисует ту же поверхность с теми же данными, есть
  у 14 из 212 поверхностей (7 %). Ещё 35 закрывают общие primitives; почти для всех в worfy уже есть свои компоненты
  (раздел «Primitives»).
- Все 14 точных совпадений требуют хотя бы одного компонента Pro. Из 13 компонентов этих совпадений 11 помечены
  «Part of affectUI Pro». Бесплатны (MIT) только Thinking Loader и Message Actions.
- За UI у каждой фичи стоит работа, которой нет ни в одной UI-библиотеке: процессы Agent SDK и Codex, git, `gh` и
  GitHub API, CI, файлы, сеть, Harness. По оценке агентов, у медианной фичи это ≈70 % работы. У 30 из 40 фич — 60 % и
  больше.
- В обратную сторону: из 118 компонентов категорий agents, chat и data display у 54 есть пара в worfy, у 10 пара
  частичная, у 54 пары нет.
- Пять самых крупных пробелов affectUI — в worfy есть, в affectUI нет:
  1. Canvas — бесконечная плоскость с Node-ами, pan, zoom, привязкой, Minimap и линиями Binding
     (`docs/features/canvas.md`, `docs/features/workflow.md`).
  2. Terminal — Terminal Node, Snippet terminal и Terminal AI в строке zsh (`docs/features/terminal.md`,
     `docs/features/sessions.md`).
  3. Browser Node — страница Chromium, которой управляет агент (`docs/features/browser.md`).
  4. Code diff — diff в Changes view и Review mode с комментариями на строках (`docs/features/changes.md`,
     `docs/features/pr-inbox.md`).
  5. Mind map — живая схема разговора Product Session в видах Tree и Graph (`docs/features/product-session.md`).

  Следом идут Card Node — живая HTML-страница, которую пишет агент (`docs/features/cards.md`), и просмотр
  Markdown-документов: Ticket, HANDOFF, ADR (`docs/features/workflow.md`, `docs/features/projects.md`).
- Пять самых интересных пробелов worfy — в affectUI есть, в worfy нет:
  1. Context Window и Context Map — из чего состоит context window. В worfy есть только кольцо с процентом.
  2. Conflict Radar — где сталкиваются ветки параллельных агентов, по файлам.
  3. Diff Timeline — правки агента в PR по одной, во времени.
  4. Threat Model — куда уходят данные агента и где персональные данные уходят без redaction. Касается Epic-а
     `worfy-prompt-privacy` (маскирование секретов до модели; черновик принят 2026-11-28).
  5. Judge Bracket — LLM judge выбирает лучшую из нескольких попыток. Касается Epic-а `worfy-harness-eval` (проверка
     всего Harness; там judge оценивает eval runs).
- Страницы для телефона в worfy нет: ни в `docs/features/link.md`, ни в коде. Управление с телефона — направление,
  принятое 2026-11-14; spec для него не написан (`docs/roadmap.md`).

## Фичи worfy и пары в affectUI

### Autopilot — `docs/features/autopilot.md`

- **Кнопка Autopilot и меню «⋯»** на рамке Epic: старт и Stop, tooltip с режимом и прогнозом; Run history, Force stop,
  Run all accepted, очередь. → «нет (из primitives: Button, Dropdown Menu, Tooltip)». Run Controls управляет одним
  ответом в composer, а не run-ом Epic-а.
- **Status line run** над кнопкой: `Wave 2 · running`, ожидания со временем, `stopped: <reason>`; Start now, Cancel,
  Resume, Discard, History. → Running Now · «похоже». Живой статус фоновой работы с действиями; у worfy это строка на
  рамке, а не pill в header.
- **Chips под кнопкой**: `In queue 3/3`, `Waits for owner`, `Runs elsewhere`, `running on <Machine>` с Start anyway.
  → Badge, Tooltip · «то же самое (primitive)».
- **Окно Start Autopilot**: Project, Epic, Tickets, Waves, Vendor, Session Orchestrator, прогноз, Limits, Modes, Run
  mode; Start Autopilot или Start when free. → «нет (из primitives: Dialog, Segmented Control)». Компонента «запуск
  run-а с настройками» нет.
- **Очередь Epic-ов** в окне Start Autopilot: галочка, место, Waves, дата приёмки; перетаскивание, ⌥↑ и ⌥↓.
  → Agent Plan · «похоже». Проверка и перестановка работы до запуска; у worfy в строках Epic-и, а не шаги плана.
- **Окно «Start now?»**: что остановится и что останется; красная Interrupt and start. → Dialog (AlertDialog) · «то
  же самое (primitive)».
- **Toasts**: отказ старта с причиной, `Autopilot cancelled…`, итог Start now. → Toaster · «то же самое
  (primitive)».

За UI (≈80 %): цикл run-а и journal в JSONL, проверки старта и опрос Linked machines, Session Orchestrator без человека
через Agent SDK или Codex app-server, проверка hooks Harness, слежение за PR через `gh`, запрет сна Mac.

### Autopilot faults and recovery — `docs/features/autopilot-faults.md`

- **Окно Quitting worfy**: внешние вызовы без результата (`git push`, `gh pr merge`, MCP, Subagent) и ожидание до
  60 с; Quit now. Его же описывает `docs/features/sessions.md`. → Dialog, Tool Call Card · «похоже». Строки — вызовы
  агента с таймером; само окно «ждём перед выходом» своё.
- **Метка unknown side effects**: строка на карточке Ticket, tooltip со списком вызовов, toast «… may or may not have
  run» с Checked. → «нет (из primitives: Badge, Tooltip, Toaster)». Agent Ledger показывает сделанное с Undo, а здесь
  неизвестно, сделано ли.

За UI (≈85 %): ожидание Limits по часам, retry с backoff и разбором ошибки API, порядок действий для застрявшего Ticket
(продолжить, отложить, остановить), checkpoint из journal, приостановка run-а при выходе, продолжение после рестарта.

### Starting Autopilot from a chat — `docs/features/autopilot-chat.md`

- **Toasts** на команду `/worfy:epic-wave`: старт, отказ, ожидание Orchestrator. → Toaster · «то же самое
  (primitive)».
- **Вид «Agent asks»** окна Start Autopilot: `Asked by Session "…" in a chat · answer within 9:59`, отсчёт 10 минут,
  правка очереди. → Approval Card · «похоже». Агент просит до действия, есть countdown; у worfy это окно с очередью и
  режимом.

За UI (≈85 %): разбор команды и таблицы Waves из `spec.md`, canvas MCP tool `autopilot_start` с отказами, вопрос и
ответ по IPC из одного окна, таймер 10 минут.

### Auto-approval — `docs/features/auto-approval.md`

- **Карточка parked-запроса** в Session Orchestrator: правило и пути, Allow и Deny; у Codex Accept, Decline, Decline
  and stop the turn. → Approval Card · «то же самое». Агент просит одно действие; вместо risk badge — правило policy.

Выбор Off, Shadow, On посчитан в `orchestrator-modes.md`, блок Auto-approval — в `flight-recorder.md`, системное
уведомление «Parked» — в `notifications.md`.

За UI (≈95 %): approval policy — разбор shell-команд, корни run-а, жёсткие запреты, чтение git config, ожидание
решения до 60 минут, те же правила, что у guard hook Harness.

### Run planning — `docs/features/run-planning.md`

- **Settings → Autopilot**: Default run mode, Daily budget of the Limits, Reserve 0–50 %. → «нет (из primitives:
  Select, Switch, Number Input, Form Field)».
- **Start window**: часы from и to, целые часы, окно через полночь. → Run Window · «похоже». То же назначение; у worfy
  два поля часов, а не блок на шкале времени.
- **Epic forecast** в tooltip кнопки Autopilot и в окне Start Autopilot: доля недели, Used now, рекомендация, окно.
  → Scheduled Runs · «похоже». Уложить работу в окна Limits; у worfy текст, а не неделя по сессиям.

За UI (≈80 %): решение на границе Wave, p90 длительности Waves по journal-ам, сколько Waves успеет до reset, дневная
доля 7-дневного окна, запись прогноза и факта.

### Flight Recorder — `docs/features/flight-recorder.md`

- **Stop toast**: `Run stopped: <reason> · N done, M blocked` с Open history. → Toaster · «то же самое (primitive)».
- **Header Run history**: выбор run-а, причина остановки, Waves, Tickets, Retries, Mode, `Forecast · actual`, Started
  by, `Guard · N refused`. → «нет (из primitives: Select, Badge, Tooltip)».
- **Summary**: самые долгие Stages, работа внутри Stages, ожидания по причинам с долей run-а. → Time Split ·
  «похоже». Куда ушло время; у worfy Stages и причины ожидания, а не tool calls.
- **Timeline**: zoom, Fit, mini-map, фильтр Problems only; дерево Run → Wave → Ticket → Stage. → Trace Waterfall,
  Tree View · «похоже». Spans run-а на шкале; у worfy единицы — Waves, Stages, CI и gate, а не вызовы LLM.
- **Detail panel**: вкладки Overview, Links, Source. → «нет (из primitives: Segmented Control, Card)».
- **Блок Auto-approval**: счётчики по режимам, список решений с правилом и командой. → Guardrail Funnel, Data Table ·
  «похоже». Что фильтр пропустил и что остановил; у worfy счётчики и журнал, а не воронка.
- **Блок Guard**: отказы guard hook Harness — Time, Who, Rule, Command. → Guardrail Funnel, Data Table · «похоже».
  Одна ступень и журнал отказов.
- **Notices**: «GitHub did not answer» с Retry, «The timeline stopped following the Run». → «нет (из primitives: Card,
  Button)». Компонента Alert или banner в affectUI нет.
- **Пустое состояние** Project без run-ов. → Empty State · «то же самое (primitive)».

За UI (≈65 %): данные из journal, transcripts Claude Code и Codex, GitHub через `gh`, логов gate и git; построение
spans и Stages; пересчёт в worker thread.

### Work track — `docs/features/work-track.md`

- **Строка управления**: `Run history | Work track`, Day, Week, Month, ‹ ›, Lanes by Session или by Epic, Density.
  → «нет (из primitives: Segmented Control, Icon Button)».
- **Summary row**: часы по Epic-ам, PRs merged, Autopilot Runs, доля Limits по Epic-ам. → Compact Breakdown, Stat Card
  · «похоже». Итог по частям; у worfy часы и доля недели.
- **Lanes** (Day, Week): ромбы PR, метки CI и статусов Ticket, lanes run-ов, Sessions с Subagents, Gate runs,
  штриховка «нет данных». → Agent Lanes · «похоже». Lane на агента на шкале; у worfy история периода, а не live.
- **Month**: клетка на день в каждом lane, оттенок по часам. → Tool Activity · «похоже». Сетка активности по дням; у
  worfy часы работы, а не вызовы tools.
- **Span panel**: When, Duration, Epic, Ticket, PR, Outcome, Tokens, доля недели; Open Session, Open Run, Open PR.
  → «нет (из primitives: Card, Button, Tooltip)».

За UI (≈60 %): семь источников — journals, transcripts через worker index, история Codex, `gh`, логи gate,
`git log -p` Ticket-файлов; слияние интервалов.

### Terminal — `docs/features/terminal.md`

- **Terminal Node**: живой shell (xterm.js) на Canvas, exit code и Restart. → «нет: terminal emulator».
- **Terminal AI в строке zsh**: серые Suggestion и Next command; `# слова` и Enter дают команду. → «нет: terminal
  emulator».
- **Command request (⌘I)**: панель под первой строкой терминала, Enter спрашивает Claude. → «нет (из primitives: Text
  Field, Popover)».
- **Fix**: кнопка после ненулевого exit code, «Fixing…», отказ — toast. → Button, Toaster · «то же самое
  (primitive)».
- **Settings → Terminal AI**: шесть переключателей, модель Next command, строки паузы по Limits. → «нет (из
  primitives: Switch, Select, Form Field)».

За UI (≈75 %): node-pty и shell в main, replay-буфер, headless-экраны в worker thread, интеграция с zsh, Unix socket с
токенами, отдельный процесс Agent SDK, скрытие секретов.

### Cards — `docs/features/cards.md`

- **Card Node**: живая HTML-страница, которую написал агент, в изолированном окне. → «нет: встроенная web-страница со
  своим origin».
- **Message from a Card**: окно `worfy.ask` называет Card и получателя, показывает точный текст; Send или Cancel.
  → Approval Card · «похоже». Одобрение с предпросмотром; у worfy нет риска и таймера.

За UI (≈85 %): протокол `worfy-card://` с CSP, watcher файлов, мост `postMessage` → IPC, выбор получателя, MCP-сервер
`worfy-canvas`. У Card API и Canvas MCP своего UI нет.

### Canvas — `docs/features/canvas.md`

- **Canvas**: бесконечная плоскость; pan, zoom, выделение рамкой, перетаскивание с привязкой без наложений. → «нет:
  бесконечный canvas».
- **Note**: заметка на Canvas, текст правится прямо в Node. → «нет (из primitives: Card, Text Area)».
- **Image**: картинка из ⌘V или drop; отказы по типу и размеру. → «нет (из primitives: Card)».
- **Canvas menu**: правый клик по пустому месту — New browser, New terminal, Tidy up, Arrange by Epic, Re-pack.
  → Context Menu · «то же самое (primitive)».
- **Selection toolbar**: Pin, Tags с Add tag, Delete с причиной отказа, Show family. → «нет (из primitives: Icon
  Button, Tag Input, Tooltip)».
- **Tags**: теги на Node, chip `Only tag <tag>` с Show all. → Badge · «то же самое (primitive)». Скрытие Node-ов —
  логика Canvas.
- **Trash**: popover с удалёнными за 3 дня, Restore. → «нет (из primitives: Popover, Button, Scroll Area)».
- **Archive**: popover архивных Session-ов с поиском, Restore, Restore all from today. → «нет (из primitives: Popover,
  Text Field, Button)».
- **Toasts**: Archived N с Undo, отказы картинок. → Toaster · «то же самое (primitive)».
- **Minimap**: мини-карта 200×150; перетаскивание двигает Canvas. → «нет: minimap».
- **Find on the Canvas** (⌘F): счётчик k of N, переход, камера едет к совпадению. → «нет (из primitives: Text Field,
  Icon Button, Kbd)».
- **Settings → Canvas**: порог архива Session-ов. → «нет (из primitives: Select, Switch, Form Field)».

За UI (≈40 %): main — единственный писатель Layout с правилом без наложений, Trash с очисткой, правило Archive раз в
10 минут, протокол `worfy-image://`. Большая часть Canvas живёт в renderer (`@xyflow/react`).

### Epic frames — `docs/features/epic-frames.md`

- **Epic frame**: шапка с прогрессом из 12 сегментов и done/total; колонки Done, Level 1…n, Needs attention; стрелки
  Blocked by. → Case Model · «похоже». Задачи и условия их старта; у worfy колонки уровней и стрелки на Canvas.
- **Done shelf**: ряд chips `✓ <epic> N/N` под рамками. → Badge, Tooltip · «то же самое (primitive)».

За UI (≈10 %): почти всё в renderer — раскладка ELK в Web Worker, порядок рамок. Main даёт модель workflow и хранит
смещения в Layout.

### Focus mode — `docs/features/focus-mode.md`

- **Focus mode bar**: Focus · N nodes, пресеты Even, Main + side, Columns, Rows, Exit focus. → «нет (из primitives:
  Segmented Control, Button, Kbd)».
- **Tiles**: плитка на Node; разделители тянутся; перетаскивание заголовка делит плитку или меняет местами.
  → Resizable · «похоже». Панели с drag handle между ними есть; деления и обмена плиток нет.

За UI (≈5 %): дерево плиток живёт в памяти renderer.

### Projects — `docs/features/projects.md`

- **Add project**: шаги Folder, Mode, Harness, Draft (агент пишет Profile, видно его действие, Stop), Review, Connect.
  → Stepper Form, Thinking Loader · «похоже». Мастер есть; шаг Draft — работа агента, Review — большая форма.
- **GitHub account** в Add project и Change account…: аккаунты `gh`, «Sign in with gh» во встроенном terminal,
  предупреждение о `GH_TOKEN`. → «нет: terminal emulator внутри окна».
- **Move to Silent mode… и Move to Full mode…**: что переедет, откуда и куда, поле Workflow folder. → «нет (из
  primitives: Dialog, Text Field, Form Field)».
- **«worfy could not ask the Harness…»** вместо списка Tickets, с причиной. → Empty State · «похоже». Та же форма, но
  это ошибка.
- **Projects section**: карточка Project-а — ветка, `N busy · N PR need you · N waits`, chip Paused; группы по Machine.
  → Project Card · «похоже». Сводка проекта; у affectUI прогресс подзадач и люди.
- **Pause**: кнопка в toolbar ставит Project на паузу; chip Paused во всех окнах. → Icon Button, Badge · «то же самое
  (primitive)».
- **Project settings… (General)**: шаблоны сообщений действий с проверкой placeholders, Default vendor, Terminal shell.
  → Prompt Library · «похоже». Шаблоны с переменными; у worfy их правят, а не заполняют.
- **Edit profile…**: все поля Profile, отказ Harness под полем, статус MCP servers. → «нет (из primitives: Dialog,
  Form Field, Text Field, Select, Tag Input, Badge)».
- **Remove project…**: что уйдёт и что останется, отказы с причиной. → Dialog (AlertDialog) · «то же самое
  (primitive)».
- **HANDOFF Node**: HANDOFF.md как Markdown на Canvas. → «нет: просмотр Markdown и canvas».
- **ADR section**: список ADR — номер, заголовок, статус. → «нет (из primitives: Badge, Empty State, Scroll Area)».
- **ADR panel**: ADR как Markdown справа над Canvas, Open in Editor. → «нет: просмотр Markdown».

За UI (≈65 %): скрипты Harness (`project-connect`, перенос между Full и Silent mode с commit-ами и откатом), Session
для черновика Profile только с Read, Glob и Grep, чтение аккаунтов `gh`, файл паузы, `fs.watch` документов.

### Team reviewer — `docs/features/human-review.md`

- **Toasts**: «Build a reviewer in your team's style?» с Build и Later; раз в месяц «Update your team reviewer?».
  → Toaster · «то же самое (primitive)».
- **Блок Team reviewer** в Project settings: Not built, Built <date> по N PR, Too little history; Build, Update,
  Delete. → «нет (из primitives: Card, Button, Dialog)».

За UI (≈90 %): `review-history` через `gh api graphql`, skill-генератор с Subagent-ами и проверкой на 5 PR,
`review-draft-lint`, напоминание раз в 30 дней.

### Workflow — `docs/features/workflow.md`

- **Ticket card**: номер, Stage или статус, Ready, блокеры, chips; Ship ticket, Open PR, Changes, Code story, Fix
  checks. → Agent Issue Stack · «похоже». Карточка работы с PR и агентом; у worfy Stage, блокеры и действия.
- **Ticket в Focus mode**: весь файл Ticket-а как Markdown. → «нет: просмотр Markdown».
- **Epics section** в sidebar: Epic-и с прогрессом и N in work. → Project Card · «похоже».
- **«Plan your first epic →»** в углу Canvas у Project-а без Epic-ов. → Empty State · «похоже». Призыв к первому шагу,
  но это подпись на Canvas, а не панель.
- **Stepper** на карточке: точка на Stage, текущая Stage, флаги `!` и `↺`, кого ждёт. → Agent Loop · «похоже». Шаги с
  возвратами; у worfy точки на карточке.
- **Pipeline board**: колонка на Stage, карточка на Ticket, Blocked, Rework, Waits, stuck. → «нет (из primitives:
  Card, Badge, Scroll Area)». Kanban-доски в affectUI нет.
- **Pipeline section** в sidebar: Ticket-ы в работе, точка на rail, если кто-то ждёт человека. → Running Now ·
  «похоже». Живой статус работы; у worfy Ticket-ы по Stage-ам.
- **Settings → Pipeline**: Stages из каталога — двигать, удалять, добавлять; поля Stage. → Agent Plan, Form Field ·
  «похоже». Правка упорядоченного списка шагов.
- **Binding на Canvas**: пунктир от Node агента к Ticket-у; drop Node-а на Ticket. → «нет: линии и drop между Node-ами
  canvas».
- **Binding block** в rail Session: цель и причина, Show on Canvas, Remove binding. → «нет (из primitives: Card,
  Badge, Button)».

За UI (≈55 %): `epic-status` Harness по событиям watcher-а, `git fetch` раз в 2 минуты, Stages из `gh` (PR, CI,
review), commit statuses и marks, Binding из transcripts в worker thread, запуск Session по Ship ticket и Run wave.

### Changes — `docs/features/changes.md`

- **Шапка Changes view**: scope, `base ← head`, счётчики, Refresh, Inline или Side by side, Wrap, Hide whitespace.
  → «нет (из primitives: Dropdown Menu, Segmented Control, Switch, Button)».
- **Tree**: файлы по папкам со статусом A, M, D, R, T и +/−, фильтр. → Tree View · «то же самое (primitive)».
- **Diff**: Inline или Side by side, подсветка синтаксиса, свёрнутые большие файлы, клавиши j, k, n, p. → «нет: code
  diff viewer». Diff Timeline — график правок, Code Block — без diff.
- **Comments on lines и tray**: «+» или `c` на строке, popover с текстом и картинками; tray с chips, To (Session),
  Send. → Comments Panel, Popover · «похоже». Комментарии как указания агенту; у worfy привязка к строкам и одна
  отправка.
- **Review threads PR** под своей строкой, только чтение. → Comment Thread · «похоже».

За UI (≈40 %): git только читающими командами (base, merge-base, scopes, свёртка больших патчей), PR из checkout или
через `gh api` с кешем, список «To» из Layout, Binding и transcripts.

### Evidence — `docs/features/evidence.md`

- **Evidence chip** `Evidence n/m`: зелёный, красный или нейтральный; tooltip со счётчиками. → Badge, Tooltip · «то же
  самое (primitive)».
- **Evidence matrix**: пункт приёмки, статус Verified, Not verified или Failed, строки доказательств со ссылками.
  → «нет (из primitives: Card, Badge, Tooltip)».
- **Screenshots and clips**: миниатюра, картинка поверх окна, клип на месте, Contact sheet. → «нет (из primitives:
  Dialog, Button)». Плеер — обычный `<video>`.

За UI (≈85 %): `ticket evidence` — единственный писатель строк, privacy check `evidence-check` в `land`, lint и CI,
снимки и клипы через Playwright, раздача файлов через `worfy-image://`.

### Code stories — `docs/features/code-stories.md`

- **Story view**: шаг на экран, отметки прочтения, главы Epic story, код с ключевыми строками. → «нет (из primitives:
  Code Block, Segmented Control, Button)».
- **Seams between tickets**: прямоугольник на Ticket, стрелка на передачу, несделанная передача — красный пунктир.
  → Agent Handoff · «похоже». Передачи и что потерялось; у worfy между Ticket-ами, а не агентами.
- **Story build progress bar**: «Building story…», три последние строки чтения агента, Stop; Stopped, Failed.
  → Thinking State · «похоже».
- **Toasts**: история готова, Open; ошибка. → Toaster · «то же самое (primitive)».
- **Question about lines**: выделить строки, задать вопрос, «Answering…», ответ с цитатами `path:line`. → Cited
  Answer, Thinking State · «похоже». Ответ с источниками; у worfy вопрос привязан к строкам кода.
- **Check yourself**: вопросы, ответ своими словами, I don't know, Check, правильный ответ со строками. → «нет (из
  primitives: Text Area, Button, Card)».
- **Code stories for PRs**: переключатель в Project settings. → Switch · «то же самое (primitive)».

За UI (≈60 %): `story-check` (формат, сверка фрагментов с кодом, privacy), merge guard в `land`, Subagent для Epic
story, невидимый вызов Vendor-а для сборки и вопросов, чтение PR через `gh`.

### Sessions — `docs/features/sessions.md`

- **Session Node** (Orchestrator, Live, Read-only): chip состояния, Interrupt, Resume, Continue, Keep, Hide, Remove,
  меню ⋯, ввод прямо в Node. → Agent Monitor, Run Controls · «похоже». Карточка одного агента за работой; у worfy в
  Node весь чат. Сам Canvas посчитан в `canvas.md`.
- **Header Session view**: имя, Vendor badge, chip `busy · quiet N min`, Session picker, Model, Effort, Permissions,
  Week, Hide tools, Interrupt. → «нет (из primitives: Badge, Select, Tooltip, Button)».
- **Иконки под сообщением**: Copy с галочкой и Fork from here. → Message Actions · «похоже». Copy есть; Fork from here
  нет, вместо него regenerate.
- **Code block**: Copy code, у команды ещё Run in a terminal. → Code Block · «то же самое (primitive)».
- **Snippet terminal** под командным блоком: команда, exit code, Stop, Run again. → «нет: terminal emulator».
- **Поле ввода** (Claude Code и Codex): история ↑ и ↓, меню «/» команд и skills, вложения через «+», drop, вставка
  chips, черновик. → Chat Composer, Run Controls · «то же самое». Меню «/» даёт Combobox.
- **Model, Effort, Permission mode**: модель с ценой смены в токенах и доле недели, Effort, режимы разрешений (у Codex
  Read only, Auto, Full access). → Model Picker, Run Controls · «то же самое». В Run Controls режимы ask, edits, full.
- **Context meter**: кольцо — процент до autocompact, цвет на 60 и 85 %, tooltip с токенами. → Run Controls · «то же
  самое». В Run Controls поле `context` от 0 до 1, оранжевый цвет от 80 %, кольцо на узком экране.
- **Queue**: chip «N queued» со списком и ×, «Held after Interrupt», Move to background. → Run Controls, Response
  Stream · «похоже». Очередь с × есть; удержанной очереди и Move to background нет.
- **Строки над полем**: «No sign of life for N min» с Interrupt и Restart, потеря кеша «re-reads ≈210K tokens»,
  «Waiting to send». → «нет (из primitives: Button, Badge, Tooltip)». Alert или banner в affectUI нет.
- **Side question (/btw)**: вопрос и ответ над полем, вне transcript-а. → Response Stream · «похоже».
- **Permission card** (Claude Code: Allow, Always allow, Deny; Codex: Accept, Accept for this Session, Decline,
  Decline and stop the turn), потом Allowed или Denied. → Permission Request, Approval Card · «то же самое».
- **Question card** (AskUserQuestion): вопрос за вопросом, варианты, Other, Submit, Decline. → Decision Card · «то же
  самое». Описание компонента прямо говорит «asked the way Claude asks one».
- **Comments on quotes**: выделить текст, «Comment ⇧⌘M», popover, tray, одно сообщение. → Comments Panel, Popover ·
  «похоже». Та же идея, что Comments on lines в `changes.md`.
- **Subagent Nodes**: Node справа от родителя — имя, тип, модель, статус со временем, ответ, chip VERIFIED или
  REJECTED. → Agent Crew, Agent Tree · «похоже». То же живое дерево агентов; у worfy это Node-ы на Canvas.
- **Subagents rail**: дерево, новые сверху, группа Done (N), quiet N min, Hide finished; клик открывает transcript.
  → Agent Tree · «то же самое».
- **Sessions section и History**: живые Sessions со статусом, New session; History из 100 прошлых с Resume.
  → Agent Inbox, Running Now · «похоже».
- **Settings → Sessions**: окно autocompact для Orchestrator и прочих Sessions, Live summary. → «нет (из primitives:
  Select, Number Input, Switch)».

Transcript посчитан в `transcripts-and-usage.md`, окно Quitting worfy — в `autopilot-faults.md`.

За UI (≈60 %): процесс Agent SDK на каждую Session с очередью в main, ожидание и завершение процессов, продолжение
после рестарта, Resume, fork, Move to background и /btw через SDK, Codex app-server, индекс Subagents.

### MCP servers of a Session — `docs/features/mcp-servers.md`

- **Chip «MCP n/m» и popover**: серверы со статусом, tools, ошибкой и источником; Reconnect, Sign in, Turn off, Allow,
  Allow all, Restart Session. → Chat Composer (app connections), Popover · «похоже». Подключения чата есть; статусов,
  ошибок, Sign in и Allow нет.
- **Статус MCP в Edit profile** у каждого сервера. → Badge · «то же самое (primitive)».

За UI (≈75 %): MCP inventory отдельным запуском Claude Code, рестарт Session с тем же разговором, запись Profile через
Harness, OAuth у Claude Code и Codex.

### Integrations — `docs/features/integrations.md`

- **Project settings → Integrations**: строка Integration — аккаунт, статус, «41 tools · ~9k tokens», Tools filter,
  Enabled, Autopilot. → Integration Settings · «похоже». Карточка подключённого сервиса с переключателем; фильтра tools
  и цены нет.
- **Add integration**: каталог сервисов со способом входа, форма с token или страницей входа, свой сервер.
  → Integration Picker · «похоже». Нет формы token и команды stdio.
- **Окно «Sign in — <label>»**: страница OAuth сервиса в окне worfy. → «нет: встроенная web-страница».
- **From Claude Code**: серверы и connectors Claude Code, Allowed или Not allowed, Allow, Add as integration. → «нет
  (из primitives: Card, Badge, Button)».
- **Settings → Integrations**: все Integrations Machine со статусом; Sign in, Sign out, Remove, Clean up.
  → Integration Settings · «похоже».

За UI (≈70 %): MCP-прокси в main (HTTP и stdio), OAuth 2.1 с PKCE, проверка token, секреты с правами 0600, обновление
token, фильтр tools/list.

### Product Session — `docs/features/product-session.md`

- **Header**: метка, тема Mind map, Vendor, Session switcher, «Advice accepted 3 of 5 · 60%». → «нет (из primitives:
  Badge, Select, Tooltip, Button)».
- **Разделитель Mind map и чата** 60/40: мышь, ← и → по 5 %, Home, End. → Resizable · «то же самое (primitive)».
- **Agents strip**: кнопки Agents, Critic, Idea generator, Drafts; список агентов со статусом и задачей. → Agent Tree ·
  «похоже». Агенты со статусом и временем есть; кнопок панелей нет.
- **Панели Critic, Idea generator, Drafts**: отзыв критика с числом возражений, запуск идей, черновики Epic-ов. → «нет
  (из primitives: Card, Badge, Scroll Area)».
- **Чат с советником**: сообщения You и Advisor со временем и `#N`, Interrupted, очередь, однострочное поле.
  → Response Stream, Run Controls, Chat Composer · «похоже».
- **Status line и live summary**: «Reading map.md · 4 s», под ней 1–3 строки сводки от Haiku. → Thinking Loader,
  Thinking State · «то же самое».
- **Write permission card**: «Product Session wants to write <path>» — Allow once, Always allow in <folder>, Deny.
  → Permission Request · «то же самое».
- **Mind map**: виды Tree и Graph; узлы Idea, Question, Decision, Objection; zoom, Fit, Move nodes, Prettify. → «нет:
  раскладка графа с pan и zoom». Decision Tree рисует варианты одного решения агента.
- **Chips в чате**: «+ Idea», «+ Decision ✓», красный «↺ … → rejected»; клик выделяет узел. → Cited Answer ·
  «похоже». Ссылка из текста на источник с подсветкой; у worfy ссылка ведёт на узел карты.

За UI (≈50 %): PreToolUse-guard записи, MCP-сервер `worfy-mind-map` с проверкой формата, сигнал сохранения (git status
против main), live summary через Haiku, критик и генератор идей.

### Orchestrator modes — `docs/features/orchestrator-modes.md`

- **Кнопка и меню Modes**: три иконки состояния; Eco mode и Auto-continue с пояснениями. → Dropdown Menu · «то же
  самое (primitive)».
- **Пункт Auto-approval**: Off, Shadow, On; Off с причиной при debugging port. → Autonomy Dial · «похоже». Три ступени
  самостоятельности агента; у worfy это пункт меню.
- **Countdown над полем Orchestrator**: `API error 529 (overloaded) · retry 2 of 5 in 4:12` с Retry now и Cancel;
  ожидание Limits. → Response Stream, Run Controls · «похоже». Retry есть; автоповтора по таймеру и ожидания Limits
  нет.
- **Toasts**: запись режима не прошла, Profile изменён вне worfy. → Toaster · «то же самое (primitive)».

За UI (≈70 %): запись Profile и `app-settings.json`, продолжение ручного хода с backoff от 1 до 60 минут, классы ошибок
Claude Code и Codex, ожидание reset Limits.

### Vendors — `docs/features/vendors.md`

- **Список «New session on»**: Vendors с логотипами, `default` первым; без входа — неактивен с причиной. → Dropdown
  Menu · «то же самое (primitive)».
- **Settings → Vendors**: строка на Vendor, `Signed in: <email> · <plan>`, Sign in через браузер, Check again. → «нет
  (из primitives: Card, Button, Badge)».
- **Vendor badge**: логотип и имя на Session Node, в header Session view, в transcript. → Badge · «то же самое
  (primitive)».

Codex-варианты pickers, Permission card и меню «/» посчитаны в `sessions.md`. Строка «Codex sign-in» — часть Checks в
`onboarding.md`.

За UI (≈85 %): driver на каждый Vendor — Agent SDK у Claude Code, `codex app-server` по JSON-RPC с закреплённой версией
binary; вход, Limits, история, команды, MCP, установка Harness в Codex.

### Transcripts and usage — `docs/features/transcripts-and-usage.md`

- **Transcript** (живой и read-only): prompt, Markdown со streaming, свёрнутое thinking, tool calls группами, Subagent,
  hook, notice, «Context compacted»; Load earlier, Hide tools, Jump to latest. → Response Stream, Tool Call Card,
  Thinking State · «похоже». Строки есть по отдельности; ленты Session со Subagents, hooks и notices нет. Страница Run
  Controls сама говорит, что список сообщений строит приложение.
- **Find bar (⌘F)** в transcript-е: «1 of M», переход, поиск в незагруженной части. → «нет (из primitives: Text Field,
  Icon Button, Kbd)».
- **Limits в toolbar**: секция на Vendor, строка на окно (`5h`, `7d`) — процент, время reset, полоса, цвет на 60 и
  85 %. → Usage Meter · «похоже». Расход против лимита; у worfy окна с reset, а не кредиты.
- **Chip доли недели** `≈3% · 91% cached` на карточке Ticket, Session Node и Orchestrator; при наведении — раунды,
  роли, модели, потери кеша. → Badge, Hover Card · «то же самое (primitive)».

Цифра памяти в popover version chip посчитана в `storage-and-diagnostics.md`.

За UI (≈50 %): разбор JSONL в события и чтение хвоста файла, реестр живых Sessions со слежением за `~/.claude`, трекер
Limits из событий SDK, окна Codex.

### Limits ledger — `docs/features/limits-ledger.md`

- **Where the Limits went** (блок Run history и панель Work track): итог `≈22% of the week`, Not counted; вкладки
  Tickets, Roles, Rounds, Models, Vendors, Cache losses. → Model Usage, Cost Waterfall, Compact Breakdown · «похоже».
  Куда ушли токены; у worfy срезы по Ticket, роли, раунду и потери кеша.

За UI (≈85 %): дедупликация ответов по message id, вес по ценам API, калибровка доли недели по 7-дневному окну,
раскладка по Ticket, ролям и раундам, причины потери кеша.

### Claude memory — `docs/features/claude-memory.md`

- **Settings → Claude memory**: группа на репозиторий, «Index: 120 of 200 lines», записи с типом и Session-автором;
  поиск, фильтр, правка. → Memory Panel · «то же самое». Память ИИ с категориями, правкой и удалением; лимит индекса у
  worfy сверх того.
- **Edit и Delete**: Delete показывает путь, строки MEMORY.md, которые уйдут, и число упоминаний; Reload и «Save over
  it» при правке на диске. → «нет (из primitives: Dialog, Text Area, Button)». Memory Panel даёт Undo, а не
  предпросмотр правки индекса.

За UI (≈55 %): поиск папки по правилам Claude Code, запись через временный файл со сверкой inode и размера, Trash с
правкой индекса, guard в Session без человека.

### Gate and GitHub — `docs/features/gate-and-github.md`

- **Chips PR и CI** на Ticket и Session Node: Gate, PR, CI, verdict, gh unavailable, GitHub sign-in, threads,
  approvals; tooltip и hover card. → Badge, Tooltip, Hover Card · «то же самое (primitive)».

Строки GitHub access и GitHub accounts — часть Checks в `onboarding.md`.

За UI (≈90 %): Gate, Gate full и Failure records — CLI и hooks без своего UI: `gate.mjs`, `wave-gate`, `land`, guard,
`gate-failures`. В main — чтение состояния Gate, слежение за PR через `gh`, опрос уведомлений GitHub.

### Pull requests — `docs/features/pr-inbox.md`

- **Список PR**: пять групп со счётчиками; строка — avatar, title, `repo#N`, chip Ticket, точка CI, возраст, threads,
  approvals. → Agent Inbox, Avatar · «похоже». Список «что ждёт тебя» есть, но для задач агентов.
- **Панель выбранного PR**: шапка, полоса «что дальше» с главной кнопкой, Fix checks, Resolve conflicts, Address
  comments, ячейки CI, Approvals, Merge, Size. → «нет (из primitives: Card, Badge, Stat Card, Button)».
- **Review threads и Draft replies**: threads с `file:line` и Outdated; под thread черновик ответа — правка, Send,
  Discard, Ask the Session to rewrite; Send all. → Comments Panel, Email Draft · «похоже». Черновик агента с правкой и
  отправкой; у worfy это ответ в review thread.
- **Search**: scope, поле с qualifiers GitHub, filter chips, ☆ Save, сохранённые поиски, Load more. → «нет (из
  primitives: Text Field, Filter Menu, Dropdown Menu, Badge)».
- **Review mode**: дерево файлов и code diff, threads и комментарии на строках, Viewed, клавиши j, k, n, p, v, c,
  Agent review. → «нет: code diff viewer».
- **Submit review**: Summary, Comment, Approve или Request changes, проверка `review-draft-lint`, Submit. → «нет (из
  primitives: Dialog, Segmented Control, Text Area)».
- **Verification paths strip**: какие verification paths меняет PR, кнопка Allow verification change. → Permission
  Request · «похоже». Одно право после показа «что именно»; без Revoke.
- **Секция Pull requests в sidebar**: группы по Project-ам со счётчиками. → «нет (из primitives: Tree View, Badge)».

За UI (≈45 %): main читает GitHub (search, details, approvals по rulesets); три записи на GitHub только по клику, с
lint и защитой от повтора; черновики пишут Sessions через scripts `pr-reply-draft` и `pr-review-draft`.

### Assistant — `docs/features/assistant.md`

- **Waits**: Summary сверху, группы Needs you now, Waiting, Proposals, Snoozed; Open, Prepare, Snooze, Dismiss, like и
  dislike. → Agent Inbox, Rating · «похоже». Список «что ждёт тебя» из многих run-ов; у worfy Snooze, Prepare и
  Dismiss вместо Approve и Retry.
- **Summary**: счётчики за 16 часов, утренняя сводка текстом, By Project, What to take first. → Agent Recap, Away
  Summary · «похоже». Сводка «пока тебя не было»; у worfy нет графика ночи.
- **Journal**: «время · кто · что · caused by»; фильтры All, Done on its own, Your actions. → Agent Ledger · «похоже».
  Журнал действий агента; у worfy без Undo.
- **Чат и поле внизу**: переписка с Assistant, Markdown, сообщения wakes, like и dislike. → AI Answer, Chat Composer,
  Message Actions, Thinking Loader · «то же самое».
- **Карточка «before → after»** (и Set up Assistant): строки настроек «сейчас → после», Apply, Not now, Undo.
  → Smart Recommendation · «похоже». Предложение с принятием и Undo; у worfy строки настроек.
- **Prepare a Session**: Project, «New Session on the Canvas», точный стартовый текст; Edit, Start Session.
  → Approval Card · «то же самое». Агент готовит действие, человек видит точный текст и одобряет.
- **Speech card** у иконки Assistant на rail: одно item за раз, «+2», Close. → Notification Stack · «похоже». Карточки
  по одной; у worfy карточка у иконки rail.
- **Системное уведомление «worfy Assistant»**. → «нет (ОС)».
- **Offer**: notice в углу и карточка «Meet Assistant» — что Assistant делает и чего никогда; Turn on and meet, Not
  now. → «нет (из primitives: Card, Button, Toaster)».
- **Settings → Assistant → General**: Assistant on this Mac, Checks (интервал, сон, сбои, Check now), Notifications.
  → Integration Settings · «похоже». Карточка источника с главным переключателем; без API key.
- **Work hours**: дни, часы по получасу, Time zone. → Run Window · «похоже». Когда агенту можно работать; у worfy
  поля, а не шкала.
- **Duties**: на каждую duty — переключатель, источники, порог, режим каждого действия, Projects, пауза. → Autonomy
  Dial · «похоже». «Сам или спросить»; у worfy четыре режима на каждое действие.
- **Memory**: правила из dislikes, Delete у каждого. → Memory Panel · «то же самое».
- **Usage and limits**: токены, доля окон Limits как оценка, строки по checks, wakes и chat, дневной лимит. → Usage
  Meter, Token Budget · «похоже».

За UI (≈75 %): сборщик items из Sessions, Tickets, PR, run-ов, Health, Limits и CI; планировщик wakes и checks с
backoff; сам Assistant — Session Claude Code с MCP `worfy-app`; Slack и Jira через connectors claude.ai; учёт расхода.

### Acceptance — `docs/features/acceptance.md`

- **Acceptance view**: слева группы от Ready to check до Older; справа пункт — текст, Evidence, Open Ticket, Open PR.
  → Review Center · «похоже». Очередь решений человека по одному; у worfy ручные проверки, без оценки риска.
- **Decision row**: комментарий (обязателен для Fail), Checked in, Pass и Fail; потом Sent или Send again. → Decision
  Inbox · «похоже». Два быстрых ответа; у worfy ещё комментарий, платформа и копия.
- **Stable copy line**: «In your Stable copy 0.4.N» или «Not in your Stable copy yet» с Update worfy. → «нет (из
  primitives: Badge, Button)».

За UI (≈60 %): очередь из моделей workflow всех Project-ов, отметки Sent, строка Stable copy через `gh` и git
(`merge-base --is-ancestor`), решение уходит Orchestrator-у, skill `owner-check` пишет Evidence.

### Browser — `docs/features/browser.md`

- **Browser Node**: страница Chromium в Node; профиль, Back, Forward, Reload, адрес, Asleep, «Claude is driving»,
  Return control to Claude. → «нет: встроенная web-страница».
- **Browser settings sidebar**: Page viewport — Fit to card, пресеты или свой размер. → «нет (из primitives: Select,
  Number Input)».
- **Settings → Browser**: сколько живых Browser-ов, сон, Readable from zoom. → «нет (из primitives: Select, Form
  Field)».
- **Choose a profile**: «This Browser has no Browser profile yet», меню профилей. → Empty State, Dropdown Menu · «то же
  самое (primitive)».
- **Browser profiles…**: профили, Name, Origins, Sign-in page, Available to Autopilot, Delete. → «нет (из primitives:
  Dialog, Text Field, Text Area, Switch)».

За UI (≈60 %): webview в слое Canvas, управление по CDP, проверка origin, screencast JPEG для других окон и Linked
machine, правила сна, MCP-сервер `worfy-browser`, отдельный partition на профиль.

### Link — `docs/features/link.md`

- **Link a machine…**: свой шестизначный код, найденные адреса (Bonjour, tailnet), поле `host:port`, ввод кода, Link.
  → «нет (из primitives: Dialog, OTP Input, Text Field)».
- **Machines section**: Linked machines — Online, Sleeping, Offline, Certificate changed; Reconnect, Change address…,
  Remove. → «нет (из primitives: Card, Badge, Button, Context Menu)».
- **Change address… и Remove**: поле адреса с проверкой certificate; подтверждение. → «нет (из primitives: Dialog, Text
  Field)».
- **Settings → Machines**: доступ Linked machines к Project-ам, уровень Off, Read only, Full access, Keep awake,
  Tailscale. → «нет (из primitives: Switch, Segmented Control)». Permission Request — разовое право агенту, а не доступ
  машины.
- **Окно на Linked machine**: notice read-only, строка «<name> is unreachable», неактивные действия с tooltip, заглушка
  вместо Terminal. → «нет (из primitives: Badge, Tooltip)».

Страницы для телефона в `link.md` и в коде нет.

За UI (≈80 %): HTTPS (TLS 1.3) и WebSocket, сопряжение по SPAKE2, tokens и certificate pinning, Bonjour и Tailscale
CLI, переподключение с backoff, поток событий.

### App shell — `docs/features/app-shell.md`

- **Toolbar**: Project и ветка, View buttons, Limits, pause, поле «Search or run…». → «нет (из primitives: Button, Icon
  Button, Text Field)». Каркаса окна или header в affectUI нет.
- **«This section failed to render»** с Reload. → Empty State · «похоже». Та же форма, но это ошибка.
- **Sidebar**: strip, rail с badges, panel со списком; ширина 220–640 px, ⌘B. → «нет (из primitives: Resizable, Icon
  Button, Badge, Scroll Area)».
- **Project switcher**: All Projects или один Project. → Select · «то же самое (primitive)».
- **Health check button**: точка худшего уровня, tooltip с причиной. → «нет (из primitives: Icon Button, Badge,
  Tooltip)».
- **View buttons**: семь видов в зонах toolbar, rail и footer; меню «Move to», перетаскивание между зонами. → «нет (из
  primitives: Toggle Group, Badge, Context Menu)».
- **Footer и version chip**: View buttons слева, chip версии с точкой справа, popover со строками. → «нет (из
  primitives: Badge, Popover, Button)».
- **Command palette** (⌘K): команды, виды, Projects, Go to, поиск Sessions по transcripts. → Command Menu · «то же
  самое». Поиск по transcripts делает main.
- **Keyboard shortcuts**: окно со списком по группам. → «нет (из primitives: Dialog, Kbd)».
- **Menu**: системное меню App, File, Edit, View, Window, Help. → «нет (ОС)».
- **Settings window**: разделы в группах App, Agents, Workflow, Workspace; «Not saved: …». → «нет (из primitives:
  Dialog, Scroll Area, Separator)».
- **Settings General, Plan, Schedules**: Interface scale, переключатели, Reset layout, preset Plan с Apply, пороги
  Limits для Schedules. → «нет (из primitives: Switch, Select, Number Input, Form Field)». Slider в affectUI нет.
- **worfy Guide**: Topics, SVG-схема с движущимися точками, Play, шаги, Under the hood, EN и RU. → «нет: анимированные
  схемы worfy». Анимированные схемы affectUI — отдельные компоненты про агентов; общего движка схем нет.
- **Вид Schedules**: Schedules всех Project-ов с историей; badge — сколько ждут Accept или стоят после сбоев.
  → Scheduled Runs · «похоже». Задачи агентов по расписанию с лимитами; у worfy список, а не неделя. Оценка по одной
  строке: своей страницы у Feature нет, и run по расписанию в этой версии ещё не стартует.

Разделы Settings Sessions, Canvas, Browser и другие посчитаны на страницах своих фич.

За UI (≈25 %): опрос живых Sessions в Claude home раз в секунду, хранение и починка настроек, меню Electron, масштаб
окон, поиск по transcripts (до 200 файлов и 64 MiB). Остальное — renderer.

### Notifications — `docs/features/notifications.md`

- **System notifications**: баннеры ОС, когда worfy не в фокусе — конец хода, permission, вопрос, ожидание Ticket, PR,
  pairing. → «нет (ОС)».
- **Toasts**: до 3 у правого края; info и success на 4 с, error и action до закрытия; 1–3 кнопки; пауза при наведении.
  → Toaster · «то же самое (primitive)». Обход занятых областей окна у worfy свой.
- **Morning digest**: раз в день action toast со сводкой PR inbox и Open. → Toaster · «то же самое (primitive)». Away
  Summary — та же идея в виде карточки.
- **Settings → Pull requests**: два переключателя. → Switch · «то же самое (primitive)».

За UI (≈60 %): правила Notifier в main — фокус окна, не чаще раза в 10 с на Session, ожидание Ticket один раз;
проверка foreground через PowerShell на Windows; пересылка на Linked machines.

### Onboarding — `docs/features/onboarding.md`

- **First run**: окно поверх приложения — Welcome to worfy, проверки, Meet Assistant, Start Getting started.
  → Stepper Form · «похоже». Многошаговое окно знакомства; у worfy страницы текста и проверок, а не поля формы.
- **Checks** (First run и Settings → Health): группы строк с chip OK, Warning, Failed, Unknown; что найдено, что
  делать, команда с Copy, Fix, Install, Check again. Сюда же входят строки Codex sign-in, GitHub access, Browser
  profile, Linked machine. → «нет (из primitives: Badge, Button, Code Block, Spinner, Tooltip)».
- **Getting started** (панель и pill): 6 шагов отмечаются по фактам, кнопка у текущего, hint; сворачивается в «Getting
  started · n/6». → Setup Guide, Progress Tracker · «похоже». Чеклист есть; в affectUI шаги отмечает человек.
- **Getting started notice** для давнего пользователя: Open, Not now. → Toaster · «то же самое (primitive)».
- **Кольцо на следующей кнопке**: пульсирующее кольцо на кнопке текущего шага. → «нет: подсветка чужого элемента
  (coach mark)».
- **Demo project**: этапы строками — папка, файлы, commit, Harness, список, Orchestrator; «Not undone:». → Agent Trail
  · «похоже». Шаги с текущим; у worfy это шаги установщика.
- **Demo agents**: «Sonnet — a bit cheaper» или «Opus — a bit more expensive». → Segmented Control · «то же самое
  (primitive)».

За UI (≈65 %): проверки запускают `claude`, `git`, `gh`, `jq`, `node`, `qmd` в login shell; установщик Harness;
контрактный набор Harness против подставного Messages API; шаги Getting started из событий Sessions; шаблон демо с
commit-ом.

### Storage and diagnostics — `docs/features/storage-and-diagnostics.md`

- **Окно «worfy could not start»**: native окно при сбое старта — шаг, ошибка, что попробовать, путь data folder.
  → «нет (ОС)».
- **Цифра памяти** в popover version chip: «412 MB», tooltip Main · Windows · GPU · Other. → Compact Breakdown ·
  «похоже». Итог с разбивкой; у worfy одна строка и tooltip.
- **Settings → Diagnostics**: дни с блокировками главного потока дольше 200 ms, их число и частые метки; Open log
  folder. → «нет (из primitives: Badge, Button, Empty State)».

За UI (≈90 %): атомарная запись JSON, перенос битых файлов в сторону, single-instance lock, безопасное удаление, повторы
на Windows, шаги старта, watchdog главного потока, сэмплер памяти.

### Harness — `docs/features/harness.md`

- **Строки Harness и Codex** в popover version chip: not installed, disabled, outdated, error; Install, Update,
  Replace, Retry, Enable, Move…. → «нет (из primitives: Popover, Icon Button, Badge, Tooltip)».
- **Consent dialogs** (установка и перенос): все команды по порядку, предупреждения; Install или Cancel. Сейчас это
  native dialog Electron. → «нет (ОС)». AlertDialog мог бы его заменить.
- **Форма Move** «Move the old Harness out of ~/.claude»: Remove или Keep, Move или Keep по группам, diff CLAUDE.md и
  Profiles, backup, команда restore. → «нет: line diff текста». Inline Diff — для правок прозы.
- **Approve the Harness hooks in Codex**: шаги, команда с Copy, Check again. → «нет (из primitives: Dialog, Code Block,
  Button)».
- **«Harness did not load»** — notice в transcript: «Guards and the gate do not hold», Open Health, Copy details.
  → «нет (из primitives: Card, Button)». Alert или banner в affectUI нет.

За UI (≈95 %): installer запускает `claude plugin` и `codex plugin`, ставит копию через staging, откатывает при сбое;
сам plugin — scripts, hooks (guard, gate, stop), skills, agents, qmd MCP, contract set, evals.

### Updates — `docs/features/updates.md`

- **Version chip при обновлении**: янтарная точка, кольцо и «Updating · 2/3 Installing dependencies»; Update worfy,
  Restart now, Restart when idle. → Running Now · «похоже». Pill фоновой работы с popover; у affectUI в нём задачи
  агентов.
- **What's new**: строка «<PR title> #N» на каждый PR между копиями, «…and more on GitHub». → Commit Trail · «похоже».
  Список изменений; у worfy заголовки PR без тегов и авторов.
- **Update toasts**: available, ready, failed с Show log, Harness out of date. → Toaster · «то же самое (primitive)».
- **Settings → Updates**: статус с Check now, Update worfy, Restart; шаг сборки и Show log; Update automatically, Wave
  boundary; Roll back. → «нет (из primitives: Switch, Button, Spinner, Form Field)».

За UI (≈80 %): GitHub API (head main, проверка ci-ok, compare), свой `git clone` и сборка `pnpm install` и
`pnpm package` с пониженным приоритетом, подмена копии отдельным процессом после выхода, Roll back, установка Harness.

### Skills, agents and hooks — `docs/features/skills-agents-and-hooks.md`

Своих поверхностей нет. Skills, agents и hooks — файлы plugin-а Harness. В worfy их видно на поверхностях других
страниц: меню «/», Subagent Nodes, блок Guard, действия PR.

За UI (≈100 %): 35 skills в Markdown, 4 определения агентов, hooks Claude Code и Codex, scripts `bin/*`, evals.

### Concepts — `docs/features/concepts.md`

Глоссарий терминов. Своих поверхностей и своей реализации нет.

## Чего нет в affectUI

Все 91 поверхность с оценкой «нет».

Нужна часть, которой в affectUI нет (19):

- `canvas.md`: Canvas — бесконечная плоскость; Minimap.
- `cards.md`: Card Node — живая HTML-страница агента в изолированном окне.
- `workflow.md`: Ticket в Focus mode — Markdown-документ; Binding на Canvas — линии и drop между Node-ами.
- `changes.md`: diff Inline и Side by side.
- `sessions.md`: Snippet terminal.
- `terminal.md`: Terminal Node; Terminal AI в строке zsh.
- `browser.md`: Browser Node.
- `integrations.md`: окно Sign in со страницей OAuth сервиса.
- `product-session.md`: Mind map — раскладка графа с pan и zoom.
- `app-shell.md`: worfy Guide — анимированные схемы.
- `projects.md`: GitHub account с «Sign in with gh» во встроенном terminal; HANDOFF Node — Markdown на Canvas; ADR
  panel — Markdown.
- `onboarding.md`: кольцо на следующей кнопке — подсветка чужого элемента.
- `pr-inbox.md`: Review mode — diff с комментариями на строках.
- `harness.md`: форма Move — line diff CLAUDE.md и Profiles.

Native элементы ОС (5):

- `app-shell.md`: Menu.
- `notifications.md`: System notifications.
- `assistant.md`: системное уведомление «worfy Assistant».
- `storage-and-diagnostics.md`: окно «worfy could not start».
- `harness.md`: Consent dialogs (native dialog Electron).

Собираются из primitives affectUI (67):

- `autopilot.md`: кнопка Autopilot и меню «⋯»; окно Start Autopilot.
- `autopilot-faults.md`: метка unknown side effects.
- `run-planning.md`: Settings → Autopilot.
- `flight-recorder.md`: header Run history; Detail panel; notices.
- `work-track.md`: строка управления; Span panel.
- `transcripts-and-usage.md`: Find bar.
- `vendors.md`: Settings → Vendors.
- `canvas.md`: Note; Image; Selection toolbar; Trash; Archive; Find on the Canvas; Settings → Canvas.
- `focus-mode.md`: Focus mode bar.
- `workflow.md`: Pipeline board; Binding block.
- `changes.md`: шапка Changes view.
- `evidence.md`: Evidence matrix; Screenshots and clips.
- `code-stories.md`: Story view; Check yourself.
- `human-review.md`: блок Team reviewer.
- `acceptance.md`: Stable copy line.
- `sessions.md`: header Session view; строки над полем ввода; Settings → Sessions.
- `terminal.md`: Command request; Settings → Terminal AI.
- `browser.md`: Browser settings sidebar; Settings → Browser; Browser profiles….
- `integrations.md`: From Claude Code.
- `claude-memory.md`: Edit и Delete.
- `product-session.md`: header Product Session; панели Critic, Idea generator, Drafts.
- `app-shell.md`: Toolbar; Sidebar; Health check button; View buttons; Footer и version chip; Keyboard shortcuts;
  Settings window; Settings General, Plan, Schedules.
- `projects.md`: Move to Silent mode и Move to Full mode; Edit profile…; ADR section.
- `onboarding.md`: Checks.
- `updates.md`: Settings → Updates.
- `storage-and-diagnostics.md`: Settings → Diagnostics.
- `pr-inbox.md`: панель выбранного PR; Search; Submit review; секция Pull requests в sidebar.
- `assistant.md`: Offer.
- `link.md`: Link a machine…; Machines section; Change address… и Remove; Settings → Machines; окно на Linked
  machine.
- `harness.md`: строки Harness и Codex в popover; Approve the Harness hooks in Codex; notice «Harness did not load».

Среди них 14 — разделы Settings и формы настроек. Ещё 4 — строки предупреждений: для них в affectUI нет компонента
Alert или banner.

## Что есть в affectUI и нет в worfy

Проверены 118 компонентов: agents (90), chat (10), data display (18). Разбивка такая:

- у 54 есть пара в worfy, они названы в блоках выше: Agent Crew, Agent Handoff, Agent Inbox, Agent Issue Stack, Agent
  Lanes, Agent Ledger, Agent Loop, Agent Monitor, Agent Plan, Agent Recap, Time Split, Agent Trail, Agent Tree,
  Approval Card, Autonomy Dial, Away Summary, Case Model, Commit Trail, Cost Waterfall, Decision Card, Guardrail Funnel,
  Memory Panel, Permission Request, Response Stream, Review Center, Run Controls, Run Window, Running Now, Scheduled
  Runs, Token Budget, Tool Activity, Tool Call Card, Trace Waterfall; AI Answer, Chat Composer, Cited Answer, Comment
  Thread, Comments Panel, Message Actions, Model Picker, Thinking Loader, Thinking State; Avatar, Badge, Compact
  Breakdown, Data Table, Hover Card, Model Usage, Resizable, Scroll Area, Separator, Stat Card, Tree View, Usage Meter;
- у 10 пара частичная;
- у 54 пары нет.

Пометка «Касается» значит: компонент задевает то, что worfy уже планирует. Это не рекомендация.

### Частичная пара (10)

- Agent Checkpoints — run как линия checkpoint-ов; откат к любому и новая попытка веткой. В worfy есть Fork from here:
  новая Session с разговором до сообщения (`docs/features/sessions.md`). Линии checkpoint-ов нет.
- Agent Fleet — несколько агентов рядом; клик открывает дерево sub-agents справа. В worfy похожее даёт Canvas: Session
  Node и Subagent Nodes справа от родителя (`docs/features/sessions.md`). Отдельного вида нет.
- Agent Queue — очередь работ, worker slots, график глубины очереди. В worfy есть очередь Epic-ов Autopilot
  (`docs/features/autopilot.md`) и Pipeline board (`docs/features/workflow.md`). Графика нет.
- Agent Steering — заметка агенту на следующий шаг или немедленный Interrupt. В worfy есть очередь сообщений и
  Interrupt (`docs/features/sessions.md`). Плана, в который ложится заметка, нет.
- Approval Gates — стопка запросов на одобрение; верхний решается сейчас. В worfy каждый parked-запрос — своя карточка
  (`docs/features/auto-approval.md`). Стопки нет.
- Context Compaction — заполнение контекста полосой по токенам, сжатие, Compact now. В worfy есть кольцо context meter
  и строка «Context compacted» (`docs/features/sessions.md`). Разбивки по частям нет.
- Plan vs Actual — план против факта по каждому шагу. В worfy есть пара чисел `Forecast · actual` в header Run history
  (`docs/features/flight-recorder.md`).
- Rate Limit Planner — нагрузка дня под rate limit, перетаскивание run-ов, Spread out. В worfy есть Budget-aware mode и
  дневной бюджет (`docs/features/run-planning.md`); графика и перетаскивания нет. Касается Epic-а `worfy-schedules`
  (Session с точным prompt-ом по расписанию; открыт, 7 из 15 Ticket-ов): там пороги Limits для scheduled run.
- Tool Access Map — агент и все его tools вокруг: какие использовал, какие упали. В worfy есть popover chip «MCP n/m»
  со списком серверов и tools (`docs/features/mcp-servers.md`).
- Writing Assistant (chat) — AI-чат с подсказками и голосовым вводом. В worfy есть чат Assistant
  (`docs/features/assistant.md`); голосового ввода и подсказок нет.

### Нет пары: agents (48)

- Agent Branches — run делится на sub-agents и сходится обратно; рисуется как git graph.
- Agent Cursors — агенты правят документ как соавторы: курсоры с именами, правки по буквам, комментарии.
- Agent Finder — multi-agent run как окно Finder: агент — папка, tool call — файл с Quick Look.
- Agent Findings — несколько агентов проверяют одно: строка прогресса на агента и лента находок.
- Agent Flame Graph — стек вызовов run-а как flame graph: orchestrator, sub-agents, вызовы LLM и tools.
- Agent Graph — агенты и их tools как сеть; агент меняет цвет, когда ждёт человека.
- Agent Metro Map — run как схема метро: агент — линия, шаг — станция, передача — пересадка.
- Agent Org Chart — оргсхема людей и агентов; эскалация идёт к владельцу агента. Касается roadmap: карта «команда на
  большой кодовой базе» отложена до E4 (этап roadmap «для других людей») (`docs/roadmap.md`).
- Agent Overlap Map — где пересекается работа агентов разных людей; конфликты по срочности. Касается той же отложенной
  карты.
- Agent Router — агент раздаёт входящие запросы другим агентам с уверенностью; неуверенные идут человеку.
- Agent Sequence — run как sequence diagram: lifeline на человека, каждого агента и tool.
- Agent State Machine — один агент как диаграмма состояний со счётчиками переходов и retries.
- Agent Timing — run как timing diagram: линия на агента, ступенька на мысль или вызов.
- Agent Workbench — один агент: кто попросил, рабочая область, файлы и tools карточками со связями.
- Collaboration Stream — что агенты пишут друг другу: от кого и кому, передачи, вопросы человеку, composer с @.
- Conflict Radar — агенты на своих ветках и где они сталкиваются: строка на файл, колонка на агента, Merge. В worfy у
  PR есть только действие Resolve conflicts (`docs/features/pr-inbox.md`).
- Context Map — из чего состоит context window, treemap: system prompt, tools, memory, files, chat.
- Context Window — то же полем клеток: навести на часть, убрать файлы, сжать разговор.
- Critical Path — spans run-а по агентам; критический путь; what-if перетаскиванием span-а.
- Decision Loop — событие, выбор модели со score, правила кодом, действие или человек.
- Decision Pipeline — один запрос через цепочку маленьких typed вызовов модели, с ценой run-а.
- Decision Table — агент решает по таблице DMN; подходящее правило подсвечено.
- Decision Tree — агент раскладывает варианты решения деревом; человек выбирает ветку. Ближайшее в worfy — Mind map
  (`docs/features/product-session.md`), но там схема разговора.
- Deep Research Progress — агент исследует вопрос: источники слева, отчёт по разделам справа. Касается roadmap: второй
  Epic направления «worfy для соло-разработки продукта» — обзор рынка с поиском в сети; spec ещё не написан
  (`docs/roadmap.md`).
- Delegate Board — раздать работу агентам перетаскиванием; у агента видно «занят до».
- Diff Timeline — правки агента в PR по одной: график добавленных и удалённых строк, diff при наведении.
- Fallback Chain — запрос перебирает модели по порядку, пока одна не ответит.
- Fan-out Grid — один агент раздаёт большую работу многим: клетка на задачу, retries, стоимость, оставшееся время.
- Flow Builder — автоматизация как поток шагов с If и else и тестовым run-ом.
- Handoff Relay — передача задачи от агента к агенту, проигрывается вживую, с логом.
- Handoff Swimlanes — lane на человека, агента и tool; передачи стрелками; approvals прямо на схеме.
- Inline Diff — правки ИИ в тексте: принять или отклонить каждое слово.
- Judge Bracket — LLM judge выбирает лучшую из попыток парами, с объяснением. Касается Epic-а `worfy-harness-eval`
  (проверка всего Harness; открыт, 17 из 22 Ticket-ов): там judge оценивает eval runs.
- Latency Range — скорость ответов агента по часам, от p50 до p95, против цели.
- Memory Graph — агент в центре, вокруг memories с источниками и tools.
- Model Router — gateway делит трафик между моделями; режимы Cost, Balanced, Quality.
- Parallel Attempts — одна задача несколькими попытками сразу; лучшая побеждает по score.
- Petri Net — параллельные агенты и ожидания как сеть Петри; шаг человека ждёт одобрения.
- Reasoning Summary — куда ушло время одного ответа: шаги, модели, источники.
- Repo Map — кодовая база как treemap; агенты красят файлы, которые правят.
- Rerank List — что нашёл поиск и что оставил reranker; линия отсечения для prompt.
- Root Cause Tree — агент ищет причину сбоя run-а деревом гипотез.
- Run Transit — агент везёт задачу «откуда — куда», с оставшимся временем.
- Source Map — поля, которые модель извлекла из документа, со ссылкой на слова-источник.
- Threat Model — data-flow агента с границами доверия; персональные данные без redaction отмечены красным. Касается
  Epic-а `worfy-prompt-privacy` (маскирование секретов и данных клиентов до модели; черновик принят владельцем
  2026-11-28).
- Token Flow — диаграмма Sankey токенов и стоимости: prompt, результаты tools, memory, модели, исход. Касается Epic-а
  `worfy-limits-ledger` (куда ушли Limits; осталась приёмка владельцем).
- Tool Calls Network — каждый вызов LLM и tool строкой, как вкладка Network в DevTools, с JSON запроса и ответа.
- Voice Session — голосовой разговор с агентом: звуковые волны, текст, задержка.

### Нет пары: data display (6)

Графиков в worfy нет совсем. Есть числа, полосы, lanes Work track и сетка Month.

- Breakdown Chart — stacked bar chart с выбором меры, среза и сегмента и связанной таблицей.
- Change Summary — что изменилось с прошлого раза: метрика в строке с цветным трендом.
- Experiment Card — A/B test в две строки: варианты, маленький график, выбор победителя. Касается Epic-а
  `worfy-harness-eval`: он сравнивает работу с worfy и без.
- KPI Chart — карточка метрики с многолинейным графиком.
- Metering Chart — usage по дням столбиками, живой столбик за сегодня.
- Trend Chart — график line, area, bars или sparkline; этот период против прошлого.

## Primitives

- В worfy уже есть свой kit на `@base-ui/react` (Epic `worfy-ui-kit` закрыт, 19 из 19): Dialog, Popover, PreviewCard (в
  affectUI — Hover Card), Menu с пунктами-галочками и radio (Dropdown Menu), ContextMenu, Tooltip, ToggleGroup, Divider
  (Separator), а также Tabs и RadioGroup (`src/renderer/theme/kit/`).
- Свои компоненты без Base UI: Button, Chip и StatusChip (Badge), Select, SegmentedControl, AnimatedNumber на NumberFlow
  (`src/renderer/theme/`); SettingRow и SettingSwitch (Switch, `src/renderer/settings/controls.tsx`); toasts
  (`src/renderer/toast/`); Command palette (`src/renderer/palette/CommandPalette.tsx`); CodeBlock
  (`src/renderer/markdown/CodeBlock.tsx`); дерево файлов (`src/renderer/changes/FileTree.tsx`). Avatar и Spinner живут
  внутри своих фич.
- Отдельного компонента в worfy нет для Text Field, Text Area, Form Field, Number Input, Checkbox и Kbd: там обычные
  `<input>`, `<textarea>` и `<kbd>`. Нет и Combobox, Tag Input, Date Picker, Date Range Picker, Time Picker, Color
  Picker, OTP Input, Dropzone, Filter Menu, Pagination, Breadcrumb, Skeleton, Empty State. Вместо Scroll Area у worfy
  свой CSS полос прокрутки, вместо Resizable — свои resize handles (sidebar, Focus mode, разделитель Product Session).
- В affectUI нет компонентов, которые worfy использует: Tabs, Radio Group, Slider, полоса прогресса, Alert или banner,
  просмотр Markdown.

## Что не проверено

- Оценки для 149 из 169 компонентов сделаны по описанию в одну строку. «When to use» и Props прочитаны для 20: Agent
  Inbox, Agent Issue Stack, Agent Recap, Approval Card, Case Model, Chat Composer, Comments Panel, Diff Timeline,
  Integration Settings, Model Picker, Progress Tracker, Rate Limit Planner, Response Stream, Run Controls, Running Now,
  Scheduled Runs, Setup Guide, Stepper Form, Toaster, Writing Assistant. Ещё у 11 прочитана только пометка Pro или MIT:
  Agent Crew, Agent Monitor, Agent Tree, AI Answer, Command Menu, Decision Card, Memory Panel, Message Actions,
  Permission Request, Thinking Loader, Thinking State.
- Не проверено, примут ли компоненты живые данные worfy: свои строки, своё число кнопок, вложенные деревья. Пример:
  держит ли Toaster три кнопки в одном toast.
- Лицензию по всем компонентам эта заметка не проверяла. Из 31 открытой страницы 28 помечены «Part of affectUI Pro».
  Бесплатны (MIT) 3: Progress Tracker, Thinking Loader, Message Actions.
- worfy не запускали. Сравнение шло по блокам Behaviour страниц `docs/features/*.md`, а не по экранам.
- Поверхности выписали пять агентов по группам страниц. Оценки сведены к одному правилу при сводке. Изменены: Session
  Node («нет» → «похоже»), First run («нет» → «похоже»), Settings → Integrations («нет» → «похоже»), Agents strip («то
  же самое» → «похоже»). Одиночные chips, toasts, menus и switches получили «то же самое (primitive)». Повторы сняты:
  Transcript, Quitting worfy, цифра памяти, Codex-варианты pickers, Permission card и меню «/», строки Health.
- Граница одной поверхности условна. Другое деление даст другие числа.
- Доли «за UI» — оценка агентов по блокам How it works и по числу модулей main, shared и Harness против renderer.
  Строки кода не считали.
- Вид Schedules оценён по одной строке `docs/features/app-shell.md`: своей страницы у этой Feature нет, Epic
  `worfy-schedules` ещё идёт.
- Отсутствие пары в worfy проверено по страницам `docs/features/*.md`. Мелкие части UI, которых нет в блоках
  Behaviour, могли не попасть в сравнение.
