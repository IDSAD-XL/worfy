# Integrations

> Перевод [английской версии](../integrations.md), commit `same-pr`.

Один Feature. **Integration** — один аккаунт одного сервиса (Jira and Confluence, Linear, Notion, Sentry, GitHub, Figma
или свой сервер MCP) с меткой, например «Jira — client A». worfy добавляет его, входит в него и хранит вход на этой
Machine; Project включает Integration, и Session-ы этого Project-а получают её tool-ы как сервер worfy, ни разу не видя
token. У одного сервиса может быть несколько Integration-ов, по одной на аккаунт, поэтому два site-а Jira двух клиентов
работают рядом. Эта страница описывает раздел Integrations в Project settings, Add integration с поиском и строками из
plugin-ов Claude, Add to claude.ai для сервиса, который бывает только connector-ом claude.ai, два способа входа, фильтр Tools и его цену, Settings → Integrations, Autopilot, Health check и Linked
machine. Chip «MCP n/m», в котором видна строка Integration работающей Session, — на странице
[MCP servers of a Session](mcp-servers.md); там же серверы MCP, которые пользователь сам добавил в Claude Code. Если термины незнакомы, начните с [Concepts](concepts.md).

## Integrations

### Behaviour

#### Каталог

Add integration показывает сервисы каталога, у каждого — способы входа («Sign in», «API token»):

| Сервис | Вход | Примечание |
|---|---|---|
| Jira and Confluence | страница входа Atlassian; API token (e-mail и token); token service account | Один site на вход: на каждый site — своя Integration. Token работает, только если admin организации включил вход по token-у (Admin → Rovo → Rovo MCP server → Authentication); форма говорит это и даёт ссылку на страницу token-ов. |
| Linear | страница входа; personal API key | |
| Notion | страница входа; Notion MCP token | |
| Sentry | страница входа; user auth token | |
| GitHub | personal access token или token аккаунта `gh` Project-а | Страница входа закрыта для клиента вроде worfy, поэтому её нет. |
| Figma | только страница входа | С пометкой: Figma принимает только клиентов своего каталога и может отказать worfy. |
| Custom server | страница входа сервера, token, свой заголовок или без входа | Адрес `https://` (`http://` — только на этом компьютере) или команда, которую worfy запускает на этой Machine. |

Под собственным списком worfy, в группе «From Claude plugins», стоят удалённые серверы MCP marketplace plugin-ов Claude
Code `anthropics/claude-plugins-official`, взятые из файла данных, закреплённого на одном его commit-е. Строка показывает
имя plugin-а и описание, которое написали его авторы, без правок, а под ними — адрес его сервера, как его записал
plugin, в одну строку (длинный обрывается на «…»); у строк самого worfy адреса нет. Поиск по адресу не ищет. У
plugin-а с несколькими серверами — строка на каждый
сервер с именем «<plugin> (<server>)». Каждая такая строка помечена «from Claude plugins»
вместо способов входа: когда открывается её форма, worfy спрашивает сервер, как он входит, — сначала OAuth, потом token
(см. «Строка из plugin-ов Claude» ниже). Строка на host-е, который есть в списке worfy, показывается только как строка
worfy. Между релизами worfy строки не меняются: новый commit marketplace приходит только с новой версией.

Поле поиска над обеими группами («Search by name or description») находит строку по каждому введённому слову — в имени
или в описании, без учёта регистра, на этом компьютере, никогда не через сеть. Группа worfy остаётся сверху без пометки,
группа «From Claude plugins» под ней прокручивается, а Custom server виден при любом поиске. Если ничего не нашлось,
строка говорит об этом и указывает на Custom server, который принимает любой адрес.

Slack в каталоге нет. Сервер Slack пускает только приложение Slack, зарегистрированное со своим secret-ом, а workspace-ы
клиентов владельца таких приложений не разрешают; Slack работает через connector claude.ai — один workspace на аккаунт
claude.ai, — и он виден в группе «From Claude Code» со своим Allow. Cookie token-ы Slack из браузера worfy не использует
никогда.

#### Add to claude.ai

Под списком worfy группа «claude.ai only» держит сервисы, которые бывают только connector-ом claude.ai; Slack — первый и
пока единственный. У его строки вместо формы — **Add to claude.ai**: Integration не добавляется, и вход в сервис worfy
не держит. Строка под группой называет аккаунт Claude Project-а, куда уйдёт connector, — метку, e-mail и организацию,
под которыми вход подтверждён («Work · dev@example.com · Example Org»), или «sign-in not confirmed in Settings →
Vendors», — и держит ссылку **Browse Claude Marketplace**: она только открывает claude.com/marketplace в браузере. API у
Marketplace нет, и worfy ничего оттуда не читает. Поиск фильтрует эту группу, как и остальные.

