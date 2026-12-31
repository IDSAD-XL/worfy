# Project panel

> Перевод [английской версии](../project-panel.md), commit `same-pr`.

Где открывается окно и что стоит рядом с разговором Orchestrator-а. Два Feature. **Старт окна** — вид, на котором
открывается окно: разговор Orchestrator-а Project-а или Canvas. **Project panel** стоит справа от этого разговора и
отвечает на три вопроса о Project-е: что ждёт вас (Needs you), что сделала работа (Results) и что сейчас в работе
(In work). **Ask** — одна вещь, которая сейчас ждёт вас в одном Project-е. Термины объяснены в
[Concepts](concepts.md); сам разговор — это Session view, он описан на странице [Sessions](sessions.md).

## Старт окна

### Behaviour

**Вид, на котором открывается окно.** Окно открывается на разговоре Orchestrator-а активного Project-а, с Project panel
рядом, или на Canvas. Выбирает «Open worfy on» в Settings → General: Orchestrator, пока не изменено, или Canvas.
Выбор хранится на Machine и действует для следующего окна; уже открытые окна сохраняют свой вид. Canvas остаётся видом со
своей View button ([App shell](app-shell.md#view-buttons)).

- Смена Project-а оставляет на экране тот же вид: разговор показывает Orchestrator Project-а, открытого теперь, Canvas —
  его Canvas. Project, который это окно уже показывало, появляется сразу, с разговором и In work такими, какими их
  оставили, а worfy тем временем читает его заново ([Projects](projects.md#project-switcher)).
- Project, у которого есть Orchestrator, показывает его разговор, пока Orchestrator запускается; «Starting the
  Orchestrator…» стоит только в Project-е, у которого его ещё нет.
- Окно, которое открылось на разговоре, один раз раскладывает Canvas невидимо, а потом скрывает его. Его первый показ
  застаёт React Flow, его Terminal-ы и его Browser-ы в настоящем размере, как в окне, которое открылось на Canvas.
- Когда worfy не может запустить Orchestrator, «Starting the Orchestrator…» сменяется на «The Orchestrator did not
  start:» с причиной и **Retry**, который спрашивает снова.
- В окне на Linked machine, чьи Project-ы недоступны, строка, которая говорит почему, стоит и над Session view, не только
  над Canvas ([Link](link.md)).

**Пути назад к разговору.**

- Каждая другая Session, кроме Product Session, — и Session только для чтения тоже — несёт «← Orchestrator» в начале
  шапки, на месте значка Session. Кнопка открывает разговор Orchestrator-а, как «Go to Orchestrator» в Command palette. Шапка уже
  1200 пикселей показывает одну стрелку; имя кнопки и её tooltip всё равно говорят, куда она ведёт. Окно Subagent-а
  вместо неё сохраняет свою стрелку назад к родителю.
- «N need you» на карточке Project-а в sidebar открывает этот Project, затем разговор его Orchestrator-а с Project panel
  на Work ([App shell](app-shell.md#sidebar)).
- Code story и вид Runs, открытые из разговора или из Project panel, по Esc возвращаются туда
  ([Code stories](code-stories.md), [Flight Recorder](flight-recorder.md)). Esc в поле ввода разговора
  не прерывает turn ([Sessions](sessions.md)).

### How it works

- Вид принадлежит окну, а не Project-у. Окно спрашивает у main «Open worfy on» один раз, когда открывается, и открывается
  на этом виде, если человек ещё не открыл другой. Отказ main оставляет значение по умолчанию — разговор Orchestrator-а.
  Смена Project-а вид не меняет никогда. Почему так: [ADR-0119](../../adr/0119-window-start-and-project-panel.md).
- Разговор — обычный Session view Orchestrator-а, а не отдельный вид.
- e2e test-ы открываются на Canvas: их запуск задаёт `WORFY_OPEN_ON=canvas`, и main отвечает этим значением, пока Machine
  ничего не выбрала, и никогда не пишет его в файл настроек. Spec старта на разговоре задаёт `orchestrator`.

### Implementation

| Что | Где |
|---|---|
| Вид, на котором открывается окно, Canvas, разложенный один раз невидимо, куда ведёт Esc назад | `src/renderer/session/navigation.ts` |
| «Open worfy on» в Settings → General | `src/renderer/settings/GeneralSection.tsx`, настройка `openOn` в `src/shared/settings/app-settings.ts`, подмена для e2e — в `src/main/settings/store.ts` |
| «The Orchestrator did not start» и Retry | `src/renderer/session/SessionView.tsx` |
| Строка Linked machine над Session view | `src/renderer/machines/WithMachineNotice.tsx` |
| «← Orchestrator» | `src/renderer/project-panel/ToOrchestrator.tsx` |

Главные test-ы: `test/unit/open-worfy-on.test.tsx` (настройка, вид старта, смена Project-а, Retry, строка Linked
machine), `test/unit/view-return.test.tsx` (куда Esc ведёт назад), `test/e2e/orchestrator-start.spec.ts` (старт на
разговоре в собранном приложении в пределах бюджета старта, ответ на вопрос из Needs you, обе темы, доступность, первый
показ Canvas после старта), `test/e2e/session-back.spec.ts` (окно Subagent-а назад к родителю, Command palette —
к Orchestrator-у).

## Project panel

### Behaviour

**Где она стоит.** Справа от transcript-а Session стоит rail: Binding и Subagent-ы. У Orchestrator-а на его месте стоит
Project panel, и ни у какой другой Session её нет; она появляется, когда Layout называет Node Orchestrator-ом.

- Ширина Project panel — 320 пикселей. Её левый край перетаскивает её от 320 до 640 пикселей, так же делают ← и → на этом
  крае; двойной щелчок возвращает 320. Ширина хранится в настройках приложения на Machine, как ширина sidebar-а.
- Разговору остаётся не меньше 360 пикселей. Когда места не хватает, Project panel сужается до 320 пикселей, а потом
  складывается в полосу 40 пикселей у правого края окна, с числом Ask-ов. Щелчок по полосе открывает Project panel поверх
  разговора, а Esc снова её закрывает. При sidebar-е ширины по умолчанию окно шириной 1280 пикселей показывает Project
  panel целиком, а окно шириной 800 — полосу.
- Chevron справа от вкладок, «Collapse the Project panel», складывает её в полосу по выбору, и это тоже хранится на
  Machine; щелчок по полосе в окне, где хватает места, раскрывает её.
- «+» слева от шеврона, «Add to the Project panel», держит два пункта: Scheduled tasks открывает вид Schedules, а Pin a
  Card закрепляет Card Project-а вкладкой Pinned Card ([Results and Library](results.md), «Pinned Card»).
- Toast-ы и Getting started стоят у правого края разговора, слева от Project panel, от полосы и от Project panel,
  открытой поверх разговора, пока целый toast ещё помещается в окне ([Notifications](notifications.md)).

**Вкладки.** Work, Context и Session, и Pinned Card, пока Project закрепил Card; по ним ходят ← и →, когда фокус на
вкладке. Рисуется только открытая вкладка.
Project panel открывается на Work; после окна Subagent-а она показывает вкладку, на которой её оставили, пока окно не
перезагружено. Вкладка Work и полоса несут число Ask-ов.

**Work** держит четыре раздела, Needs you, Results, In work и Waiting, в этом порядке. Строка открывает свои подробности на месте
разделов, с «← Work» назад. Results — то, что сделала работа, плитками, с Library за «View all», — описан на странице
[Results and Library](results.md).

#### Needs you

То, что ждёт вас в Project-е, по одному Ask-у на строку, каждый начинается со своего глагола. Когда ничего не ждёт,
раздела нет совсем. У Ask-а Session тот же заголовок, что показывает её Node на Canvas; заголовок, который worfy ещё не
прочитал, появляется чуть позже, а до того в строке стоит «Session» и начало id. Ask-и, в порядке списка:

| Глагол | Что ждёт | Что показывает Ask | Куда идёт ответ |
|---|---|---|---|
| Answer | Вопрос Session с вариантами | Вопрос, его варианты и «Other», по одному вопросу за раз | В эту Session |
| Allow | Запрос разрешения Session | Команда или действие целиком, Allow, Deny и остальные варианты | В эту Session |
| Allow | Изменение Profile, которое предлагает агент Session (`profile_propose`) | Строка «Agent proposes <поле> = <значение>»; карточка предложения из Session: Field, Now, Proposed, Reason, Accept и Decline | В эту Session, и её Accept записывает поле |
| Resume | Run Autopilot-а, оборванный перезапуском | Чем оборван и когда, Resume, Discard | Autopilot |
| Resume | Run Autopilot-а, кончившийся сбоем | Причина из journal-а run-а, «Start again…», Dismiss | Окно Start Autopilot над его Epic-ом |
| Resume | Session в ошибке | Ошибка и поле: ваше сообщение продолжает разговор | В эту Session |
| Resume | Session, оборванная перезапуском | Почему worfy не продолжил её сам, Continue | В эту Session |
| Resume | Ticket, который run оставил вам из-за неизвестных побочных эффектов | Вызовы без результата, «Checked, include» | Autopilot, который берёт Ticket обратно |
| Resume | Schedule на паузе после трёх неудачных запусков | Его последняя ошибка (у запуска, который шёл в другом Project-е, её нет), Resume | Вид Schedules, на этом Schedule |
| Question, Action или Answer | Ticket группы Waits for you | Его вопрос целиком с вариантами, или его один шаг, или — у старого Ticket-а — его `Blocked reason:`; Details, Open Ticket | Orchestrator-у, вашими словами |
| Answer | Раунд вопросов, с которым Session ждёт (`/grill-me`, `/grill-with-docs`, `/wayfinder`) | Их число и заголовки: «5 questions: Storage, Retries, …» | В эту Session, которую строка открывает на [опросе](sessions.md) |
| Answer | Product Session кончила turn и ждёт | Её тема и первые строки её последнего сообщения | В эту Session, которую строка открывает |
| Review | Pull request-ы групп Needs my review, Needs my answer и Needs a fix | Один Ask на все, «N PRs need you» | Вид Pull requests |
| Review | Schedule ждёт Accept | Его имя, «Not accepted yet» или «Changed since the last Accept» | Вид Schedules, на этом Schedule |
| Accept | Ready to check из Acceptance | Один Ask на всю группу, «N checks are ready» | Вид Acceptance, на первой из них |

Ticket с `Question:` и с проверкой в Ready to check даёт обе строки: свой Question и проверку в «N checks are ready». Ответ
убирает Question и оставляет проверку, Pass и Fail — наоборот. `Action:` или один `Blocked reason:` рядом с проверкой своей
строки не даёт: чаще всего это и есть сама проверка.

Вопросы и запросы разрешения идут первыми, старшие первыми. Update first, Failed, In work и Older из
[Acceptance](acceptance.md) — не Ask-и.

**Раскрыт один Ask.** Из Ask-ов, на которые отвечают в Project panel, раскрыт один, а строка другого раскрывает его вместо
раскрытого; остальные строки ведут к своему виду или к своей Session. Вопрос Session и её запрос разрешения раскрываются
как собственная карточка Session, и отвечают на них так же, как в этой Session. Ask самого Orchestrator-а — одна строка,
и щелчок прокручивает разговор к его карточке, поэтому один вопрос никогда не рисуется на экране дважды; его Ask без
карточки (его Session в ошибке) открывает Orchestrator, а тот запускается снова, если он не работает. Когда worfy не может
его открыть, toast говорит почему.

**Ask, которым вы заняты, остаётся раскрытым.** Пока вы ничего не выбрали, раскрыт первый Ask из тех, на которые
отвечают в Project panel, а вопрос, который встаёт первым, занимает его место. Щелчок по строке — ваш выбор, и так же
фокус или ввод в раскрытом Ask-е: Ask-и, которые приходят позже, остаются строками и ничего не закрывают. Выбор
кончается, когда его Ask уходит или когда его ответ читается «Sent»; тогда раскрывается первый из остальных. То, что вы
набрали и не отправили — ответ на Ticket, сообщение Session в ошибке, — остаётся, пока показан другой Ask, другая
вкладка Project panel, подробности строки или другой Project, и уходит вместе со своим Ask-ом; новое окно открывается
без него. Так же ведёт себя строка под ним, которая говорит, почему последний ответ не ушёл, или «May have been sent:
check the transcript before sending again»; она уходит и со следующей отправкой, и когда Ticket спрашивает уже о другом.
Если о потере ответа стало известно только тогда, под новым вопросом об этом не говорится. Варианты, отмеченные в
вопросе, и его «Other» тоже остаются, и в чате его Session они те же ([Questions](sessions.md)). Вопрос, который
приходит, когда ни один Ask не раскрыт и фокуса нет ни на чём, берёт фокус, поэтому 1–4 и Enter работают сразу. Вопрос,
который раскрывается на месте другого Ask-а, потому что на тот ответили здесь или в другом месте, фокус не берёт:
клавиши, которые вы нажмёте дальше, не ответят на вопрос, который вы не открывали.

**Ответ на Ticket.** Ticket, заблокированный с `Waits: owner`, говорит в заголовке, что он просит у вас, и его Ask бывает
одного из трёх видов; строка начинается со слова вида.

- **Question** — `Question:` и `Options:` Ticket-а. Ask показывает вопрос целиком, с переносом строк и без обрезки,
  варианты — кнопками (рекомендуемый помечен «(recommended)» и обведён) и поле для своего ответа. Вариант или Send
  пишут Orchestrator-у: сначала слова worfy — Ticket, его вопрос и указание записать ответ в Ticket и вернуть его в
  open, — затем выбранный вариант или ваши слова без изменений. Если последняя проверка прошла раньше этого ответа, в
  Ticket-е больше нечего делать: тогда слова worfy просят и закрыть его, если у него нет PR, который закрыл бы его при merge.
- **Action** — `Action:` Ticket-а, один шаг. Ask показывает шаг, **Done** и, когда шаг называет ссылку или вид
  Acceptance, Pull requests или Schedules, **Open**, который ведёт туда; поля нет. Done сообщает Orchestrator-у, что шаг
  сделан, и просит записать это и вернуть Ticket в open
  или, как выше, закрыть; статус worfy не пишет.
- **Answer** — старый Ticket с `Waits: owner` без этих строк. Ask показывает «No question recorded», его
  `Blocked reason:` и поле; Send пишет Ticket, его `Blocked reason:` и ваши слова, как раньше.

У Question и Action есть **Details**: раскрывает в панели раздел файла Ticket-а «What happens» — у Ticket-а на другом
языке его первый раздел — со ссылкой из строки `Source:`, если она есть. Open Ticket показывает его карточку на Canvas.
Эти строки пишет Harness: `ticket block <epic> <NN> <reason> --waits owner` отказывает без `--question "…?"` (с
`--option` на каждый вариант) или `--action "…"`.

- Во время run-а Autopilot-а сообщение ещё говорит не начинать Ticket в этой Wave, а под полем стоит строка «Autopilot
  runs: your answer waits in its queue and changes the run». Ответ ждёт в очереди Orchestrator-а, а journal run-а получает
  строку `human-input`, как для сообщения, набранного в разговоре ([Autopilot](autopilot.md)). Pass и Fail из Acceptance
  во время run-а неактивны; этот ответ — нет.
- После Send Ask читается «Sent» («Sent. The Orchestrator records it in the Ticket.») и выходит из числа, пока у
  Ticket-а не изменятся `Status:` или `Blocked reason:` или пока Ticket не задаст другой вопрос или не попросит о другом
  шаге.
- Сутки без такого изменения — и он читается «Not recorded yet», с **Send again**, как Pass и Fail в Acceptance.
- Когда отметку «Sent» сохранить не удалось, причина стоит под полем, и Ask не читается «Sent». Когда Orchestrator не
  работает, ответ получает отказ: «The Orchestrator is not running: open it and send again».

**Ask-и Resume** раскрываются на месте. У run-а, оборванного перезапуском, — Resume и Discard, как у его строки на Canvas.
Run, кончившийся сбоем, даёт причину из своего journal-а. Ask даёт только сбой: никогда — run, который человек
остановил, отменил, прервал или отбросил, или который кончился выходом из worfy, и никогда — run, который кончился тем,
что все Ticket-ы сделаны, готовой Wave нет, остались только заблокированные Ticket-ы или последний Epic очереди ждёт вас.
«Start again…» открывает окно Start Autopilot над его Epic-ом; Dismiss убирает Ask насовсем, и после перезапуска worfy
тоже, и так же его убирает следующий run Project-а. Session в ошибке показывает ошибку и поле. У Session, оборванной
перезапуском, — Continue, и когда её оборвало раньше, чем она получила свой id, тоже; Node, который пользователь скрыл,
тоже даёт Ask, а Node в архиве — нет. У Ticket-а, оставленного из-за неизвестных побочных эффектов, — «Checked,
include». Resume у Schedule на паузе открывает вид Schedules на его карточке.

**Product Session, которая ждёт**, — её turn кончился, ни один её Subagent и ни одна её фоновая задача не работают, и
вы с тех пор ничего не написали, — это строка Answer, которая её открывает. Пока она работает, такой строки нет, и в turn-е,
который она начинает сама с отчётом Subagent-а, тоже. Ask уходит с вашим сообщением или когда её
Node уходит в архив. Turn, который кончился, пока ни одно окно не слушало Ask-и Project-а, не даёт Answer до конца её
следующего turn-а.

**Session, которая ждёт с раундом вопросов**, — тоже строка Answer, и у Orchestrator-а тоже. Строка стоит, пока чат
Session показывает открытый опрос, с конца turn-а, который его задал. Что агент делает тем временем, её не убирает: новые
сообщения и turn-ы, Subagent-ы, фоновые задачи, прерванный turn, ошибка. Раунд, который чат опросом не рисует, например
скопированный из файла, строки не даёт. Ask уходит с ответами, с любым другим вашим сообщением, в том числе с другой Machine
или из очереди, с `/clear` и когда Session закрыли или её Node ушёл в архив. Новый раунд занимает место прежнего, и в конце
того turn-а у него своя строка. Щелчок открывает Session и прокручивает к опросу, а если агент с тех пор много написал,
сначала читает более ранние сообщения до него; опрос сложен или его уже нет — Session открывается там, где стояла. Отвечают
там, а не в панели. Раунд, заданный до запуска worfy, находится, когда Session продолжили через Resume, если только агент не
написал с тех пор несколько мегабайт. Разговор Session Codex worfy спрашивает у самого Codex, отдельным короткоживущим
процессом: когда сообщение похоже на раунд, после Resume и когда после закрытия всех окон снова открыли первое. Один разговор
читается одним процессом, а всех сразу — не больше двух; раунды, заданные во время чтения, делят следующее. Codex не отдал
разговор — строки у раунда нет; через минуту worfy один раз спрашивает сам, дальше — при следующем событии в Project, а о новом
раунде агента — сразу. Опросу в чате это чтение не нужно. У Product Session остаётся её собственная строка, где раунд сказан словами, второй
нет; щелчок по ней тоже ведёт к опросу.

**Когда Ask уходит.** Ask уходит, как только на него ответили где угодно: в Project panel, в Session, в его виде или в
другом окне. Dismiss у [Assistant-а](assistant.md) его не прячет. Пока Project panel открыта на Work, целиком или поверх
разговора, вопрос Session её Project-а не даёт toast-а; сложенная в полосу, она ничего не прячет, а вопрос другого
Project-а сохраняет свой toast. Системные уведомления не меняются.

**«N need you» в sidebar.** Карточка Project-а в sidebar показывает «N busy · N need you». «N need you» — число Ask-ов в
Needs you, то же число, что показывает вкладка Work, без ответов с отметкой «Sent». Оно заменило «N PR need you» и
«N waits» и считает другое:

- pull request-ы, которым нужны вы, — один Ask, а не по одному на pull request;
- Ticket считается, только когда он заблокирован и ждёт вас (`Waits: owner`); Ticket, который ждёт team или другую
  Machine, больше не входит в число, и его по-прежнему показывает точка кнопки Pipeline. Его вопрос — один Ask, а его
  проверки считаются вместе с остальными из Ready to check, одним Ask-ом на все;
- вопросы и запросы разрешения Session-ов, раунды вопросов, с которыми они ждут, Ask-и Resume, Product Session, которая ждёт, Schedule-ы, которые ждут вас, и
  Ready to check из Acceptance в него входят.

Badge-и View button-ов Pull requests, Acceptance и Schedules берут свои числа из тех же Ask-ов: Pull requests — pull
request-ы открытого Project-а, которым нужны вы, Acceptance — проверки Ready to check всех Project-ов, Schedules — те
Schedule-ы всех Project-ов, которые ждут вашего Accept или стоят на паузе ([App shell](app-shell.md#view-buttons)).

#### In work

Ticket-ы на Stage-е Pipeline, кроме Queued и Done, которые не заблокированы и не ждут вас, каждый — строка с названием
Ticket-а над тремя шагами: **Working** (Implementing), **PR** (CI, Agent review, Human review, Check, Release) и
**Landing** (Gate & merge, Awaiting merge, Deploy, Closing); шаг, на котором он стоит, отмечен.

- Строки стоят под своим Epic-ом, «worfy-memory · 5 of 7 done», с chip-ом Autopilot у Epic-а, который ведёт run. Номера
  Wave нет: у взятого или сделанного Ticket-а его нет. Имя Epic-а открывает его [Epic overview](epic-overview.md) на
  всю основную область окна; Esc или **Back** возвращает к панели.
- Не больше пяти строк, последние взятые первыми; остальные — «N more in Pipeline», которая открывает Pipeline.
- Живая Session Project-а, не привязанная ни к одному Ticket-у, видна под «Without a Ticket» только пока идёт её turn;
  щелчок её открывает.
- Project без Epic-ов показывает «Plan your first epic →», которая открывает Orchestrator и ничего ему не отправляет. С
  Epic-ами и без работы раздел не рисуется.
- Подробности строки — её шаг, её PR («No PR yet»), кто над ней работает («No agent seen on it»), Stage и сколько он на
  нём, и Open Ticket (его карточка на Canvas). У Ticket-а, к которому привязана своя живая Session, — «Open Session». У
  Ticket-а из Wave, над которым работает Subagent Orchestrator-а, — «Open in the Orchestrator»: вкладка Session с
  отмеченной строкой этого Subagent-а.
- Строка, у Ticket-а которой в Evidence есть скриншот или клип, показывает самый новый из них слева от названия.

#### Waiting

Ticket-ы, заблокированные без строки `Waits:`: ждут релиза, даты или вашего слова позже и сейчас ничего не просят. Они
не Ask — их нет в Needs you и в числе на вкладке, полосе и карточке Project-а. Раздел свёрнут, заголовок «Waiting N»;
раскрытый, он показывает по строке на Ticket: название и `Blocked reason:`. Нет таких Ticket-ов — раздел не рисуется.

#### Context и Session

**Context** держит два блока. **Instructions** перечисляет файлы, которые читают агенты Project-а, из тех, что есть:
CLAUDE.md каждого репозитория, личный CLAUDE.md в Claude home, AGENTS.md каждого репозитория, rules.md Profile-а и
правила plugin-а Harness-а, который загружают Session-ы (его правила для каждого агента, его правила shell для Claude
Code, его правила письма для каждого агента, кроме implementer и scout, его правила для Orchestrator-а и собственные
правила пользователя в Harness-е). Каждая строка говорит, откуда файл, и его размер; Open открывает его в приложении,
которое система назначила для Markdown, а файл, который оказался не Markdown или исчез, получает отказ с причиной под
списком. **Claude memory** — раздел [Settings → Claude memory](claude-memory.md) для этого Project-а.

**Session** держит блоки rail-а такими, какими они были: Binding ([Workflow](workflow.md)) и Subagent-ы
([Sessions](sessions.md)).

#### On a Linked machine

Окно на Project Linked machine показывает Project panel с Ask-ами тех Project-ов, к которым у него есть доступ, а их
тексты замаскированы ([Masking](masking.md)). При доступе только для чтения каждый ответ в Needs you неактивен, а причина — в его tooltip; строка раунда вопросов открывает опрос, и причину говорит он. Instructions и Claude memory —
файлы той Machine, на которой работает worfy: такое окно не показывает ни того, ни другого, говорит почему в каждом блоке
и ничего не спрашивает. Results показывает картинки той Machine, вкладка Pinned Card — её Card, но Pin, Pin a Card и
Unpin неактивны при любом доступе ([Results and Library](results.md)).

### How it works

- **Один hub Ask-ов в main** на всё приложение, сколько бы ни было окон и Project-ов. Он держит список каждого Project-а,
  пока какое-то окно подписано, и собирает его одной чистой функцией над снимком первичных источников: вопросов, запросов
  разрешения и ошибок Session-ов, Ticket-ов модели workflow, Acceptance, PR inbox в том виде, в каком он прочитан
  последним, самого нового run-а Autopilot-а из его journal-а, Schedule-ов и Session Node-ов. Почему одно число, а не по
  одному на каждое место: [ADR-0119](../../adr/0119-window-start-and-project-panel.md).
- **Он ничего не опрашивает.** Каждый источник сам говорит hub-у, когда часть Project-а могла измениться. Список
  Project-а собирается не чаще раза в секунду; один и тот же список никогда не отправляется дважды; новый список получает
  больший revision, а окно держит список с большим revision. Модель не спрашивают. Окну, которое спросило, пока ни один
  список собрать не удавалось, отправляется первый, который удался.
- **Один источник, который не читается, ничего не прячет из остальных.** Его собственных Ask-ов нет, а у Ticket-ов они
  остаются какими были; log говорит почему, и следующая сборка читает его снова. Journal run-а, который система не даёт
  прочитать, пропускается в списке run-ов каждого Project-а, с одной строкой в log, поэтому самый новый run — самый новый
  из тех, что читаются. Пока journal новее этого run-а не читается, run показан, но не запоминается, и следующая сборка
  читает journal-ы снова: одну worfy назначает через 5 секунд, дальше она приходит со следующим изменением Project-а. Только
  сам Autopilot по такому списку не действует: с journal-ом, который не читается, он сам не продолжает ни один run.
- **Команда или действие запроса разрешения показывает свои скрытые символы** в виде `\uXXXX`, как и его карточка.
- **Своих записей у него две**: ответы на Ticket-ы, которые вы отправили («Sent»), и неудачные run-ы, которые вы
  отклонили. Они лежат в `asks.json` в папке данных Project-а, поэтому переживают перезапуск; ответ хранится как Ticket и
  его `Status:`, `Blocked reason:` и вопрос или шаг на тот момент, никогда как ваши слова. В репозиторий ничего не пишется
  ([ADR-0005](../../adr/0005-worfy-own-state-inventory.md)).
- **Одно правило «кого ждёт Ticket»**: владельца, Machine, team, агента или никого — по его Stage, его `Status:` и его
  строке `Waits:`. Его читают точка Pipeline, уведомления, Acceptance и Needs you, каждое место со своим смыслом: Needs
  you и Acceptance берут только владельца, уведомления — человека (владельца или Machine), точка Pipeline — всех, кроме
  агента.
- **Ответы идут каналами, которые уже есть**: ответ на вопрос и на запрос разрешения, сообщение в Session, Resume, Discard
  и include Autopilot-а, окно Start Autopilot. Сам список — чтение с правом чтения Project-а; «Sent» и Dismiss — запись,
  и Linked machine с доступом только для чтения получает отказ.
- **Assistant и Project panel.** Assistant напоминает и предлагает по всем Project-ам; Project panel показывает открытое
  в одном Project-е и принимает ответ. Списки у них отдельные: Dismiss у Assistant-а оставляет Ask в Project panel.
- **Скорость.** Скрытая вкладка не рисуется. Hub входит в сценарий бюджета main-потока
  [ADR-0116](../../adr/0116-main-thread-budget.md).

### Implementation

| Что | Где |
|---|---|
| Ask, список Ask-ов Project-а, их порядок и счёт | `src/shared/asks/asks.ts` |
| Кого ждёт Ticket | `src/shared/asks/who-waits.ts` |
| Stage → шаг In work | `src/shared/asks/stage-step.ts` |
| Hub Ask-ов, его источники в приложении, его записи | `src/main/asks/hub.ts`, `src/main/asks/sources.ts`, `src/main/asks/session-polls.ts` (раунды вопросов), `src/main/asks/history-reads.ts` (сколько историй Codex читается сразу), `src/main/asks/session-titles.ts` (заголовки Session-ов), `src/main/asks/app.ts`, `src/main/asks/store.ts` |
| Каналы `asks.get`, `asks.changed`, `asks.answerSent`, `asks.dismissRun` | `src/shared/ipc/asks.ts`, `src/main/ipc/asks.ts` |
| Ask-и в окне | `src/renderer/project-panel/asks-store.ts` |
| Project panel, её вкладки, её место, полоса | `src/renderer/project-panel/ProjectPanel.tsx`, `src/renderer/project-panel/place.ts`, `src/renderer/project-panel/tab.ts`, `src/renderer/project-panel/project-panel.css` |
| Needs you, ответ на Ticket, Ask-и Resume | `src/renderer/project-panel/NeedsYou.tsx`, `src/renderer/project-panel/needs-you.ts`, `src/shared/chat/ticket-answer.ts`, `src/renderer/project-panel/needs-you-actions.ts`, `src/renderer/project-panel/ask-drafts.ts`, `src/renderer/project-panel/ResumeAsk.tsx` |
| Toast, который придерживается, пока открыта Work | `src/renderer/project-panel/work-shown.ts`, `src/renderer/session/question-toast.ts` |
| Waiting | `src/renderer/project-panel/Waiting.tsx` |
| In work | `src/renderer/project-panel/InWork.tsx`, `src/renderer/project-panel/in-work.ts`, `src/renderer/project-panel/in-work-sources.ts`, `src/renderer/project-panel/in-work-actions.ts` |
| Context: Instructions и Claude memory | `src/renderer/project-panel/ContextTab.tsx`, `src/main/projects/instructions.ts`, `src/main/ipc/project-instructions.ts`, `src/renderer/claude-memory/ClaudeMemoryPanel.tsx` |
| «N need you» на карточке, badge-и View button-ов | `src/renderer/shell/sidebar/ProjectsSection.tsx`, `src/renderer/shell/views.tsx` |

Главные test-ы: `test/unit/asks.test.ts` (каждая строка таблицы, порядок, «Sent» и «Not recorded yet», остановки run-а,
Product Session с работающим Subagent-ом и без, Stage → шаг, кого ждёт Ticket); `test/contract/asks-hub.test.ts`
(изменение источника доходит до окна, один и тот же список не отправляется дважды, Linked machine видит только свои
Project-ы, записи переживают перезапуск, в репозиторий ничего не попадает); `test/contract/asks-session-titles.test.ts`
(заголовок Session, которую ведёт worfy, на Claude Code и на Codex); `test/unit/session-polls.test.ts` (с каким раундом Session
ждёт, как далеко назад его ищут, что текст его не хранится и когда непрочитанную историю читают снова); `test/contract/main-thread-budget.test.ts`
(hub в пределах бюджета); `test/unit/project-panel.test.tsx` (вкладки, ширина, полоса, узкое окно);
`test/unit/project-panel-needs-you.test.tsx` и `test/unit/project-panel-resume.test.tsx` (ответы, один раскрытый Ask,
ответ на Ticket во время run-а, только чтение); `test/unit/project-panel-in-work.test.tsx` и
`test/unit/project-panel-in-work-sources.test.tsx`; `test/unit/project-panel-context.test.tsx`,
`test/unit/project-instructions.test.ts`; `test/unit/project-pulse-line.test.tsx` («N need you» на карточке);
`test/e2e/orchestrator-start.spec.ts`.
