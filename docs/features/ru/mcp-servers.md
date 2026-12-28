# MCP servers of a Session

> Перевод [английской версии](../mcp-servers.md), commit `ddb31032`.

Один Feature. **MCP servers of a Session** — серверы, чьи tool-ы получает агент работающей Session: собственные серверы
пользователя (из его конфигурации, из `.mcp.json` Project-а или connector-ы claude.ai) и серверы worfy (`worfy-canvas`,
`worfy-browser`, `worfy-mind-map`, в run-е [Schedule](schedules.md#ревью-pull-request-ов) — `worfy-review`, и сервер plugin-а Harness). Эта
страница описывает chip «MCP n/m» в строке под полем ввода Session,
его popover, действия над сервером, подхват сервера, добавленного во время работы Session, серверы, которые Project не
разрешает, тот же статус в Project settings и строки [Integrations](integrations.md), которые включает Project. Какие
серверы Session получает при старте — на странице
[Sessions](sessions.md#how-it-works); Claude Code и Codex — на странице [Vendors](vendors.md). Если термины незнакомы,
начните с [Concepts](concepts.md).

## MCP servers of a Session

### Behaviour

#### Chip и его popover

- Chip «MCP n/m» стоит в строке под полем ввода Session view, в строке подсказки, сразу слева от context meter, одинаково
  у Session Claude Code и Session Codex, у Orchestrator-а и у Session Node. Он переехал туда из шапки Session, где стало
  тесно. n — серверы со
  статусом connected, m — все серверы Session, кроме не разрешённых в Project. Пока какой-то сервер упал, ждёт входа или
  не был запущен, chip берёт цвета blocked и значок предупреждения. Его нет, пока у main нет данных, у Session без серверов
  и у Product Session. Его tooltip называет счёт словами, затем сколько серверов упало, ждёт входа или не было запущено,
  затем сколько ещё не разрешено: «3 of 4 MCP servers connected: 1 failed. 2 more not allowed in this Project».
- Клик открывает popover над chip-ом, поверх поля ввода, с заголовком «MCP servers» и строкой «n/m connected». Popover
  остаётся в окне: его высота не больше места над chip-ом, строки сверх неё прокручиваются. У каждого сервера своя
  строка: имя целиком (имя, которое не помещается, переносится на вторую строку; кнопки строки уходят под имя, а не
  сжимают его), статус (connected, failed, needs auth, pending, disabled, not allowed, not started), число tool-ов, если Vendor его
  сообщил, ошибка словами Vendor-а и источник: claude.ai, user config, Project или worfy. Источник, которого worfy не знает
  по имени (`managed`, `enterprise`, `agent` или новый), показан как user config, а слово Vendor-а стоит в tooltip-е.
  Статус Claude Code, которого worfy не знает, показан как disabled, а слово Claude Code стоит в ошибке.
  У connector-а claude.ai из имени убрана приставка «claude.ai »: источник уже её говорит («claude.ai Example
  Notebook» показан как «Example Notebook»); полное имя — в tooltip-е имени, у каждой строки.
- Серверы, которые не запустились, стоят отдельной группой под серверами Session. Её заголовок один раз говорит почему:
  «Allowed in this Project, but Claude Code did not start them in this Session.» («it» для одного сервера),
  и справа в нём одна кнопка «Restart Session»; её tooltip говорит, что разговор
  сохраняется, и называет Vendor-а Session, который запустится снова. В строках группы — имя, статус и
  источник, без кнопок. Строки ошибки тоже нет, кроме случая, когда Restart сервер не запустит: тогда под строкой стоит её
  собственная причина (см. «Серверы, не разрешённые в Project» ниже). Когда в группе есть и такие серверы, и
  [Integration-ы](#integrations), включённые после старта, одной причины на все строки нет: заголовок — «Not started in this
  Session.», а под каждой строкой стоит её собственная причина.
- Серверы, не разрешённые в Project, стоят ниже отдельной группой «Not allowed in this Project».
- Пока в этой группе две строки с Allow или больше, справа в её заголовке стоит «Allow all». При одной такой строке «Allow
  all» нет: то же делает Allow самой строки. «Allow all» — единственная primary кнопка popover-а; Allow в строках —
  secondary.
- У строки по кнопке на каждое действие, которое предлагает для неё main; своих кнопок окно не добавляет. У строки
  собственного сервера worfy (`worfy-canvas`, `worfy-browser`, `worfy-mind-map`, `worfy-review`) нет Turn off for this
  Session; упавший такой сервер по-прежнему предлагает Reconnect. Пока действие идёт, кнопки
  его строки ждут, и «Allow all» и «Restart Session» тоже ждут. Отказ показывается toast-ом с названием действия, именем сервера и причиной, и
  причина остаётся в строке («Allow failed: …»), пока следующее действие там не удастся; строки после
  действия приходят в его ответе. Отказ «Allow all» или «Restart Session» остаётся вместо этого под заголовком их группы.
- Esc закрывает popover и не прерывает ход. Нажатие вне его, изменение размера окна и потеря окном фокуса тоже его
  закрывают.

#### Действия

| Кнопка | У какой строки | Что делает |
|---|---|---|
| Reconnect | failed; needs auth у Claude Code, а у Codex — где нет Sign in | Переподключает сервер в работающем процессе. У needs auth — после входа, сделанного в другом месте. |
| Sign in | needs auth, если Vendor может начать вход | Открывает страницу входа сервера в системном браузере и ждёт входа. |
| Turn off for this Session | connected, Claude Code, Session, за которой человек, не собственный сервер worfy | Перезапускает Session с тем же разговором без сервера. Строка остаётся, disabled, с Turn on. |
| Turn on | выключенный для этой Session | Перезапускает Session с тем же разговором, вернув сервер. |
| Allow | not allowed, Claude Code | Пишет сервер в список Profile и перезапускает Session с тем же разговором. |
| Allow all | заголовок «Not allowed in this Project», пока строк с Allow две или больше | Пишет все серверы группы в список Profile одной записью и перезапускает Session один раз. |
| Restart Session | заголовок группы not started, Session, за которой человек (Claude Code или Codex) | Перезапускает Session с тем же разговором, один раз на всю группу, чтобы Vendor Session запустился снова со списком. |

- **Перезапуск с тем же разговором.** Turn off, Turn on, Allow, Allow all и Restart Session завершают процесс Session и запускают новый, который
  продолжает тот же разговор, в той же Session. Идущий ход сначала прерывается, как Interrupt, и очередь придерживается.
  Session тем временем в `starting`, и то, что ей отправили, ждёт нового процесса. Если ход уже был, у Session тот же id;
  до первого хода продолжать нечего, и новый процесс начинает новый разговор под новым id. Своя кнопка Restart есть только у
  группы not started, в её заголовке.
- **Не пока идут фоновые задачи.** Конец процесса завершил бы и фоновые задачи Session (команды и агентов, которых Session
  запустила в фоне). В Session, за которой человек, пока идёт хоть одна из них, Turn off, Turn on, Allow, Allow all и
  Restart Session ничего не меняют: ход не прерывается, в Profile ничего не пишется, а ответ — причина («1 background task
  of this Session is still running, and a Restart would end it. Try again once it finishes.»), показанная как любой отказ.
  Задача, которая стартует, пока прерывается идущий ход или пока Allow пишет Profile, тоже сохраняет процесс; ход остаётся
  прерванным, а список, который Allow к этому времени записал, — записанным. Когда задачи кончились, та же кнопка работает,
  без нового чтения строк. Session Autopilot это правило не трогает: Allow там пишет список без перезапуска, как описано
  ниже.
- **Turn off for this Session** не меняет ни Profile, ни конфигурацию пользователя: новая Session снова получит сервер.
  Собственные серверы worfy (`worfy-canvas`, `worfy-browser`, `worfy-mind-map`, `worfy-review`) не выключаются никогда: у
  их строк нет Turn off, а Turn off такого сервера, если его всё же попросили, main отклоняет, ничего не перезапуская.
  Сервер plugin-а, который поставил пользователь, тоже показан с источником worfy, но Turn off у него остаётся.
- **Allow** пишет Profile через Harness, как окно Edit profile. Profile без списка получает список по умолчанию плюс это
  имя. Allow-ы одного Project-а идут по очереди, в какой бы из его папок ни работала Session: каждый читает список после
  предыдущей записи, поэтому Allow, нажатый сразу у многих серверов, записывает их все. Если между чтением и записью Allow
  список изменила другая запись (Edit profile, агент, редактор), Allow читает список снова и добавляет имя уже к нему, всего
  до трёх попыток. Если запись отклонена (список менялся при каждой попытке, Profile занят или Harness слишком старый),
  строка и toast называют причину, и Session остаётся как была. Пока процесс стартует после перезапуска от другого Allow,
  этот Allow ждёт его старта и перезапускает снова, только когда в новом процессе сервера нет. После перезапуска ответ
  ждёт, не дольше 10 секунд, пока сервер выйдет из pending, поэтому popover показывает его без нового хода. Если сервера
  нет и в новом процессе, ответ — ошибка: имя в списке есть, но Claude Code не запустил сервер в этой Session.
- **Allow all** отправляет одним вызовом имена строк группы, у которых есть Allow. main пишет их одной записью Profile, в
  той же очереди Project-а, что и Allow, добавляя имена, которых нет в списке, по порядку; затем один раз перезапускает
  Session, сколько бы имён ни было, и ждёт серверы, как Allow. Пока он идёт, кнопки Allow строк ждут. Отклонённая запись
  даёт причину в toast-е и в строке под заголовком группы («Allow all failed: …»), которая остаётся и после новых строк,
  до ответа следующего Allow all; Session остаётся как была. Если новому процессу недостаёт части серверов, ошибка
  называет их. В Session Autopilot он пишет Profile без перезапуска.
- **Sign in** в Session Claude Code открывает страницу, которую дал Claude Code, только http или https; callback на
  localhost и токен принимает сам Claude Code, worfy токена не видит. Действие кончается, когда сервер вышел из needs
  auth, не дольше 10 минут; сервер, который после входа упал, переподключается один раз. Connector claude.ai входит на
  claude.ai: действие кончается, как только страница открыта, а Reconnect нажимают после входа. Claude Code, который не
  умеет начать вход, предлагает только Reconnect, и строка, если у неё нет своей ошибки, говорит, где войти: «Sign in
  with /mcp in Claude Code in a terminal (a claude.ai connector: in its settings on claude.ai), then press Reconnect.».

#### Сервер, добавленный во время работы Session

Пользователь добавляет сервер в свою конфигурацию (`claude mcp add`), пока работает Session Claude Code. Открытие
popover-а даёт main подхватить сервер, который разрешает список Profile, в том же процессе, без перезапуска. Это бывает
только между ходами и только в Session, за которой человек: никогда во время хода, никогда в Session Autopilot и никогда
само после хода. Сервер, которого список не называет, вместо этого показывается в группе «Not allowed in this Project».
Подхватывает ли тот же шаг connector claude.ai, подключённый во время работы Session, пока не проверено: это ждёт живой
проверки владельца.

#### Серверы, не разрешённые в Project

- Session Claude Code в Project получает только серверы списка своего Profile
  ([ADR-0021](../../adr/0021-mcp-servers-allowlist-in-profile.md)), а отсечённые Claude Code не называет. worfy находит их
  своим query, query инвентаря MCP: Claude Code с настройками пользователя, но без списка Profile и без серверов worfy, и
  без единого сообщения, поэтому модель не вызывается. Он идёт при старте Session и при каждом открытии popover-а, в
  Session Autopilot тоже.
- Строка «not allowed» — сервер пользователя, не worfy и не plugin-а, которого список не называет, которого нет в Session
  и который не выключен для этой Session. Она предлагает Allow, а её число tool-ов, если инвентарь его знал, говорит, что
  Allow добавит к каждому ходу.
- Инвентарь называет и connector-ы claude.ai, а адрес каждого удалённого сервера (http, sse, connector claude.ai) хранит в
  main и никогда не кладёт его в строку, log или Journal. Claude Code разрешает сервер по имени, только когда в имени одни
  буквы, цифры, `_` и `-`, а в имени connector-а (`claude.ai <name>`) есть точка и пробел. Поэтому Session стартует со
  списком, где каждый разрешённый удалённый сервер, известный последнему ответу инвентаря, стоит по адресу, а остальные — по
  имени. Адрес записан как точные origin и путь, а если в нём есть query, за ними стоит `?*`, так что ни один token не
  попадает в аргументы процесса Claude Code. Сервер, выключенный для этой Session, запрещается и по имени.
- Строка «not started» — сервер, который список называет и инвентарь находит, но которого нет в Session: Claude Code его
  не запустил (удалённый сервер, найденный после старта Session, или подключённый после старта процесса). Она стоит в
  группе not started, считается в m и несёт chip статуса blocked, как failed; в Session, за которой человек, заголовок
  группы предлагает Restart Session. Её причина говорит, когда Restart поможет: «Found after this Session started: restart
  the Session to start it.» Сервер, который Claude Code не может разрешить ни по имени, ни по адресу (connector, для
  которого инвентарь не дал адреса), так и говорит и Restart не предлагает. Popover показывает такую причину под именем
  строки, когда строка не предлагает Restart и причина не повторяет слова заголовка; причина строки, которой Restart
  поможет, под ней не повторяется: её говорят заголовок и его Restart Session. В группе, где есть и Integration-ы, причина
  стоит под каждой строкой.
- Группа «Not allowed in this Project» кончается строкой «A claude.ai connector missing here cannot be allowed by its name:
  connect it on claude.ai, then open this list again.». Connector, который инвентарь находит, уже стоит в группе; строка —
  для того, которого он не находит. Его имя в списке Project-а ничего не даёт: Claude Code отбрасывает имя с точкой или
  пробелом, а worfy кладёт connector в список Session только по адресу, который дал инвентарь. Инвентарь запускается
  заново при каждом открытии popover-а, поэтому connector, который он тогда находит, встаёт в группу с Allow.
- У Session вне всех Project-ов списка нет: она не запускает инвентарь, и таких строк у неё нет.

#### В Autopilot

Набор серверов Session Autopilot фиксируется при старте Session, на Wave. Новых серверов она не подхватывает, Turn off у
её строк нет; Turn off, Turn on и перезапуск отклоняются. Reconnect и Sign in работают: они не меняют набор. Allow и
Allow all пишут Profile без перезапуска, и серверы появляются со следующей Wave. В popover-е Orchestrator-а, пока идёт Autopilot его
Project-а, строка с Allow говорит «Allow takes effect from the next Wave».

#### Codex

У Session Codex тот же chip и тот же popover, с такими отличиями:

- Codex показывает серверы пользователя как есть: ни одна строка не «not allowed», и Allow нет ни у одной, потому что
  список Profile к серверам пользователя в Codex не применяется. Сервер, который worfy отдал Session, — worfy, любой
  другой — user config, а сервер plugin-а Codex — user config со словом `plugin` в tooltip-е.
- Reconnect у упавшего сервера просит Codex перезагрузить его MCP-серверы. Sign in у сервера, которому нужен вход, — для
  HTTP-сервера: его страница открывается в системном браузере, и действие кончается, когда Codex говорит, что вход
  закончен. Неудачный вход показывает слова Codex; вход, не законченный за 10 минут, кончается ошибкой. Сервер, которому
  нужен вход и который не HTTP, получает Reconnect.
- Turn off и Turn on нет: у Codex нет способа выключить сервер только для одного thread-а. Открытие popover-а только
  читает список; worfy ничего не подхватывает.
- Integration Project-а (один аккаунт сервиса, в который входит worfy) приходит в Codex через тот же endpoint на
  `127.0.0.1`, что и `worfy-canvas`, под своим именем сервера; token сервиса остаётся в worfy. У её строки имя — метка
  Integration, в tooltip-е — имя сервера, источник — `worfy integration`. Если сервис отверг вход, строке нужен вход, и
  она говорит «Sign in to use it here»; она предлагает Reconnect и никогда — Sign in Codex, который входил бы в endpoint
  worfy, а не в сервис. Integration, которая входит через страницу сервиса, предлагает ещё и собственный Sign in worfy
  ([Integrations](integrations.md)). Integration, чьё имя сервера уже есть у сервера в `config.toml` пользователя, заменяет
  этот сервер в Session, и её строка говорит об этом под именем. Session без человека получает только Integration-ы
  «Available to Autopilot».

#### В Project settings

Edit profile показывает под полем «MCP servers» каждое имя списка с его статусом в той Session Project-а на этой
Machine, его Orchestrator-е или Session Node, чьи строки пришли в это окно последними. Имя, которого в этой Session нет,
показано без статуса; без Session не показано ничего. Profile без списка показывает там список по умолчанию, а список, в
котором нет сервера из списка по умолчанию, говорит, чего не хватает новым Session-ам. Сама форма — на странице
[Projects](projects.md).

#### Integrations

**Integration** — аккаунт сервиса (Jira and Confluence, Linear, GitHub, custom MCP server…), в который входит worfy и
который он хранит на этой Machine; весь Feature — на странице [Integrations](integrations.md). В chip-е Session:

- Включённая Integration Project-а — сервер worfy: у её строки имя — метка, в tooltip-е — имя сервера, источник —
  `worfy integration`. Claude Code и Codex никогда не видят её token.
- Если сервис отверг вход, строке нужен вход, и она говорит «Sign in to use it here»; tool-ы агента отвечают
  «Sign-in needed: <label>. Ask the user to sign in in worfy.» Sign in у Integration, которая входит через страницу
  сервиса, — собственный вход worfy, в браузере пользователя по умолчанию или в окне worfy
  ([вход, который идёт](integrations.md#вход-который-идёт)), и никогда не вход Claude Code или Codex; Integration, которая
  входит по token-у, получает новый token в Project settings → Integrations.
- Integration, которую Project включил после старта Session, стоит в группе «Enabled in this Project after this Session
  started.»; её Restart Session перезапускает Session с тем же разговором и даёт ей Integration. Рядом с другими серверами,
  которые не запустились, это говорит сама строка, под заголовком «Not started in this Session.». Такая группа есть только у
  Session, за которой человек.
- Session без человека получает только Integration-ы «Available to Autopilot», прочитанные при её старте, и никакого
  Restart.

#### On a Linked machine

- При read-only доступе chip и popover показывают строки Machine, на которой работает Session, а каждая кнопка действия
  неактивна, с tooltip-ом, который объясняет почему; та Machine тоже отклоняет действие. Открытие popover-а всё равно
  просит строки так, как просит человек: на Machine Session main может подхватить новый сервер и запускает инвентарь.
- Sign in открывает страницу входа в браузере той Machine, на которой работает Session. Действие, которое длится дольше 30
  секунд ожидания link-а, окно ждёт до конца. Когда соединение потеряно или более старый worfy на той Machine нельзя
  спросить, строка говорит «The sign-in may still go on there.»; надпись уходит, когда сервер подключён.
- Edit profile Project-а Linked machine не показывает статуса рядом с именами.

### How it works

- **Строки строит main, окно их рисует.** Driver каждого Vendor-а сводит свой ответ к одной общей строке и решает, какие
  действия она предлагает; окно ничего не знает о Vendor-е и рисует по кнопке на действие, так что своего правила для
  Codex у него нет.
- **Когда читается статус.** Session Claude Code спрашивает Claude Code после `system/init`, после `result` каждого хода,
  после каждого действия и когда спрашивает окно. Session Codex берёт старт каждого сервера из уведомления Codex сразу, а
  полный список, с tool-ами и состоянием входа, спрашивает, когда ни один сервер больше не стартует, затем когда
  спрашивает окно и после каждого действия. Неудачное чтение — «нет данных»: ход идёт дальше, chip пропадает.
- **Turn off — перезапуск, а не собственный выключатель Claude Code.** `toggleMcpServer` Claude Code пишет `.claude.json`
  пользователя и выключил бы сервер и вне этой Session, поэтому worfy его не зовёт. Каждый процесс Session стартует без
  выключенных серверов: их имена убраны из списка Profile, который он передаёт, свои серверы worfy не передаются совсем, а
  без списка policy tier запрещает их по имени.
- **Один процесс на разговор.** Новый процесс перезапуска стартует только после выхода старого, как любой relaunch
  ([ADR-0064](../../adr/0064-orchestrator-relaunch-waits-for-old-process-exit.md)). Два перезапуска сразу, а также закрытие
  или Stop Autopilot, пока перезапуск ждёт прерванного хода, второго процесса не запускают.
- **Один инвентарь на Project и Machine.** Session в worktree спрашивает инвентарь своего Project-а так же, как Session в
  main checkout, поэтому Wave Session-ов в нескольких worktree запускает один Claude Code, а вопрос, пока он идёт,
  получает идущий. Инвентарь ждёт до 10 секунд, пока его серверы выйдут из pending, затем читает их как есть и сдаётся,
  если Claude Code не ответил через 40 секунд после старта. На эти секунды серверы пользователя запускаются ещё раз,
  stdio-сервер — отдельным процессом. Ответ хранится в памяти main до следующего запуска, на диск не пишется.
- **Инвентарь не оставляет Session на Canvas.** Его Claude Code работает в собственной папке worfy
  (`<WORFY_DATA_DIR>/terminal-ai`, как и проверка Limits), не хранит transcript и поэтому не становится ни Session
  Project-а, ни Session Node. Папка Session — его project config root (`--project-config-root`): Claude Code читает там
  `.mcp.json`, настройки и plugin-ы Project-а и запускает stdio-серверы Project-а в этой папке с `CLAUDE_PROJECT_DIR`,
  равным ей, как для самой Session. Только запись Project-а в `.claude.json` пользователя этот флаг не переносит, поэтому
  worfy читает её под ключом, который Claude Code даёт папке Session: корень main checkout-а у worktree, папка bare
  репозитория у worktree bare репозитория, а на Windows — с прямыми слэшами (`D:/work/proj`). Файл лежит в `CLAUDE_CONFIG_DIR`,
  иначе в домашней папке; на Windows это `%USERPROFILE%`, как у Claude Code, и у пользователя со своим `HOME` тоже. Её
  local-серверы передаются в query и сохраняют свои строки. Из серверов, выключенных там через `/mcp`, сервер из `.mcp.json` Project-а не
  запускается; сервер пользователя или connector claude.ai, выключенный только в этом Project-е, всё же подключается на
  несколько секунд инвентаря: эту настройку Claude Code читает только из записи своей папки.
- **Серверы пользователя остаются на его экране.** В строке нет конфигурации: URL и заголовки сервера остаются в
  driver-е. Когда Claude Code не смог сообщить статус, подхватить сервер или выполнить инвентарь, в log попадает только
  вид ошибки, без имени сервера, а адрес страницы входа попадает только в браузер. Запись решения о всём Feature —
  поправка к [ADR-0021](../../adr/0021-mcp-servers-allowlist-in-profile.md#amendments).

### Implementation

#### Модули

| Что | Где |
| ---- | ----- |
| Строка: статусы, источники, действия | `src/shared/agent/mcp-status.ts` |
| Seam driver-а Vendor-а: `status`, `act`, `restarts` | `src/main/vendors/mcp.ts` |
| Claude Code: статус, подхват, Reconnect, Sign in | `src/main/vendors/claude/mcp.ts`, `src/main/vendors/claude/session.ts`, `src/shared/vendors/claude/events.ts` |
| Инвентарь MCP и строки «not allowed» | `src/main/vendors/claude/mcp-inventory.ts`, `src/main/vendors/claude/options.ts`, `src/main/vendors/claude/query.ts`, `src/main/vendors/claude/project-mcp.ts` |
| Codex: строки, Reconnect, Sign in | `src/main/vendors/codex/mcp.ts`, `src/main/vendors/codex/session.ts` |
| Перезапуск, Turn off, Turn on, Allow | `src/main/agent/session.ts`, `src/main/vendors/claude/options.ts` |
| Запись Profile для Allow | `src/main/ipc/profile-edit.ts` |
| Каналы `agent.mcp`, `agent.mcpAction`, `agent.mcpAllowAll` и их handler-ы | `src/shared/ipc/agent.ts`, `src/main/ipc/agent.ts` |
| Chip, popover, статус в Edit profile | `src/renderer/session/McpChip.tsx`, `src/renderer/session/mcp-chip.css`, `src/renderer/session/header-facts.ts`, `src/renderer/session/store.ts`, `src/renderer/projects/EditProfile.tsx` |
| Место chip-а в строке под полем ввода | `src/renderer/session/composer/McpServers.tsx`, `src/renderer/session/product-session.ts` |
| Ответы MCP test-агента | `src/main/agent/fake-query.ts` |
| Строки Integration, одинаково у Claude Code и Codex (остальное — на странице [Integrations](integrations.md#implementation)) | `src/main/integrations/rows.ts` |

**Поток данных.** Driver Vendor-а Session шлёт свои строки событием `mcp`. Session добавляет строки серверов, выключенных
для неё, и шлёт по `agent.event` только изменение; store renderer-а держит последние строки каждой Session отдельно от
transcript-а. Chip один раз спрашивает `agent.mcp`, пока строк у него нет, и с `pickUp` — при каждом открытии popover-а.
Кнопка зовёт `agent.mcpAction`, который отвечает строками после действия или ошибкой Vendor-а; «Allow all» зовёт
`agent.mcpAllowAll` с именами, ответ тот же. `agent.mcp` — канал чтения, `agent.mcpAction` и `agent.mcpAllowAll` — каналы
записи, поэтому read-only доступ на Linked machine может читать, но не действовать.

#### Test-ы

| Test | Что проверяет |
|---|---|
| `test/unit/mcp-status-row.test.ts` | Источник каждого слова SDK, строки записанного ответа, нет Turn off у собственных серверов worfy, а у сервера plugin-а он есть. |
| `test/unit/mcp-chip.test.tsx` | Счёт chip-а, его предупреждение, строки и группы popover-а, кнопки, «Allow all», группа not started и её «Restart Session», имена целиком, Integration без входа словами для человека, popover вверх, вопрос с `pickUp` при открытии. |
| `test/unit/session-view.test.tsx` | Chip в строке под полем ввода, не в шапке, и его нет у Product Session. |
| `test/unit/edit-profile.test.tsx` | Статус рядом с каждым именем списка MCP servers в Edit profile, его нет без Session и у Project-а Linked machine. |
| `test/unit/codex-mcp-row.test.ts` | Строки Codex: каждый статус, Sign in только для HTTP-сервера, tool-ы, источник, никогда не «not allowed»; строка Integration с её меткой, отвергнутый вход, без Sign in. |
| `test/contract/claude-mcp-status.test.ts` | Событие `mcp` Session Claude Code над fake agent-ом, `agent.mcp`, Reconnect и порядок ответов. |
| `test/contract/claude-mcp-pickup.test.ts` | Подхват нового сервера только между ходами и ничего в Session Autopilot. |
| `test/contract/claude-mcp-turn-off.test.ts` | Перезапуск с тем же разговором после выхода старого процесса, Turn off и Turn on, нет Turn off у сервера worfy, перезапуск до первого хода. |
| `test/contract/claude-mcp-inventory.test.ts` | Query инвентаря, запущенный вне Project-а с папкой Session как config root, строки «not allowed» и строки «not started» серверов, которые находит только инвентарь. |
| `test/unit/claude-project-mcp.test.ts` | Запись Project-а в `.claude.json`, которую читает инвентарь: по корню main checkout-а, local-серверы как записаны, выключенные серверы; её ключ на Windows, в linked worktree, в bare репозитории и во вложенном; имена всех серверов в файлах Claude Code, которых не берёт ни одна Integration. |
| `test/unit/mcp-addresses.test.ts` | Записи списка: имя, которое принимает Claude Code, адрес и его шаблон без query, адреса из ответа инвентаря, пустой список. |
| `test/contract/claude-mcp-addresses.test.ts` | Адреса хранятся только в main, старт Session берёт их, список по адресу, причина строки «not started». |
| `test/contract/claude-mcp-allow.test.ts` | Allow и Allow all через stub `bin/profile-set`: два Allow сразу, список, изменённый между чтением и записью, отклонённая запись, сервер, которого нет в перезапущенном процессе, ключ очереди worktree-а, отказ Turn off у worfy-canvas через IPC. |
| `test/contract/claude-mcp-sign-in.test.ts` | Sign in, connector claude.ai, ничего в log-е, Claude Code без входа. |
| `test/contract/mcp-over-link.test.tsx` | Sign in и Restart Session через настоящий link, который ждёт меньше, чем они длятся: одна страница, конец того же действия, потерянное соединение, более старый worfy, worfy, запущенный заново. |
| `test/contract/codex-mcp-status.test.ts` | Session Codex на fake app-server: уведомления, список, Reconnect, Sign in, отклонённые действия. |
| `test/contract/integrations-codex.test.ts` | Integration-ы Session Codex на fake app-server: их ключи в `thread/start`, две на одном адресе, каждая отвечает своими данными, фильтр tool-ов на `tools/list` и `tools/call` endpoint-а, Autopilot, вне Project-а, их строки, token сервиса не виден ни Codex, ни log-у. |
| `test/contract/sdk-compat.test.ts` | В SDK всё ещё есть метод входа, который зовёт worfy. |
| `test/e2e/session-mcp.spec.ts` | Chip под полем ввода и popover над ним в собранном приложении, Reconnect, Allow в той же Session, группа not started с её Restart Session; снимки popover-а в обеих темах. |
| `test/e2e/integrations.spec.ts` | Add integration на stub-сервере в собранном приложении, строка со входом, два Project-а на одном адресе, каждый со своими данными, Integration в chip-е новой Session; Sign in с OAuth в окне worfy на stub-е OAuth, перезапуск, который даёт Integration работающей Session, и отвергнутый refresh как «Sign-in needed» в строке и в Settings → Health и «Sign in to use it here» в chip-е; снимки в обеих темах. |