Add to claude.ai открывает шаг, который снова называет аккаунт и говорит, что будет дальше. Его кнопка запускает
`claude mcp add --web <имя> <адрес сервера>` из Claude Code с папкой аккаунта Claude Project-а (`CLAUDE_CONFIG_DIR`; у
первого аккаунта переменной нет), без терминала, и открывает claude.ai в браузере: там человек нажимает Connect и входит
в сервис под этим аккаунтом. Claude Code, который worfy носит с собой (2.1.332), `--web` пока не принимает: отвечает
«--web isn't available yet» и выходит с кодом 1. При этом отказе и при любом другом — нет binary в сборке, ненулевой код
выхода, нет ответа за 2 минуты — worfy открывает install link custom connector-а
(`claude.ai/customize/connectors?modal=add-custom-connector` с заполненными именем и адресом), а шаг называет причину.
Install link только заполняет форму claude.ai в том аккаунте, под которым вошёл браузер, поэтому шаг просит проверить,
что это аккаунт Project-а, прежде чем подтвердить. Конфигурация Claude Code не меняется, и worfy ничего не пишет.

Project-у, у которого Vendor — Codex, не показываются ни группа, ни ссылка: connector claude.ai до Session Codex не
доходит. Add to claude.ai — только на machine Project-а, как и Add integration.

#### Как добавить Integration

- **Project settings → Integrations** — вкладка рядом с General. Её изменения сразу уходят в main: у вкладки Close, а
  не Save. Новый Project показывает «No Integrations in <Project> yet».
- **Add integration** открывает каталог. Integration этой Machine, которую Project ещё не использует, стоит сверху, под
  «Already on this Machine», с кнопкой «Use in this Project»: она включается здесь без второго входа.
- **Форма сервиса** принимает **Label**, уникальную на Machine без учёта регистра («Jira — client A»), и способ входа.
  При открытии формы выбран token; страница входа сервиса — второй вариант, а у Figma — единственный. Строка из
  plugin-ов Claude сначала спрашивает свой сервер (ниже).
- **С token-ом** форма принимает token (для API token Atlassian — ещё и e-mail). Для GitHub она предлагает и «The token
  of the gh account <account>» со scope-ами, которые `gh` для него называет; worfy хранит копию, поэтому после `gh auth
  refresh` или выхода Integration живёт со старым token-ом, пока ей не дадут новый. Сохранение проверяет token у сервиса
  и затем показывает tool-ы: отвергнутый token — «Sign-in needed», любой другой ответ — ошибка с текстом сервиса, token-ы
  скрыты. Отказ Atlassian — ошибка со ссылкой на переключатель admin-а: верный token, который admin выключил, не отличить
  от неверного.
- **Со страницей входа** («Sign in with Atlassian», «Sign in with Linear»…) поля token-а нет: сохранение добавляет
  Integration и открывает страницу входа сервиса в окне worfy с заголовком «Sign in — <метка>». Пользователь входит там;
  окно закрывается само, как только сервис выдал вход. Экран открывает вход только в окне worfy: кнопки для системного
  браузера нет.
- **Custom server** принимает адрес и способ входа или команду с аргументами (через пробел) и переменными окружения.
  Переменная с пометкой Secret уходит в хранилище секретов worfy, а не в список Integration-ов.

#### Строка из plugin-ов Claude

Строка из plugin-ов Claude не говорит, как входить, поэтому её форма спрашивает сервер. Пока ответа нет, форма пишет
«Asking the server how it signs in…», и Add неактивна. worfy шлёт на адрес сервера MCP `initialize` без token-а; вопрос
не регистрирует клиента и ничего не хранит.

| Сервер отвечает | Форма предлагает |
|---|---|
| 401, и его authorization server регистрирует клиентов на лету | «Sign in with <имя>» — выбран, и token вторым способом. Вход такой же, как у любого сервиса: страница сервиса в окне worfy. |
| 401, и у его authorization server-а нет регистрации клиентов | Только поле token-а и причина: «The OAuth of this server lets in only the clients it knows, and worfy cannot register with it. Use a token, or add the server as a Custom server with a header of its own.» |
| Что-то другое, в том числе сервер пускает запрос без token-а | Только поле token-а. |
| Ничего: нет ответа за 15 секунд или нет соединения | Ошибка с адресом сервера и поле token-а. |

