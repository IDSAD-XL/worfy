# Schedules

> Перевод [английской версии](../schedules.md), commit `same-pr`.

**Schedule** — правило, какую Session и когда запускать: Project, Vendor и модель, точный текст prompt-а и повтор или
одна дата. Один его запуск — **scheduled run**: новая Session без человека (unattended) на Canvas Project-а, в своём git
worktree. Schedule появляется только после Accept пользователя и работает только на своей Machine, пока worfy открыт и
Machine не спит. Он стартует Session и ничего больше: ни команды worfy, ни Card, ни Run-а Autopilot. Если термины
незнакомы, начните с [Concepts](concepts.md). Причины — в [ADR-0118](../../adr/0118-schedules.md).

## Schedule

### Behaviour

#### Где он виден

| Где | Что |
|---|---|
| View button **Schedules** | Вид Schedules: все Schedule-ы Machine. По умолчанию кнопка стоит в footer после Runs и переносится, как другие View button-ы ([App shell](app-shell.md#view-buttons)). Tooltip — «Schedules — sessions that start by time on this machine» |
| Её badge | Schedule-ы всех Project-ов, которые ждут Accept или стоят на паузе после неудачных run-ов |
| Command palette | Строка «Schedules» в группе View; её находят и по «scheduled sessions», «scheduled runs», «cron» и «timer» |
| Project panel | Needs you показывает Schedule, которому нужен Accept (Review), и Schedule на паузе после трёх неудачных run-ов (Resume); оба открывают вид Schedules ([Project panel](project-panel.md)). В «+» панели есть «Scheduled tasks», он тоже открывает вид |
| Чат Assistant-а | Карточка нового Schedule и карточка «было → станет» для правки ([Assistant](assistant.md)) |
| Settings → Schedules | Пороги Limits для каждого Schedule, у которого нет своих ([App shell](app-shell.md#settings)) |

#### Вид Schedules

Вид показывает Schedule-ы Machine по Project-ам, открытый Project сверху. Над списком — строка «Schedules run only on
this machine while worfy is open and the machine is awake.» и кнопка **New schedule**. Schedule, Project которого в
worfy больше нет, стоит под «Project not found».

Карточка показывает имя, Project, Vendor и модель, правило словами («Weekdays at 07:40 (Europe/Berlin)»), следующую дату
или почему её нет, состояние chip-ом и последний run. Дата показана в поясе правила; если в поясе Machine это другое
время, время Machine идёт в скобках: `Mon 30 Nov, 07:40 (01:40 America/New_York)`.

| Состояние | Когда | Строка под правилом |
|---|---|---|
| Active | Принят, не на паузе, даты остались | «Next: Mon 30 Nov, 07:40» |
| Paused | На паузе: пользователем, с Linked machine, после 3 неудачных run-ов или потому, что Project-а больше нет | «Paused by you», «Paused from <Machine>», «Paused after 3 failed runs», «Paused: Project not found» |
| Needs Accept | Согласия нет: оно не записано, prompt, Project, Vendor или модель поменялись после Accept, или его файл поправлен руками | «Does not run until you accept it» |
| Finished | Once или правило с `COUNT` или `UNTIL`, у которого обработана последняя дата | «No dates left» |

Кнопки карточки:

- **Run now** запускает run сразу. Она неактивна, пока идёт run этого Schedule, и у Schedule не в состоянии Active. Run
  now идёт и тогда, когда Project на паузе.
- **Pause** у Active Schedule; **Resume** у Schedule на паузе. Resume и Accept отказывают 21-му Active Schedule на
  Machine: «20 active schedules is the limit on this machine. Pause one first.»
- **Edit** открывает редактор; у Schedule в Needs Accept кнопка называется **Review and Accept**.
- **History** открывает историю под карточкой.
- **Delete** спрашивает «Delete schedule "<name>"? Its history goes too; worktrees and branches stay.» с Delete и Cancel.
  Delete — единственный способ удалить Schedule: ни один tool Assistant-а этого не делает.

#### Редактор

New schedule и Edit открывают один редактор. Он работает и при выключенном Assistant-е. Его поля:

- **Name** — одна строка до 60 символов, не занятая другим Schedule того же Project-а. Из неё ветка run-а берёт свой
  slug.
- **Project** — Project этой Machine. Project без git-репозитория получает «Schedules need a git repository: each run
  works in its own worktree.», и Accept неактивен.
- **Vendor** — Claude Code или Codex.
- **Model** — точный id модели, его вводят руками. Accept даёт согласие именно на этот id.
- **Prompt** — точный текст, который Session каждого run-а получит первым сообщением, в моноширинном поле, до 20 000
  символов. Ничто его не обрезает и не меняет.
- **When** — пресет (Once, Hourly, Daily, Weekdays, Weekly, Monthly, Custom) с датой, временем, днями, днём месяца и
  **Time zone**, по умолчанию поясом Machine. Custom показывает поле **RRULE**, заполненное правилом, которое дали
  остальные поля.
- **Next runs:** — три следующие даты, их считает main. Правило, которому main отказал, показывает причину под полем,
  например «More often than once an hour is not allowed».
- **Limits** — «Use global threshold (80 %)» с глобальным значением из Settings или свой порог 5-часового окна и
  необязательный свой недельный, от 1 до 100 %.

New schedule и Schedule в Needs Accept всегда кончаются **Accept**. У Schedule, согласие которого в силе, правка Prompt,
Project, Vendor или Model показывает «This change needs a new Accept», и кнопка — **Accept**. Любая другая правка — имя,
правило или Limits — это **Save**, и согласие остаётся. Отказ main остаётся в редакторе.

#### В чате Assistant-а

Assistant предлагает Schedule карточкой с полями редактора и тремя датами, которые посчитал main. Пользователь может
поменять любое поле на карточке и нажать Accept; Edit… открывает редактор с полями карточки. Правка Schedule, а также
Pause, Resume или Delete, приходит карточкой «было → станет»; до щелчка пользователя Schedule идёт по-старому. Assistant
только предлагает: сам он Schedule не создаёт, не меняет, не ставит на паузу, не возобновляет и не удаляет. Карточки
описаны на странице [Assistant](assistant.md).

#### Правило и пояс

Правило — один из пресетов или подмножество RRULE (RFC 5545): `FREQ` (HOURLY, DAILY, WEEKLY, MONTHLY), `INTERVAL`,
`BYDAY`, `BYMONTHDAY`, `BYHOUR`, `BYMINUTE` ровно с одним значением и `COUNT` или `UNTIL`. Любой другой части
отказывают с текстом. Schedule никогда не идёт чаще раза в час. Правилу без дат отказывают: «This rule has no dates».

Правило живёт в стенном времени своего IANA-пояса. Смена пояса Machine ни одну дату не сдвигает. Стенное время, которое
часы пропускают, сдвигается вперёд на размер перевода (02:30 в ночь перевода на летнее время — это 03:30); из стенного
времени, которое бывает дважды, считается первое. Начало, которого правило не держит, — не дата: «Weekdays» с субботы
начинается в понедельник.

#### Согласие и Needs Accept

Accept — согласие пользователя на все будущие run-ы Schedule, пока его prompt, Project, Vendor и модель остаются
прежними. Правка любого из четырёх — редактором, карточкой чата или ручной правкой файла — снимает согласие: Schedule
становится Needs Accept и ничего не стартует до Review and Accept. Session run-а получает ровно принятый текст, прочитанный
из Schedule в момент старта.

#### Limits

Прямо перед стартом run-а worfy сравнивает Limits с порогом: своим у Schedule, иначе порогом Settings → Schedules
(5-часовое окно — 80 %, недельный выключен, пока пользователь его не выберет). Окно, занятое на пороге или выше, держит
run: строка истории — «Skipped: Limits (5-hour window 84 % ≥ 80 %)», без уведомления и без запуска позже. Окно, которое
Vendor отказывает, держит run при любом пороге; неизвестные Limits не держат ничего. Run никогда не останавливают из-за
того, что Limits перешли порог, пока он шёл. Окно короче суток стоит под порогом 5-часового окна, окно от суток и длиннее —
под недельным: у Claude это 5-часовое и 7-дневное окна, у Codex — его primary и secondary по их длине. Недельное окно
одной модели Claude не стоит ни под одним. Предела на одновременные run-ы разных Schedule-ов нет.

#### История

History карточки хранит 50 последних run-ов Schedule, новые сверху. В строке — плановое время, откуда run взялся
(«Scheduled», «Catch-up for 07:40», «Run now»), длительность, исход с причиной, **Open Session** («Session not found», если у
строки нет id Session или Project-а больше нет), ветка, PR этой ветки («PR #41», открывает его), «offline», если
`git fetch` не удался и run начат от локальной основной ветки, и «worktree kept» с **Remove worktree**, если run оставил
свой worktree. PR попадает в строку, как только [PR inbox](pr-inbox.md) Project-а видит открытый PR этой ветки, и
остаётся в ней после merge или закрытия PR. Исходы:

| Исход | Что значит |
|---|---|
| Running | Run идёт |
| Done | Ход кончился без запроса и без ошибки |
| Needs you: <причина> | Запрос ждёт в park, Vendor вышел из аккаунта или Limits кончились посреди run-а |
| Error: <причина> | Сбой worktree, Session или хода |
| Timed out after 2 hours | Run шёл дольше 2 часов |
| Interrupted: worfy restarted during the run and did not continue it | См. [Перезапуск worfy](#перезапуск-worfy) |
| Skipped: <причина> | Run не стартовал: Limits, previous run still in progress, Project not found, model not available, consent lost, Project is paused |
| Missed (N): Mac asleep / worfy closed | N дат прошли без run-а |

### How it works

Schedule-ы и их история — собственное состояние worfy в папке данных Machine, никогда не в репозитории Project-а и не
в его Profile ([ADR-0005](../../adr/0005-worfy-own-state-inventory.md)). Состояние Schedule считается, а не хранится: из
паузы, согласия и дат, оставшихся после последней обработанной.

**Согласие — это отпечаток.** Accept пишет SHA-256 prompt-а, id Project-а, Vendor-а и id модели, время Accept и откуда
он пришёл (форма или чат, с id предложения). Перед каждым run-ом main считает отпечаток заново из того, что лежит в
файле; запись без отпечатка или с несовпавшим — Needs Accept. Так граница 3 [ADR-0114](../../adr/0114-assistant-app-session.md)
держится для повтора: щелчок пользователя покрывает каждый run именно этого текста.

**Даты считает worfy, а не модель.** Один общий модуль разбирает правило и считает его даты в поясе правила через
`Intl.DateTimeFormat`. Редактор, карточка чата и планировщик показывают или берут то, что посчитал main. «Не чаще раза в
час» держит само подмножество (один `BYMINUTE`, `INTERVAL` не меньше 1), и это ещё раз проверяется на первых 500 датах.

### Implementation

| Что | Где |
|---|---|
| Schedule, scheduled run, пределы 60, 20 000, 20 и 50 | `src/shared/schedules/schedule.ts` |
| Правило: пресеты, подмножество RRULE, даты, слова | `src/shared/schedules/recurrence.ts` |
| Хранилище, отпечаток, состояние, 20 Active | `src/main/schedules/store.ts` |
| Порог Limits перед run-ом | `src/main/schedules/limits.ts` поверх `src/main/agent/limits-gate.ts`; поле `scheduleLimits` в `src/shared/settings/app-settings.ts` |
| Каналы: list, history, pause, create, update, accept, resume, delete, run now, remove worktree, next runs | `src/shared/ipc/schedules.ts`, `src/main/ipc/schedules.ts` |
| Вид, карточка, история и её диалог Remove worktree, слова | `src/renderer/schedules/SchedulesView.tsx`, `src/renderer/schedules/ScheduleCard.tsx`, `src/renderer/schedules/ScheduleHistory.tsx`, `src/renderer/schedules/words.ts` |
| Редактор и его форма | `src/renderer/schedules/ScheduleEditor.tsx`, `src/renderer/schedules/schedule-form.ts` |
| View button и её badge | `src/renderer/shell/views.tsx`, `src/shared/layout/view-buttons.ts`, Ask-и в `src/shared/asks/asks.ts` |
| Settings → Schedules | `src/renderer/settings/SchedulesSection.tsx` |

Два файла в папке данных: `<WORFY_DATA_DIR>/schedules/schedules.json` со всеми Schedule-ами и
`<WORFY_DATA_DIR>/schedules/runs/<id>.json` с 50 последними run-ами одного. Оба пишутся через
`src/main/storage/json-file.ts`: временный файл и rename, нечитаемый файл откладывается в сторону. Одна нечитаемая
запись — от более новой сборки или после ручной правки — пропускается и остаётся в файле как есть.

Основные test-ы: `test/unit/schedule-recurrence.test.ts`, `test/unit/schedule-store.test.ts`,
`test/unit/schedule-limits.test.ts`, `test/unit/schedules-view.test.tsx`, `test/unit/schedule-editor.test.tsx`,
`test/unit/settings-schedules.test.tsx`, `test/e2e/schedules.spec.ts`.

## Scheduled run

### Behaviour

#### Что делает run

В свою дату run проверяет Project (есть в списке worfy, его папка на месте, это git-репозиторий), модель, согласие и
Limits. Модель Schedule-а на Codex должна быть в списке, который отдаёт живая Session Codex в worfy (`model/list`, вместе с моделями, которые её picker прячет), иначе
run — «Skipped: model not available»; пока ни одна Session Codex не идёт, списка нет, и id берётся как записан. Модель
Schedule-а на Claude Code берётся как записана: Claude Code перечисляет свои псевдонимы (opus, sonnet), а не каждый id,
который он запускает.
Потом он делает fetch основной ветки и worktree на новой ветке:

- ветка `schedule/<slug>/<YYYY-MM-DD-HHmm>`, дата в поясе правила;
- папка `<Project>/.claude/worktrees/schedule-<slug>-<YYYYMMDD-HHmm>`, с `-2`, `-3`, если имя уже занято;
- база `origin/<основная ветка>`; без сети — локальная основная ветка.

У ветки нет upstream, поэтому простой `git push` сам по себе никуда не ведёт. Ни одна git-команда run-а не запускает hook
репозитория. На Canvas Project-а появляется новый Node Session: Session Vendor-а и модели Schedule, с папкой в worktree,
без человека, её первое сообщение — prompt Schedule.

Session идёт с Auto-approval Project-а как есть: Off, Shadow или On ([Auto-approval](auto-approval.md)). Её корни — worktree
run-а, его папка временных файлов и scratchpad Session; рабочая копия Project-а и его `.scratch` корнями не являются.
Session без человека не меняет свой режим разрешений. Autopilot она не стартует: `autopilot_start` в unattended Session
отклоняется ([Запуск Autopilot из чата](autopilot-chat.md)).

**Push ждёт владельца.** На Claude Code `git push` и `gh pr create` run-а ждут Allow или Deny владельца в park, в любом
режиме Auto-approval, с Attention item-ом и уведомлением; без ответа за 60 минут им отказывают. На Codex guard Harness-а
отказывает им сразу ([Skills, agents and hooks](skills-agents-and-hooks.md)). PR появляется, только если его просит prompt
и владелец разрешил push.

**После run-а.** Needs you отдаёт Session человеку как есть, в её worktree: дальше это обычная Session, а не scheduled
run. Любой другой конец закрывает процесс Session; её Node остаётся. Worktree без правок, без новых или игнорируемых
файлов и без коммитов сверх базы удаляется вместе с веткой. Любой другой worktree остаётся, и строка истории говорит
«worktree kept». Ветку с коммитами worfy не удаляет никогда, даже когда её строка уходит за 50.

**Remove worktree** в такой строке сначала спрашивает: «Remove the worktree <папка>? Its uncommitted changes are lost; the
branch <ветка> stays if it has commits.» с кнопками Cancel и Remove. Remove удаляет папку вместе с незакоммиченными
правками (`git worktree remove --force`, который забывает этот один worktree и тогда, когда папки уже нет) и удаляет
ветку, только пока она указывает на базу run-а; ветка с коммитами остаётся, и её имя остаётся в строке. Remove получает
отказ, и отказ остаётся в диалоге, для run-а, который ещё идёт, для worktree, в котором ещё работает живая Session
(Needs you отдал её человеку), для папки вне `<Project>/.claude/worktrees/schedule-…` или ветки вне `schedule/`, и для
worktree, чей HEAD не держит ни одна ветка (detached HEAD с коммитами или rebase, остановленный на полпути): сначала
положите эти коммиты на ветку. Кнопка есть только в окне этой Machine: канал `local`.

#### Время

- Дата запускается в свою минуту, без случайной задержки. Schedule-ы одной минуты стартуют друг за другом.
- Run-ы одного Schedule не пересекаются: дата, которая пришла, пока идёт прошлый run, получает «Skipped: previous run
  still in progress» и без catch-up.
- Run идёт не дольше 2 часов от первого старта. Потом worfy прерывает его ход и через минуту останавливает Session, если
  ход не кончился: Timed out.
- Три run-а подряд с исходом Error или Timed out ставят Schedule на паузу «after 3 failed runs». Done, Needs you и
  Interrupted прерывают серию; строки Skipped и Missed её не считают и не прерывают.
- Project на паузе ([Projects](projects.md)) не стартует run-ов своих Schedule-ов в их даты, catch-up тоже: «Skipped:
  Project is paused». Run now идёт.
- Пока идёт run, worfy не даёт Machine уснуть; между run-ами — нет.

#### Сон и закрытый worfy

При старте worfy и при пробуждении Machine даты, прошедшие с последней обработанной, обрабатываются по одному разу.
Если самая поздняя из них не старше 6 часов, она получает один catch-up run («Catch-up for 07:40»), а остальные — одну
строку «Missed (N)». Если старше, даты получают одну строку «Missed (N)» и Attention item, и run не стартует. Причина —
«worfy closed» после старта и «Mac asleep» после пробуждения.

#### Перезапуск worfy

Run, который оборвал перезапуск worfy, после старта продолжается сам по правилам
[ADR-0108](../../adr/0108-work-continues-after-a-restart-of-worfy.md): обрыв меньше часа назад, не больше двух раз за час,
его 2 часа не истекли, его Project не на паузе. Иначе исход — Interrupted, с уведомлением. Его дата обработана до старта,
поэтому второго run-а у неё не бывает.

#### Сбои и что видит пользователь

Таблица spec-а эпика так, как её держит код. «Attention item» — пункт источника `schedule` в ядре внимания Assistant-а,
в Project-е Schedule или в области Machine, если Project-а больше нет.

| Случай | Что делает worfy | История | Attention item | Уведомление |
|---|---|---|---|---|
| Machine спала или worfy был закрыт, последняя дата не старше 6 ч | Один catch-up run за последнюю дату | Catch-up for HH:MM; Missed (N−1), если дат было больше | — | — |
| Последняя пропущенная дата старше 6 ч | Run-а нет | Missed (N) | Да | — |
| worfy закрыт посреди run-а, вернулся в течение часа | Session продолжается (ADR-0108) | Исход по концу | — | — |
| worfy закрыт посреди run-а дольше часа | — | Interrupted | — | Да |
| Windows, окно закрыто, фон выключен | worfy завершается — как «worfy closed» | Missed или Catch-up | Если больше 6 ч | — |
| Limits на пороге или выше | Run-а нет | Skipped: Limits (окно и его доля) | — | — |
| Limits кончились посреди run-а | Ход стоит | Needs you | Да | Да |
| Прошлый run ещё идёт | Run-а нет | Skipped: previous run still in progress | — | — |
| Project на паузе | Run-а нет; Run now идёт | Skipped: Project is paused | — | — |
| Run дольше 2 часов | Interrupt, потом остановка | Timed out | — | Да |
| Запрос в park | Ждёт до 60 минут | Needs you, если ответа не было | Да | Да |
| Project удалён из worfy, его папки нет или это не git-репозиторий | Schedule встаёт на паузу «Project not found» | Skipped: Project not found | Да, в области Machine, если Project-а больше нет | Да |
| Модель недоступна | Run-а нет | Skipped: model not available | Да | Да |
| Prompt, Project, Vendor или модель поменялись без Accept | Needs Accept | Skipped: consent lost, один раз до следующего Accept | Да | Да |
| Сбой worktree или старта Session | — | Error (причина) | — | Да |
| Три сбоя подряд | Schedule встаёт на паузу | — | Да | Да |
| Нет сети для `git fetch` | Worktree от локальной основной ветки | Строка говорит «offline» | — | — |

Пояснения к таблице:

- **Модель недоступна.** Только для Codex и только пока в worfy идёт Session Codex: id сверяется с её `model/list`.
  Иначе id берётся таким, как его хранит Schedule, и модель, которую Vendor не принимает, даёт сбой в Session. Поле Model —
  точный id, набранный текстом, поэтому псевдонима, который worfy разрешал бы заново перед run-ом, у Schedule нет.
- **Нет сети.** Строка истории говорит «offline».
- **Attention item-ы.** Встроенная Duty Assistant-а Waits for you показывает пункты источника `schedule`, все виды, с
  Open; Open ведёт в Project Schedule-а.
- Уведомление называет Schedule (в заголовке) и Project, но никогда не текст prompt-а. Оно приходит и при выключенном
  Assistant-е.

#### На Linked machine

Окно на Linked machine показывает Schedule-ы той Machine из видимых ему Project-ов, под строкой «Schedules run only on
<name> while worfy is open there and that machine is awake.» В нём нет New schedule, Edit, Run now, Resume и Delete. При
Full access у карточки есть Pause, и пауза читается «Paused from <эта Machine>»; Resume — только на Machine самого
Schedule. При Read only Pause нет. History открывается при любом уровне. Schedule Project-а, который хранится только на
своей Machine, не показан. Уведомление run-а, у которого есть Session, уходит на Linked machine-ы как заметка этой
Session ([Link](link.md)).

#### Windows

На Windows закрытие последнего окна завершает worfy, и даты тогда проходят как «worfy closed». В Settings → General два
переключателя, они видны только на Windows и выключены, пока их не включат:

- **Keep worfy running in the background while schedules are active.** Пока он включён и есть Active Schedule или ещё
  идёт run, закрытие последнего окна оставляет worfy работать со значком в tray, в меню которого «Open worfy» и «Quit».
  При открытом окне значка нет. Когда последний Active Schedule уходит, пока ни одного окна нет, worfy завершается.
- **Start worfy when I sign in.** Login item. При включённом первом переключателе и Active Schedule такой старт не
  открывает окна, только значок в tray.

На macOS worfy живёт без окон до Quit, и ни один из переключателей там не показан. Будить спящую Machine worfy не умеет
ни на одной системе.

### How it works

**Один планировщик в main, без планировщика ОС** ([ADR-0118](../../adr/0118-schedules.md), пункт 5). Один таймер ждёт
ближайшую дату всех Schedule-ов, которые могут идти, и ближайший конец 2 часов run-а, не дольше часа, а потом
планирует заново, так что смена системных часов ловится в пределах часа. Время — часы main, которые e2e-test фиксирует
через `WORFY_NOW`. Дата «вовремя», если таймер пришёл не позже 5 минут после неё; более поздняя считается проспанной.
Каждая дата отмечается обработанной до старта её run-а, поэтому ни одна дата не получает двух run-ов. На `suspend`
таймер стоит до `resume`.

**Worktree на каждый run** (исключение ADR-0005 для Schedule-ов): run никогда не трогает рабочую копию и ветку
пользователя. worfy делает и удаляет только свои worktree-ы и ветки `schedule/*` и удаляет их, только когда в них ничего
нет.

**Своя approval policy run-а** ([ADR-0098](../../adr/0098-approval-policy.md), её Amendment для scheduled run-ов): корни —
собственные папки run-а, остальная папка данных worfy — hard deny, у `git push` и `gh pr create` нет правила allow.
Session стартует через seam Vendor-ов ([ADR-0094](../../adr/0094-vendor-seam.md)), так что Claude Code и Codex идут одним
путём, и несёт метку `WORFY_SCHEDULED_RUN`.

**Кто сообщает пользователю.** Пока run ведёт свою Session, её собственные заметки и пункты молчат; run поднимает свои
по таблице выше. Log называет id Schedule и run-а, но никогда не prompt.

### Implementation

| Что | Где |
|---|---|
| Планировщик: таймер, catch-up, Missed, сон, 2 часа, три сбоя, keep-awake | `src/main/schedules/scheduler.ts` |
| Run: проверки, worktree, Session, исход, таблица уведомлений; модель, Remove worktree, PR строки | `src/main/schedules/run.ts`, `src/main/schedules/run-sessions.ts` |
| Модели, которые перечисляет живая Session Vendor-а | `modelsOf` в `src/main/agent/session/registry.ts` |
| Сборка в приложении, PR inbox, за которым она следит | `src/main/schedules/app.ts`, его запускает `src/main/index.ts`; `appPrInboxSource` в `src/main/ipc/pr-inbox.ts` |
| Waits for you, которая показывает пункты | `BUILTIN_DUTIES` в `src/shared/assistant/duties.ts` |
| Approval policy run-а и его push | `src/main/schedules/approval.ts`, `src/main/vendors/claude/push-guard.ts` |
| Attention item-ы и уведомления | `scheduleAttention` в `src/main/assistant/core/sources.ts`, `notifySchedule` в `src/main/notify.ts` |
| Session на Canvas | `src/main/agent/node-sessions.ts` |
| Перезапуск посреди run-а | `src/main/agent/continuity.ts` |
| Windows: фон, login item, tray | `src/main/schedules/tray.ts`, `src/renderer/settings/GeneralSection.tsx` |
| Linked machine | Метки каналов в `src/shared/ipc/schedules.ts`, фильтр в `src/main/ipc/schedules.ts` |

Основные test-ы: `test/unit/schedule-scheduler.test.ts`, `test/unit/schedule-run-outcome.test.ts`,
`test/unit/schedule-run-model.test.ts`, `test/unit/schedule-run-lines.test.ts`,
`test/unit/schedule-approval-roots.test.ts`, `test/unit/schedule-windows-background.test.ts`,
`test/contract/schedule-worktree.test.ts`, `test/contract/schedule-claude-push.test.ts`,
`test/contract/schedule-codex-start.test.ts`, `test/contract/schedule-tray-wiring.test.ts`,
`test/contract/schedules-linked.test.ts`, `test/e2e/schedules-missed.spec.ts`, `test/e2e/schedules-linked.spec.ts`.
