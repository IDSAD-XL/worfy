# App shell

> Перевод [английской версии](../app-shell.md), commit `99930c06`.

То, что окружает Canvas в каждом окне и на каждом Project-е. Девять Feature: **Sidebar**, **View buttons**, **Footer**,
**Command palette**, **Shortcuts**, **Menu**, **Settings**, **worfy Guide** и **Theme**. У десятой,
[Notifications](notifications.md), своя страница. Термины объяснены в [Concepts](concepts.md).

Окно — это sidebar слева, main area справа с toolbar над ней и footer внизу на всю ширину. В toolbar стоят заголовок
Project-а, View button-ы его зоны, Limits (см. [Transcripts and usage](transcripts-and-usage.md)), кнопка, которая ставит Project на
паузу (см. [Projects](projects.md)), и поле «Search or run…» Command palette. Восемь View button-ов выбирают, что показывает
main area, и каждый стоит в одной из трёх зон: toolbar,
rail sidebar или footer (см. [View buttons](#view-buttons)). Каждый вид остаётся смонтированным, пока показан другой,
поэтому при возврате он такой же, каким был.

**Вид, на котором открывается окно.** Окно открывается на разговоре Orchestrator-а активного Project-а, с Project
panel рядом, или на Canvas: «Open worfy on» в Settings → General, Orchestrator, пока не изменено, хранится на Machine.
Смена Project-а оставляет на экране тот же вид. Пока окно показывает другой вид, Canvas один раз раскладывается невидимо,
а потом скрывается, поэтому его первый показ застаёт React Flow, его Terminal-ы и его Browser-ы в настоящем размере. Когда
worfy не может запустить Orchestrator, «Starting the Orchestrator…» сменяется на «The Orchestrator did not start:» с
причиной и **Retry**, который спрашивает снова. «Starting the Orchestrator…» стоит только в Project-е, у которого ещё нет
Orchestrator-а: иначе, пока он запускается, на экране его разговор. Что смена Project-а показывает сначала, описано в
[Projects](projects.md#project-switcher). У старта и Project panel своя страница, [Project panel](project-panel.md).

Часть, которая не смогла отрисоваться, остаётся частью: секция sidebar, tab Assistant-а или вид показывают «This section
failed to render» (или «This tab…», «This view…») с сообщением ошибки и **Reload**, а остальное окно продолжает работать.
Ошибка вне всех них показывает сообщение и **Reload window** вместо пустого окна.

## Sidebar

### Behaviour

Колонка слева в окне, шириной 264 пикселя, пока не потянешь её правый край (worfy-polish ticket 158). Сверху вниз:

- **Полоса** высотой с toolbar. На macOS слева на ней стоят кнопки окна. Дальше идёт надпись «worfy», а у правого края —
  кнопка «Collapse sidebar» (⌘B, Ctrl+B на Windows). Перетаскивание полосы двигает окно.
- **Project switcher** — отдельная строка под полосой, шириной с sidebar: название того, что показывает sidebar, и шеврон на
  её правом конце. Длинному имени Project-а отдана вся строка.
- **Rail** — колонка иконок, по одной на секцию: первым Assistant, своим цветом и над чертой, затем Projects, Sessions,
  Pull requests, Acceptance, Pipeline, Epics, ADR, а внизу
  Health check, Machines и Settings. Под секциями верхней группы, после тонкой линии, стоят View button-ы зоны Sidebar, по
  умолчанию Pull requests, Jira и Acceptance (см. [View buttons](#view-buttons)). У выбранной секции акцентная полоса. На иконке секции есть badge, который виден, пока
  её панели нет на экране, то есть открыта другая секция или sidebar свёрнут: число занятых Session-ов в Project-ах, которые показывает switcher, цветом работы; число pull
  request-ов, которым нужны вы (review, ответ или исправление); число проверок в Ready to check вида
  [Acceptance](acceptance.md), цветом работы; точка, пока Ticket в работе заблокирован или кого-то ждёт; и точка Linked machine-ов.
- **Панель** рядом с rail. Она показывает одну секцию: её название, какие Project-ы она показывает, её собственные кнопки и её
  список, который прокручивается сам по себе.

**Ширина.** Правый край sidebar — полоса шириной около 6 пикселей: над ней курсор меняется на курсор изменения размера,
а линия цвета акцента видна, пока на полосе указатель, фокус клавиатуры или drag. Перетаскивание меняет ширину всего
sidebar сразу. Ширина сохраняется один раз, когда кнопку мыши отпустили; Escape во время drag возвращает ширину, с которой
drag начался, и ничего не сохраняет. Полоса — позиция в порядке Tab: ← и → двигают край на 16 пикселей, Home и End — к
пределам, и клавиша, которая сдвинула край, сохраняет. Двойной щелчок возвращает 264 пикселя. Нажатие без движения,
drag, вернувшийся к началу, и клавиша у предела ничего не сохраняют; drag отменяется и когда окно теряет фокус, и при
следующем нажатии, если отпускание было пропущено, и когда sidebar сворачивают или скрывают посреди drag. Ширина — от 220 до 640 пикселей и не больше,
чем оставляет остальному окну 480 пикселей; более узкое окно только показывает sidebar уже, но не уже 264 пикселей, а
более широкое снова показывает сохранённую ширину. Ширина одна на Machine, одна для обычного вида и focus mode, и
sidebar, открытый снова после сворачивания или скрытия, возвращается с ней. Она считается в пикселях страницы, поэтому масштаб
интерфейса увеличивает её так же, как остальное окно.

Rail — одна позиция в порядке Tab. ↑ и ↓ ходят по нему и заворачивают по кругу, Home и End ведут к его концам, а секция под
фокусом открывается сразу. Открытая секция запоминается для окна. Окно, в котором секцию ещё не выбирали, открывается на
Projects, а не на Assistant-е над ними.

**Свёрнутый sidebar.** ⌘B и кнопка «Collapse sidebar» оставляют rail на месте и убирают остальное: панель, Project switcher
и полосу, за которую тянут ширину. Toolbar тогда занимает всю ширину окна, слева в нём кнопка «Expand sidebar», а rail
шириной 48 пикселей стоит под ним до footer-а. Расстояние от иконок до левого края окна не меняется.

- **Клик по иконке** секции открывает sidebar на этой секции. Клик по иконке уже открытой секции сворачивает sidebar, только
  в обычном виде.
- **Выбранной иконки нет,** пока sidebar свёрнут, и число или точка видны у каждой секции, у открытой последней тоже.
- **Клавиши.** ↑, ↓, Home и End двигают только фокус; Enter или пробел открывает секцию под ним.
- **Фокус** не теряется: из панели, switcher-а и с полосы ширины он переходит на иконку секции, которая была открыта, а на
  иконке остаётся в обе стороны.
- View button-ы, карточка Assistant-а у его иконки, tooltip-ы, Health check и Settings работают как в открытом sidebar. Секции
  остаются смонтированными, поэтому набранное в секции на месте, когда sidebar открывают.

Целиком, вместе с rail, sidebar скрывается только в [focus mode](focus-mode.md), у которого свой ответ.

**[Assistant](assistant.md)** (worfy-assistant, Ticket 14) — отдельная секция: что ждёт во всех Project-ах этой Machine, у каждого пункта
причина, источник и обязанность, и кнопки Open, Prepare, Snooze и Dismiss; like и dislike на каждом его сообщении; journal
его действий, у каждой строки — пункт, который её вызвал; сводка; разговор; строка расхода, где доля Limits помечена как
оценка. Prepare показывает точный текст Session до старта; ничего не стартует до Start. Пока Assistant включён, его
собственное уведомление — карточка у его иконки в rail, его цветом, одна за раз, остальное — число на иконке; когда worfy
не впереди, системное уведомление с заголовком «worfy Assistant» приходит только о срочном и только в work hours, а щелчок
открывает секцию. Settings → Assistant → General → Notifications сужает их (worfy-assistant, Ticket 25): карточка в окне сообщает о
срочных пунктах и пунктах, собранных в пачку, только о срочных или ни о каких (число на иконке и список остаются), а
системное уведомление можно выключить. Под применённой карточкой Assistant-а «before → after» Undo возвращает её
настройки, если только одна из них не изменилась после Apply.

Assistant выключен, пока пользователь его не включит (worfy-assistant, Ticket 16). worfy предлагает его один раз: новому
пользователю — на странице «Meet Assistant» в [First run](onboarding.md#first-run), существующему — одним notice в углу,
и вверху секции, пока предложение в силе, — «Turn on and meet» или «Not now», после которого предложения больше не будет.
Когда Assistant включают в первый раз, через предложение или в Settings → Assistant, он представляется в разговоре на
языке Guide: кто он, что делает и что умеет, какие из Slack и Jira он видит подключёнными в claude.ai и где подключить
остальные (claude.ai → Settings → Connectors). Он никогда не просит token. Он спрашивает work hours, а следом идёт
карточка «before → after» с первой настройкой: work hours с понедельника по пятницу, 09:00–18:00 в часовом поясе этой
Machine, если их не выбрали, и проверка каждого подключённого источника. Ничего не меняется до Apply. Представление worfy
пишет сам, без модели, поэтому оно не стоит token-ов; Assistant, который был включён до того, как представление
появилось, не представляется.

**Health check** — кнопка rail прямо над Machines, она есть всегда. Это не секция: в панели она ничего не показывает, а щелчок
открывает Settings → Health (строки описаны в [First run](onboarding.md#first-run)). Как и Settings, она не входит в tab-ы, по
которым ходят ↑ и ↓; Tab доходит до неё после них. Её точка — худший уровень отчёта Health check этой Machine и каждого
открытого на ней Project-а:

| Точка | Когда |
|---|---|
| Красная | Critical-строка не OK: git, вход в Claude Code, Harness, gh, пока Project лежит на GitHub |
| Жёлтая | Не OK только non-critical-строки, например модели qmd или git identity, или строку не удалось проверить |
| Нет | Все строки OK |
| Серое кольцо | На этом старте отчёта ещё нет, идёт «Check again», или единственные строки не в OK ещё проверяются |

Строка, которую не удалось проверить (нет сети, timeout), никогда не делает точку красной. Tooltip говорит «Health check» и
почему стоит точка: «critical: Harness plugin», «non-critical: qmd models», «Couldn't check: <reason>», «checking: Harness on Claude Code», «everything works».
Кнопка читает отчёт, который main уже держит, и сама ничего не проверяет. Toast-а и системного уведомления о новой красной
строке нет: только точка.

**Project switcher** отвечает «All Projects» или одним Project-ом Machine окна:

- **All Projects** смешивает Project-ы в Sessions, Pull requests, Acceptance, Pipeline, Epics и ADR. Каждая из Sessions, Epics и ADR
  сначала показывает список открытого Project-а, затем список каждого другого Project-а, у которого он есть, каждый под его
  именем. Клик по Epic-у показывает Canvas, какой бы вид ни был на экране, и центрирует на нём этот Epic; Epic другого
  Project-а сначала открывает свой Project. Клик по Session другого
  Project-а открывает этот Project, а затем Session так же, как клик в её собственном списке, когда её Node появится на Canvas
  (в пределах 15 секунд). Клик по ADR другого Project-а открывает этот Project, а затем ADR.
- **Один Project** открывает этот Project, как его строка в секции Projects, и секции показывают только его, когда он открыт.
  Когда Project нельзя открыть, switcher говорит почему и сохраняет свой ответ. Пока switcher стоит на одном Project-е, он
  следует за открытым: открытие другого Project-а показывает его.
- Projects и Machines не фильтруются: в Projects Project-ы открывают, добавляют и удаляют.

**Секция Projects** показывает каждый Project Machine окна карточкой в две строки: имя и ветка, затем его живое состояние,
«N busy · N need you», или «quiet». Длинная ветка остаётся на одной строке, занимает не больше её половины и
обрезается многоточием, так что имени остаётся остальное; в её tooltip вся ветка. У [Project-а на
паузе](projects.md#the-pause-of-a-project) после имени стоит chip с одним только знаком паузы, а слово — в его tooltip. Меню
switcher-а так же даёт ветке не больше
половины пункта. Busy — цветом работы, need you — цветом блокировки. Часть, равная нулю или неизвестная, не
показывается. «Need you» — число Ask-ов в Needs you Project panel этого Project-а, то же число, что показывает её вкладка
Work, из того же списка: вопрос или запрос разрешения Session; Run, Session или Ticket, которые нужно продолжить; Ticket или
Product Session, которые ждут вашего ответа; pull request-ы, которым нужны вы (один Ask на все); Schedule-ы, которые ждут
вас; и Ready to check из Acceptance (один Ask на всю группу). Ответ на Ticket с отметкой «Sent» не считается. Раньше карточка
считала «N PR need you» и «N waits»; Ticket, который ждёт team или другую Machine, больше не входит в число карточки, и его
по-прежнему показывает точка кнопки Pipeline ([Project panel](project-panel.md#needs-you)). Щелчок по «N need you»
открывает Project, затем разговор его Orchestrator-а с Project panel на Work; щелчок в любом другом месте карточки открывает
только Project. Ни одна часть живой строки не обрезается: часть, которая не помещается, целиком переходит на следующую
строку, без « · » перед ней, и карточка растёт вместе с ней. У каждой части есть tooltip, который говорит, что она
считает: busy — Session-ы, у которых идёт turn; need you — Ask-и, которые ждут вас в Needs you Project panel. Те же
слова — описание самой карточки, поэтому их дают и фокус клавиатуры на карточке, и screen reader. Project Linked machine
сохраняет одну строку.

**Секция Acceptance** показывает очередь [Acceptance](acceptance.md) по Project-ам: имя каждого Project-а, затем по строке на
каждую группу, в которой есть проверка этого Project-а, — Ready to check, Update first, Waits for you, Failed — с её счётом.
У In work и Older там строки нет. Клик открывает вид Acceptance на первой строке этой группы у этого Project-а; вид — по всем
Project-ам, поэтому клик не открывает Project. Когда ни в одной из этих групп нет строки, секция пишет «Nothing to check».
Badge её rail — число Ready to check в Project-ах, которые показывает switcher: при «All Projects» это число, которое
считает View button Acceptance.

**Секция Sessions** показывает live Session-ы, а под ними законченные Session-ы открытого Project-а в группе «Finished», каждую
с Archive: см. [Session](sessions.md#session). «New session» и «Product Session» сразу открывают новую Session.
Когда sidebar уже 264 пикселей, «All Projects» или имя Project-а занимает свою строку под заголовком, а кнопки, которым не
хватает места рядом, стоят друг под другом, и всё читается целиком.

В группе другого Project-а Session показывает имя, которое ей даёт Claude Code, иначе «Session <id>», и «terminal» или
«desktop». Canvas того Project-а не читается, поэтому его Session-ы worfy там не помечены «worfy». «New session», «Product
Session» и History работают с открытым Project-ом.

Ответ запоминается для окна, как и открытая секция. Новое окно и перезапуск начинают с последнего выбора, сделанного в любом
окне. Когда switcher стоит на одном Project-е, а Project не открыт, секции показывают все Project-ы. Без открытого Project-а
Epics, Sessions и ADR сохраняют заголовок и пишут «Open a Project to see its …».

Пока sidebar свёрнут, кнопка, которая открывает его снова, стоит слева в toolbar. В focus mode кнопка, которая скрывает и
показывает sidebar целиком, есть в панели focus mode, а в полосе sidebar её нет. Фокус клавиатуры следует за кнопкой: после
сворачивания из полосы фокус на кнопке toolbar, после открытия из toolbar — на кнопке в полосе. Заголовок toolbar называет только открытый Project, пока sidebar показывает надпись
worfy («No Project open», если Project не открыт), и «worfy — <Project>», пока sidebar свёрнут.

### How it works

Каждая секция — файл `src/renderer/shell/sidebar/<Name>Section.tsx` со своим порядком и своей записью в rail: заголовок, иконка,
стоит ли она внизу и может ли окно, где секцию не выбирали, открыться на ней. Каждая секция остаётся смонтированной, пока показана другая, поэтому сохраняет прочитанное, и её badge
остаётся актуальным; остальные только скрыты. Ответ switcher-а и открытая секция хранятся в local storage окна, в папке данных
worfy. Никакая настройка приложения их не хранит.

Другие Project-ы не стоят ни одного watcher-а на Project в каждом окне. Их Session-ы и число занятых приходят одним ответом
от main, `projectPulse.get`, и одним событием, `projectPulse.changed`; их Ask-и — из одного hub-а Ask-ов в main, который
читает и Project panel (`asks.get`, `asks.changed`). Main держит
одно чтение на все окна. Оно перечисляет папку живых Session-ов в Claude home каждую секунду, пока какое-то окно подписано, и
читает её снова, когда она изменилась. Codex такой папки не пишет, поэтому к числу занятых прибавляются Session-ы Codex, которые
ведёт сам worfy и у которых сейчас идёт ход; на них worfy смотрит при каждом опросе. Они считаются, но не перечисляются: группа
другого Project-а не показывает Session-ов Codex, а о Codex, запущенном вне worfy, ничего не известно. Процесс, который умер, не удалив свой файл, не меняет ни одного файла, поэтому, пока
Session жива, каждый опрос ещё спрашивает систему, работает ли её процесс, и при этом не запускает другого процесса. Вся
папка, с проверкой времени старта, которая отличает повторно использованный номер процесса, читается заново раз в минуту.
Время старта, с которым идёт сравнение, могло быть прочитано до 30 секунд раньше, поэтому повторно использованный номер
распознаётся в пределах примерно 90 секунд.
Session Project-а внутри открытого перечисляется и считается один раз, под своим Project-ом. Linked machine не получает
Project, который хранится только на этой Machine. Pull request-ы main берёт из PR inbox в том виде, в каком он прочитан
последним, поэтому сам не делает запросов к GitHub. Ожидания он берёт из Stage-ей, которые уже вычисляет для окон. Окно
подписывается один раз и остаётся подписанным, пока не закроется. ADR других Project-ов читаются один раз через `docs.adrs`,
каждый раз, когда секция ADR появляется в панели или свёрнутый sidebar открывают на ней, без watcher-а. Следят только за документами открытого Project-а.

### Implementation

| Что | Где |
|---|---|
| Полоса, rail и панель | `src/renderer/shell/Sidebar.tsx`, `src/renderer/shell/shell.css` |
| Ширина sidebar и его край | `src/renderer/shell/sidebar-width.ts`, `src/renderer/shell/SidebarResizeHandle.tsx`, разделитель `src/renderer/theme/kit/Divider.tsx`, пределы — в `src/shared/settings/app-settings.ts` |
| Секция Assistant-а, его карточка и Prepare | `src/renderer/shell/sidebar/AssistantSection.tsx`, `src/renderer/assistant/`, в main — `src/main/assistant/window/` и `src/main/ipc/assistant.ts`, каналы — в `src/shared/ipc/assistant.ts`, token-ы `--assistant*` в `src/renderer/theme/tokens.css` |
| Предложение Assistant-а и его представление | `src/renderer/assistant/Offer.tsx`, `src/renderer/assistant/offer-notice.ts`, страница — в `src/renderer/shell/FirstRun.tsx`, в main — `src/main/assistant/intro/` (его слова — в `src/main/assistant/intro/words/`), состояние — в `src/shared/assistant/intro.ts` |
| Кнопка Health check и её точка | `HealthRailButton` в `src/renderer/shell/Sidebar.tsx`, `openHealthCheck` в `src/renderer/settings/settings-window.ts`, худший уровень — в `src/shared/health/severity.ts`, token-ы `--health-critical` и `--health-warning` в `src/renderer/theme/tokens.css` |
| Рамка секции | `src/renderer/shell/SidebarSection.tsx`, `src/renderer/shell/sidebar-section.css` |
| Project switcher | `src/renderer/shell/ProjectSwitcher.tsx` |
| Ответ, открытая секция, badge-и | `src/renderer/shell/sidebar-scope.ts` |
| Живое состояние каждого Project-а | `src/shared/ipc/project-pulse.ts`, `src/main/claude-home/pulse.ts`, `src/main/ipc/project-pulse.ts`, `src/renderer/projects/useProjectPulse.ts` |
| «N need you» на карточке, Ask-и, которые считают badge-и | `src/renderer/project-panel/asks-store.ts`, hub `src/main/asks/hub.ts`, счёт `needYouCount` в `src/shared/asks/asks.ts` |
| Session другого Project-а, открытая после её Project-а | `src/renderer/shell/session-request.ts` |
| Секции | `src/renderer/shell/sidebar/` |
| Что показывает часть, которая не смогла отрисоваться | `src/renderer/shell/ErrorBoundary.tsx`, `src/renderer/shell/error-boundary.css`; стоит в `Sidebar.tsx`, `AppShell.tsx`, `src/renderer/assistant/AssistantPanel.tsx` и `src/renderer/main.tsx` |
| Записи секций в rail | `src/renderer/shell/registry.ts` |

Главные test-ы: `test/unit/sidebar-scope.test.tsx`, `test/unit/sidebar-collapse.test.tsx`, `test/unit/error-boundary.test.tsx`, `test/unit/sidebar-resize.test.tsx`, `test/e2e/sidebar-resize.spec.ts`, `test/unit/assistant-window.test.ts`, `test/unit/assistant-panel.test.tsx`, `test/unit/assistant-speech.test.tsx`, `test/unit/assistant-intro.test.ts`, `test/unit/assistant-offer.test.tsx`, `test/e2e/assistant.spec.ts`, `test/unit/sidebar-section.test.tsx`, `test/unit/health-rail-button.test.tsx`, `test/unit/acceptance-section.test.tsx`, `test/e2e/sidebar-rail.spec.ts`,
`test/e2e/sidebar-sections.spec.ts`.

## View buttons

### Behaviour

View button переключает main area на один из восьми видов: **Canvas**, **Session**, **Pipeline** (см.
[Workflow](workflow.md)), **Runs** (см. [Flight Recorder](flight-recorder.md) и [Work track](work-track.md)), **Pull
requests** (см. [Pull requests](pr-inbox.md)), **Jira** — Jira epic-и открытого Project-а, каждый со своими story; они
читаются через Integration Jira and Confluence, и worfy в них ничего не пишет (из каких epic-ов выбирать:
[Open epics в Jira](#open-epics-в-jira)), а также Triage и Research epic-а In work (см.
[Triage Jira epic-а](#triage-jira-epic-а) и [Research Jira epic-а](#research-jira-epic-а)), — **Acceptance** (см.
[Acceptance](acceptance.md)) и **Schedules** — Schedule-ы всех Project-ов Machine, каждый со своей историей (см. [Schedules](schedules.md)). У Code story и у
Changes Ticket-а кнопки нет: они открываются из своего Ticket-а.

Каждая кнопка стоит в одной из трёх зон, в своём порядке:

| Зона | Где | По умолчанию | Как выглядит |
|---|---|---|---|
| Header | Группа toolbar-а после заголовка Project-а | Canvas, Session | Иконка, подпись и badge |
| Sidebar | Блок rail под тонкой линией, после секций верхней группы и перед Health check | Pull requests, Jira, Acceptance | Квадрат 34 пикселя с иконкой 18 пикселей и маленькой отметкой окна в углу; tooltip справа |
| Footer | Левая часть footer-а | Pipeline, Runs, Schedules | Высота 22 пикселя: иконка, подпись и badge |

Эти страницы называют верхнюю полосу toolbar; «Header» — имя её зоны в меню кнопки. То, где стоят кнопки, — это layout.
Он один на Machine и хранится в настройках приложения этого компьютера; каждое окно этого компьютера показывает его и
сразу следует каждому изменению. Ни одну кнопку нельзя скрыть: каждая из восьми всегда стоит ровно в одной зоне. Зона
может быть пустой и тогда ничего не рисует, кроме как во время drag.

**Нажатие, badge-и, tooltip-ы.** Кнопка вида, который сейчас на экране, нажата, в какой бы зоне она ни стояла, и нажатие
на неё снова открывает её вид. Runs открывает Run history на самом новом Run-е и сохраняет выбор Project-а между Run
history и Work track. Tooltip-ы: «Canvas», «Session view», «Pipeline board», «Run history», «Pull requests of the open
Project», «Jira epics of the open Project», «Checks that wait for you» и «Schedules — sessions that start by time on this
machine». Pull requests,
Acceptance и Schedules считают Ask-и Project-ов — список, который
стоит за Needs you Project panel и за «N need you» на карточках Project-ов: Pull requests — pull request-ы открытого
Project-а, которым нужны вы, Acceptance — проверки Ready to check всех Project-ов, Schedules — Schedule-ы всех Project-ов,
которые ждут вашего Accept или стоят на паузе после неудачных запусков. У Pipeline есть точка, пока Ticket открытого
Project-а заблокирован или ждёт человека, team в том числе, по своему правилу над доской. У Canvas, Session, Runs и Jira
badge-а нет. Screen reader
читает badge как описание кнопки. На rail кнопка не показывает badge, пока там стоит секция с тем же именем со своим
badge-ем, а отметка окна на её иконке говорит, что кнопка открывает вид main area, а не панель sidebar.

**Неактивные кнопки.** Runs, Pull requests и Jira показывают открытый Project. Без него они приглушены в каждой зоне, а их
tooltip пишет «Open a Project to see its Runs», «Open a Project to see its pull requests» или «Open a Project to see its
Jira epics». Неактивная кнопка остаётся
Tab stop и двигается как любая другая: своим меню, клавишами или drag-ом; нажатие на неё ничего не открывает.

**Клавиатура.** Каждая зона — один Tab stop. ← и → ходят по кнопкам toolbar-а и footer-а, ↑ и ↓ — по кнопкам rail. Блок
rail не входит в секции, по которым ходят ↑ и ↓ над ним: нажатие переключает main area, а не панель sidebar.

**Ширина окна.** В toolbar кнопки показывают иконки и подписи. Когда кнопок четыре или больше, они показывают только
иконки в окне шириной 1400 пикселей и меньше, а при любом числе — в окне 1100 пикселей и меньше. В footer-е подписи
видны в окне шире 1100 пикселей; при 1100 и меньше кнопка показывает иконку и badge, а её tooltip её называет. На rail
кнопка всегда показывает только иконку.

**Свёрнутый sidebar.** В [свёрнутом sidebar](#sidebar) rail остаётся, и его View button-ы остаются на нём: меню, клавиши и
drag работают как в открытом. Только там, где rail нет, то есть при скрытом sidebar в focus mode, их место — конец группы
toolbar-а после тонкой линии, и там их закрывает слой focus mode.

**Focus mode.** Слой [focus mode](focus-mode.md) закрывает toolbar вместе с main area. View button-ы rail и footer-а не
реагируют, пока он включён: вид под слоем не виден, поэтому переключать нечего. Version chip footer-а продолжает работать.

**Перемещение кнопки.**

- **Меню.** Правый клик по View button, клик двумя пальцами по touchpad или Shift+F10 на кнопке в фокусе открывает её
  меню. Под заголовком «Move to» идут **Header**, **Sidebar** и **Footer** — выбор одного из трёх: зона, где стоит
  кнопка, отмечена и неактивна. «Move to» — заголовок, а не подменю. Дальше идут линия и **Reset layout**, неактивный,
  пока layout по умолчанию. Move to ставит кнопку в конец этой зоны, и фокус переходит за ней туда, на rail
  свёрнутого sidebar тоже.
- **Клавиши.** ⌥← и ⌥→ в toolbar и footer-е, ⌥↑ и ⌥↓ на rail двигают кнопку в фокусе внутри её зоны, и фокус остаётся
  на ней. У края зоны клавиши ничего не делают: в другую зону кнопку переносят только меню или drag. Клавиша, нажатая
  снова до того, как прошлое перемещение сохранено, шагает дальше от места, которое просило это перемещение.
- **Drag.** View button можно тянуть мышью, неактивный тоже, внутри его зоны или в другую. Пока идёт drag, у каждой зоны
  на экране пунктирная рамка цвета акцента, у зоны под указателем — сплошная, а линия отмечает промежуток, куда встанет
  кнопка: вертикальная в toolbar и footer-е, горизонтальная на rail. Промежуток — перед первой кнопкой, чья середина
  дальше указателя, или после последней. Пустая зона показывает место для одной кнопки, «Drop here», только во время
  drag. Escape или отпускание вне зоны заканчивает drag и ничего не меняет. Зона принимает только drag, который начался в
  её собственном окне. Drag, чья кнопка пропала до его конца (её передвинуло другое окно), сразу заканчивается.
- **Reset layout** возвращает каждую кнопку в её зону и на её место по умолчанию. В Settings → General та же кнопка стоит
  в строке «View buttons», неактивная, пока layout по умолчанию; когда main не сохраняет сброс, строка пишет «Not saved: …»
  с причиной.

**Пока вид читается.** Каждый вид и каждая секция sidebar, которые ждут первого ответа, показывают серые контуры того, что
придёт: строки, колонки с карточками, дорожки, строки diff-а. Они видны через 150 ms, поэтому быстрый ответ не мигает, а
через 5 секунд поверх них появляется «Still loading…», в окне Linked machine — с её именем. У короткого чтения внутри вида —
строки в Settings, popover-а, кнопки — вместо контуров маленькое кольцо и слова, например «Reading the plan…». Вид говорит,
что в нём ничего нет, например «No Schedules yet», только когда он это прочитал. Вид, который не прочитался, говорит почему,
рядом «Retry»: он читает заново, и на это время контуры возвращаются. Секция sidebar и вид Schedules говорят то же о списке
Project-ов, если не прочитался он. Прочитанное раньше остаётся на экране, пока читается снова, и под причиной, если это
повторное чтение не удалось. Контуры и кольцо стоят неподвижно в скрытом окне и когда система просит меньше движения; screen reader слышит одно
сообщение, например «Loading the Pipeline…». У чата и Results правила те же (см.
[Transcripts and usage](transcripts-and-usage.md) и [Results](results.md)). Вид Acceptance говорит о чтении словами.
Acceptance (и вид, и секция в sidebar), текст одного ADR и поиск pull request-ов дают причину без «Retry», а в виде Jira кнопка
называется «Try again».

#### Windows

Alt+← и Alt+→, а на rail Alt+↑ и Alt+↓ двигают кнопку. Shift+F10 и клавиша меню открывают её меню под кнопкой. Окно там
сохраняет системную рамку и заголовок; зоны и footer такие же, как на macOS.

#### On a Linked machine

Окно на Project-е Linked machine показывает layout этого компьютера, и перемещение в нём меняет layout этого компьютера:
настройки приложения читаются и пишутся здесь, а не на Linked machine. Его badge-и считают то, что показывают его
собственные виды, а tooltip кнопки Schedules говорит «on the Linked machine»: её вид показывает Schedule-ы той Machine.

### How it works

Один registry хранит виды main area, среди них восемь с кнопкой; Code story, Changes Ticket-а и Epic overview
открываются из того, что они показывают. Имя каждого вида, tooltip, иконка, badge, нужен
ли ему Project и что открывает нажатие записаны там один раз, и из него же строятся строки View в Command palette. Badge
читает тот источник, который уже читает его вид: каждый вид остаётся смонтированным, поэтому badge ничего нового не
запрашивает ни у main, ни у GitHub.

Layout — это поле `viewButtons` настроек приложения. Его нет, пока человек не передвинул кнопку, и это значит layout по
умолчанию. Main исправляет то, что читает, и то, что присылает окно: неизвестный id отбрасывается, из повторённого id
остаётся первый, недостающий id идёт в конец своей зоны по умолчанию, а всё, кроме трёх списков, считается layout-ом по
умолчанию. Испорченное поле никогда не делает остальные настройки нечитаемыми. Каждое перемещение — одна запись всего
layout, а Reset layout — одна запись, которая удаляет поле. Каждое окно узнаёт о ней через `appSettings.changed`. Каналы
настроек — `local` ([ADR-0053](../../adr/0053-several-screens-on-one-project.md)), поэтому окно Linked machine читает и
пишет настройки приложения этого компьютера. Layout — ещё одна часть собственного состояния worfy
([ADR-0005](../../adr/0005-worfy-own-state-inventory.md)), и своего ADR ему не понадобилось.

Drag — нативный HTML5 drag and drop, без библиотеки, как в очереди Autopilot. Его состояние хранится в собственном модуле
окна, поэтому зона принимает drop только от drag, который начался в её окне и несёт View button. Пока drag идёт, у shell
окна стоит `data-view-drag`, и весь toolbar перестаёт быть областью, за которую двигают окно: такая область не получает
событий drag.

### Implementation

| Что | Где |
|---|---|
| Registry видов: имена, tooltip-ы, иконки, badge-и, что открывает нажатие, строки View в Command palette | `src/renderer/shell/views.tsx` |
| Layout, его значение по умолчанию и его исправление | `src/shared/layout/view-buttons.ts`; поле `viewButtons` в `src/shared/settings/app-settings.ts`, которое читает и сохраняет `src/main/settings/store.ts` |
| Зона: её группа, меню, клавиши и drag | `src/renderer/shell/ViewZone.tsx`, набор компонентов `src/renderer/theme/kit/ToggleGroup.tsx`, `src/renderer/theme/kit/ContextMenu.tsx` и `src/renderer/theme/kit/Menu.tsx` |
| Одна кнопка в облике её зоны | `src/renderer/shell/ViewButton.tsx`, `src/renderer/shell/shell.css` |
| Где рисуются зоны | toolbar — `src/renderer/shell/Toolbar.tsx`, rail — `src/renderer/shell/Sidebar.tsx`, footer — `src/renderer/shell/footer/Footer.tsx` |
| Reset layout в Settings | `src/renderer/settings/GeneralSection.tsx` |
| Контуры вида, кольцо со словами, чтение, которое не удалось | `src/renderer/theme/kit/Skeleton.tsx`, `src/renderer/theme/kit/Spinner.tsx`, `src/renderer/theme/kit/loading.ts`; в секции sidebar — `src/renderer/shell/sidebar/SectionLoading.tsx` |

Главные test-ы: `test/unit/views-loading.test.tsx`, `test/unit/kit-skeleton.test.tsx`, `test/unit/view-buttons.test.ts`, `test/unit/view-registry.test.tsx`, `test/unit/view-zones.test.tsx`,
`test/unit/settings-reset-layout.test.tsx`, `test/unit/toolbar-runs.test.tsx`, `test/contract/app-settings.test.ts`,
`test/e2e/view-buttons.spec.ts`, `test/e2e/toolbar.spec.ts`.

## С какой Jira работает Project

### Behaviour

Project работает с одним site Jira, и worfy читает epic-и только оттуда. Если включена одна Integration Jira and
Confluence и её вход ведёт на один site, выбирать нечего. Когда таких Integration включено две или одна ведёт на несколько
site, вид Jira один раз спрашивает: **Which Jira is this Project's?** Каждый site стоит там по своему адресу с label своей
Integration, и ни один не отмечен за человека. Integration, которая не отвечает, названа с причиной, а **Ask again**
спрашивает ещё раз; site остальных можно выбрать. До **Use this site** worfy не читает ни одного epic-а, а две Integration
спрашивает только об их site.

Выбор хранится вместе с Project-ом. В Project settings → Integrations он стоит строкой **Jira site**, где **Change the
site** открывает тот же вопрос. Пока какой-то epic In work, принимается только его site: worfy говорит сначала отвязать
epic-и. После смены списки и epic прежнего site уходят из окна, чтение, которое шло, кончается, а слова в
поле и поиск по ним стираются: они были для другого site. То же, когда на место прежней Integration или прежнего входа
приходят другие, хотя site ещё не выбран, и когда worfy спрашивает, чья это Jira. Новый token у Integration — другой вход сразу после
сохранения, ещё до ответа на его проверку. Поиск идёт только в ту Jira, для которой набраны его слова.

Адрес issue называет свой site, поэтому с одной Integration, которая ведёт на несколько site, issue открывается и по адресу,
а его Start work делает этот site выбором Project-а. Когда выбранную Integration выключили или убрали, а In work
ничего нет и включена одна другая, читается она; если других включено несколько, worfy спрашивает снова.
Окно на Linked machine не показывает ни вида, ни строки.

### Implementation

| Что | Где |
|---|---|
| Когда спрашивать, site каждой Integration, выбор | `siteNow`, `sites` и `chooseSite` в `src/main/jira/link.ts` |
| Вопрос и строка в Project settings | `src/renderer/jira/SiteChoice.tsx` |
| Каналы `jira.sites` и `jira.chooseSite`; состояние `choose-site` | `src/shared/ipc/jira.ts`, `src/shared/jira/state.ts` |

Test-ы: `test/contract/jira-project-site.test.ts`, `test/unit/jira-view-site.test.tsx`, `test/unit/integrations-section.test.tsx`.

## Open epics в Jira

### Behaviour

Слева в виде Jira, под полем **Key, link or words** и группой **In work**, стоит группа **Open epics**, поэтому искать key
никому не нужно. У её переключателя две стороны:

- **Mine**, она стоит первой: открытые epic-и, у которых человек — assignee, и те, в которых на него назначена хотя бы одна
  открытая issue: сам epic часто ничей. Строка epic-а, который не назначен на человека, говорит, почему он здесь:
  «2 of your issues». Reporter и watcher не считаются.
- **All**: все epic-и site, которые не закрыты.

Выбор один на все Project-ы окна; после перезапуска worfy снова стоит Mine. Когда в Mine нет ни одного epic-а, группа так и
говорит и предлагает **Show all**.

Новые epic-и, по времени создания, сверху. В строке — заголовок, key, статус словами команды и время последнего изменения;
нажатие открывает epic так же, как его key в поле. Epic In work стоит только в той группе. Epic узнаётся по уровню его типа
в Jira, а открытый — по категории его статуса: команда может называть и то и другое как хочет.

**Поиск по словам.** Слова в поле, а потом Enter или **Search**, ищут открытые epic-и всего site по заголовку, что бы ни
стояло в переключателе. Epic найден, когда с каждого из слов начинается какое-нибудь слово его заголовка. Коротких
слов, например «the» и «of», в индексе Jira нет: рядом с целыми словами они пропускаются, а одни не находят ничего. Поэтому, когда среди
слов есть короткое, недописанным может быть только последнее: «export of rep» находит «Export of reports», а «exp of reports» — нет. Слово с апострофом тоже
нужно целиком: «customer's». Буквы «ё» и «е» для Jira разные: «отчет» не находит «отчёт».

Найденное стоит на месте списка, под «Found:» и самими словами; **Clear** или Esc возвращает список. Пока человек печатает,
ничего не ищется. Key или адрес в том же поле открывает свою issue, и на кнопке тогда стоит **Open**. Адрес может стоять без
`https://`: в нём нет пробелов, перед первым `/` есть точка или порт, и он ведёт на issue; «search/browse» и «Node.js/React» — это слова. Слово, похожее на key,
например `utf-8`, принимается за key: наберите `utf 8`. Знаки только разделяют слова, а emoji не ищется. Поиск берёт не
больше 40 слов и 255 знаков, чтобы заголовок можно было вставить целиком, без табуляции и переноса строки. Текст длиннее не обрезается: поле говорит об этом, и поиск не начинается.

Список читается, когда к нему впервые перешли, ещё раз — когда вид открыт снова или закрыты настройки, которые он открыл,
и по **Refresh**; по таймеру — никогда. Первый Start work выбирает site Project-а, и после него список читается ещё раз в трёх случаях:
чтение не удалось и продолжать не с чего, в списке не было ни одного epic-а или неизвестно, с этого ли он site. Строки
site, о котором известно, что он другой, уходят сразу; пока site неизвестен, строки остаются, пока не появится новый
список. **Show more** читает следующую страницу. Когда на странице только epic-и, которые уже показаны, worfy читает
дальше, не больше пяти страниц. Epic, который открыли после того, как его закрыли в Jira, уходит из списков.

Когда Jira не отвечает, группа говорит почему и предлагает **Try again**, а при закончившемся входе —
**Sign in to Jira**. Прочитанное остаётся, и issue по-прежнему открывается по key. **Try again** продолжает с места, где
чтение остановилось; если Jira отказала в этой странице или ничего ещё не прочитано, он начинает заново. Сбой одного
списка под другим не стоит. Когда показать нечего, группа так и говорит, а поиск называет то, что искал.

Правая сторона вида тоже говорит об этом, когда сбой останавливает не только список: Jira не отвечает или просит
подождать, вход закончился, tool закрыт. Открытый epic там остаётся, а строка уходит, когда Jira снова отвечает списку.
У вызова правой стороны, который не удался, своя строка.

**Ограничения.** Epic подзадачи Mine не ищет: подзадача стоит под story, а считается только то, под чем issue стоит прямо.
Mine смотрит не больше 500 самых новых открытых issue человека, пятью страницами; если их больше, строка под списком
говорит, сколько она посмотрела. Epic-а, который этому аккаунту не виден, в списке нет. У site без уровней типов списка нет, и группа
говорит, что issue открывается по key. Пока site Project-а не выбран, списка нет:
сначала вид спрашивает о нём (см. выше). Окно на Linked machine Jira пока не показывает.

### How it works

Списки есть только в памяти окна: из них ничего не записывается, и ни одна модель их не получает. Заголовки показаны
такими, какими их даёт Jira, как и в In work: Masking стоит перед моделью, а не перед человеком за Machine этого
Project-а.

- Mine — это два поиска: открытые issue, назначенные на человека, чтобы узнать, под чем стоит каждая, потом открытые epic-и,
  которые назначены на него или имеют один из этих key. «Show more» продолжает только второй. All и поиск по словам — один
  поиск. В каждом ответе worfy ещё раз проверяет уровень и категорию.
- Все эти поиски составляет одно место в коде. Из ответа Jira в них попадает только key правильного вида, из набранного
  человеком — только слова: буквы, цифры и знаки внутри слова, строчными буквами и в кавычках. У поиска три формы, соединённые OR: недописано каждое слово, только последнее, ни одного. Слова уходят в Jira и больше
  никуда: ни в файл, ни в журнал worfy их не пишет.
- Ответ попадает в тот список, для которого его просили, даже если человек перешёл к другому. Ответ на поиск, который
  закрыли или заменили другим, отбрасывается.
- Вызовы стоят в одной очереди Integration, и пауза, о которой просит Jira, действует и здесь. Между двумя своими
  вызовами список пропускает вперёд epic, который запросили по key или через Start work: issue, его story и поля
  команды, а у epic-а не In work и его страницы, не больше 50. Вызов, который уже идёт, не обрывается: epic его ждёт, не
  больше 15 секунд. Комментарии epic-а, по вызову на issue, список не задерживают: там они чередуются, по одному вызову.
- Пока список читается, могут смениться Integration, её вход или site. Тогда опоздавший ответ отбрасывается, и список
  читается снова, с нового места. После трёх таких чтений подряд группа об этом говорит и предлагает **Try again**.
- Об ответе в форме, которой worfy не знает, говорит группа, и паузу Jira он не начинает. Удачный список не кончает
  паузу, которую начал такой ответ о story. Поиск собственных полей команды идёт по тому же правилу.

### Implementation

| Что | Где |
|---|---|
| Группа | `src/renderer/jira/OpenEpics.tsx`, внутри `src/renderer/jira/JiraView.tsx` |
| Поиски, их JQL и страницы | `src/main/jira/open-epics.ts`; форма ответа — `src/main/jira/client.ts` |
| Чья очередь и что делает смена места | `src/main/jira/pace.ts`, `src/main/jira/link.ts` |
| Поле и что в нём key, адрес или слова | `src/renderer/jira/JiraView.tsx`, `src/shared/jira/types.ts`, `src/shared/jira/open-epics.ts` |
| Канал `jira.openEpics` и как складываются страницы | `src/shared/ipc/jira.ts`, `src/shared/jira/open-epics.ts` |

Test-ы: `test/contract/jira-open-epics.test.ts`, `test/unit/jira-open-epics-view.test.tsx`.

## Что агенты получают из Jira epic-а

### Behaviour

Часть **What the agents will get** стоит над story epic-а, и до Start work, и после него:

- у скольких issue есть описание;
- сколько комментариев уходит. От каждого issue уходят последние 20, и о более длинном вид говорит до Start work
  «the last 20 of 64 comments», а после него «Read 20 of 64 comments, 44 older not read». На этой Machine хранятся все;
- страницы Confluence, на которые ссылаются тексты, по заголовкам;
- собственные текстовые поля команды, каждое с checkbox-ом. Выключенное поле не уходит ни одной модели, как и страницы,
  на которые ссылается только оно. Выбор действует для каждого epic-а того же проекта Jira на том же site. Epic, который
  переехал в другой проект, берёт его с собой: что было выключено, выключено и там, вместе с тем, что там уже выключено, —
  и тогда, когда он переехал между открытием и **Start work**.
  Переименованный site выбор сохраняет. Поле с
  числом, например story points, стоит рядом со story и ни одной модели не уходит. Человек, список, вариант из выбора,
  дата, ранг и просто key issue, как Epic Link, сюда не попадают.

**Not readable** перечисляет, чего worfy не прочитал, с причиной: страница, на которую нет прав, или удалённая, дизайны,
вложения и картинки (они посчитаны, но никогда не открываются), ссылки на другие адреса, страницы после пятидесятой и
поле команды, текст которого Jira отдаёт в неизвестной worfy форме, вместе с issue, где оно есть.
Site без Confluence спрашивают один раз, и причина — «This site has no Confluence».

Читаются только страницы Confluence того же site, что и epic, по ссылкам в текстах Jira. Никакой другой адрес не
открывается, а по ссылкам внутри страницы worfy не идёт. Открытие epic-а по key читает страницы, на которые ссылаются
его описания и поля; Start work читает комментарии, а затем страницы, на которые ссылаются только они.

**Больше 100 story.** Сам worfy ни одной не отбрасывает: «240 stories. Choose up to 100 for Scoping». Triage не
начинается, пока выбор не сделан, а выбор хранится вместе с epic-ом.

Epic может перейти за 100 story уже после Triage или Research. Тогда **Research** и **Research again** тоже предлагают
выбор, прежние story в нём отмечены, и работа начинается с выбранными; прежний результат и ответы остаются. Story,
добавленная позже, снова выбирать не просит. Над колонками доска говорит, сколько в ней story: «60 of 121 stories of the
epic.»

**Долгое чтение.** Комментарии требуют вызова на issue, поэтому большой epic читается минуты. Вид говорит «Reading 120
of 240 issues of ST-1», и в нём есть **Cancel**, какое бы окно ни начало чтение. После Cancel ничего не записано, и epic
не In work. Прочитанное до Cancel или сбоя остаётся в памяти, и следующий Start work или **Try again** продолжает
оттуда; issue, который с тех пор изменился, читается снова, а страница — через 15 минут. Перезапуск worfy, Unlink,
удаление Project-а из списка и выключение Integration всё это стирают. Хранится прочитанное пяти epic-ов Project-а:
уходит тот, который дольше всех не читали. Пока epic читается, его Start work неактивен.

### Implementation

| Что | Где |
|---|---|
| Часть вида, выбор story, строка чтения | `src/renderer/jira/ContextList.tsx`, `src/renderer/jira/StoryChoice.tsx`, `src/renderer/jira/Reading.tsx`, `src/renderer/jira/useReadings.ts` |
| Что из snapshot-а уходит модели и что сказано об остальном | `src/main/jira/context.ts`; его форма и пределы — `src/shared/jira/context.ts` |
| Какие ссылки называют страницу и чтение одной страницы | `src/main/jira/pages.ts` |
| Собственные поля команды | `src/main/jira/fields.ts` |
| Snapshot со всеми комментариями и страницами | `src/main/jira/snapshot.ts`, `src/main/jira/client.ts` |
| Чтения, которые идут, Cancel и то, что остаётся в памяти | `src/main/jira/reading.ts`, `src/main/jira/link.ts` |
| Каналы `jira.field`, `jira.chooseStories`, `jira.readings`, `jira.cancel`, `jira.readingChanged` | `src/shared/ipc/jira.ts`, `src/main/ipc/jira.ts` |

Форму прочитанной страницы на настоящем site никто не видел: она взята из описания tool-а `getConfluenceContent`.
Страница в другой форме стоит в Not readable, а epic всё равно читается.

Test-ы: `test/contract/jira-context.test.ts`, `test/contract/jira-client.test.ts`, `test/unit/jira-context.test.ts` и
`test/unit/jira-context-view.test.tsx`.

## Triage Jira epic-а

### Behaviour

**Start work** сохраняет epic, его story и их комментарии на этой Machine и начинает Triage: готов ли epic к работе. У
epic-а In work без результата есть кнопка **Triage**. Строка под ней заранее говорит, что отправляется: текст issue и
код, который читает Triage, уходят в Anthropic. Masking — как в Project-е: при выключенном Masking или на Detect only
строка говорит, что текст уходит без замены; когда настройки Masking или свои слова, которые нужно скрыть, не читаются,
ничего не отправляется, и строка называет причину. О тексте, который не помещается в один запрос, строка говорит,
сколько запросов сделает Triage: «about 6 requests to the model», — или что текст для него слишком длинный. Считается
это до Masking, который немного меняет длину.

Пока Triage идёт, вид говорит, на каком он шаге и какой файл читается, а **Stop** его заканчивает: epic остаётся In
work. Шагов два, не больше пяти минут каждый; длинный epic читается частями, одна за другой, у каждой свои пять минут, и
вид говорит «part 2 of 5». Шаг, который к этому времени не ответил, останавливается, и совета нет: **Try again**
начинает заново. Так же после перезапуска worfy посреди Triage. Удаление Project-а из списка его останавливает. После
сбоя части, которые уже прочитаны, снова не отправляются, пока их текст тот же, и вид говорит, сколько их. Они есть
только в памяти: **Stop**, Unlink и перезапуск их стирают.

**Изменение, пока он идёт.** Что уходит, решается в начале Triage. Если тем временем выключили или включили поле либо
изменились настройки Masking или свои слова Project-а, Triage останавливается перед следующим запросом или перед записью
результата и говорит об этом; **Try again** идёт уже по новому выбору.

В результате есть:

- **Advice**: Research, Plan it now, Ask the team или Not now, с причиной. Это совет: от него ничего не зависит.
- **Questions so far**: до трёх вопросов модели, а кроме них — каждое пожелание текста ослабить права, проверки или
  test-ы и каждое утверждение, что такое уже согласовано.
- **Already in the code**: story, результат которых в коде уже есть, полностью или частично, и где.
- **In the words of the team**: несколько цитат.
- **Left out**: тексты, которые читаются как указание AI-агенту и без которых вы продолжили.

**Текст, который читается как указание AI-агенту,** не выполняется. Вид показывает его дословно, вместе с его story, и
ждёт: **Continue without it** или **Stop**. Модель, которая читает код, его не получает. Длинный текст свёрнут до десяти
строк, и **Show all** его раскрывает. Когда модель такой текст назвала, но не процитировала, вид тоже ждёт и говорит об
этом.

**Not now** спрашивает причину, хранит её на этой Machine и показывает; **Undo** это отменяет. Jira ни о чём не узнаёт.
**Unlink** удаляет всё это.

Triage идёт на Claude Code, каким бы ни был Vendor Project-а. Когда в него никто не вошёл, epic-и всё равно видны, а
Triage выключен, с причиной.

**Epic, который ничего не говорит**, то есть без описания, текстового поля, страницы, story и комментария, не
отправляется ни одной модели: совет — Ask the team, с вопросом, какой результат нужен команде. Это действует, пока epic
ничего не говорит: когда команда что-то написала и epic открыли снова, Triage предлагается заново.

**Ограничения.** Размера Triage не называет. Класс размера, который назвала модель, был верным в 4 ответах из 16 на
восьми публичных epic-ах, поэтому он лежит в `scoping.json` и не показан. Запрос Reader-а берёт 400 000 символов текста,
и таких запросов не больше десяти: epic-у, которому нужно больше, отказывают до того, как что-то отправлено. Masking
берёт 2 000 разных значений, которые нужно скрыть, на один epic и около 1 000 на один текст; меньше, когда каждое стоит
там много раз или когда в тексте сотни тысяч символов. Сверх этого ничего не отправляется: вид называет страницу, поле
или story и говорит, что можно сделать. Значения текстов, которых в Jira уже нет, тоже считаются, до **Unlink**. Имя
внутри текста уходит модели, если его нет среди своих слов: имён Masking не ищет. Код, который читает Triage, уходит как
есть.

### How it works

Текст Jira может написать кто угодно, поэтому защита — в том, что каждый запрос может сделать, а не в том, о чём его
просят ([ADR-0128](../../adr/0128-where-jira-text-lives-and-who-sees-it.md)):

1. Первый запрос, Reader, получает текст, но ни одного tool-а, и папка у него пустая. Он отвечает по форме: факты своими
   словами, а отдельно от них цитаты и подозрительные тексты, которые видит только человек. Имена из полей автора и
   адрес site, в том числе прежний, если site переименован, в то, что он получает, не входят. Длинный текст режется между строками, где это можно, и никогда — внутри
   placeholder-а, а факты всех частей складывает код: указание, которое нашла одна часть, убирается из фактов всех.
2. По ответу проходит код: факт, который что-то ослабляет, становится вопросом человеку; любой другой текст, который
   повторяет подозрительный, отбрасывается, как и key story, которого worfy не давал.
3. Второй запрос получает факты, а текст — никогда. Он читает Project только через Read, Glob и Grep, не больше
   пятнадцати вызовов, все внутри Project-а: следующему отказывают словами «answer with what you have».

Masking работает перед каждым запросом и ещё раз перед записью результата. Он идёт текст за текстом и между ними даёт
worfy делать другую работу, поэтому приложением можно пользоваться и **Stop** срабатывает; текст для него не режется,
потому что значение, разрезанное пополам, не нашлось бы ни в одной из половин. Поле, имя которого говорит, что в нём
секрет, например «Test account password», скрывается целиком, когда в нём одна строка и это не предложение или когда в
нём есть слово, похожее на пароль: от восьми символов, с буквой и цифрой, кроме key issue и адреса. В другом связном
тексте там скрывается только то, что Masking находит в любом тексте: парольная фраза из семи слов или та, что кончается
точкой, и пароль из одних букв на второй строке уходят модели. У каждого epic-а In work своя таблица placeholder-ов,
поэтому значение сохраняет свой placeholder до Unlink. Результат относится к тому тексту, который прочитал Reader, и
этот текст лежит рядом с ним, даже если Jira за это время прочитали снова. Transcript не хранится.

### Implementation

| Что | Где |
|---|---|
| Часть вида | `src/renderer/jira/TriagePart.tsx`, `src/renderer/jira/jira.css` |
| Два запроса | `src/main/jira/triage.ts` |
| Ход Triage и Research, его пределы и его Stop | `src/main/jira/run.ts` |
| Что получает Reader и что делается с его ответом | `src/main/jira/reader.ts` |
| Длинный текст по частям | `src/main/jira/portions.ts` |
| Masking epic-а | `src/main/jira/masking.ts` |
| Файлы | `src/main/jira/store.ts`, `src/main/jira/scoping-text.ts` |
| Предел вызовов (`maxReads`) | `src/main/vendors/one-shot.ts`, `src/main/vendors/claude/one-shot.ts` |
| Каналы `jira.triage`, `jira.triageOff`, `jira.triageStart`, `jira.triageContinue`, `jira.triageStop`, `jira.notNow`, `jira.triageChanged` | `src/shared/ipc/jira.ts`, `src/main/ipc/jira.ts`; тексты в них — `src/shared/jira/triage.ts` |

Test-ы: `test/contract/jira-triage.test.ts`, `test/unit/jira-triage.test.ts`, `test/unit/jira-masking.test.ts`,
`test/unit/jira-triage-view.test.tsx` и
`test/e2e/jira.spec.ts`. Что с текстами делает настоящая модель, измеряется вручную: `evals-history/jira-scoping/`.

## Research Jira epic-а

### Behaviour

Когда Triage epic-а сделала модель, под ним стоит часть **Research** с кнопкой **Research**: чего не хватает, чтобы
начать работу. Строка под кнопкой говорит, что отправляется: факты, которые Triage нашёл в issue, заголовки последних
изменений в git и код, который читает Research. Текст issue уходит снова, только если он изменился после Triage: другой статус
или порядок story изменением не считается, другой key — считается. Тогда текст, который читается как указание AI-агенту, ждёт человека, как в Triage.

Он идёт до 15 минут. Вид говорит, какой файл читается, а **Stop** его заканчивает. Stop, сбой, конец этого времени,
перезапуск worfy и изменение полей или Masking за это время оставляют всё найденное раньше как было. У epic-а
одновременно идёт одно: Triage или Research. Вопросы самого Triage уступают место вопросам Research.

**Экран.** Когда Research готов, его экран стоит над Triage. Ответ сразу передвигает story и размер; модель для этого не
спрашивают.

- **Вверху** одна строка говорит, чего не хватает: «5 answers away from a plan», «3 stories can start, 1 question waits
  for the team» или «Ready to plan: 5 stories». Под ней — что люди смогут делать, когда epic готов.
- **Размер** — шкала с диапазоном изменённых строк исходного кода на весь epic, а не сумма по story. На ней отмечены
  похожие прошлые изменения этого Project-а, а под ней стоят диапазон Ticket-ов и то, на чём оба основаны. Верхняя
  граница строк вдвое больше той, что назвала модель, потому что каждый диапазон в испытаниях, который промахнулся,
  лежал ниже правды; Ticket-ы показаны так, как она сказала. Об этом говорит tooltip; он же говорит, сколько строк
  test-ов добавится сверху, судя по прошлым изменениям этого Project-а. Когда git говорит об этом слишком мало, то есть
  изменений меньше примерно 50 или в них одни документы, там стоит «not estimated». Одного числа, даты и вероятности
  успеха здесь не бывает.
- **Decide** — вопросы, сверху — на сколько уже есть ответ, «2 of 7». Открыт один: у него причина и место, два или три
  ответа и что следует из каждого. Один из них помечен «proposed». У каждого вопроса есть ещё **Ask the team** и **Other
  answer** со своим текстом. Первыми стоят вопросы, ответа на которые ждёт story. Видно пять вопросов, остальные
  показывает **All questions**. **Take all proposed** отвечает на вопросы без ответа и не трогает остальные. Для
  пожеланий текста ослабить права, проверки или test-ы worfy ничего не предлагает: ни одна story их не ждёт, и они стоят
  после тех вопросов.
- **Stories** стоят в трёх колонках, и story открытого вопроса помечены. У story есть класс, S, M, L или XL, и нет числа
  строк; когда ответ сменил класс, стоит «M → L». Story, о которой модель ничего не сказала, — XL и говорит об этом.
  Нажатие на заголовок показывает место story в коде, примечание и **Leave out of the plan** или **Take into the plan**;
  нажатие на «question 2» открывает этот вопрос. Когда в epic-е в Jira нет ни одной story, вместо колонок стоит одна
  фраза, пока ответ не добавит story; о таком ответе она говорит, только когда он есть среди вариантов.
- **Risks**, **Contradictions**, **Similar work** (прошлые изменения этого Project-а с их строками), **Not read** и
  **Assumptions** — вкладки, на каждой стоит число пунктов.
- **Внизу** — что можно начать, по классам, «3 stories: 1 S, 2 M», и **Questions for the team**.

**Где стоит story.**

| Колонка | Когда |
|---|---|
| Left out | Она закрыта в Jira, уже есть в Epic-е, её убрал ответ или человек |
| Waits | На вопрос о ней нет ответа или он ждёт команду; из-за ответа она ждёт чего-то снаружи; в Jira у неё есть только заголовок, и вопроса о ней нет; или не может начаться story, которая идёт до неё |
| Can start | Все остальные. Вопросов о такой story не осталось, но это не обещание, что всё получится |

Story, которая закрыта или уже есть в Epic-е, никого не держит. Story, которая идёт после убранной ответом или человеком,
ждёт и говорит почему. Story, которые идут друг за другом по кругу, ждут все, и об этом сказано в их подробностях. Story,
которую добавил ответ, помечена **New story**: в Jira её нет, и worfy её туда не пишет. Вопрос, который не держит ни одной
story, говорит «holds nothing» и среди недостающих не считается.

**Что меняет размер.** Ответ, который меняет класс, добавляет story или убирает её, — по строкам этих классов; тогда у
диапазона стоит «rough». Предложенный ответ размер не меняет: диапазон был назван вместе с ним. Не меняют его и **Leave
out of the plan**, ответ, из-за которого story ждёт, и **Other answer**: экран говорит, что такой ответ посчитает
**Research again**. Когда человек выбирает не предложенный ответ, а предложенный менял класс, добавлял story или убирал
её, у диапазона тоже стоит «rough»: предложенный ответ в нём учтён, и никто не знает, насколько.

**Questions for the team** собирает в один текст вопросы с **Ask the team**: почему каждый задан, что worfy примет без
ответа, и просьбу описать story, которые в Jira пусты. **Copy** копирует текст таким, каким он стоит в окне, вместе с
правками в нём; placeholder-ы Masking названы, потому что их значения надо вписать вручную. В Jira worfy ничего не пишет.
Когда ответ пришёл, его выбирают на экране.

**Research again** ещё раз читает epic из Jira и отдаёт модели прошлые вопросы с ответами. Пока он идёт, весь экран
остаётся и работает, а Stop или сбой не меняют ни результата, ни ответов. Ответ остаётся, когда у его вопроса те же story
и те же слова вариантов. Иначе вопрос снова открыт, а прежний ответ показан рядом. То же с пожеланием текста что-то
ослабить, когда текст теперь говорит об этом другими словами. Когда таких пожеланий об одной story было несколько, нельзя
сказать, какое из них каким стало: рядом с изменённым стоят прежние ответы на все, каждый со словами, на которые он был
дан, кроме тех ответов, которые ещё действуют.

Story, которая ушла из epic-а, вопроса не открывает: ответ действует дальше для тех story, которые остались. Когда другие
story называет сама модель, вопрос снова открыт. То, что ответ делает с ушедшей story, хранится и снова действует, когда
story вернулась, но модель узнаёт об этом, только пока story в epic-е. Вопрос, который модель вернула слово в слово, с теми
же story и вариантами, — это прежний вопрос, даже если модель этого не сказала, и на экране он стоит один раз; так же и два
новых вопроса об одном и том же, а из двух прежних остаётся тот, на который ответили последним. Когда Masking скрывает
больше, чем раньше, ответы сравниваются после той же Masking, поэтому остаются и они.

То, что сделал выбранный ответ, остаётся с ним, что бы модель ни сказала теперь: убранные им story остаются убранными,
добавленные остаются, а story, которая из-за него ждёт, ждёт дальше, пока они есть в epic-е. Вопрос с таким ответом
остаётся на экране, даже если модель его больше не задаёт. Теперь этот ответ — предложенный, поэтому размера он больше не
меняет. Класс, который он сменил, стал классом самой story, и модель может назвать другой. Ответ, данный, пока Research
идёт, сохраняет всё, что он делает, вместе с классом, и меняет размер.

**Два окна.** Ответ, данный по устаревшему экрану, когда другое окно что-то изменило или пришёл новый Research, не
сохраняется: экран показывает, что верно сейчас, что изменилось и что не сохранено. Свои слова, которые не сохранились,
остаются в поле, как их набрали. Когда ответ не удалось сохранить, а человек уже у другого epic-а, об этом говорит toast.

**Повреждённый файл.** Файл с ответами, который не читается, worfy откладывает; все вопросы снова открыты, и экран говорит
об этом до следующего ответа.

**Клавиатура.** Стрелки ходят по ответам и выбирают, а фокус остаётся в вопросе; дальше ведёт **Next question**. Щелчок
мышью по ответу открывает следующий вопрос без ответа. Шкала движется без анимации, когда система просит меньше движения.

**Research again** читает epic из Jira снова и даёт модели прежние вопросы с ответами. Вопрос, на который человек ответил
своими словами, остаётся с ответом, даже когда модель его не повторила. Вопрос Reader-а о story, которая ушла из epic-а,
уходит; уходит и тот, вместо которого Reader спрашивает о той же story другими словами: прежний ответ тогда стоит рядом
с новым вопросом.

**Другой key в Jira.** Issue, который переехал в другой проект, получает другой key, а worfy узнаёт его по id. Со
следующим чтением epic-а результат, ответы и выведенные из плана story переходят на новые key. Triage или Research,
который в это время идёт, останавливается и говорит об этом.

**Несохранённые свои слова** остаются, пока человек смотрит другой epic, другой Project или другой вид: когда он
возвращается, их вопрос открыт вместе с ними. Свои слова, сохранённые или нет, ждут в поле и тогда, когда вместо них
выбран другой ответ: **Other answer** их возвращает, если другое окно тем временем не сохранило на этот вопрос свои
слова: тогда в поле стоят они. Слова, которые человек сейчас пишет, остаются. Они лежат только в памяти окна, потому что могли не пройти Masking:
перезапуск worfy и Unlink, в том числе в другом окне, их стирают. Повреждённый `link.json` не стирает: worfy
составляет строку заново по последнему чтению epic-а, и слова остаются.

### How it works

Research спрашивает одну модель, у которой есть Read, Glob и Grep внутри Project-а и больше ничего, в пустой папке и без
transcript-а. Она начинает с фактов Reader-а, а не с совета Triage. Ни текста, ни цитат Jira она не получает.

Прошлые изменения — это до 400 изменений ветки, которая сейчас checked out; merge считается одним изменением, а commit,
до которого нет другого (самый первый и последний, который есть в shallow clone), не берётся. У каждого — день,
заголовок и число строк исходного кода и test-ов. Test-ы, документы и чужой код worfy различает по именам файлов и
папок. Git только читает, у него есть 20 секунд, и он останавливается после 8 MB вывода; то, что пришло до этого,
учитывается. Без git Research продолжается без них. Заголовки проходят Masking до отправки.

По ответу проходит код. Story, которой worfy не давал, отбрасывается, как и действие ответа, если оно не одно из
четырёх: другой класс для story, новая story, story, которую убрали, story, которая ждёт чего-то снаружи. Прошлое
изменение, которое называет модель, должно быть одним из изменений git. Ответ, в котором у вопроса нет предложенного
ответа или их два, отклоняется целиком; вариант ответа без слов отбрасывается, а вопрос, у которого остался один
вариант, показан без вариантов. Символы, которые рисуются как пустота, вырезаются. Остальное ещё раз проходит Masking и
одним шагом записывается в `scoping.json` и `scoping.md` вместе с `base.json`, текстом Jira, по которому оно сделано:
если один из трёх записать нельзя, все три остаются прежними. В `scoping.md` лежит то, что нашёл Research, и больше
ничего; ответов в нём нет.

Что меняют ответы, Research говорит заранее, для каждого варианта. Поэтому экран и main process считают одними и теми же
чистыми функциями, `planOf` и `decided`, и ничего не отправляется. Ответы лежат в `answers.json` с номером, который растёт с
каждой записью: запись называет номер и Research, по которому решали, и получает отказ, если одно из двух уже другое. Ответ
хранится вместе со story и вариантами своего вопроса и действует, только пока они те же. Ответ своими словами проходит
Masking до сохранения и ещё раз до отправки. Повторный Research записывает `answers.json`, только когда story какого-то
ответа ушла из epic-а или Masking изменила в нём текст: одним шагом с результатом, под следующим номером.

Повторный Research получает вопросы с их id и возвращает id того вопроса, который значит то же самое. Код принимает id,
только если он был выдан, и только один раз. Слова важнее id: вопрос с текстом, story и вариантами одного из прежних
получает id того вопроса. Новый вопрос получает id, которого не было ни у одного вопроса: последний номер
хранится в `scoping.json`. Вопрос Reader-а узнают по его story. Модель получает и то, что делает каждый вариант, но в конце
это переносит `withAnswers`, по ответам на тот момент. Таблица placeholder-ов — таблица epic-а, поэтому секрет сохраняет
свой placeholder; два текста одного epic-а маскируются один за другим. Файлы принятых планов, `plans/<Epic>.json`, здесь
читаются, но никогда не пишутся.

### Implementation

| Что | Где |
|---|---|
| Часть вида | `src/renderer/jira/ScopingPart.tsx`, её рисует `src/renderer/jira/TriagePart.tsx`; её части — `Questions.tsx`, `StoryBoard.tsx`, `SizeScale.tsx` и `TeamQuestions.tsx` рядом с ней |
| Правила: где стоит story, размер (`SHIFT_LINES`), что остаётся от ответа после нового Research (`withAnswers`), тексты | `src/shared/jira/plan-state.ts` |
| Ответ по пути на диск и ответ, которому отказали | `src/renderer/jira/useDecisions.ts`, `decide` в `src/main/jira/triage.ts` |
| Запрос и что от него остаётся | `src/main/jira/research.ts`, поверх хода из `src/main/jira/run.ts` |
| Прошлые изменения из git | `src/main/jira/history.ts` |
| Форма ответа, его чтение, диапазоны (`LINES_UPPER_FACTOR`) | `src/shared/jira/scoping.ts` |
| `scoping.md` | `src/main/jira/scoping-text.ts` |
| Файлы `answers.json` и `plans/<Epic>.json` | `src/main/jira/store.ts` |
| Каналы `jira.researchStart`, `jira.researchAgain`, `jira.decide`; остальные — каналы Triage | `src/shared/ipc/jira.ts`, `src/main/ipc/jira.ts` |

Test-ы: `test/unit/jira-plan-state.test.ts`, `test/unit/jira-scoping-screen.test.tsx`, `test/contract/jira-decisions.test.ts`,
`test/contract/jira-research.test.ts`, `test/contract/jira-history.test.ts`, `test/unit/jira-scoping.test.ts` и
`test/unit/jira-scoping-view.test.tsx`. Что отвечает настоящая модель, измеряется вручную:
`evals-history/jira-scoping/run.mjs research`.

## Footer

### Behaviour

Полоса высотой 28 пикселей через всё окно, под sidebar и main area, при масштабе интерфейса 100 %. Она растёт с масштабом
интерфейса, как и остальное окно: под ней нет кнопок окна. В её левой части стоят View button-ы зоны Footer (см.
[View buttons](#view-buttons)), середина остаётся пустой, а version chip стоит у правого края; пустой footer показывает
только chip. За footer окно не перетаскивается, и toast-ы его обходят, поэтому toast у правого края никогда не закрывает
chip. В focus mode footer остаётся на экране, вне слоя focus mode: его View button-ы не реагируют, а chip продолжает
работать.

**Version chip** — это версия приложения, `v<major>.<minor>.<N>`, и одна точка на всё, что предлагает сделать его popover;
худшее идёт первым ([Harness](harness.md), [Updates](updates.md)):

| Точка | Когда |
|---|---|
| Красная | Harness-у нужен пользователь: его последний вызов не удался («Harness unavailable»), он не установлен или сломан, а этот запуск может сделать Install или Retry, или старый Harness ждёт переноса («Move old Harness…») |
| Янтарная | Ждёт обновление: Update worfy, который даёт сигнал (тихий Available update его не даёт), Harness с акцентной «Update Harness», Harness plugin, отключённый в Claude Code («Enable»), или строка Codex с кнопкой или «Codex: approve hooks» |
| Нет | Во всех остальных случаях. «Replace Harness» той же версии точки не даёт, как и development-запуск, который не может установить |

Пока идёт собственная установка Harness, точка ждёт её ответа. Accessible name chip-а и первая строка его tooltip — это
версия и то, ради чего стоит точка, например «worfy v0.4.N — Harness needs Install». Пока собирается Update, chip
показывает его шаг, обрезанный многоточием, а весь шаг есть в tooltip; в окне шириной 1100 пикселей и меньше chip
показывает только версию.

Нажатие на chip открывает над ним popover, в нём до четырёх строк:

1. **worfy**: версия, чего ждёт Update, и его действия: Update worfy, Restart now, Restart when idle и What's new (см.
   [Updates](updates.md)). What's new открывается на месте popover-а.
2. **Harness**: строка Harness с её кнопками Install, Update Harness, Replace Harness, Retry, Enable и Move old Harness…
   (см. [Harness](harness.md)).
3. **Codex**: строка Codex с её кнопкой, пока Harness стоит в Claude Code (см. [Vendors](vendors.md)).
4. **Memory**: собственная память worfy, пока в Settings → General включено «Memory in the version popover».

Esc, нажатие вне popover-а или повторное нажатие на chip его закрывает. Install, Update и Replace сначала называют в
диалоге каждую команду. Форма переноса и шаг «Approve the Harness hooks in Codex» открываются отдельными окнами и
закрывают popover; шаг hook-ов по-прежнему открывается сам, пока popover закрыт.

#### Windows

Окно сохраняет системную рамку и заголовок; footer такой же, как на macOS.

#### On a Linked machine

Chip показывает версию, Update и Harness этого компьютера, а не Linked machine: их каналы — `local`.

### How it works

Окно — колонка: строка из sidebar и main area, а под ней footer. Высота footer-а не уменьшается с масштабом интерфейса,
как у toolbar, потому что у footer-а нет кнопок окна, с которыми надо выравниваться. Chip смонтирован на всю жизнь окна и
держит состояние Harness, поэтому диалоги и шаг hook-ов Codex не зависят от того, открыт ли popover. Точка — одно чистое
правило над Update, состоянием Harness, предложением перенести старый Harness и неудачей последнего вызова Harness. В
полосе 28 пикселей нет места для строк Harness, поэтому chip несёт одну точку, а строки живут в popover-е.

### Implementation

| Что | Где |
|---|---|
| Полоса | `src/renderer/shell/footer/Footer.tsx`, `src/renderer/shell/AppShell.tsx`, `src/renderer/shell/shell.css`, `--footer-height` в `src/renderer/theme/tokens.css` |
| Version chip и его popover | `src/renderer/shell/footer/VersionChip.tsx`, набор компонентов `src/renderer/theme/kit/Popover.tsx`, строка приложения `AppLine` в `src/renderer/update/UpdateChip.tsx` |
| Правило точки | `src/renderer/shell/footer/version-dot.ts` |
| Строки Harness и Codex | `src/renderer/harness/HarnessStatus.tsx`, `src/renderer/harness/harness-lines.ts`, состояние — в `src/renderer/harness/useHarnessStatus.tsx` |
| Строка памяти | `src/renderer/memory/AppMemory.tsx` |

Главные test-ы: `test/unit/version-dot.test.tsx`, `test/unit/update-chip.test.tsx`, `test/unit/view-zones.test.tsx`,
`test/e2e/footer.spec.ts`, `test/e2e/view-buttons.spec.ts`.

## Command palette

### Behaviour

Одно поле над окном, которое находит команды и объекты Project-а. Его открывает поле «Search or run…» в toolbar и ⌘K (Ctrl+K на
Windows). В окне до 1100 px в ширину поле показывает только иконку и сочетание клавиш, чтобы toolbar помещался в самое маленькое
окно с открытым sidebar. Панель шириной 560 пикселей и высотой не больше 440.

Ввод ранжирует строки. ↑ и ↓ ходят по всем строкам через группы и заворачивают по кругу, а указатель над строкой выбирает её.
Enter или клик запускает выбранную строку. Esc или нажатие вне панели закрывает Command palette.

Выбор остаётся на своей команде, когда список меняется при открытой Command palette, например потому что Ticket взяли в работу
или pull request влили: строка, которая появилась или исчезла выше, сдвигает выбор вместе с командой. Когда из списка уходит сама
выбранная команда, ни одна строка не выбрана, Enter ничего не запускает, а строка под списком пишет «“`<command>`” is no longer in
the list. Select another command.» ↑, ↓, указатель или ввод выбирают снова. Клик запускает ту строку, на которой нажали, даже
если список сдвинулся под указателем до того, как кнопку отпустили.

Command palette модальная. Tab и Shift+Tab остаются внутри неё. Пока она открыта, собственные shortcut-ы окна с ⌘ (⌘F, ⌘↩)
ничего не делают; пункты меню приложения по-прежнему работают. При закрытии фокус возвращается туда, где был до открытия
Command palette. Settings, открытые поверх неё по ⌘,, лежат над ней и забирают клавиши; когда Settings закрываются, фокус
возвращается в поле Command palette, и запрос сохраняется.

Когда под запрос не подходит ни одна строка, Command palette пишет «Nothing matches», а пока Ticket-ы или документы Project-а ещё
не прочитаны, — «Reading the Project…»: их строки ещё могут прийти.

Команда, которая сработала, закрывает Command palette. Команда, которая не сработала, оставляет её открытой с причиной внизу, до
следующего ввода или выбора. Пока команда выполняется, её строка серая и пишет «Running…», а другой выбор ничего не делает.

Закрытие Command palette не останавливает команду, которая выполняется. Если она не сработает после этого, toast называет команду и
причину. Её ответ ничего не меняет в Command palette, открытой позже: та остаётся открытой со своим запросом, и из неё запускаются
другие команды. Строка выполняющейся команды и там пишет «Running…» и ничего не делает, пока не придёт ответ.

**Группы.**

| Группа | Строки |
|---|---|
| Action | New session; New Product Session; «New …» на каждый пункт меню Canvas; Tidy up; Arrange by Epic; Re-pack; Archive finished sessions now; Process gate queue; Add habit… ([Habits](habits.md#the-habits-chip)); Run wave `<epic>`; Run all accepted; Ship ticket `<epic>/<NN>`; Open changes `<epic>/<NN>`; Resolve conflicts, Fix checks и Address comments `<owner>/<repo>#<N>`; Reconnect machine…; Remove machine…; Update worfy; Restart now, пока Update ждёт тишины |
| View | Switch to Canvas; Switch to Session; Pipeline board; Open Run history, при открытом Project-е; Pull requests, при открытом Project-е; Jira, при открытом Project-е; Library, при открытом Project-е; Open code story; Open epic overview; Acceptance; Schedules; First-run checks; Health check; Getting started; Settings…; Search settings; Keyboard shortcuts; worfy Guide; Guide: `<Topic>` на каждый Topic; Show only tag `<tag>`; Show all Nodes |
| Project | Switch to project `<name>` на каждый другой Project |
| Go to | Orchestrator; каждый Epic, Ticket и ADR; каждый Node из Layout, кроме тех, что worfy рисует из workflow, и binding anchor-ов |
| Manual check | Каждая неотмеченная ручная проверка Ticket-а. Эти строки появляются только после ввода |
| In transcripts | Session-ы Project-а, в разговоре которых есть запрос |

«Health check» открывает Settings → Health, как кнопка Health check на rail. «First-run checks» открывает диалог First run —
окно первой настройки Machine; одно имя другое не заменяет.

Некоторые строки есть только в некоторых состояниях:

- Process gate queue: только на Machine, которой Profile даёт роль `serve` в cross-machine gate. В её подробностях число
  ждущих PR и возраст самого старого.
- New session и New Product Session: новая Session открывается в Session view с фокусом в поле ввода
  ([Session](sessions.md#session)).
- Run wave и Ship ticket: только там, где у Epic frame или Ticket-а есть эта кнопка.
- Open changes `<epic>/<NN>`: для Ticket-а с веткой worktree, строкой `Branch:` или в работе, с Ticket-ом в подробностях.
  Строка открывает [вид Changes](changes.md#the-changes-view) Ticket-а во всё окно, как кнопка Changes карточки;
  **← Canvas** и Esc возвращают назад. Она только читает git, поэтому на экране только для чтения активна.
- Open epic overview: по строке на каждый Epic, в том числе закрытый, с Epic-ом в подробностях. Строка открывает Epic overview
  во всю main area; Esc и **Back** ведут на Canvas. Она только читает, поэтому на экране только для чтения активна.
- Resolve conflicts, Fix checks и Address comments `<owner>/<repo>#<N>`: по строке на каждое действие, которое предлагают
  кнопка Ticket-а и её «▾», с Ticket-ом в подробностях. Неактивная строка называет ту же причину, что и кнопка. Если действие
  выбрано из Command palette, новый Session Node встаёт туда, куда встаёт любой новый Node.
- Reconnect machine…: только для Linked machine, которая не online или у которой сменился сертификат. Remove machine…: для
  каждой Linked machine. Имя Machine стоит в подробностях строки.
- Show all Nodes: только пока включён фильтр по тегу.
- Guide: `<Topic>`: только после ввода. Открывает [worfy Guide](#worfy-guide) на этом Topic-е.
- Update worfy: только там, где Update включён, с Project-ом и без. Перезапускает в собранный Update, собирает Available
  update или проверяет, есть ли он; подробности строки говорят, что именно: см. [Updates](updates.md).

Строка «Go to» показывает Canvas и центрирует его на Node-е. Архивный или скрытый Node сначала возвращается; если
main отказал, причину называет toast, а камера остаётся на месте. Ticket в свёрнутом
frame центрирует этот frame. Строка ADR открывает этот ADR только для чтения и не двигает Canvas. При свёрнутом sidebar
он открывается тоже; при sidebar, скрытом в focus mode, откроется, когда sidebar покажут. Строка Orchestrator открывает Session view и запускает Orchestrator, если он не работает.
«Acceptance» открывает вид [Acceptance](acceptance.md), с Project-ом и без. Строка Manual check открывает вид Acceptance на
своём пункте, когда пункт есть в его очереди, а иначе ведёт к своему Ticket-у; она ничего не отмечает. Выбор строки «In transcripts» открывает эту Session в Session
view.

**Ранжирование.** Точный ключ бьёт любой заголовок, например номер Ticket-а (`07`, `7`, `worfy-mvp/07`) или номер ADR. Дальше по
порядку: начало заголовка, начало слова в заголовке, любое место заголовка, подробности, все слова запроса и символы запроса по
порядку с пропусками. Показано не больше 50 строк команд, до остальных доводит более длинный запрос. Группа стоит там, где стоит
её лучшая строка. С пустым полем в Project-е группы идут так: Action, View, Project, Go to.

**Неактивные строки.** Run wave или Ship ticket, которые сейчас нельзя запустить, остаются в списке серыми, с причиной рядом с
заголовком и в tooltip. Это та же причина, что показывает кнопка. Клик или Enter на такой строке ничего не делает.

**Длинные заголовки.** На строке без собственного состояния у обрезанного заголовка весь текст есть в tooltip. Строка Manual check
переносит заголовок максимум на 3 строки и затем обрезает. Tooltip строки «In transcripts» — весь её фрагмент.

**In transcripts.** Поиск начинается через 250 мс после последней клавиши, для запроса от 3 до 200 символов. Регистр не важен. Он
охватывает каждую Session, которую Claude Code записал для Project-а, где бы она ни была начата: в worfy, в терминале или в Claude
Desktop. Ещё он охватывает Codex Session-ы Project-а, те, что нашёл последний их список (см. [Sessions](sessions.md)). Читаются
сообщения пользователя и ответы агента, но не вызовы инструментов, их вывод, thinking, hook-и и записи Subagent-ов.

Приходит не больше 20 Session-ов, сначала новые, Claude Code и Codex вместе, у каждой фрагмент до 120 символов вокруг совпадения.
Каждая строка заканчивается логотипом Vendor-а, чей агент вёл Session; её tooltip называет Vendor. Один поиск читает не больше
200 транскриптов и 64 МиБ; thread Codex считается одним транскриптом, а его сообщения входят в 64 МиБ. Когда предел оставляет
часть непрочитанной, группа пишет «Older transcripts were not searched». То же она пишет, когда Codex не может прочитать thread:
до конца этого поиска у Codex не запрашивается ни один другой thread. Ещё она пишет «Searching…» и «Could not search the
transcripts: …». Эти строки идут сверх 50 строк команд, под ними.

**Без Project-а** в Command palette есть строки View, Project, строки машин и, где Update включён, «Update worfy» с «Restart
now» рядом, а поиска по транскриптам нет.

#### Windows

Внутри Terminal клавиша Ctrl+K принадлежит shell-у, и Command palette не открывается. См. [Shortcuts](#shortcuts).

#### On a Linked machine

На экране только для чтения строки, которые изменили бы Project, неактивны с подсказкой «… gives this Machine read-only access». Это
New session, New Product Session, New …, Tidy up, Arrange by Epic, Re-pack, Archive finished sessions now, Process gate queue, Run
wave, Run all accepted, Ship ticket, Fix checks, Resolve conflicts и Address comments, а также строка Go to архивного или скрытого Node-а. Виды, перемещение Canvas и переключение Project-ов остаются
активными. Строка Orchestrator только показывает Orchestrator и не запускает его.

Строки машин остаются активными: они касаются связи этой Machine, а не Project-а. Поиск по транскриптам идёт на Machine Project-а.

### How it works

- **У Command palette нет своего списка.** Команды строятся из того, что окно уже знает: модель workflow, Layout, Session-ы, ADR,
  Project-ы. Тип Node-а, который экспортирует `createLabel`, получает строку «New …» так же, как пункт меню Canvas
  ([ADR-0014](../../adr/0014-canvas-menu-items-from-node-type-files.md)).
- **Команда только просит.** Она идёт теми же запросами к Canvas и теми же вызовами IPC, что и кнопка, которую заменяет. Активны ли
  Run wave и Ship ticket, решает код этих кнопок, и main проверяет снова, прежде чем что-то запустить. Здесь ничто не пишет статус
  Ticket-а или файл Project-а ([ADR-0002](../../adr/0002-worfy-is-a-view-over-the-workflow.md)).
- **Команды ранжируются в renderer, транскрипты ищутся в main.** Ранжирование — чистая функция, которая работает при каждом нажатии.
  Поиск по транскриптам идёт в main и держит текст транскрипта в памяти по размеру и времени изменения файла. Текст thread-а Codex
  он держит так же, по времени thread-а; thread, у которого время изменилось, читается снова. Ответ на старый запрос
  отбрасывается, когда приходит.

### Implementation

| Что | Где |
|---|---|
| Поле, панель, клавиши, поиск по транскриптам | `src/renderer/palette/CommandPalette.tsx` |
| Модальное окно под панелью: фокус, Esc, слой | `src/renderer/theme/kit/Dialog.tsx`, `src/renderer/theme/layers.ts` |
| Построение команд из состояния окна | `src/renderer/palette/commands.ts` |
| Группировка ранжированных строк | `src/renderer/palette/groups.ts` |
| Команды, которые выполняются; сохраняются, когда Command palette закрывается | `src/renderer/palette/running.ts` |
| Ранжирование (`rankItems`), общее с поиском по Canvas | `src/renderer/find/search-index.ts` |
| Что делает Run wave и Ship ticket активными | `src/renderer/canvas/actions/gates.ts`, `src/shared/actions/render-template.ts` |
| Что запускают Run wave, Ship ticket и Process gate queue | `src/main/actions/launch.ts`, `src/main/ipc/actions.ts` |
| Поиск по транскриптам и его пределы | `src/main/claude-home/search.ts`, `src/shared/ipc/claude-home.ts` |
| Thread-ы Codex, которые читает поиск | `src/main/ipc/claude-home.ts`, `src/main/vendors/codex/sessions-on-canvas.ts` |

Главные test-ы: `test/unit/palette-commands.test.tsx`, `test/unit/palette-groups.test.tsx`, `test/unit/palette-dialog.test.tsx`,
`test/unit/palette-transcripts.test.tsx`, `test/unit/palette-manual-check-row.test.tsx`, `test/unit/palette-choice.test.tsx`,
`test/contract/claude-home-search.test.ts`,
`test/e2e/palette-find.spec.ts`, `test/e2e/palette-groups.spec.ts`.

## Shortcuts

### Behaviour

Каждый shortcut из списка ниже записан в одном registry в коде, и пользователь не может их менять. На Windows основная клавиша — Ctrl,
там, где на macOS ⌘.

| Группа | Действие | macOS | Windows |
|---|---|---|---|
| Window | Search or run a command | ⌘K | Ctrl+K |
| Window | Settings | ⌘, | Ctrl+, |
| Window | Collapse or open the sidebar | ⌘B | Ctrl+B |
| Window | Keyboard shortcuts | ⌘/ | Ctrl+/ |
| Window | Keyboard shortcuts, вне текстового поля | ? | ? |
| Window | Bigger, Smaller, Actual size интерфейса | ⌥⌘=, ⌥⌘-, ⌥⌘0 | Ctrl+Alt+=, Ctrl+Alt+-, Ctrl+Alt+0 |
| Window | Library | ⇧⌘L | Ctrl+Shift+L |
| Canvas | Zoom in, Zoom out | ⌘=, ⌘- | Ctrl+=, Ctrl+- |
| Canvas | Undo, Redo | ⌘Z, ⇧⌘Z | Ctrl+Z, Ctrl+Shift+Z |
| Canvas | Move the selection to the trash | ⌫ или Delete | Backspace или Delete |
| Canvas | Drag without snapping | ⌘ + drag | Ctrl + drag |
| Focus mode | Open the selection in focus mode | ⌘↩ | Ctrl+Enter |
| Focus mode | Leave focus mode | Esc | Esc |
| Find | Find on the Canvas, а также в Session | ⌘F | Ctrl+F |
| Find | Next match, Previous match | Enter, ⇧Enter | Enter, Shift+Enter |
| Find | Close the find bar | Esc | Esc |
| Find | Search settings, в окне Settings | ⌘F | Ctrl+F |
| Session | Back to what started the Subagent | ⌘[ | Ctrl+[ |
| Session | Next Session tab, Previous Session tab | ⌃Tab, ⌃⇧Tab | Ctrl+Tab, Ctrl+Shift+Tab |
| Session | Send the message, New line | ⏎, ⇧⏎ | Enter, Shift+Enter |
| Session | Earlier and later messages | ↑↓ | ↑↓ |
| Session | Choose the slash command | ⏎ | Enter |
| Session | Comment on the text selected in an answer | ⇧⌘M | Ctrl+Shift+M |
| Session | Save the comment | ⌘↩ | Ctrl+Enter |
| Session | Send the answers of a poll | ⌘↩ | Ctrl+Enter |
| Terminal | Command request (zsh с Terminal AI) | ⌘I | нет |

Клавиши zoom отзываются ещё на `+` и `_`.

**Окно Keyboard shortcuts** показывает эти записи в группах выше, с клавишами так, как их пишет эта система. Оно открывается из
Help ▸ Keyboard Shortcuts, по ⌘/, по `?` вне текстового поля и вне Terminal, и из Command palette. Esc, Close или нажатие на фон
закрывает его, и фокус возвращается туда, где был. Пока оно открыто, ни одна клавиша не доходит до приложения за ним, кроме
accelerator-ов меню приложения. Settings → Shortcuts показывает тот же список. При открытых Settings запрос открыть shortcuts
показывает этот раздел, а открытие Settings поверх окна закрывает окно.

**Раскладки клавиатуры.** Латинская буква читается с колпачка клавиши, поэтому shortcut следует за буквой на QWERTZ, AZERTY, Dvorak и
BÉPO. В раскладке другого алфавита буква берётся по месту клавиши: кириллическая буква на клавише K — это K. `[` у Back тоже читается
по месту, когда в раскладке там буква. Для прочей пунктуации Shift не считается, потому что он только выбирает символ: `?` работает
там, куда его ставит раскладка. Нажатие с зажатым другим модификатором не совпадает ни с одной записью: это Ctrl на macOS и клавиша
Windows на Windows. Только вкладки Session и на macOS стоят на Ctrl, а внутри терминала их клавиши остаются у shell-а в обеих
системах.

#### Windows

- Внутри Terminal запись с Ctrl не совпадает, поэтому Ctrl+K и Ctrl+F доходят до shell-а. Исключение — zoom Canvas: Ctrl+= и Ctrl+-
  по-прежнему меняют масштаб, и только Ctrl+\_ остаётся у shell-а. См. [Terminal](terminal.md).
- AltGr вводит символ и никогда не shortcut, хотя приходит как Ctrl+Alt. Ctrl+Alt, нажатые двумя клавишами, — это сочетание.
- Меню показывает Ctrl+/, но не забирает его. Его ловит страница, вне Terminal, где он остаётся у shell-а. При открытых Settings
  клавиша ничего не делает. Ctrl+B остаётся у shell-а сам по себе: xterm.js его отменяет, а меню получает только нажатия, которые
  страница не отменила.
- У ⌘I здесь нет записи, потому что Ctrl+I — это Tab shell-а.

### How it works

- **Один список для всего, что говорит о клавише.** Обработчики renderer-а, подписи рядом с кнопками, accelerator-ы меню приложения и
  окно Keyboard shortcuts читают один registry, поэтому клавиша и написанное о ней не могут разойтись. Запись составлена без системы:
  `primary` — это ⌘ на macOS и Ctrl в остальных.
- **Места не конфликтуют.** У записи есть scope, например `app`, `canvas` или `terminal`. Две записи одного scope никогда не делят
  клавиши, и ни одна запись не делит клавиши с записью `app`. Это проверяет test.
- **Правило Terminal одно.** На Windows клавиши shell-а делят Ctrl с клавишами worfy, поэтому запись с основной клавишей уступает
  нажатие внутри терминала. Запись называет в `shellKeeps` клавиши, которые оставляет за собой shell, остальные остаются за
  записью. Без `shellKeeps` shell оставляет за собой все. На macOS клавиши shell-а на Ctrl, а worfy на ⌘, поэтому там ничего не
  уступается.
- **Система берётся из user agent**, без канала IPC: `src/renderer/main.tsx` пишет её на `<html>` как `data-platform`, и там её читают
  стили и `currentPlatform`.

### Implementation

| Что | Где |
|---|---|
| Registry и accelerator записи | `src/shared/shortcuts.ts` |
| Сопоставление нажатия, подпись, текстовые поля и Terminal Node | `src/renderer/shortcuts/match.ts` |
| Система, основная клавиша, клавиша нажатия, запись сочетания | `src/renderer/platform.ts` |
| Окно и список | `src/renderer/shortcuts/ShortcutsOverlay.tsx`, `src/renderer/settings/ShortcutsSection.tsx` |
| Его состояние | `src/renderer/shortcuts/shortcuts-window.ts` |
| Модальное окно, в котором оно нарисовано, и клавиши приложения, пока оно открыто | `src/renderer/theme/kit/Dialog.tsx` |

Главные test-ы: `test/unit/shortcuts.test.tsx`, `test/unit/shortcuts-overlay.test.tsx`, `test/unit/platform-shortcuts.test.tsx`,
`test/unit/platform-keys.test.ts`, `test/e2e/shortcuts.spec.ts`.

## Menu

### Behaviour

Меню приложения построено на меню Electron по умолчанию, плюс собственные пункты worfy.

| Меню | Пункты |
|---|---|
| Меню приложения, названо по приложению (macOS) | About; Settings…; Services; Hide, Hide Others, Show All; Quit |
| File | macOS: по умолчанию Electron. Windows: Settings…; Quit |
| Edit | По умолчанию Electron |
| View | Reload; Force Reload; Toggle Developer Tools; Actual size; Bigger; Smaller; Toggle Full Screen; Library; Toggle Sidebar; Show Minimap |
| Window | По умолчанию Electron |
| Help | worfy Guide; Keyboard Shortcuts; на macOS ещё системное поле поиска |

- **Settings…** (⌘,) открывает окно [Settings](#settings) того окна, для которого выбран пункт.
- **Bigger и Smaller** меняют масштаб интерфейса Machine на десятую, от 80 % до 150 %, а **Actual size** ставит 100 %, во всех окнах.
  Они стоят там, где пункты zoom у Electron, и не меняют масштаб одного окна. Их клавиши содержат ⌥ (Alt), потому что ⌘= и ⌘- меняют
  масштаб Canvas. Bigger отключён на 150 %, Smaller на 80 %, также когда масштаб изменён в Settings.
- **Toggle Sidebar** (⌘B) сворачивает sidebar до rail или открывает его, где бы ни был фокус; в focus mode скрывает sidebar целиком
  или показывает. Единственное исключение — внутри Terminal на Windows,
  см. ниже. У обычного вида и focus mode отдельные ответы, и переключатель меняет ответ того, что сейчас показывает окно, для которого
  выбран пункт. Оба ответа — настройки Machine: все окна в этом режиме следуют за ними, и ответы переживают перезапуск. Кнопка в toolbar
  и в панели focus mode делает то же.
- **Library** (⇧⌘L) открывает Library Project-а, который показывает окно, где бы ни был фокус: на Canvas, в Session view,
  внутри Terminal. Без Project-а пункт неактивен. Library только читает, поэтому открывается и на экране Read only.
- **worfy Guide** открывает [worfy Guide](#worfy-guide). Клавиши у него нет.
- **Show Minimap** — это флажок, сначала включён. Он действует на все окна и живёт, пока worfy не выйдет.
- Команда, выбранная сразу после появления окна, выполняется, а не теряется. Она ждёт страницу до 10 секунд, и ждать могут до 8 команд
  на окно. Перезагрузка страницы отбрасывает то, что ждало.

#### Windows

Окно с собственной рамкой системы, а меню под её заголовком. Меню приложения нет, поэтому Settings… лежит в File. Внутри Terminal
Ctrl+B остаётся у shell-а: см. [Shortcuts](#shortcuts).

#### On a Linked machine

Меню принадлежит Machine, чей экран его показывает. Его команды никогда не идут на Linked machine, а окно, показывающее Project с Linked
machine, открывает Settings своей Machine.

### How it works

Установка меню заменяет меню по умолчанию целиком, поэтому его роли выписаны явно, а меню приложения и File выписаны по пунктам.
Каждый accelerator берётся из registry [Shortcuts](#shortcuts). Accelerator принадлежит меню, а не обработчику клавиш страницы, поэтому
⌘B работает, где бы ни был фокус.

Пункт, которому нужен renderer окна, посылает ему `menu.command`: окну, для которого выбран пункт, иначе окну в фокусе, иначе никому.
Окно может быть на экране раньше, чем React смонтирован. Поэтому main посылает команду только после того, как страница сказала через
`menu.ready`, что следует за этой командой, а до тех пор держит её. Порядок сохраняется внутри одной команды, но не между командами.

Только страница знает, какой Project она показывает. Она сообщает об этом main через `menu.library`, и main включает Library,
пока окно в фокусе показывает Project. Новый document страницы считается страницей без Project-а, пока она не сообщит снова.

Состояние minimap хранится в памяти main и не является настройкой.

### Implementation

| Что | Где |
|---|---|
| Шаблон и его установка | `src/main/menu.ts` |
| Удержание и доставка `menu.command` | `src/main/ipc/menu.ts`, `src/shared/ipc/menu.ts` |
| Следование за командой на странице | `src/renderer/menu-command.ts` |
| Состояние Show Minimap | `src/main/ipc/view.ts`, `src/shared/ipc/view.ts` |
| Шаги масштаба | `src/main/settings/interface-scale.ts` |
| Toggle Sidebar на странице | `src/renderer/shell/sidebar-visibility.ts` |
| Library на странице | `src/renderer/results/library-store.ts` |

Главные test-ы: `test/contract/view-menu.test.ts`, `test/unit/menu-command.test.tsx`, `test/unit/shell.test.tsx`,
`test/e2e/focus-sidebar.spec.ts`.

## Settings

### Behaviour

Settings — это настройки самого worfy на этой Machine. Окно открывается из «Settings…» меню приложения (⌘,) и из Command palette. Оно
модальное, с разделами в колонке слева, под заголовками четырёх групп: App, Agents, Workflow и Workspace. У каждой строки
перед именем стоит иконка. Список прокручивается под полем поиска, когда строки выше окна. Esc или Close закрывает его, и фокус
возвращается туда, где был; при несохранённых правках Pipeline или набранном об аккаунте в [Vendors](vendors.md) окно сначала спрашивает ([Workflow](workflow.md)). ↑ и ↓ ходят по разделам из одной группы в следующую, а Tab идёт по кругу по элементам окна.
Заголовок группы — это подпись: он не принимает ни клика, ни фокуса. Пока оно открыто, ⌘K и ⌘↩ ничего не делают, а ⌘F ставит фокус в поле поиска. Нажатие рядом с окном оставляет его открытым,
как и нажатие на toast. Settings, Keyboard shortcuts и Guide — одно модальное окно из собственного набора компонентов приложения:
приложение за ним скрыто от screen reader-а, toast-ы — нет, и они остаются над окном.

| Группа | Раздел | Что в нём |
|---|---|---|
| App | General | Interface scale; Open worfy on (Orchestrator или Canvas, вид, на котором открывается новое окно); Memory in the version popover; Fold Epics without work after (группа «Older» секции Epics, см. [Workflow](workflow.md)); View buttons (Reset layout); только на Windows — «Keep worfy running in the background while schedules are active» (тогда закрытие последнего окна оставляет worfy в tray с Open worfy и Quit, пока есть Active Schedule или ещё идёт scheduled run) и «Start worfy when I sign in» (при включённом первом и Active Schedule такой старт не открывает окна, только значок в tray), оба выключены, пока их не включат; Version; Updates там, где Update включён: см. [Updates](updates.md) |
| App | Health | Проверки First run с их действиями и «Check again». Открытие раздела запускает проверку. Нажатая кнопка показывает свою работу спиннером и своими словами («Checking…», «Installing…», «Downloading…»), а её строка пишет «Running…» (пока идёт «Check again», каждая строка пишет «Checking…»); остальные кнопки выключены, и их tooltip говорит, что идёт другая проверка. Долгое действие (npm, модели qmd, коллекции qmd, Harness) называет свой шаг и прошедшее время под своей строкой |
| App | Shortcuts | Список окна Keyboard shortcuts |
| App | Machines | Переключатели связи и уровень доступа каждой Linked machine: см. [Link](link.md) |
| App | Diagnostics | Send daily reports, последний отправленный Report и installation ID; сколько раз, по дням за последние 14 дней, main process занимал свой thread дольше 200 мс и окно тратило на один кадр 100 мс или больше, с самыми новыми строками обоих log-ов; Open log folder и Record CPU profile: см. [Storage и диагностика](storage-and-diagnostics.md#settings--diagnostics) |
| Agents | Assistant | Assistant на этой Machine: его переключатель, work hours, проверки источников и уведомления, его обязанности, расход и пределы, и правила, которые он помнит: см. [Assistant](assistant.md) |
| Agents | Claude memory | Что Claude Code помнит о каждом репозитории активного Project-а: см. [Claude memory](claude-memory.md) |
| Agents | Terminal AI | Переключатели и модели Terminal AI: см. [Terminal](terminal.md) |
| Agents | Vendors | По строке на каждый Vendor, которого запускает эта сборка, с его аккаунтом или входом: см. [Vendors](vendors.md) |
| Agents | Sessions | Окно autocompact для Session-ов и «Live summary while the advisor works» для Product Session, по умолчанию включено |
| Workflow | Autopilot | Run mode по умолчанию, Start window и дневной бюджет Limits: см. [Run planning](run-planning.md#settings--autopilot) |
| Workflow | Plan | План, под которым вошёл Claude Code, и для Pro готовый набор с кнопкой Apply |
| Workflow | Pipeline | Pipeline активного Project-а: см. [Workflow](workflow.md) |
| Workflow | Pull requests | Уведомления и утренний дайджест PR inbox, оба по умолчанию включены: см. [Notifications](notifications.md#утренний-дайджест) |
| Workflow | Schedules | Пороги Limits, под которыми стартует scheduled run, для каждого Schedule без своих: см. [Schedules](schedules.md#limits) |
| Workspace | Canvas | Автоматический архив завершённых Session-ов |
| Workspace | Browser | Когда Live Browser засыпает |
| Workspace | Integrations | Все Integration-ы Machine, их состояние и Project-ы, которые их используют, с Sign in, Sign out, Remove и Clean up: см. [Integrations](integrations.md#settings--integrations) |

**Поиск.** Поле «Search settings» стоит над списком разделов. ⌘F (Ctrl+F) ставит в него фокус из любого места окна, буква,
набранная на разделе, начинает поиск, а «Search settings» в Command palette открывает окно с фокусом в поле.

- **Что находит.** Каждое слово запроса должно быть в имени настройки, её описании, имени раздела или в скрытых синонимах
  («font size» находит Interface scale), без разницы регистра и вида кавычек и многоточия. Слово с опечаткой ничего не находит. Живые данные раздела,
  например имена Linked machine или строки log-а, поиск не читает.
- **Слева** остаются только разделы, где что-то найдено, под своими группами, у каждого — число найденных настроек. Раздел на
  экране остаётся, пока в нём есть найденное; иначе показан первый найденный.
- **Справа** в разделе видны только найденные настройки, и они работают как всегда. Раздел, найденный по своему имени, показан
  целиком, как и Health, Shortcuts, Machines и Vendors: они не сложены из отдельных строк. В Assistant остаются только tab-ы
  с найденным. Найденные слова выделены в разделе и в именах списка.
- **Ничего не найдено**: надпись «Nothing found for “…”» и кнопка, которая очищает поиск.
- **Клавиши.** ↓ ведёт из поля к показанному разделу. Esc очищает поле, а в пустом закрывает окно. После очистки раздел на
  экране остаётся, целиком.
- **Несохранённые правки** Pipeline и аккаунтов в Vendors держат раздел на экране целиком, что бы ни искали; уход из него, как всегда, спрашивает.

Изменение сразу доходит до всех окон Machine. Когда main не может его сохранить, раздел говорит об этом с причиной, и настройка остаётся
прежней. Большинство разделов пишет «Not saved: …».

**Значения и значения по умолчанию.**

| Настройка | Значения | По умолчанию |
|---|---|---|
| Interface scale | 80–150 % с шагом 10 % | 100 % |
| Memory in the version popover | вкл., выкл. | вкл. |
| Sessions: Orchestrator | 100K–1M токенов с шагом 10K, или Claude Code default | 400K |
| Sessions: Other Sessions | 100K–1M токенов с шагом 10K, или Claude Code default | 500K |
| Archive finished sessions after | Never, 6 h, 24 h, 3 days, 7 days | 24 h |
| …and when their Ticket is done | вкл., выкл. | вкл. |
| Notify about new review requests and replies | вкл., выкл. | вкл. |
| Morning digest | вкл., выкл. | вкл. |
| Live browsers at once | 1, 2, 3, 4, 5, 6, 8, 10 | 3 |
| Sleep when off screen after | 10 с, 30 с, 1, 2, 5, 10 мин | 30 с |
| Sleep when unused after | 1, 2, 5, 10, 15, 30 мин, 1 ч | 5 мин |
| Readable from zoom | 25, 30, 40, 50, 60, 75 % | 40 % |
| Default run mode | Fastest, Budget-aware, Start window | Budget-aware при включённом бюджете, Fastest при выключенном |
| Start window from | 00:00–23:00 по целым часам | 23:00 |
| Start window to | 00:00–23:00 по целым часам | 07:00 |
| Daily budget of the Limits | вкл., выкл. | выкл. |
| Reserve for your own work | 0, 5, 10, 15, 20, 25, 30, 40, 50 % недели | 15 % |
| 5-hour window threshold | 50–100 % с шагом 5 % | 80 % |
| Weekly threshold | Off, 50–100 % с шагом 5 % | Off |

- **Interface scale.** Масштабируется всё окно: текст, Canvas, Terminal, Card-ы. Пока ползунок тянут, меняется только значение рядом с
  ним. Масштаб применяется, когда ползунок отпущен или клавиша сделала шаг. View ▸ Bigger, Smaller и Actual size меняют ту же настройку.
- **Memory in the version popover** показывает, сколько памяти занимают собственные процессы worfy, в последней строке
  popover-а version chip-а в footer-е. Сессии Terminal не считаются. Main замеряет память, только пока настройка включена и
  какой-то version popover открыт.
- **View buttons** — это Reset layout: Canvas и Session обратно в toolbar, Pull requests, Jira и Acceptance на rail, Pipeline,
  Runs и Schedules в footer, как делает пункт меню View button (см. [View buttons](#view-buttons)). Кнопка неактивна, пока layout по
  умолчанию.
- **Version** — номер сборки, `<major>.<minor>.<N>`, как его показывает version chip в footer-е: N считает commit-ы от начала истории до commit-а, из
  которого собран worfy (`git rev-list --count HEAD`), поэтому у более новой сборки `main` номер больше, а один commit даёт один номер
  на каждой Machine. Рядом, в скобках, стоит версия сборки `<semver>+<short SHA>`, которая называет commit. Сборка с незакоммиченными
  изменениями заканчивается на `.dirty`: она не совпадает со своим commit-ом. У сборки из shallow clone или из папки вне git номера
  нет, и она показывает только версию сборки.
- **Sessions.** Поле принимает тысячи токенов, а введённое значение приводится к диапазону и шагу. Строка под каждой ролью называет,
  откуда окно: Custom, Claude Code default, файл настроек Claude Code или worfy default. Окно применяется после перезапуска Session, и
  worfy сам ни одну не перезапускает. Когда login shell задаёт `CLAUDE_CODE_AUTO_COMPACT_WINDOW`, раздел говорит, что она важнее обеих
  настроек.
- **Canvas.** Завершённая Session уходит с Canvas через это время после последнего сообщения, и ничего не удаляется. Session завершённого
  Ticket-а уходит через час после последнего сообщения, пока включён второй переключатель.
- **Autopilot.** Пока run mode не выбран, значение по умолчанию следует за переключателем бюджета. Start window задаётся в местном
  времени и может переходить через полночь. Два его часа отключены, если run mode по умолчанию не Start window, а час, равный другой
  границе, не сохраняется. Резерв отключён, пока выключен бюджет, если только run mode по умолчанию не Budget-aware.
- **Plan.** Max и планы, которых worfy не знает, предложения не получают. Без клика по Apply ничего не пишется.
- **Schedules.** Scheduled run не стартует, пока окно занято на его пороге или выше. Окно, в котором Vendor отказывает,
  держит run при любых порогах, а неизвестные Limits не держат ничего. Недельный порог — для 7-дневного окна Claude и для
  окон Codex от суток и длиннее; у Schedule вместо обоих могут быть свои пороги (см. [Schedules](schedules.md#limits)).
- Значение, заданное вручную вне предложенного списка, но в пределах, показывается как есть. Это касается значений Browser,
  резерва и порогов Schedules.

У sidebar есть ещё три настройки того же рода и нет строки в этом окне: свёрнуты ли Epic-и «Older» у Project-а, открыт ли
sidebar (отдельно для обычного вида, где другой ответ — свёрнут, и для focus mode, где он скрыт) и его ширина (тянется за правый край, см. [Sidebar](#sidebar)).

Настроек Project-а, например его Terminal shell, здесь нет. Они в «Project settings…»: см. [Projects](projects.md).

#### On a Linked machine

Окно, показывающее Project с Linked machine, читает и пишет настройки своей Machine, а Linked machine до них никогда не дотягивается.
Pipeline показывает Pipeline той Machine только для чтения и говорит, где его править. Plan говорит, что план и его настройки применяются
в worfy на Machine Project-а.

### How it works

- **Settings — собственное состояние worfy** ([ADR-0005](../../adr/0005-worfy-own-state-inventory.md)). Они не попадают ни в репозиторий,
  ни в Profile. Два раздела — исключение: Pipeline и набор Plan меняют Profile, и main делает это через `bin/profile-set` из Harness.
- **Большинство разделов делит один файл**, `app-settings.json` в папке данных. Terminal AI хранит `terminal-ai.json`, а Machines хранит
  `link/settings.json`.
- **Чтение прощает, запись строгая.** Без файла действуют значения по умолчанию. Файл, который нельзя разобрать,
  откладывается как `app-settings.json.unreadable-<time>`, и действуют значения по умолчанию; так же и файл со значением
  неверного типа в `interfaceScale`, `sidebar` (кроме его `width`), `autoCompactWindow`, `autoCompactWindowChosen`,
  `memoryIndicator`, `autoUpdate`, `sessionArchive` (кроме его `after`) или `revision`. В любом другом поле такое значение читается
  как не выбранное, а остальной файл остаётся. Пока файл на
  месте, но его нельзя прочитать (его держит другая программа), действуют значения по умолчанию, изменение отклоняется с
  причиной и ничего не пишется; следующее удавшееся чтение возвращает настройки из файла, в том числе во все открытые окна.
  Если файл заново читает само изменение, оно отклоняется ещё раз: его сделали поверх значений по умолчанию, которые
  показывало окно. Отсутствующее поле получает
  значение по умолчанию, неизвестное отбрасывается, а масштаб или окно autocompact вне диапазона приводятся к нему. Порог архива, которого
  эта версия не знает, или значение Browser, Autopilot или Schedules вне пределов читаются как не выбранные, а остальной файл остаётся.
- **Выбор переживает значения по умолчанию.** `sessionArchive`, `browserSleep`, `autopilotBudget` и `scheduleLimits` хранят
  только поля, которые выбрал
  человек, поэтому поздняя смена значения по умолчанию их не трогает. Не выбранное окно autocompact уступает `autoCompactWindow` из
  `~/.claude/settings.json`: тогда worfy ничего не передаёт. Иначе worfy передаёт своё значение по умолчанию.
- **Каждое окно держит самое новое состояние.** Настройками владеет main, и изменение, которое ничего не меняет, ничего не пишет. Любое
  другое увеличивает `revision` и идёт во все окна как `appSettings.changed`. Renderer держит состояние с наибольшей revision, потому что
  ответ и событие могут прийти в любом порядке.
- **Настройка читается, когда нужна.** Main читает окно autocompact при каждом старте Claude Code у Session, настройки архива при каждом
  run-е архива, настройки сна при каждой проверке правил, а бюджет перед каждой Wave.
- **Полосы вокруг кнопок окна сохраняют размер.** Масштаб увеличивает всё окно, но кнопки окна macOS остаются на месте в пикселях окна.
  Поэтому `--toolbar-height` равен 52 пикселям окна при любом масштабе, а содержимое внутри всё равно масштабируется. У footer-а нет кнопок окна, поэтому его `--footer-height` масштабируется вместе с
  остальным. Каждая загрузка
  страницы получает масштаб снова, потому что Chromium хранит свой zoom на origin.

### Implementation

| Что | Где |
|---|---|
| Схема, пределы, значения по умолчанию, откуда окно | `src/shared/settings/app-settings.ts` |
| Хранилище и чтение файла | `src/main/settings/store.ts`, `src/main/storage/json-file.ts` |
| Каналы `appSettings`, все `local` | `src/shared/ipc/app-settings.ts`, `src/main/ipc/app-settings.ts` |
| Масштаб как zoom каждого окна | `src/main/settings/interface-scale.ts` |
| Копия настроек в renderer | `src/renderer/settings/useAppSettings.ts` |
| Окно и его состояние | `src/renderer/settings/SettingsDialog.tsx`, `src/renderer/settings/settings-window.ts` |
| Модальное окно, его фокус и клавиши приложения, пока оно открыто | `src/renderer/theme/kit/Dialog.tsx`, `src/renderer/theme/kit/layer.ts` |
| Список разделов, их группы и иконки: каждый `*Section.tsx` экспортирует `order`, `title`, `group` и `icon` | `src/renderer/settings/sections.ts`, `src/renderer/settings/icons.tsx` |
| Поиск: что находит запрос, поле, выделение | `src/renderer/settings/search.ts`, `src/renderer/settings/SettingsSearch.tsx`, `src/renderer/settings/found-words.ts` |
| Масштаб на `<html>` | `src/renderer/settings/interface-scale.ts` |

Раздел — это один файл `src/renderer/settings/<Name>Section.tsx`, который экспортирует компонент по умолчанию, `order`, `title`, `group` и `icon`.
Достаточно добавить файл: окно находит его через `import.meta.glob`, а файл без этих экспортов останавливает renderer с указанием своего
пути. Строки используют `src/renderer/settings/controls.tsx`.

Поиск не читает разделы с экрана: Health и другие запускают проверки, когда их рисуют. Каждый раздел экспортирует свои
настройки как `searchRows`, и его строки берут имя и описание оттуда; `searchWords` — синонимы имени раздела, а `searchWhole`
говорит, что найденный раздел показан целиком. `test/unit/settings-search-index.test.tsx` рисует каждый раздел и красный, если
строки на экране нет в списке или наоборот.

Главные test-ы: `test/contract/app-settings.test.ts`, `test/unit/use-app-settings.test.tsx`, `test/unit/settings-dialog.test.tsx`,
`test/unit/settings-search.test.tsx`, `test/unit/settings-search-index.test.tsx`, `test/unit/interface-scale.test.tsx`, `test/e2e/settings.spec.ts`, `test/e2e/interface-scale.spec.ts`. У каждого раздела свой test, например
`test/unit/settings-sessions.test.tsx`.

## worfy Guide

### Behaviour

worfy Guide — короткая наглядная справка внутри приложения. Это окно поверх окна приложения: список Topic-ов слева, Topic справа.
Topic — один экран: диаграмма, короткий текст, свёрнутый под ним **Under the hood** (ещё текст, таблица главных файлов, пределы) и
**Full page**.

- **Открытие.** Help ▸ worfy Guide и строка «worfy Guide» в Command palette открывают его там, где он был. У каждого Topic-а есть и
  своя строка в Command palette, «Guide: `<Topic>`», которая открывает Guide на этом Topic-е. Ссылка «worfy Guide» внизу панели
  [Getting started](onboarding.md#getting-started) и под концепциями экрана «Welcome to worfy» в First run тоже открывает его;
  панель и First run остаются за ним такими, какими были. Сам по себе он не открывается.
- **Закрытие.** Esc, Close или клик вне окна закрывает его, и фокус возвращается туда, где был. Пока оно открыто, ни одна клавиша не
  доходит до shortcut-а приложения.
- **Одно модальное окно.** Открытие Guide закрывает Settings и Keyboard shortcuts, а любое из них закрывает Guide.
  При несохранённых правках Settings → Pipeline или Vendors окно Settings сначала спрашивает, и Guide открывается по «Discard edits».
- **Язык.** EN / RU в заголовке переключает Guide между английским и русским. Остальной worfy остаётся на английском. Пока выбор не
  сделан, Guide на русском, если первый язык системы русский, и на английском в остальных случаях. Выбор — настройка Machine, и он
  переживает перезапуск.
- **Ссылки.** Full page и файлы Under the hood открывают GitHub в браузере системы, на commit-е этой сборки. Сборка, которая не знает
  свой commit, ведёт на `main`.
- **Диаграммы.** По стрелкам диаграммы Topic-а бегут точки. Указатель или фокус клавиатуры на блоке подсвечивает блок, его соседей и
  его связи, показывает подписи этих связей и приглушает остальное. Блок, который называет другой Topic, открывает его по клику или
  Enter. Под диаграммой Play проходит по её шагам, по одному каждые 4 секунды, и останавливается на последнем; кнопка шага показывает
  один шаг и говорит, что в нём происходит, а повторное нажатие показывает всю диаграмму. Точки движутся, только пока Guide открыт и
  диаграмма видна. С Reduce motion в настройках системы они стоят на месте, а подсветка меняется сразу. Screen reader читает описание
  диаграммы и каждую её связь.
- **Ни Project, ни сеть** не нужны.
- Тестовый Topic «How the Guide works» показывается, только когда worfy запущен из неупакованной сборки (`pnpm dev`, e2e test-ы).

### How it works

Окно Guide, его тексты и диаграммы — отдельный chunk. Приложение загружает его, когда Guide открывается в первый раз, поэтому старт
worfy его не загружает. В первом chunk-е лежит только registry Topic-ов: по строке на Topic с его id и английским заголовком,
которые нужны Command palette.

Диаграмма — SVG, который рисует собственный набор компонентов сцены Guide (`src/renderer/guide/scene/`), без библиотеки анимации.
Точки идут по пути, который рисует их линию, кадр за кадром (`requestAnimationFrame`); кадры останавливаются, пока страница скрыта или
диаграмма вне видимости, и заканчиваются, когда Guide закрывается. Цвета блоков следуют группе блока: три группы берут цвета видов
Node-ов, а у Machine, Project и Tools собственные цвета Guide, отделённые от цветов статуса. Каждый заголовок и каждая подпись стоят
внутри своего блока на обоих языках: блоку, чей заголовок не помещается в обычную ширину, в описании диаграммы задана своя, больше.
`test/unit/guide-autopilot.test.tsx` оценивает ширину каждого текста по его символам и падает, когда текст выходит за блок.

Каждый Topic — папка с `topic.json` (страницы `docs/features/`, с которыми он сверен, каждая с commit-ом, и его главные файлы),
`en.json` и `ru.json` (каждый текст, одни и те же ключи в обоих) и его диаграммой. Test падает, когда у строки есть только одна из
двух версий или когда страницы или файла, которые называет Topic, нет в репозитории. `scripts/guide-lag.mjs` сообщает о Topic-ах, у
страницы которых есть commit-ы после того, на котором их сверяли, и о русских текстах старше английских. Он не входит в `pnpm lint`:
отставание не валит PR. Решения записаны в ADR-0090.

### Implementation

| Что | Где |
|---|---|
| Registry Topic-ов, который читает Command palette | `src/renderer/guide/registry.ts` |
| Открыт, закрыт, Topic на экране | `src/renderer/guide/store.ts` |
| Модальное окно, в котором он нарисован | `src/renderer/theme/kit/Dialog.tsx` |
| Загрузка окна при первом открытии | `src/renderer/guide/GuideHost.tsx` |
| Окно | `src/renderer/guide/GuideWindow.tsx`, `src/renderer/guide/guide.css` |
| Тексты и Topic-и | `src/renderer/guide/content.ts`, `src/renderer/guide/strings/en.json`, `src/renderer/guide/topics/skeleton/topic.json` |
| Язык и ссылки | `src/renderer/guide/language.ts`, `src/renderer/guide/links.ts` |
| Отчёт об отстающих Topic-ах | `scripts/guide-lag.mjs` |

Главные test-ы: `test/unit/guide.test.tsx`, `test/unit/guide-content.test.tsx`, `test/unit/guide-window.test.tsx`,
`test/unit/guide-lag.test.ts`, `test/e2e/guide.spec.ts`.

## Theme

### Behaviour

Настройки темы в worfy нет. Окно следует светлому или тёмному оформлению системы и меняется сразу, включая работающий Terminal.

- У светлой палитры бледно-серый фон и синий основной цвет (`#0071e3`). У тёмной, с названием Graphite, тёплый тёмный фон и лаймовый
  основной цвет (`#c8f25a`).
- У Terminal тёмный фон в обеих.
- В светлой мягкие многослойные тени. В тёмной теней нет, только рамки в 1 пиксель.
- У Orchestrator, Session и Epic есть свой цвет для полосы заголовка, иконки вида и minimap. У Subagent цвет его Session, только контуром.
  Эти цвета никогда не используются для текста статуса.
- Элемент, на который действует клик, показывает курсор-указатель, вуаль под указателем и кольцо акцентного цвета при фокусе с клавиатуры.
  Неактивный элемент ничего из этого не показывает, и у него курсор «not allowed».
- Блок, на который действует клик (плитка Results, вкладка Project panel, строка In work), показывает вуаль внутри скруглённой рамки с
  отступом вокруг содержимого. Текстовая ссылка («Open Ticket», «View all», «← Work») вуали не показывает: под указателем и
  при фокусе с клавиатуры она подчёркнута, а фокус с клавиатуры рисует то же акцентное кольцо.
- Каждый пункт меню — строка с отступами по бокам и вуалью в скруглённой рамке; меню с собственным видом его сохраняет.
  Неактивный пункт приглушён, а причина, по которой он ничего не делает, если меню её называет, стоит мелким текстом под его
  именем («+» → Pin a Card в Project panel в окне Linked machine).

#### macOS

Заголовка окна нет. Кнопки окна стоят в верхней полосе sidebar, на высоте toolbar, перед надписью worfy, а пока sidebar свёрнут — поверх
toolbar: они шире rail. Sidebar полупрозрачный, сквозь него видна vibrancy системы.

#### Windows

Собственная рамка системы с заголовком, непрозрачные страница и sidebar. Пока страница не отрисована, окно показывает цвет фона той темы,
которая была в системе при создании окна.

### How it works

Оформление системы выбирает набор token-ов через `prefers-color-scheme`. Общие блоки берут цвета только из token-ов, поэтому им не нужен код на
каждую тему. Terminal передаёт цвета token-ов в xterm.js как параметры и передаёт их снова при смене схемы. Дизайн — вариант F
([docs/design/F-SPEC.md](../../design/F-SPEC.md)), а цвета по виду Node-а — [ADR-0077](../../adr/0077-node-kind-tokens.md).

Token-ы проверяются test-ами: каждый цвет по таблице спецификации дизайна и каждая пара текста и фона на контраст не меньше 4.5:1, в том числе
на фоне под указателем. Тёмные тени — прозрачная нулевая тень, а не `none`, потому что правила кладут их в списки через запятую, а `none` в
списке заставляет браузер отбросить всё объявление.

### Implementation

| Что | Где |
|---|---|
| Token-ы обеих тем и правила для элементов управления | `src/renderer/theme/tokens.css` |
| Общие блоки | `src/renderer/theme/primitives.tsx`, `src/renderer/theme/primitives.css` |
| Общий список вместо нативного | `src/renderer/theme/Select.tsx`, `src/renderer/theme/select.css` |
| Рамка окна по системе | `src/main/window-frame.ts`, `src/main/window.ts` |
| Непрозрачная страница вне macOS | `src/renderer/shell/shell.css` |
| Цвета Terminal | `src/renderer/canvas/nodes/TerminalNode.tsx` |

Главные test-ы: `test/e2e/theme.spec.ts`, `test/e2e/theme-shadows.spec.ts`, `test/e2e/controls.spec.ts`, `test/unit/contrast.test.ts`,
`test/unit/kind-tokens.test.ts`, `test/unit/shadow-tokens.test.ts`, `test/unit/terminal-theme.test.tsx`, `test/unit/window-options.test.ts`.