Под описанием форма показывает, куда worfy будет подключаться: «Server: <адрес>», полный адрес, и «Plugin page», которая
открывает страницу plugin-а на GitHub в той версии, которую закрепил файл данных. Оба стоят там при любом способе
входа. Подсказка поля token-а говорит, что страница plugin-а объясняет, где взять token; та же кнопка «Plugin page» есть
в окне token-а при следующем входе. Вход через страницу сервиса, который сервер отверг, дописывает: «The server may let in only the clients it knows:
Remove this Integration and add it again with a token, or as a Custom server.»

Публичный сервер, которому вход не нужен, сейчас всё равно получает поле token-а: у строки из plugin-ов Claude нет
способа «No sign-in». Такой сервер можно добавить как Custom server со способом «No sign-in».

После Add Integration из plugin-ов Claude хранит способ, который сказал сервер (страница входа или token), и ничем не
отличается от любой другой: вторая с другой меткой — для второго аккаунта, те же Project settings, те же Session-ы
Claude Code и Codex. Её строка в разделе и в Settings → Integrations показывает имя сервера, а не его ключ.

#### Раздел Project-а

Под «worfy integrations» у каждой Integration Project-а — строка:

- **Метка и где она**: site и аккаунт, если вход их называет, иначе адрес сервера (host) или команда stdio. Вход через
  страницу сервиса не называет ни аккаунта, ни site, поэтому его строка показывает адрес. У token-а Basic аккаунт —
  e-mail. «Also used in <Projects>» называет другие Project-ы, где она включена.
- **Статус**: `Signed in`, `Sign-in needed` (с Sign in), `Error` с ответом сервиса, `Checking`. У `Sign-in needed` есть
  пояснение: Session-ы получают от её tool-ов «Sign-in needed».
- **Tool-ы и их цена**: «41 tools · ~9k tokens», с фильтром — «12 of 41 tools · ~3k tokens». Цена считается после
  фильтра Tools Project-а: именно это Session-ы Project-а получают в каждом запросе к модели.
- **Фильтр Tools**: All (по умолчанию), Read only — tool-ы, которые сервис помечает как только для чтения, — и Choose…
  со списком имён. Read only не предлагается сервису, который не помечает ни одного tool-а ни так, ни иначе, и меню
  говорит почему.
- **Enabled** включает и выключает Integration только в этом Project-е; выключенная строка говорит «Off in this
  Project». **Autopilot** («Available to Autopilot») у новой Integration выключен.
- **On in**: «Projects that turn it on» (по умолчанию) или «All Projects». Integration, включённая во всех Project-ах,
  стоит в разделе каждого Project-а, хотя там её не включали, с пометкой «On in all Projects», tool-ы All, Autopilot
  выключен; её галочка — **Off here**, она выключает Integration только в этом Project-е.
- **Accounts**: строка на каждый Vendor, Claude Code и Codex, в каждой All (по умолчанию) или отмеченные Vendor account-ы.
  Accounts сильнее On in и Enabled: Integration, не разрешённая аккаунту Project-а у какого-то Vendor-а, выключена для
  Session-ов этого Vendor-а, и строка говорит почему — «Off: not allowed for "Personal"», если она выключена для обоих
  Vendor-ов, и «Off in Codex: not allowed for "Work"», если для одного. Когда у Vendor-а на Machine два аккаунта и больше,
  подсказка под Accounts говорит, что All пускает рабочую Integration и в личный аккаунт.
- **«…»**: Test (заново спрашивает у сервиса tool-ы), Rename (метка меняется на всей Machine), Re-sign in (только у
  Integration со входом через страницу сервиса), Sign out, Disable или Enable in this Project и Remove from Machine…,
  который сначала спрашивает подтверждение, если Integration включена в другом Project-е, а потом убирает её из всех
  Project-ов Machine.

**Sign out** удаляет token-ы Integration; у Integration со входом через страницу сервиса он сначала просит сервис
отозвать их (если у сервиса есть адрес отзыва) и стирает cookie её окна входа. Remove сначала делает Sign out.

#### From Claude Code

