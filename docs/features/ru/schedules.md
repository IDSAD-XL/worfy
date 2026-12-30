# Schedules

> Перевод [английской версии](../schedules.md), commit `41e0de09`.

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
| View button **Schedules** | Вид Schedules: все Schedule-ы Machine. По умолчанию кнопка стоит в footer после Runs и переносится, как другие View button-ы ([App shell](app-shell.md#view-buttons)). Tooltip — «Schedules — sessions that start by time on this machine», а в окне на Linked machine — «… on the Linked machine» |
| Её badge | Schedule-ы всех Project-ов, которые ждут Accept или стоят на паузе после неудачных run-ов |
| Command palette | Строка «Schedules» в группе View; её находят и по «scheduled sessions», «scheduled runs», «cron» и «timer» |
| Project panel | Needs you показывает Schedule, которому нужен Accept (Review), и Schedule на паузе после трёх неудачных run-ов (Resume); оба открывают вид Schedules на этом Schedule: его карточка прокручивается в поле зрения, получает фокус и обводку, пока фокус на ней ([Project panel](project-panel.md)). В «+» панели есть «Scheduled tasks», он тоже открывает вид |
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
- **Project** — Project этой Machine. Run-у нужен git: папка Project-а — это git-репозиторий, с commit-ом и не просто
  папка внутри другого репозитория, или его Profile называет репозитории в ней, и каждый из них — git-репозиторий. У
  такого Project-а [над несколькими репозиториями](#project-над-несколькими-репозиториями) строка говорит, куда идёт run:
  «Runs in: api, apps/web»; run берёт их все, поэтому выбирать нечего. У любого другого Project-а причина стоит под полем,
  и Accept неактивен.
- **Vendor** — Claude Code или Codex. При Codex строка под полем говорит: «A run on Codex calls MCP tools without asking,
  also of integrations “Available to Autopilot”.» Это только текст: он ничего не спрашивает и не держит ни Accept, ни run.
  Чтобы Integration в run не попала, выключите у неё этот переключатель ([Integrations](integrations.md)).
- **Model** — точный id модели, его вводят руками. Accept даёт согласие именно на этот id.
- **Prompt** — точный текст, который Session каждого run-а получит первым сообщением, в моноширинном поле, до 20 000
  символов. Ничто его не обрезает и не меняет. Skill Project-а он вызывает по имени, `/human-review`. Когда Vendor —
  Codex, а Prompt вызывает один из [собственных skill-ов](#собственные-skill-ы-project-а) Project-а, строка под полем
  говорит об этом до Accept: «A run on Codex does not have /human-review: choose Claude Code to use the project's own
  skills.» Accept всё равно работает.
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

Щелчок мимо редактора его не закрывает. Если есть несохранённые правки, Esc и Cancel спрашивают «Close without saving your
edits?» на месте кнопок, как [Edit profile](projects.md): «Discard edits» закрывает редактор, а «Keep editing», Esc или
следующая правка возвращает в него. Без правок Esc и Cancel закрывают его сразу.

Неактивный Accept или Save выглядит неактивным, а строка прямо над кнопками говорит почему, по одной причине за раз:

| Причина | Строка |
|---|---|
| У Project-а нет git-репозитория, и его Profile ни одного не называет (только Accept) | «Schedules need a git repository: each run works in its own worktree.» |
| Папка Project-а — git-репозиторий без commit-а (только Accept) | «This repository has no commit yet: a run needs one to start from.» |
| Папка Project-а лежит внутри другого git-репозитория, и его Profile ни одного не называет (только Accept) | «This folder is inside another git repository: add that repository's own folder as the project.» |
| Репозитория, который называет его Profile, нет, или run в нём работать не может (только Accept) | Строка называет этот репозиторий по его пути в Project-е: «A run cannot work in this project: apps/web is not the top of a git repository.» Profile, который не удалось прочитать, назван в той же строке. worfy смотрит снова, когда его окно получает фокус |
| worfy дольше 0,3 с ещё смотрит, где работал бы run этого Project-а (только Accept) | «Reading the repositories of the project…» |
| Project-а больше нет в списке worfy (только Accept) | «Choose a project of this machine for this schedule.» |
| Поле пустое | «Fill in Name, Model and Prompt.», с именами пустых полей |
| Правилу отказано | Причина отказа, та же, что под полем |
| Порог не от 1 до 100 % | «A threshold is a share from 1 to 100 %.» |
| Все даты правила в прошлом | «This rule has no dates after now: choose a later date.» Save из-за неё неактивен, только когда поменялось правило, поэтому Schedule в состоянии Finished по-прежнему можно переименовать |

#### В чате Assistant-а

Assistant предлагает Schedule карточкой с полями редактора и тремя датами, которые посчитал main. Пользователь может
поменять любое поле на карточке и нажать Accept; Edit… открывает редактор с тем, что заполнено на карточке, вместе с
полем, которое ещё не верно, и его ошибкой. Имена собственных skill-ов Project-а Assistant-у даёт main, поэтому он пишет
в prompt `/human-review`, а не путь к файлу; на карточке с Codex стоят те же две строки, что в редакторе, и на правке,
которой нужен новый Accept, тоже. Правка Schedule, а также Pause, Resume или Delete, приходит карточкой «было → станет»;
до щелчка пользователя Schedule идёт по-старому. Неактивный Accept карточки говорит причину над кнопками, как в
редакторе, а на карточке, Accept которой даёт согласие, для Project-а над несколькими репозиториями есть строка «Runs
in:». Schedule, который пользователь не смог бы принять, — в Project-е, где run не находит git-репозитория или находит
не каждый из названных в Profile, или без оставшихся дат, — карточкой не становится: tool Assistant-а отказывает с той
же причиной, чтобы Assistant сказал её пользователю. Правке, которой новый Accept не нужен, отказывают только за новое
правило без дат. Assistant только предлагает: сам он Schedule не создаёт, не меняет, не ставит на паузу, не возобновляет
и не удаляет. Карточки описаны на странице [Assistant](assistant.md).

#### Правило и пояс

Правило — один из пресетов или подмножество RRULE (RFC 5545): `FREQ` (HOURLY, DAILY, WEEKLY, MONTHLY), `INTERVAL`,
`BYDAY`, `BYMONTHDAY`, `BYHOUR`, `BYMINUTE` ровно с одним значением и `COUNT` или `UNTIL`. Любой другой части
отказывают с текстом. Schedule никогда не идёт чаще раза в час. Правилу без дат отказывают: «This rule has no dates».

Правило считается по местному времени своего IANA-пояса. Смена пояса Machine ни одну дату не сдвигает. Если такого
времени в этот день нет, потому что часы перевели вперёд, дата сдвигается на размер перевода (02:30 в ночь перевода на
летнее время — это 03:30); если из-за перевода назад время бывает дважды, считается первое. Начало, которое не подходит
под правило, датой не считается: «Weekdays» с субботы начинается в понедельник.

#### Согласие и Needs Accept

Accept — согласие пользователя на все будущие run-ы Schedule, пока его prompt, Project, Vendor и модель остаются
прежними. Правка любого из четырёх — редактором, карточкой чата или ручной правкой файла — снимает согласие: Schedule
становится Needs Accept и ничего не стартует до Review and Accept. Session run-а получает ровно принятый текст, прочитанный
из Schedule в момент старта.

#### Limits

Прямо перед стартом run-а worfy сравнивает Limits с порогом: своим у Schedule, иначе порогом Settings → Schedules
(5-часовое окно — 80 %, недельный выключен, пока пользователь его не выберет). Окно, занятое на пороге или выше, держит
run: строка истории — «Skipped: Limits (5-hour window 84 % ≥ 80 %)», без уведомления и без запуска позже. Окно, по
которому Vendor отказывает, держит run при любом пороге; неизвестные Limits не держат ничего. Отказ кончается со сбросом
своего окна или раньше, если Limits сбросили досрочно или тариф повысили ([Limits](transcripts-and-usage.md#limits)):
даты после этого снова запускаются. Run никогда не останавливают из-за того, что Limits перешли порог, пока он шёл.
Окно короче суток стоит под порогом 5-часового окна, окно от суток и длиннее — под недельным: у Claude это 5-часовое
и 7-дневное окна, у Codex — его primary и secondary по их длине. Недельное окно одной модели Claude не
стоит ни под одним. Окна берутся у того аккаунта Vendor-а, который называет Project Schedule-а
([Projects](projects.md)): run-ы Project-а на «Work» может задержать только окно Work. Предела на одновременные run-ы разных Schedule-ов нет.

#### История

History карточки хранит 50 последних run-ов Schedule, новые сверху. В строке — плановое время, откуда run взялся
(«Scheduled», «Catch-up for 07:40», «Run now»), длительность, исход с причиной, **Open Session** («No Session was
started», если run кончился до своей Session; «Session not found», если строка потеряла id Session
или Project-а этого run-а больше нет), ветка, PR этой ветки («PR #41», открывает его),
«offline», если до сервера не удалось достучаться и run начат от локальной основной ветки, и «worktree kept» с **Remove
worktree**, если run оставил свой worktree. «Without the project's skills: <причина>» говорит, что [собственные
skill-ы](#собственные-skill-ы-project-а) Project-а не удалось прочитать. PR попадает в строку, как только [PR
inbox](pr-inbox.md) Project-а видит открытый PR этой ветки, и остаётся в ней после merge или закрытия PR. PR из
чужого fork-а, ветка которого называется так же, не берётся ([Gate и GitHub](gate-and-github.md)).

Строка относится к Project-у, в котором шёл её run. Когда вы даёте Schedule другой Project, Open Session, ревью, PR и
Remove worktree прежних строк по-прежнему ведут в старый. Строка, записанная до того, как worfy стал записывать Project,
идёт по Project-у, который у Schedule сейчас. Пока последний run — ещё из старого Project-а, Needs you нового говорит
«Paused after 3 failed runs» вместо причины этого run-а, а Summary Assistant-а причину не называет.

Run, который поставил [ревью в Review mode](#ревью-pull-request-ов), говорит «Reviewed 4 pull requests» («Reviewing», пока
идёт, «No review finished», если ни одно не закончено) над ссылкой на каждое, `owner/name#41`. Ссылка открывает PR в [виде
Pull requests](pr-inbox.md) Project-а, где Review mode показывает черновик: в inbox или, если в inbox этого PR нет, потому
что ревью у вас никто не просил, в поиске по нему. «not finished» стоит у черновика, который run не закончил, «handled by
you» — у того, который вы остановили, изменили или удалили, пока run его писал, а «not reviewed» — у того, в котором к
концу run-а ничего нет.

У run-а над несколькими репозиториями под веткой идёт строка каждого: репозиторий, его собственный PR, его собственный
«offline», а после конца run-а — «worktree kept», «branch kept» (worktree удалён, ветка с commit-ами есть) или «nothing
left». «files kept in its folder» рядом с Remove worktree говорит, что ни одного worktree там не осталось, только файлы,
которые run положил рядом с ними. Исходы:

| Исход | Что значит |
|---|---|
| Running | Run идёт, или его Session ещё закрывается и его worktree убирается |
| Done | Ход кончился без запроса и без ошибки, и ни одной background task не осталось |
| Needs you: <причина> | Запрос ждёт в park, Vendor вышел из аккаунта, Limits отказали ходу run-а (окно, которое кончилось, пока ход оплачивает extra usage, — не отказ) или Session взял человек: прервал её ход или написал в неё |
| Error: <причина> | Сбой worktree, Session или хода |
| Timed out after 2 hours | Run шёл дольше 2 часов |
| Interrupted: worfy restarted during the run and did not continue it | См. [Перезапуск worfy](#перезапуск-worfy) |
| Skipped: <причина> | Run не стартовал: Limits, previous run still in progress, Project not found, model not available, consent lost, Project is paused |
| Missed (N): computer asleep / worfy closed | N дат прошли без run-а |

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
| Можно ли принять Schedule и почему нет: одна проверка для редактора, карточек и tool-ов Assistant-а | `src/shared/schedules/acceptance.ts` |
| Где работал бы run Project-а или почему нигде: та же проверка, которую run делает на старте | `schedulePlace` в `src/main/schedules/repositories.ts` |
| Каналы: list, history, pause, create, update, accept, resume, delete, run now, remove worktree, next runs, place | `src/shared/ipc/schedules.ts`, `src/main/ipc/schedules.ts` |
| Вид, карточка, история и её диалог Remove worktree, слова | `src/renderer/schedules/SchedulesView.tsx`, `src/renderer/schedules/ScheduleCard.tsx`, `src/renderer/schedules/ScheduleHistory.tsx`, `src/renderer/schedules/words.ts` |
| Открытие вида на одном Schedule | `src/renderer/schedules/open.ts` |
| Редактор и его форма | `src/renderer/schedules/ScheduleEditor.tsx`, `src/renderer/schedules/schedule-form.ts` |
| Вопрос о несохранённых правках, тот же, что в «Edit profile» | `src/renderer/projects/useDiscardQuestion.ts`, `src/renderer/projects/DiscardQuestion.tsx` |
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

В свою дату run проверяет Project (есть в списке worfy, его папка на месте, это git-репозиторий или [несколько в
ней](#project-над-несколькими-репозиториями)), модель, согласие и
Limits. Модель Schedule-а на Codex должна быть в списке, который отдаёт живая Session Codex в worfy (`model/list`, вместе с моделями, которые её picker прячет), иначе
run — «Skipped: model not available»; пока ни одна Session Codex не идёт, списка нет, и id берётся как записан. Модель
Schedule-а на Claude Code берётся как записана: Claude Code перечисляет свои псевдонимы (opus, sonnet), а не каждый id,
который он запускает.
Потом он делает fetch ветки, от которой стартует, и worktree на новой ветке. В Project-е из одного репозитория он стартует
от ветки, которую называет Profile (`worktree.base`), иначе от основной ветки:

- ветка `schedule/<slug>/<YYYY-MM-DD-HHmm>`, дата в поясе правила;
- папка `<Project>/.claude/worktrees/schedule-<slug>-<YYYYMMDD-HHmm>`, с `-2`, `-3`, если имя уже занято;
- база `origin/<основная ветка>` — ветка, которую `origin/HEAD` называет в вашем clone. Если её fetch не удался, worfy
  спрашивает сервер ещё раз. Основную ветку, которой на сервере больше нет (`main` переименовали в `trunk`), сменяет
  нынешняя основная ветка сервера, а для той, что ещё есть, fetch делается снова; ваш `origin/HEAD` и настройки
  репозитория остаются как есть. Если до сервера не достучаться, а также в репозитории без `origin`, база — локальная
  ветка, и строка говорит «offline». Если сервер на месте, но отказывает или [сбоит](#время), или не удался и второй
  fetch, run — Error, который называет ветку. Всё это занимает не больше трёх минут с небольшим. Два отказа всё ещё
  читаются как «offline»: отказ сервера за proxy и отказ сервера, ssh-псевдоним которого есть только в config-файле,
  названном в вашем собственном `core.sshCommand` (`ssh -F`);
- fetch пишет `origin/<ветка>` вашего clone, и в clone с `--depth` или `--single-branch` тоже: иначе там остался бы старый
  commit. Если в этот же момент это имя держит другой fetch, worfy делает fetch снова и берёт commit, который называет
  сервер;
- с `worktree.base` в Profile всё сказанное выше относится к этой ветке, одинаково для `origin/develop` и `develop`, и
  никакая другая её не заменяет: ветка, которой на сервере нет, — это Error «origin has no branch develop, which
  worktree.base of the Profile names». worfy читает Profile на каждом старте, поэтому ей следует и Schedule, принятый
  раньше. Project без Profile или с Profile, который не называет ветку, стартует от основной ветки; Profile, который
  есть, но не читается, — это Error. Push run-а в эту ветку получает отказ сразу, как и push в основную. В Project-е
  [над несколькими репозиториями](#project-над-несколькими-репозиториями) `worktree.base` не читается.
- `upstream/dev` в `worktree.base`, в clone с remote `upstream`, — это `dev` того remote, если только у `origin` нет
  ветки с полным именем `upstream/dev`: тогда первой идёт она. Когда `origin` не отвечает, она идёт первой, только если
  есть в вашем clone. Offline `dev` из `upstream` — та, что пришла с последним fetch, и никогда не ваша локальная `dev`.
  Push в `dev` run-у не разрешён ни в одном remote.

**Под аккаунтом GitHub Project-а.** Когда Profile называет аккаунт GitHub (`github.account`), git делает fetch с GitHub или с
GitHub Enterprise Server, в который вошёл gh, от этого аккаунта, какой бы аккаунт ни был у gh активным на компьютере
([Gate and GitHub](gate-and-github.md#github-access)). Команда, которой отказали, идёт ещё раз по вашим собственным настройкам git.
Если сервер отказал и тогда, run сразу кончается Error, и причина называет репозиторий, аккаунт и что сделать: «GitHub did not show acme/shop to alice: check the account of the Project (Edit profile,
GitHub account)», а за ней идут слова самого git. Когда у gh нет логина этого аккаунта, причина даёт команду входа. Так же идёт
checkout worktree: в partial clone или с Git LFS он тоже может брать файлы с сервера. Submodule, который не виден ни
одному из двух логинов, run не останавливает. Адрес ssh, другой сервер и Project без
аккаунта идут по вашим собственным настройкам git.

У ветки нет upstream, поэтому простой `git push` сам по себе никуда не ведёт. Ни одна git-команда run-а не запускает hook
репозитория. На Canvas Project-а появляется новый Node Session: Session Vendor-а и модели Schedule, с папкой в worktree,
без человека, её первое сообщение — prompt Schedule.

Session идёт с Auto-approval Project-а как есть: Off, Shadow, On или All ([Auto-approval](auto-approval.md)). Её корни — worktree
run-а, его папка временных файлов и scratchpad Session; рабочая копия Project-а и его `.scratch` корнями не являются.
Session без человека не меняет свой режим разрешений. Autopilot она не стартует: `autopilot_start` в unattended Session
отклоняется ([Запуск Autopilot из чата](autopilot-chat.md)).

**То, что run пишет в GitHub, ждёт владельца.** `git push`, `gh pr create` и любая другая запись run-а в GitHub никогда не
уходят сами, на Claude Code и на Codex по одному правилу; на Claude Code владелец снимает его режимом Auto-approval All, где
они уходят без вопроса. В любом другом режиме Auto-approval они на Claude Code ждут Allow или Deny владельца в park, через
Bash, PowerShell и Monitor одинаково, с Attention item-ом и уведомлением; без ответа за 60 минут им отказывают. Codex ждать
не умеет, поэтому guard Harness-а отказывает им сразу, и при All тоже: run оставляет свои commit-ы на
своей ветке и показывает в последнем сообщении текст, который он бы отправил ([Skills, agents and
hooks](skills-agents-and-hooks.md)). Без Harness-а run на Codex не держит ничто. Записью считается:

- комментарий, ревью, merge, правка или закрытие pull request-а, issue, release: любая команда `gh`, про которую worfy не
  знает, что она только читает, в том числе alias или расширение;
- `gh api` с пишущим методом или с телом и вызов GraphQL, по которому не ясно, что это query, в том числе query, к которому shell
  дописывает текст переменной (`'query { … }'$MORE`); переменная как значение внутри query допустима;
- `curl`, `wget` и веб-команды PowerShell, когда они пишут в github.com.

worfy находит их и внутри других команд: в `$(…)`, `bash -lc`, here-document, отданном shell, `find -exec`, `cmd /c`,
присваивании или блоке PowerShell. Команда, которую он не может прочитать, например с вложенностью больше восьми уровней,
ждёт так же, как запись.

Чтение идёт без вопроса: `gh pr view`, `gh pr list`, `gh pr diff`, `gh pr checkout`, `gh api` с GET, `git fetch`. Команда
читается как текст: script репозитория, который внутри запускает `gh` или `git push`, не виден, как и запись через MCP
server. Codex на Windows не говорит, какой shell выполняет команду, поэтому там она читается и как PowerShell, и как Bash
и ждёт, если запись находит хотя бы одно из чтений. PR появляется, только если его просит prompt и владелец разрешил push.

Run, на запрос которого никто не ответил, кончается Needs you: «Bash got no answer in 60 minutes», когда прошли 60 минут, и
«Bash stopped waiting before you answered», когда раньше кончился ход или Subagent, который спросил. Запрос, ещё открытый
в конце run-а, даёт «Bash waited for your answer when the run ended»: он тогда тоже кончается, если только его не задал
Subagent в фоне, карточка которого ждёт в Session дальше. Если до истечения 60 минут вы прервали ход или ход упал, run
кончается по этой причине.

**Run закрывает только свой Attention item.** Item закрывается, когда вы отвечаете на запрос, когда run кончается с Error,
Timed out или Interrupted и когда worfy продолжает run после перезапуска: запрос, заданный до перезапуска, уже никого не
ждёт, а следующий открывает item снова. Item run-а, который кончился Needs you, остаётся, пока вы его не закроете, или 14
дней, что бы ни делали следующие run-ы Schedule, как и item о самом Schedule, например Missed. Два run-а одного дня,
которым обоим нужны вы, дают два item-а.

**Background task-и держат run.** Если ход кончился, а у Session ещё есть живые background task-и (Subagent или команда,
которой агент не дождался), run идёт дальше, и после ошибки тоже: worfy ждёт эти task-и и ход, который начинает конец
task-и, и конец этого хода оценивается снова. Когда task-ов не осталось и за 2 минуты такого хода нет, run кончается так
же, как его последний ход. Task, которая кончилась ещё во время хода, тоже может начать ход после него, поэтому и тогда
run ждёт те же 2 минуты; ход, в котором не шло ни одной background task, кончает run сразу. worfy считает task-и так же,
как для [Autopilot](autopilot.md) ([ADR-0029](../../adr/0029-autopilot-waits-for-background-tasks.md)). Task, которая не
кончается никогда, держит run до его 2 часов. На Codex background task-и — это Subagent-ы, которые работают дальше после
хода; конец такого Subagent-а хода там не начинает, поэтому run кончается вместе с последним из них, без этих 2 минут.

**Run можно взять на себя.** Session run-а становится вашей, и run кончается Needs you, в трёх случаях:

- вы прервали её ход («its turn was interrupted»);
- сообщение, которое вы написали во время хода, ещё ждёт в очереди, когда ход кончается («you wrote in its Session»): оно
  уходит, когда Session стала вашей, и агент отвечает на него там. Если этот ход упал, причина называет и сбой, а сообщение
  к агенту, который остановился, ждёт **Send queued**. Так же ждёт сообщение к агенту, который отказывает в передаче
  Session или не отвечает на неё минуту: оно остаётся в очереди, удержанное, и более поздний ответ ни отправляет его, ни
  добавляет второго. Ваш Interrupt в эту минуту тоже его удерживает. Сообщение, которое вы написали в эту минуту, ждёт
  так же. Если worfy за это время закрылся, после старта
  сообщение снова в очереди той же Session, удержанное, по правилам [Sessions](sessions.md);
- вы написали, пока run ждёт свои background task-и: task-и продолжаются в вашей Session.

Worktree остаётся, следующая дата свободна сразу, а run, который вы взяли на себя, не считается сбоем для паузы после
трёх. Interrupt самого worfy по истечении 2 часов ничего не отдаёт: Session закрывается, и сообщение, которое ждёт в её
очереди, пропадает вместе с ней.

Текст Schedule и то, что worfy шлёт run-у, который продолжает после перезапуска, — собственные сообщения worfy, а не ваши.
Агент, который умер до первого хода, кончает run с Error, и это сбой для паузы после трёх; notice в Session говорит, что
сообщение не отправлено снова.

**После run-а.** Needs you отдаёт Session человеку как есть, в её worktree, с её background task-ами и очередью: её
approval policy закрывается, режим разрешений — тот, что у её Node, и дальше это обычная Session, а не scheduled run. У
процесса агента ещё остаются переменные run-а без человека (`WORFY_SCHEDULED_RUN`, `WORFY_UNATTENDED`), по которым guard
Harness-а отказывает в push на Codex и никого не спрашивает на Claude Code. Поэтому ваше первое сообщение в Session
уходит в новый процесс без них, который продолжает тот же разговор; сообщение ждёт, пока старый процесс не вышел, не
больше примерно 8 секунд. Пока ещё живы background task-и run-а, отвечает старый процесс со своими ограничениями, и
строка в чате говорит об этом; новый запускает ваше первое сообщение после их конца. Task, которая только что кончилась,
ещё должна отдать свой отчёт: ваше сообщение ждёт в очереди, пока агент не ответит на отчёт, или 30 секунд, если отчёт не
пришёл, и строка в чате говорит об этом. Две task-и дают два отчёта, один за другим. Task Codex отчёта не даёт, и
ваше сообщение уходит сразу. Сообщения, удержанные в очереди,
остаются удержанными: ваше проходит мимо них само. Сообщение, которое вы отпустили через **Send queued**, считается
вашим. Пока Session не ваша, ничего не меняется. Её папка временных файлов (`TMPDIR`) остаётся, пока эта Session не
закроется и её процесс не выйдет. Любой другой конец закрывает процесс Session и удаляет эту папку; её Node остаётся.
То, что осталось от таких папок после выхода или падения, удаляется при следующем старте worfy, кроме папки run-а,
который продолжается ([Перезапуск worfy](#перезапуск-worfy)); worfy удаляет только папки, которые сделал для run-а.
Worktree без правок, без новых или игнорируемых файлов и без commit-ов сверх базы удаляется вместе с веткой. Любой
другой worktree остаётся, и строка истории говорит «worktree kept»; остаётся и тот, где commit сделан на detached HEAD,
который не держит ни ветка, ни tag. Чистый worktree остаётся и тогда, когда в нём работает другая Session, например та,
которую вы открыли через «Fork from here» в Session run-а: worfy к нему не возвращается, поэтому удалите его через
Remove worktree, когда закроете ту Session. Ветку с commit-ами worfy не удаляет никогда, даже когда её строка уходит за 50.

**Remove worktree** в такой строке сначала спрашивает: «Remove the worktree <папка>? Its uncommitted changes are lost;
the branch <ветка> stays if it has commits.» с кнопками Cancel и Remove. Remove удаляет папку вместе с незакоммиченными
правками (`git worktree remove --force`, который забывает этот один worktree и тогда, когда папки уже нет) и удаляет
ветку, только пока она указывает на базу run-а; ветка с commit-ами остаётся, и её имя остаётся в строке. Остаётся и
ветка, которую git числит за worktree по другому пути, если тот перенесли через `git worktree move`. `<Project>` ниже —
тот, в котором шёл run. Remove получает отказ, и отказ остаётся в диалоге, для run-а, который ещё идёт, для worktree, в
котором ещё работает живая Session (Needs you отдал её человеку), для run-а, Session которого ещё ждёт сообщение,
написанное вами до перезапуска, во время run-а или когда Session уже была вашей (сначала откройте её через **Continue** на
её Node, см. [Перезапуск worfy](#перезапуск-worfy)), для run-а, о котором worfy сейчас не может прочитать, ждёт ли такое
сообщение, для папки вне `<Project>/.claude/worktrees/schedule-…` или ветки вне `schedule/`, и для
worktree, чей HEAD не держит ни одна ветка (detached HEAD с commit-ами или rebase, остановленный на полпути): сначала
положите эти commit-ы на ветку. Диалог run-а [над несколькими репозиториями](#project-над-несколькими-репозиториями)
называет всё, что удалится. Кнопка есть только в окне этой Machine: канал `local`.

#### Project над несколькими репозиториями

Папка такого Project-а сама не git-репозиторий: репозитории в ней называет его Profile. Run работает во всех, а
[редактор](#редактор) и карточки чата говорят до Accept, какие это. Ту же проверку run делает снова на старте:
репозиторий, которого к тому времени нет, делает run Error-ом.

- **Worktree в каждом.** `<Project>/.claude/worktrees/schedule-<slug>-<YYYYMMDD-HHmm>` тогда простая папка, а worktree
  репозитория `apps/web` лежит в ней по пути `apps/web`. Session стартует в простой папке, поэтому соседи лежат рядом
  так же, как в Project-е. Имя ветки одно во всех репозиториях, и имя, занятое в одном из них, получает `-2` во всех.
  База (основная ветка каждого, а не `worktree.base` из Profile), fetch и «offline» у каждого репозитория свои; строка
  говорит «offline», когда offline хотя бы один.
- **Всё или ничего.** Если сбой в одном репозитории, run не стартует, уже сделанные для него worktree-ы и ветки удаляются, а
  строка — Error, который называет репозиторий. Так же отказывают репозиторию вне папки Project-а, за ссылкой, внутри
  другого из списка или указанному дважды. Profile, который не называет ни одного репозитория, — это «Project not found» и
  пауза Schedule; Profile, который не удалось прочитать, в том числе когда нет самого script-а, — Error.
- **Корни** — worktree-ы, папка временных файлов и scratchpad; простая папка над worktree-ами корнем не является. Push
  оценивается по репозиторию, из которого он уходит: в его основную ветку — отказ, в любую другую — ждёт владельца.
- **Инструкции Project-а.** Claude Code ищет `CLAUDE.md` и в папках выше своей и так находит файл папки Project-а. Codex выше папки без git не
  смотрит, поэтому run на Codex получает копию `AGENTS.override.md` и `AGENTS.md` Project-а (`CLAUDE.md`, если `AGENTS.md`
  нет). То, что Claude Code привязывает к самой папке Project-а, до run-а не доходит: её `.claude/settings.json`, Claude
  memory Project-а и server-ы, добавленные там через `claude mcp add`.
- **После run-а** каждый worktree проверяется сам по себе: чистые удаляются вместе со своими ветками, остальные остаются, а
  простая папка удаляется, когда в ней ничего не осталось. Пока в простой папке или в одном из worktree-ов работает другая
  Session, остаются они все. Remove worktree удаляет каждый оставшийся worktree, а потом
  файлы рядом с ними; тот, которому отказано, остаётся и назван с причиной, а остальные удаляются. Git-репозиторий,
  созданный в простой папке во время run-а, не удаляется никогда, как и ссылка, поставленная на место одной из её папок, и
  всё, что за ней.
- **Диалог Remove worktree** называет простую папку, каждый оставшийся в ней worktree и любой другой файл, который run там
  оставил, и говорит, что незакоммиченные правки и commit-ы, которые не держит ни ветка, ни tag, пропадут, а ветка
  остаётся в том репозитории, где у неё есть commit-ы. После отказа он называет только то, что осталось.
- **Перезапуск worfy** продолжает run, только когда все его worktree-ы на месте.
- PR относится к репозиторию, в котором открыт, и в [истории](#история) есть строка каждого репозитория.

#### Собственные skill-ы Project-а

Run на Claude Code получает частные skill-ы своего Project-а, в том числе [team reviewer](human-review.md)
`/human-review`, как Session с человеком; Autopilot и любая другая Session без человека их не получают
([ADR-0102](../../adr/0102-private-project-skills-in-profile-folder.md), её Amendment). Поэтому Schedule может каждый день
готовить черновики ревью, и ничего из них не уходит в GitHub, пока вы не отправите.

**Другие черновики лежат в последнем сообщении Session run-а**: его показывает Open Session в [истории](#история). Это
комментарий или issue и ревью, которое run не поставил в [Review mode](#ревью-pull-request-ов), как на Codex. Session на
Claude Code worfy говорит, что это сообщение должно содержать весь черновик: pull request, вердикт и каждый комментарий с
его файлом и строкой. То же для ревью, которое просит ваш prompt, а Review mode [принять не
может](#ревью-pull-request-ов). Отправляете их вы сами, руками. После run-а с исходом Done его worktree и временные файлы
удалены, поэтому Session продолжить нельзя: не просите её отправить черновик, а путь к файлу черновика в сообщении
никуда не ведёт.

worfy читает папку Profile на старте каждого run-а и ещё раз, когда продолжает его после перезапуска. Неудачное чтение run
не останавливает: он идёт без skill-ов, а его строка в [истории](#история) говорит «Without the project's skills:
<причина>». Run на Codex их не получает.

#### Ревью pull request-ов

Run на Claude Code, prompt которого просит ревью, ставит их в [Review mode](pr-inbox.md), как Agent review: worfy открывает
черновик ревью pull request-а на его head, и run пишет туда свои комментарии, итог и вердикт, который предлагает. Утром у
pull request-а есть chip **Review draft**; вы читаете, правите и отправляете ревью. Сам run ничего из него в GitHub не
пишет: это делает только ваш **Submit review**. Последнее сообщение run-а перечисляет, на что он сделал ревью и на что нет,
с причинами.

Run называет pull request, а решает worfy. Он читает pull request на GitHub под аккаунтом Project-а. worfy не начинает
черновик, если это ревью уже у кого-то есть, и run тогда ничего из него не пишет:

- у pull request-а есть ваш черновик ревью: любой, который вы начали, в том числе пустой, тот, который вы отправили, и
  черновик run-а, который вы изменили;
- его сейчас пишет или начинает Agent review;
- прошлый run уже делал ревью на том же commit-е, в том числе не закончил его, а для прошлого run-а того же Schedule — и
  когда вы удалили его черновик: Discard значит «не на этом commit-е». После новых commit-ов worfy открывает новый черновик
  на месте старого, если вы в нём не комментировали, не изменили и не остановили его и не отметили файл Viewed.

Новый черновик встаёт и на место законченного, даже если вы его ещё не прочитали: его комментарии были на строках прежних
commit-ов. Замена происходит, когда новое ревью начинается, поэтому run, который упал до первого комментария, не оставляет
ни старого ревью, ни нового; следующий run тогда начинает его снова. Просмотр черновика его не сохраняет: сохраняет
комментарий или отметка Viewed.

worfy совсем не может принять ревью в Review mode, когда pull request ваш собственный, закрыт или влит, из репозитория не
этого Project-а или на сервере GitHub Enterprise, когда GitHub не удалось прочитать и когда у Project-а нет папки Profile.
Если prompt просит такое ревью, run пишет его целиком в последнее сообщение.

Один run начинает не больше 10 ревью: у него 2 часа, а ревью занимает минут десять. Последнее сообщение называет
оставшиеся pull request-ы. Ни одна из этих причин run не кончает: он идёт к следующему.

**Ревью, которое ничего не нашло, — тоже ревью.** Run тогда пишет итог в одну строку и завершает черновик. Черновик, в
котором run ничего не оставил и который не завершил, — не ревью: worfy удаляет его в конце run-а, не считает его, и
следующий run может начать его снова. Если вы в этот момент читаете этот pull request в Review mode, вы продолжаете в
собственном черновике, с итогом и комментарием, которые набирали.

**Можно вмешаться, пока run пишет.** **Stop**, **Take over**, ваш комментарий и **Discard** кончают запись только этого
черновика; уже написанные комментарии остаются, кроме случая Discard, а run идёт дальше с другими pull request-ами.
Review mode говорит об этом, пока run пишет: «your first comment stops it, and the review is yours.»

**Ни один черновик не остаётся «being written».** Конец run-а с любым исходом кончает его черновики: после Done они
закончены, после любого другого конца — «Agent stopped» с комментариями, написанными до этого. Run, который worfy
продолжает после перезапуска, продолжает и свои черновики, кроме тех, что вы за это время остановили, изменили или
отправили. Если run не продолжен, они останавливаются при старте worfy. Черновик, который не читается как раз в конце
run-а, worfy пробует прочитать около 5 секунд; тот, что не читается дольше, показывает «Agent stopped» в следующий раз,
когда его читает Review mode.

Обо всех говорит одно уведомление: «Done in shop. 3 review drafts wait for you in Review mode». Щелчок по нему открывает
первый из них в виде Pull requests; на Linked machine он открывает Session run-а. Ревью, которое вы отправили, пока run
шёл, не считается. Run, который кончился иначе, добавляет число к уведомлению, которое шлёт и так, и щелчок по нему
открывает Session.

**При выключенном «Read pull requests from GitHub»** в настройках Project-а черновики всё равно создаются. Вид Pull requests
тогда говорит, что pull request-ы не читаются, и не показывает ни одного, поэтому chip-а в списке, по которому черновик
можно найти, нет: к нему ведут ссылки в истории, уведомление и поиск `owner/name#41`.

#### Время

- Дата запускается в свою минуту, без случайной задержки. Schedule-ы одной минуты стартуют друг за другом.
- Run-ы одного Schedule не пересекаются: дата, которая пришла, пока идёт прошлый run, получает «Skipped: previous run
  still in progress» и без catch-up.
- Run идёт не дольше 2 часов от первого старта, вместе с ожиданием своих background task-ов. Потом worfy прерывает его
  ход и через минуту останавливает Session, если
  ход не кончился: Timed out.
- Три run-а подряд с исходом Error или Timed out ставят Schedule на паузу «after 3 failed runs». Done, Needs you и
  Interrupted прерывают серию; строки Skipped и Missed в неё не входят и её не прерывают. Resume начинает счёт заново:
  run-ы, которые кончились до него, больше не считаются.
- **Сбой git-сервера в эти три не входит.** В истории это Error, с причиной и уведомлением, но серию он не продолжает и
  не прерывает, поэтому ежечасный Schedule идёт дальше сам, когда сервер вернулся. Сбой — это ответ 5xx или 429 или
  соединение, которое сервер оборвал, по словам git. Отказ считается: нет прав, нет такого репозитория, не подходит host
  key. Считается и то, чего worfy не может сказать наверняка: истёкший сертификат, сбой, о котором сервер сказал другими
  словами, и git-команда, которую worfy остановил на её пределе, пока она молчала. За таким молчанием может стоять
  сервер, который не отвечает, а может credential helper или ssh agent, который ждёт вас, и само это не пройдёт. Строка
  называет шаг и ожидание, но никогда аргументы: «git fetch did not answer in 2 minutes and was stopped (it may have
  waited for a credential helper or a key)». В Project-е над несколькими репозиториями run считается, если какой-то
  репозиторий упал по другой причине.
- Project на паузе ([Projects](projects.md)) не стартует run-ов своих Schedule-ов в их даты, catch-up тоже: «Skipped:
  Project is paused». Run now идёт.
- Пока идёт run, worfy не даёт Machine уснуть; между run-ами — нет.

#### Сон и закрытый worfy

При старте worfy и при пробуждении Machine даты, прошедшие с последней обработанной, обрабатываются по одному разу. Если
самая поздняя из них не старше 6 часов, она получает один catch-up run («Catch-up for 07:40»), а остальные — одну строку
«Missed (N)». Если старше, даты получают одну строку «Missed (N)» и Attention item, и run не стартует. Причина — «worfy
closed» после старта и «computer asleep» после пробуждения; даты, которые worfy приходится пробовать снова, сохраняют
причину, найденную для них первой.

Дата, у run-а которой ещё нет строки, когда worfy закрывается (она ждёт run перед ней, или её проверки ещё идут), при
закрытии получает «Missed (1)», worfy closed, и catch-up потом нет. Если проверки успели кончиться до того, как worfy
ушёл, строка run-а встаёт на место этой: у даты в истории одна строка. Дата, которую worfy не смог обработать (её историю
или её строку не удалось прочитать или записать), остаётся необработанной, и worfy пробует её снова через минуту.

Если часы Machine спешили и их перевели назад, даты после исправления снова запускаются в своё время: worfy замечает это в
пределах часа. Дата, run которой уже был по неверным часам, второго не получает; та, что по этим часам была только Skipped
или Missed, запускается, когда приходит её время. Если часы какое-то время отставали и их исправили, не запускается ни одна
дата, которая раньше создания или возобновления Schedule или которую он уже обработал. Это верно и тогда, когда часы сначала
спешили, а потом отстали. Schedule, созданный, пока часы отставали, и уже имевший по ним run, не запускается за часы,
через которые перескочило исправление. Пока часы отстают, worfy не может узнать, что они неверны: дата, которая по ним
приходит, запускается, если в истории нет её run-а.

Дата, которая приходит, пока worfy закрывается, при выходе или Update, не запускает run и остаётся необработанной: catch-up
для неё делает следующий старт. Run now в эти секунды получает отказ: «worfy is quitting: the run did not start». Run, у
которого прошли
его 2 часа, прерывается и тогда.

#### Перезапуск worfy

Run, который оборвал перезапуск worfy, после старта продолжается сам по правилам
[ADR-0108](../../adr/0108-work-continues-after-a-restart-of-worfy.md): обрыв меньше часа назад, не больше двух раз за час,
его 2 часа не истекли, его Project не на паузе. Он идёт дальше под тем аккаунтом Vendor-а, который записан в его строке;
run, Project которого к этому времени на другом аккаунте, не продолжается
([ADR-0125](../../adr/0125-session-keeps-its-vendor-account.md)). Иначе исход — Interrupted, с уведомлением. Run, который
ждал свои background task-и, обрывается так же: task-и умерли вместе с worfy, и агент продолжает с этого места. Его папка
временных файлов на месте, какой её оставил выход; run, который кончается Interrupted, её теряет. Всё это идёт по
Project-у, в котором шёл run, и по Vendor-у, на котором он начался, и тогда, когда у его Schedule к этому времени другие;
для строки, записанной до того, как worfy стал записывать Vendor, берётся тот, который у Schedule сейчас.

Сообщение, которое вы написали в Session во время хода и которое ещё ждало в очереди, когда worfy ушёл — выход, Update
или падение, на Claude Code или Codex, — не теряется и никогда не уходит дважды. Если run продолжается, сообщение снова
в очереди, и run кончается так же, как без перезапуска: «you wrote in its Session», Session ваша, и только тогда
сообщение уходит. Если run не продолжается или уже кончился, ничего не отправляется: Node Session показывает
«Interrupted by restart», а его **Continue** открывает Session как вашу, в worktree run-а, с сообщением, удержанным до
**Send queued**. Оно ждёт там сколько угодно перезапусков, и у Node в архиве тоже; Node, который вы удалили, забирает
его с собой. Если там же ждёт и сообщение в Session, которую вы открыли на этом Node, **Continue** отдаёт обе очереди,
удержанными; первой стоит очередь той Session, которая была активна раньше, чаще всего это очередь run-а. Если до второй
из них worfy доходит только после того, как вы нажали **Continue**, эта очередь приходит в открытую Session тогда, тоже
удержанной, и встаёт перед тем, что там уже есть, а всё, что там есть, удерживается вместе с ней до **Send queued**.
Session, которую вы открыли на этом Node до того, как worfy вернул сообщение, получает его сразу, удержанным. Пока сообщение ждёт,
worktree run-а, который кончился к уходу worfy, остаётся. От картинки сохраняется только имя, как в любой Session
([Sessions](sessions.md)).

Пока система не даёт worfy прочитать файл с этими сообщениями (`live-sessions.json`), он не знает, ждёт ли какое-нибудь из
них. Run, который оборвал перезапуск, ждёт файл три секунды. После этого он не продолжается: исход — Interrupted. Worktree
run-а остаётся, и у того, который уже кончился, тоже, а Remove worktree получает отказ с путём этого файла. Если worfy
смог прочитать файл позже, не перезапускаясь, сообщение из него получает свой **Continue** при следующем старте, и отказ
об этом говорит ([Storage и диагностика](storage-and-diagnostics.md#behaviour)).

Если последняя task кончилась до выхода и worfy только ждал свои 2 минуты хода после неё, run уже кончился: он кончается
так же, как его последний ход. Падение worfy в эти 2 минуты его обрывает. Его дата обработана до старта,
поэтому второго run-а у неё не бывает.

Run, который кончился, никогда не Interrupted, как бы worfy ни ушёл: выход, Update или падение. Чем он кончился,
записывается в его строку в момент конца, до того как worfy ждёт процесс его Session (до 9,5 секунды), git и черновики
ревью. Пока это не сделано, история показывает Running. Если worfy ушёл раньше, следующий старт доделывает остальное:
чистый worktree удаляется, черновики кончаются, — и та же строка получает исход, который был у run-а, с его собственным
уведомлением, если у этого исхода оно есть. Session не продолжается. Run, у которого прошли 2 часа и ход которого
прерывается, пока worfy закрывается, тоже кончился: Timed out. Прежде чем следующий старт удалит worktree run-а на Claude
Code, он ждёт прежние процессы Session и останавливает те, что остались от worfy, как и для run-а, который продолжается; ни
другой Schedule, ни дата этого не ждут. Если такой процесс остаётся или Session запущена другой программой, worktree
остаётся: «worktree kept». Прежний процесс run-а на Codex не ищется. У обоих Vendor-ов worktree, в котором вы открыли
Session, остаётся. Worktree, который git успел удалить, пока worfy уходил, больше не называется, а его ветка удаляется,
если у неё нет commit-ов сверх базы. «Restart when idle» ждёт идущий run от его даты до тех пор, пока всё это не сделано
([Updates](updates.md)).

**Полный диск.** Если worfy не может записать, чем кончился run, он пробует снова через 5 секунд, потом каждый раз через
вдвое большее время, до 10 минут, пока строка не записана или worfy не закрыт. До этого история показывает Running, а
уведомление приходит вместе со строкой, один раз. Если worfy закрывается раньше, он ещё раз пробует записать, чем кончился
run, и о run-е сообщает следующий старт. Сразу сообщается только о run-е, у которого на диске нет вообще никакой строки.
Эти попытки не задерживают ничего: ни дату, ни другой Schedule, ни Update, ни выход. Сама дата запускает свой run, только
когда worfy может отметить её на диске обработанной; до этого она остаётся необработанной. Если диск был полон уже к концу
run-а и остаётся полным при выходе worfy, на нём ничто не говорит, что run кончился, и следующий старт считает его
оборванным.

#### Сбои и что видит пользователь

Таблица spec-а Epic-а так, как её держит код. «Attention item» — пункт источника `schedule` в ядре внимания Assistant-а,
в Project-е Schedule или в области Machine, если Project-а больше нет.

| Случай | Что делает worfy | История | Attention item | Уведомление |
|---|---|---|---|---|
| Machine спала или worfy был закрыт, последняя дата не старше 6 ч | Один catch-up run за последнюю дату | Catch-up for HH:MM; Missed (N−1), если дат было больше | — | — |
| Последняя пропущенная дата старше 6 ч | Run-а нет | Missed (N) | Да | — |
| worfy закрыт посреди run-а, вернулся в течение часа | Session продолжается (ADR-0108) | Исход по концу | —; item его открытого запроса закрывается | — |
| worfy закрыт посреди run-а дольше часа | — | Interrupted | —; item его открытого запроса закрывается | Да |
| worfy уходит, пока run, который кончился, ещё закрывается | Следующий старт убирает оставшееся; worktree, в котором кто-то работает, остаётся | Исход, который был у run-а | По этому исходу | По этому исходу |
| Дата приходит, пока worfy закрывается | Run-а нет; catch-up делает следующий старт | Catch-up for HH:MM | — | — |
| Конец run-а нельзя записать (полный диск) | worfy пробует снова, пока не запишет; если worfy закрылся раньше, это делает следующий старт | Running, потом исход, который был у run-а | По этому исходу, один раз | По этому исходу, один раз |
| worfy закрывается раньше, чем у run-а даты появилась строка | Run-а нет, catch-up потом нет | Missed (1): worfy closed | — | — |
| Windows, окно закрыто, фон выключен | worfy завершается — как «worfy closed» | Missed или Catch-up | Если больше 6 ч | — |
| Limits на пороге или выше | Run-а нет | Skipped: Limits (окно и его доля) | — | — |
| Limits отказывают ходу run-а | Ход стоит | Needs you, в конце хода | Да | Да |
| Окно кончается посреди run-а, и ход оплачивает extra usage | Run идёт дальше | Исход по концу | — | — |
| Прошлый run ещё идёт | Run-а нет | Skipped: previous run still in progress | — | — |
| Project на паузе | Run-а нет; Run now идёт | Skipped: Project is paused | — | — |
| Run дольше 2 часов | Interrupt, потом остановка | Timed out | — | Да |
| Run кончается Done с черновиками в Review mode | Его черновики закончены | Done; pull request-ы, на которые он сделал ревью | — | Да, одно на run |
| Ход кончается при живых background task-ах или одна из них кончилась в нём | Run ждёт их и ход после них, в пределах своих 2 часов | Исход по концу | — | — |
| Человек прерывает ход или пишет в Session | Session теперь его, worktree остаётся | Needs you | Да | Да |
| Запрос в park | Ждёт до 60 минут | Needs you, если ответа не было | Да | Да |
| Агент умер до первого хода | Чистый worktree удаляется | Error | — | Да |
| Project удалён из worfy, его папки нет или это ни git-репозиторий, ни папка, Profile которой называет репозитории | Schedule встаёт на паузу «Project not found» | Skipped: Project not found | Да, в области Machine, если Project-а больше нет | Да |
| Модель недоступна | Run-а нет | Skipped: model not available | Да | Да |
| Prompt, Project, Vendor или модель поменялись без Accept | Needs Accept | Skipped: consent lost, один раз до следующего Accept | Да | Да |
| Сбой worktree (из нескольких репозиториев — любого) или старта Session | Уже сделанные worktree-ы удаляются | Error (причина) | — | Да |
| Три сбоя подряд | Schedule встаёт на паузу | — | Да | Да |
| До сервера `origin` не достучаться | Worktree от локальной ветки | Строка говорит «offline» | — | — |
| Основную ветку на сервере переименовали, а Profile ветку не называет | Worktree от новой | — | — | — |
| Ветки из Profile (`worktree.base`) на сервере нет | Run-а нет | Error (ветка) | — | Да |
| Сервер отказывает в ветке | Run-а нет | Error (ветка и причина от git) | — | Да |
| GitHub отказывает и аккаунту Project-а, и вашему логину, или у gh нет логина аккаунта, а вашему отказано | Run-а нет | Error (репозиторий, аккаунт, что сделать и причина от git) | — | Да |
| Сервер сбоит | Run-а нет; в три сбоя не входит | Error (ветка и причина от git) | — | Да |

Пояснения к таблице:

- **Модель недоступна.** Только для Codex и только пока в worfy идёт Session Codex: id сверяется с её `model/list`.
  Иначе id берётся таким, как его хранит Schedule, и модель, которую Vendor не принимает, даёт сбой в Session. Поле Model —
  точный id, набранный текстом, поэтому псевдонима, который worfy разрешал бы заново перед run-ом, у Schedule нет.
- **До сервера не достучаться.** Нет сети, нет такого host-а или там никто не отвечает: чтобы это узнать, worfy открывает
  соединение. Строка истории говорит «offline».
- **Attention item-ы.** Встроенная Duty Assistant-а Waits for you показывает пункты источника `schedule`, все виды, с
  Open; Open ведёт в Project Schedule-а.
- Уведомление называет Schedule (в заголовке) и Project, но никогда не текст prompt-а. Оно приходит и при выключенном
  Assistant-е.

#### На Linked machine

Окно на Linked machine показывает Schedule-ы той Machine из видимых ему Project-ов, под строкой «Schedules run only on
<name> while worfy is open there and that machine is awake.» В нём нет New schedule, Edit, Run now, Resume и Delete. При
Full access у карточки есть Pause, и пауза читается «Paused from <эта Machine>»; Resume — только на Machine самого
Schedule. При Read only Pause нет. History открывается при любом уровне. Schedule Project-а, который хранится только на
своей Machine, не показан, как и run, который шёл в таком Project-е до переезда Schedule. В prompt-е и в причинах
истории, в том числе почему run шёл без skill-ов Project-а, на месте значений, которые скрывает Masking,
стоят placeholder-ы ([Masking](masking.md)); имя Schedule идёт как есть. Уведомление run-а, у которого есть Session,
уходит на Linked machine-ы как заметка этой Session ([Link](link.md)).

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

**Часы, которые перевели.** Отметка «обработано» — это время, и часы, которые спешили, оставляют её в будущем. Планировщик
сравнивает часы Machine с часами, которые никто не переводит, при каждой своей проверке (не реже раза в час, пока есть
Schedule не на паузе) и при каждой правке Schedule. Разница, если она больше минуты, и есть то, на сколько часы перевели:

- Назад: отметка из будущего возвращается к последней проверке, поэтому дата между ними не теряется. Какие даты уже имели
  свой run, говорит история. В ней 50 строк, поэтому Schedule, у которого по неверным часам прошло больше run-ов, может
  повторить самые старые из них.
- Вперёд: Schedule сохранил отметку, которая была у него раньше, и получает её обратно, когда новое время её прошло. Он
  сохраняет её, когда часы перевели назад, и когда обрабатывает первую дату после старта worfy или после скачка вперёд: с
  этого момента часы могли быть неверны. Не запускается ни одна дата, которая по новому времени раньше последнего щелчка
  человека по этому Schedule (Create, Accept, Resume, другое правило). Отметка Schedule, по которому щёлкнули, пока часы
  отставали, сдвигается вместе с часами. Если часы потом перевели назад, ошибкой был скачок, и пропущенные так даты ещё
  впереди, кроме тех, что прошли, пока у Schedule шли run-ы по спешившим часам: эти run-ы стоят за них. Щелчок до старта
  worfy не сдвигается: на сколько часы тогда ошибались, неизвестно. В сомнительном случае worfy ничего не запускает:
  часы, которые за несколько часов ошиблись несколько раз по-разному, могут оставить дату и без run-а, и без строки. То же
  может быть после сна компьютера, пока часы спешили.
- При старте ничто не говорит, на сколько часы перевели. Отметка из будущего возвращается к текущему времени, а
  сохранённая, время которой прошло, снова действует. Поэтому, если часы спешили, их исправили, а worfy потом закрыли и
  открыли уже после времени этой отметки, даты до неё не получают ни catch-up, ни строки «Missed».

**Отказ Limits в run-е** определяется в конце хода, той же проверкой, что у Autopilot ([Что считается
отказом](autopilot-faults.md#how-it-works)). Claude Code сообщает о кончившемся окне `rejected` и тогда, когда ход
оплачивает extra usage, поэтому одно это сообщение ничего не говорит о run-е.

**Worktree на каждый run** (исключение ADR-0005 для Schedule-ов): run никогда не трогает рабочую копию и ветку
пользователя. worfy делает и удаляет только свои worktree-ы и ветки `schedule/*` и удаляет их, только когда в них ничего
нет.

**Своя approval policy run-а** ([ADR-0098](../../adr/0098-approval-policy.md), её Amendment для scheduled run-ов): корни —
собственные папки run-а, остальная папка данных worfy — hard deny, у `git push` и `gh pr create` нет правила allow.
На Claude Code hook на каждом вызове shell находит то, что пишет в GitHub, и сначала спрашивает policy: на hard deny отказ
сразу, всё остальное ждёт владельца. На Codex guard hook Harness-а спрашивает ту же функцию: Harness работает на обычном
Node, поэтому `scripts/build-scheduled-rule.mjs` собирает функцию в один его модуль, а test красный, если модуль не
совпадает с тем, что даёт исходник приложения. Частные skill-ы Project-а Session получает только вместе с этим hook-ом.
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
| Run в Project-е над несколькими репозиториями: его worktree-ы, их удаление, инструкции для Codex | `src/main/schedules/repositories.ts` |
| git под аккаунтом GitHub Project-а | `src/main/github/account-git.ts`, `src/main/github/git-access.ts`, `src/main/github/account-git-app.ts` |
| Ветка, которую называет Profile; на месте ли сервер `origin` и не сбоит ли он | `readBaseBranch` и `basePlaces` в `src/main/schedules/repositories.ts`; `src/main/schedules/reach.ts` |
| Строка про MCP tools у run-а на Codex | `codexToolsLine` в `src/shared/schedules/acceptance.ts` |
| Называют ли два пути одну папку run-а | `src/main/schedules/same-folder.ts` |
| Approval policy run-а, его push и другие его записи в GitHub | `src/main/schedules/approval.ts`, `src/main/vendors/claude/push-guard.ts`, `scheduledRunCommand` в `src/main/agent/product-guard.ts`; на Codex — `harness/hooks/guard.mjs` с `harness/lib/scheduled-run-command.mjs` |
| Черновики ревью run-а: что он может назвать, предел 10, их конец | `src/main/schedules/reviews.ts`; сами черновики — `startForRun` в `src/main/github/pr-review-draft.ts`, `src/main/github/pr-review-agent.ts` |
| Tool `review_draft_start` и что о нём говорят Session; script, которым она пишет | `src/main/mcp/review-server.ts`, `src/main/mcp/agent-instructions-review.md`; `harness/bin/pr-review-draft` |
| Что Session run-а говорят о её последнем сообщении | `SCHEDULED_RUN_INSTRUCTIONS` в `src/main/vendors/claude/options.ts` |
| Частные skill-ы Project-а у run-а и их имена для Assistant-а и редактора | `src/main/schedules/skills.ts`, `codexSkillsLine` в `src/shared/schedules/acceptance.ts` |
| Attention item-ы и уведомления | `scheduleAttention` в `src/main/assistant/core/sources.ts`, `notifySchedule` в `src/main/notify.ts` |
| Session на Canvas | `src/main/agent/node-sessions.ts` |
| Перезапуск посреди run-а | `src/main/agent/continuity.ts` |
| Windows: фон, login item, tray | `src/main/schedules/tray.ts`, `src/renderer/settings/GeneralSection.tsx` |
| Linked machine | Метки каналов в `src/shared/ipc/schedules.ts`, фильтр в `src/main/ipc/schedules.ts` |

Основные test-ы: `test/unit/schedule-scheduler.test.ts`, `test/unit/schedule-run-outcome.test.ts`,
`test/unit/schedule-run-model.test.ts`, `test/unit/schedule-run-lines.test.ts`,
`test/unit/schedule-approval-roots.test.ts`, `test/unit/schedule-windows-background.test.ts`,
`test/unit/schedule-skills.test.ts`, `test/unit/product-guard.test.ts`, `test/unit/scheduled-rule-build.test.ts`,
`test/contract/scheduled-run-writes.test.ts`, `test/contract/schedule-accept-place.test.ts`,
`test/contract/schedule-worktree.test.ts`, `test/contract/git-under-project-account.test.ts`,
`test/contract/schedule-base-branch.test.ts`,
`test/unit/schedule-reach.test.ts`, `test/contract/schedule-several-repositories.test.ts`,
`test/unit/schedule-several-approval.test.ts`, `test/unit/schedule-several-lines.test.ts`,
`test/contract/schedule-claude-push.test.ts`, `test/contract/schedule-run-handover.test.ts`,
`test/contract/schedule-codex-start.test.ts`, `test/contract/schedule-tray-wiring.test.ts`,
`test/contract/schedule-review-drafts.test.ts`, `test/contract/schedule-review-tool.test.ts`,
`test/contract/schedules-linked.test.ts`, `test/e2e/schedules-missed.spec.ts`, `test/e2e/schedules-linked.spec.ts`.