Под Integration-ами группа «From Claude Code» показывает серверы и connector-ы claude.ai Claude Code со статусом,
источником и Allowed или Not allowed, как Edit profile; Allow пишет список `mcp.allowed` Profile-а, как раньше. Profile
без списка показывает список по умолчанию разрешённым, как его получают Session-ы.

- У сервера, чьё имя — имя сервиса каталога («claude.ai Atlassian», `linear`), есть **Add as integration**: открывает
  Add integration на этом сервисе с адресом каталога. Так же и у сервера plugin-а Claude Code, для которого в каталоге
  есть строка из plugin-ов Claude: он называется `plugin:<plugin>:<server>` (или с `_` вместо `:`). Список Profile-а сам
  не меняется.
- Если такой сервер разрешён, а Integration того же сервиса включена в этом Project-е, строка предупреждает «Two
  <service> tool sets in this Project»: Session-ы получают оба набора и могут взять не тот аккаунт. Она предлагает «Turn
  off <server> in this Project» — убрать имя из списка Profile-а. Пока сервер не разрешён, строка предупреждает до Allow.

#### Settings → Integrations

Settings → Integrations показывает все Integration-ы Machine, их статус и Project-ы, которые их используют, с Sign out и
Remove; Remove спрашивает подтверждение, если Integration включена хоть в одном Project-е. У Integration со входом через
страницу сервиса, которой нужен вход, есть и Sign in — через первый Project, который её использует. Integration, которую
не использует ни один Project, показывает «Not used in any Project»; включённая во всех Project-ах — «All Projects» и
называет те, что её выключили. У каждой Integration здесь тоже есть On in и Accounts, как в разделе Project-а. Записи, которые Project ещё держит об Integration,
которой на Machine больше нет (прерванный Remove), названы одной строкой с Clean up. Если список Machine не прочитался
(файл повреждён или другой версии и отложен в сторону), строка называет отложенный файл и говорит, что Clean up ждёт:
иначе каждая запись выглядела бы удалённой.

#### В Session

- Session Project-а — его Orchestrator или Session Node, на Claude Code или Codex — получает при старте Integration-ы,
  включённые в Project-е (включённые там или включённые во всех Project-ах и там не выключенные), которые Accounts
  разрешает аккаунту Project-а у Vendor-а этой Session, каждую как сервер с именем по метке. Session, для которой worfy не нашёл Project, их не получает.
  Terminal и Terminal AI запускают Claude Code с его собственными серверами и Integration-ов не получают.
- Описание каждого tool-а начинается с метки («[Jira — client A] …»), чтобы агент с двумя аккаунтами одного сервиса
  различал их.
- Tool, чей вход сервис отверг, отвечает «Sign-in needed: <метка>. Ask the user to sign in in worfy.», а не молчит.
  Обновлённый access token Restart Session не требует.
- В chip-е «MCP n/m» у строки Integration — метка и источник `worfy integration`; её Sign in открывает окно входа worfy,
  никогда не вход Claude Code или Codex. Integration, которую Project включил после старта Session, стоит в группе
  «Enabled in this Project after this Session started.» с Restart Session: он перезапускает Session с тем же разговором и
  даёт ей Integration. Этот Restart предлагается только Session с человеком. Подробно —
  [MCP servers of a Session](mcp-servers.md#integrations).

#### В Autopilot

Session без человека получает только Integration-ы своего Project-а с «Available to Autopilot»; On in «All Projects»
эту галочку не ставит, а Accounts действует в Autopilot как в любой Session. Набор читается при старте Session и
фиксирован на Wave: изменение Project-а во время Wave до неё не доходит, и её строки не предлагают Restart. Autopilot
никогда не открывает окно входа: при отказе входа tool отвечает «Sign-in needed», в Health check появляется строка, а
Run идёт дальше по своим правилам ошибок.

#### Health check

В Health check — non-critical строка на каждую включённую Integration каждого Project-а, чей вход сервис отверг или
которая упала: «<метка>: sign-in needed» или «<метка>: <текст сервиса>», token-ы скрыты. У строки Integration со входом
через страницу сервиса есть Sign in; остальные говорят положить новый token в Project settings → Integrations.
Выключение Integration в Project-е сразу убирает строку этого Project-а, включение в другом — даёт строку ему. Вход,
который снова работает, или Remove убирают строки.

#### On a Linked machine

- С доступом только на чтение раздел показывает список и статус, все элементы управления, кроме Test в «…», неактивны (Test только читает tools сервера).
- С полным доступом работают галочки Enabled, Off here и Autopilot, фильтр Tools, Rename, On in, Accounts и Sign in. Окно входа открывается на
  Machine Project-а, и входит человек там.
- Add integration, token, Sign out и Remove остаются на Machine Project-а: «On the Project's machine only: a token never
  crosses the link.»

### How it works

- **worfy стоит между Session и сервисом.** Integration — сервер MCP worfy, чьи tool-ы — tool-ы сервиса. worfy main
  держит соединение с сервисом — streamable HTTP или stdio процесса, который worfy запускает сам, — одно на Integration
  и Machine, общее для всех Session-ов, которые её используют. Session Claude Code получает сервер внутри процесса worfy,
  как `worfy-canvas`; Session Codex ходит к нему через endpoint worfy на `127.0.0.1` с token-ом Session. Token сервиса не
  доходит до процесса агента: ни в аргументы, ни в окружение, ни в файлы Claude Code или Codex. Два аккаунта на одном
  адресе — два сервера с двумя именами, поэтому предел «один connector на сервис и аккаунт» здесь не действует. Пока
  worfy закрыт, tool-ы Integration-ов не работают.
- **Владелец — Machine, включает — Project.** Один вход служит каждому Project-у Machine, который включил Integration.
  Какие Integration-ы использует Project, с фильтром и галочкой Autopilot, — собственная настройка worfy о Project-е, а не
  поле Profile-а.
- **Что получает Session, решает одно место.** Integration доходит до Session Project-а P под Vendor account A, если она
  включена в P — своей записью P или On in «All Projects» без записи, которая её выключает, — и Accounts разрешает A у
  Vendor-а этой Session; Session без человека нужна ещё галочка «Available to Autopilot» в P. Accounts — строка на
  Vendor: список аккаунтов Claude ничего не говорит о Session Codex. Аккаунт — тот, что P называет для Vendor-а: Session
  продолжается только под аккаунтом, который её Project использует. On in «All Projects» приносит tool-ы в ходы каждого
  Project-а — цена, которую взвешивает [ADR-0021](../../adr/0021-mcp-servers-allowlist-in-profile.md); ответ на неё —
  Off here и фильтр Tools.
- **Секреты остаются в папке данных worfy.** Token-ы, OAuth-клиент и секретные переменные stdio-сервера лежат в файле,
  который может читать только пользователь (0600, в папке 0700), как секреты связи; Keychain не используется: ad-hoc
  подпись каждой сборки заставляла бы его спрашивать после каждого обновления. worfy ничего не пишет ни в Profile, ни в
  репозиторий, ни в `~/.claude.json`, `.mcp.json` или `config.toml` Codex — в Full mode и в Silent mode одинаково.
- **Вход.** Token проверяется запросом `initialize` к сервису. Вход через страницу сервиса — OAuth 2.1 с PKCE клиентом
  MCP SDK: он находит сервер входа сервиса, регистрирует worfy клиентом один раз на Integration и просит scope-ы каталога
  или те, что называет сервер, если в каталоге их нет. У окна каждой Integration свой cookie partition, поэтому второй
  аккаунт того же сервиса не подхватывает вход первого. Redirect возвращается на `127.0.0.1`, и его перехватывает окно,
  без слушающего порта. Вход, не законченный за 10 минут, отказывает. Access token обновляется внутри соединения, по
  одному refresh за раз: оба проверенных сервиса меняют refresh token при каждом обновлении, и второй refresh со старым
  стоил бы входа.
- **Каталог — данные в коде worfy.** Собственный проверенный список worfy — один файл; строки из plugin-ов Claude — файл
  данных, который пишет скрипт из `.claude-plugin/marketplace.json` репозитория `anthropics/claude-plugins-official` на
  одном закреплённом commit-е, вместе с файлами каждого plugin-а, где названы его серверы MCP. Приложение читает только
  этот файл и никогда не спрашивает каталог у сети, поэтому строка не может сама сменить адрес на компьютере
  пользователя. Новый commit — новый запуск скрипта и pull request с ревью, как любая правка каталога
  ([ADR-0111](../../adr/0111-integrations-mcp-servers-worfy-runs.md#amendments), поправка 2026-12-12). Скрипт пропускает
  сервер, из которого worfy сам не сделает Integration: адрес-шаблон, который надо заполнить, сервер только stdio или
  SSE, адрес не `https://` в интернете, сервер с OAuth client ID чужого приложения, второй экземпляр уже взятого адреса
  и сервер на host-е проверенного списка worfy — остаётся проверенная строка. Репозиторий под Apache-2.0: его лицензия и
  notice с названием репозитория и commit-ом попадают в ресурсы приложения, в папку `claude-plugins-official`.
- **Строка из plugin-ов Claude спрашивает свой сервер, как входить.** Её строка каталога говорит, что решает сервер, а
  строки worfy перечисляют свои способы. Вопрос — тот же discovery, что делает сам вход по OAuth: на 401 metadata
  ресурса (из заголовка `WWW-Authenticate` или по well-known адресу) называет authorization server, а metadata этого
  сервера либо содержит registration endpoint (OAuth, как в п. 4 ADR-0111), либо нет (сервер пускает только известных
  ему клиентов — так Figma может отказать worfy). Metadata, которую не удалось прочитать, — не вход, который worfy может
  провести, поэтому ответ — token. Сервер, который пускает `initialize` без token-а, тоже получает token: у строки из
  plugin-ов Claude нет способа без входа. После Add Integration хранит способ `oauth` или `bearer`, так что дальше ничто
  не зависит от того, откуда пришла строка.
- **Фильтр режет то, что получает агент.** Proxy режет `tools/list` фильтром Project-а, а вызов tool-а, который фильтр
  убрал, отказывает до сервиса. Так для Integration соблюдается цена tool-ов в каждом ходе — довод списка Profile-а
  ([ADR-0021](../../adr/0021-mcp-servers-allowlist-in-profile.md)). Цена — длина JSON имён, описаний и схем tool-ов,
  делённая на 4, как оценка token-ов. Для серверов Claude Code экран не обещает, что выключение сервера сэкономит
  контекст: предупреждение о двух наборах tool-ов — о чужом аккаунте.
- **Имена.** Имя сервера — slug метки: латиница, цифры и `-`, не длиннее 24 символов, чтобы полное имя tool-а
  `mcp__<сервер>__<tool>` укладывалось в 128 символов, которые хранит Claude Code. Имя, занятое другой Integration
  Project-а, сервером Claude Code или своим сервером worfy (`worfy-…`), получает `-2`. Tool, чьё полное имя всё равно
  длиннее 128 символов, не показывается. Сервер пользователя из `config.toml` Codex с тем же именем в этой Session
  заменяется, и строка chip-а говорит это.
- **Только tool-ы.** Proxy передаёт tool-ы — текст, картинки и ссылки на ресурсы, как их дал сервис; проверенные сервисы
  не объявляют ни `resources`, ни `prompts`.
- **Список Profile-а остаётся для серверов Claude Code.** Integration-ов нет в `mcp.allowed`, policy tier их не трогает,
  и ни одна запись списка сама не становится Integration
  ([ADR-0111](../../adr/0111-integrations-mcp-servers-worfy-runs.md), поправка 2026-11-20 к
  [ADR-0021](../../adr/0021-mcp-servers-allowlist-in-profile.md#amendments)).
- **Linked machine секрета не получает никогда.** Каналы, которые читают список и статус, — каналы чтения; те, что
  меняют использование Integration в Project-е, — каналы записи; добавление, token и удаление — только локальные.

### Implementation

#### Модули

| Что | Где |
| --- | --- |
| Модель и каталог | `src/shared/integrations/types.ts`, `src/shared/integrations/catalogue.ts`, `src/shared/integrations/plugin-catalogue.ts`, `src/shared/integrations/claude-plugins.json` |
| Импорт строк из plugin-ов Claude; их лицензия и notice в приложении | `scripts/import-claude-plugins.mjs`, `build/claude-plugins-official/LICENSE`, `build/claude-plugins-official/NOTICE`, `electron-builder.yml` |
| Строка каталога, из которой main добавляет Integration; строки-замена e2e (`WORFY_CLAUDE_PLUGINS_FILE` — подмена для test-а, не настройка) | `src/main/integrations/service-entry.ts` |
| Список Machine и хранилище секретов; поле `integrations` Project-а | `src/main/integrations/store.ts`, `src/main/link/secrets.ts`, `src/main/projects/settings.ts` |
| Вход по token-у, token аккаунта `gh` | `src/main/integrations/auth/tokens.ts` |
| Вход OAuth, его окно, Sign out; как входит строка из plugin-ов Claude (`signInWayOf`) | `src/main/integrations/auth/oauth.ts`, `src/main/sign-in-windows.ts`, `src/main/window.ts` |
| Proxy, имена серверов, фильтр, цена | `src/main/integrations/proxy.ts` |
| Какие Integration-ы получает Session: On in, Accounts, Autopilot | `src/main/integrations/session-set.ts` |
| Integration-ы Session Claude Code | `src/main/vendors/claude/query.ts`, `src/main/vendors/claude/mcp.ts`, `src/main/vendors/mcp.ts` |
| Integration-ы Session Codex и endpoint worfy | `src/main/vendors/codex/mcp.ts`, `src/main/mcp/http-server.ts` |
| Строки Integration в chip-е | `src/main/integrations/rows.ts` |
| Строки Health check | `src/main/integrations/health.ts` |
| Каналы `integrations.*`; Add to claude.ai (`integrations.claudeAi`, `integrations.addToClaudeAi`) и строки «claude.ai only» (`CLAUDE_AI_ONLY`) | `src/shared/ipc/integrations.ts`, `src/main/ipc/integrations.ts`, `src/shared/integrations/catalogue.ts` |
| Раздел, Add integration, From Claude Code, цена | `src/renderer/integrations/IntegrationsSection.tsx`, `src/renderer/integrations/AddIntegrationDialog.tsx`, `src/renderer/integrations/ClaudeServers.tsx`, `src/renderer/integrations/dialogs.tsx`, `src/renderer/integrations/model.ts`, `src/renderer/integrations/cost.ts` |
| Вкладка в Project settings; Settings → Integrations | `src/renderer/shell/ProjectSettings.tsx`, `src/renderer/settings/IntegrationsSection.tsx` |

**Поток данных.** Для строки из plugin-ов Claude форма сначала вызывает `integrations.signInWay`; main отвечает на него
только для строки, за которую решает сервер, и спрашивает собственный адрес строки. Add integration вызывает `integrations.add` и `integrations.setSecret` (он проверяет token) или
`integrations.signIn` (он открывает окно). Список Machine уходит в `<WORFY_DATA_DIR>/integrations/integrations.json`,
секреты — в `integrations/secrets.json` под ключами `<id>:access`, `<id>:refresh`, `<id>:client` и `<id>:env:<NAME>`, а
запись Project-а `{ id, enabled, tools, autopilot }` — в поле `integrations` файла `<Project data folder>/settings.json`.
On in и Accounts хранятся в списке Machine (`onIn`, `accounts`; без них — «Projects that turn it on» и All) и меняются
через `integrations.setOnIn` и `integrations.setAccounts`. На старте Session query Vendor-а спрашивает у `session-set.ts`
Integration-ы, включённые для Project-а и его аккаунта этого Vendor-а, и просит у proxy по серверу на каждую.
Proxy сообщает каждую смену статуса строкам Health check и отвечает на `integrations.status` и `integrations.tools`.

#### Test-ы

| Test | Что проверяет |
|---|---|
| `test/unit/integrations-catalogue.test.ts` | Сервисы первой версии без Slack, GitHub только по token-у, пометка Figma, условие admin-а Atlassian; строки из plugin-ов Claude на закреплённом commit-е под Apache-2.0, с пометкой, с вопросом к серверу, со ссылкой на plugin. |
| `test/unit/import-claude-plugins.test.ts` | Импорт на fixture marketplace: строка на каждый удалённый сервер с постоянным https-адресом, правила пропуска, host проверенного списка не дважды, источник и commit файла данных; лицензия и notice в сборке. |
| `test/contract/integrations-store.test.ts` | Список без секретов, секреты 0600 в папке 0700, уникальная метка, Remove вместе с секретами, поле Project-а, ничего не записано вне папки данных worfy. |
| `test/unit/integrations-auth-headers.test.ts` | Заголовки Bearer, Basic и свой заголовок, ни одного token-а в ошибке. |
| `test/contract/integrations-token-auth.test.ts` | Проверка token-а через `initialize`: верный, отвергнутый, 403 с текстом сервиса, две Integration-ы на одном адресе, token аккаунта `gh`; строка из plugin-ов Claude на сервере без OAuth: поле token-а, сервер, который не отвечает, Add сохраняет сказанный способ. |
| `test/contract/integrations-oauth.test.ts` | Discovery, одна регистрация на Integration, PKCE и resource, loopback системного браузера, refresh без Restart и один refresh на десять вызовов, Sign out; как входит строка из plugin-ов Claude: OAuth при регистрации клиентов, token без неё, token для сервера, который пускает запрос. |
| `test/unit/integrations-oauth-redirect.test.ts` | Redirect своей Integration и своего state, окно на partition Integration. |
| `test/contract/web-policy.test.ts` | Окно входа может ходить по страницам сервиса; новые окна и разрешения остаются запрещены. |
| `test/unit/sign-in-windows.test.ts` | Каждый список окон в main обходит окна входа. |
| `test/unit/integration-server-name.test.ts` | Slug метки, `-2` при совпадении, занятое имя Claude Code. |
| `test/contract/integrations-proxy.test.ts` | Две Integration-ы на одном адресе, каждая со своими данными, одно общее соединение, секрет stdio-сервера в окружении, отменённые вызовы, сменённый секрет. |
| `test/contract/integrations-claude-session.test.ts` | Session Claude Code получает ровно свои включённые Integration-ы рядом с `worfy-canvas`, список Profile-а не тронут, Autopilot, Turn off for this Session, источник и метка строки. |
| `test/contract/integrations-codex.test.ts` | Integration-ы Session Codex на fake app-server, фильтр на endpoint-е, ни одного token-а там, где его видит Codex или лог. |
| `test/unit/integrations-section.test.tsx` | Строки каждого статуса, фильтр Tools и его цена, галочки, меню «…», подтверждение Remove, «two tool sets» и «Add as integration», Linked machine; On in, Off here, Accounts и «Off: not allowed for …». |
| `test/unit/add-integration-dialog.test.tsx` | Каталог без Slack, «Use in this Project», уникальная Label, поля token-а, Custom server по http и stdio; поиск, две группы, пометка «from Claude plugins», строка на host-е списка worfy не дважды, адрес у строки из plugin-ов Claude и его нет у строк worfy; форма строки из plugin-ов Claude спрашивает main до Add, её полный адрес с «Plugin page», её поле token-а, причина, отвергнутый вход называет другие способы; группа «claude.ai only» с аккаунтом Project-а и Browse Claude Marketplace, ничего из этого в Project-е на Codex, шаг Add to claude.ai и что открылось. |
| `test/contract/integrations-claude-ai.test.ts` | Add to claude.ai против замены Claude Code: `claude mcp add --web` с папкой аккаунта Project-а (у первого аккаунта — без неё), install link при отказе и без binary, страница, которую называет Claude Code, когда принял `--web`, запуск, остановленный на пределе (SIGTERM, затем SIGKILL), отказ для Project-а на Codex, для Project-а, чьего аккаунта уже нет, и для сервиса не из «claude.ai only», аккаунт, который называет подсказка. |
| `test/unit/integrations-service-entry.test.ts` | Строка, из которой main добавляет Integration: из файла данных или из файла-замены e2e. |
| `test/contract/integrations-screen.test.ts` | Каналы экрана: tool-ы до фильтра и цена после него, Sign out, список Machine с сиротами и Clean up, Remove из Settings, token аккаунта `gh`. |
| `test/unit/settings-integrations.test.tsx` | Settings → Integrations: строка отложенного списка, Sign in через Project, который использует Integration; On in и Accounts без Project-а, «All Projects». |
| `test/contract/integrations-session-set.test.ts` | Таблица того, что получает Session Claude Code и Codex: On in, Accounts по Vendor-у, запись Project-а, Autopilot. |
| `test/contract/integrations-autopilot.test.ts` | Autopilot получает только Integration-ы с «Available to Autopilot», набор фиксирован на Wave, окна входа нет. |
| `test/contract/integrations-health.test.ts` | Строки Health check: non-critical, по одной на Project, где Integration включена, Sign in у OAuth, без token-а, возврат в OK. |
| `test/contract/integrations-linked-machine.test.ts` | Только чтение, полный доступ с Sign in на Machine Project-а, каналы, которые Linked machine не открыты никогда. |
| `test/e2e/integrations.spec.ts` | Add integration на stub-сервере в собранном приложении, два Project-а на одном адресе, каждый со своими данными, Sign in через OAuth в окне worfy, Restart, который даёт Integration работающей Session, отвергнутый refresh как «Sign-in needed» в строке и Settings → Health и «Sign in to use it here» в chip-е; поиск находит строку из plugin-ов Claude, и её форма спрашивает адрес-замену на этом компьютере; Add to claude.ai называет аккаунт Claude Project-а, а в Project-е на Codex такой кнопки нет. |
