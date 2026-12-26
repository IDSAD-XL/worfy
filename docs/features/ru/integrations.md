# Integrations

> Перевод [английской версии](../integrations.md), commit `d0946a82`.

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
вместо способов входа: когда открывается её форма, worfy спрашивает сервер, как в него входить: OAuth, token или без
входа, если сервер публичный (см. «Строка из plugin-ов Claude» ниже). Строка на host-е, который есть в списке worfy,
показывается только как строка worfy. Между релизами worfy строки не меняются: новый commit marketplace приходит только
с новой версией.

Поле поиска под заголовком («Search by name or description») находит строку по каждому введённому слову — в имени или в
описании, без учёта регистра, на этом компьютере, никогда не через сеть; Integration, которая уже есть на этой Machine,
находится по метке или по сервису. Окно открывается с фокусом в этом поле. Заголовок, поиск и Cancel остаются на месте,
а всё между ними прокручивается как одна область; новый поиск начинает её сверху, а «← Catalogue» возвращает к тому же
поиску. Группа worfy стоит над группой «From Claude plugins», без пометки. Пока введён поиск, у группы без совпадений
нет заголовка; Custom server остаётся при любом поиске. Если ничего не нашлось, строка говорит об этом и указывает на
Custom server, который принимает любой адрес.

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
в сервис под этим аккаунтом. Claude Code, который `--web` ещё не принимает, отвечает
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
  Integration и открывает страницу входа сервиса в браузере пользователя по умолчанию, где лежат его логины, пароли и
  passkey-и. Тем временем форма говорит, где закончить вход, и показывает кнопки
  [входа, который идёт](#вход-который-идёт). Если вход не удался, последний шаг говорит почему, и в нём есть **Use a
  worfy window**.
- **Закрыть окно** можно любым способом: Done, Cancel, Esc, нажатие мимо окна. Каждый заново читает список Project-а,
  поэтому Integration, добавленная к этому моменту, видна. Закрытие не прекращает вход или проверку, которые идут:
  Integration уже на Machine, её строка показывает вход, который идёт, или говорит `Sign-in needed`, а список читается
  ещё раз, когда вход или проверка кончится. Если они не удались, причина стоит в строке или под списком, с меткой
  Integration.
- **Custom server** принимает адрес и способ входа или команду с аргументами (через пробел) и переменными окружения.
  Переменная с пометкой Secret уходит в хранилище секретов worfy, а не в список Integration-ов.

#### Строка из plugin-ов Claude

Строка из plugin-ов Claude не говорит, как входить, поэтому её форма спрашивает сервер. Пока ответа нет, форма пишет
«Asking the server how it signs in…», и Add неактивна. worfy шлёт на адрес сервера MCP `initialize` без token-а; вопрос
не регистрирует клиента и ничего не хранит.

| Сервер отвечает | Форма предлагает |
|---|---|
| 401, и его authorization server регистрирует клиентов на лету | «Sign in with <имя>» — выбран, и token вторым способом. Вход такой же, как у любого сервиса: страница сервиса в браузере по умолчанию. |
| 401, и у его authorization server-а нет регистрации клиентов | Только поле token-а и причина: «The OAuth of this server lets in only the clients it knows, and worfy cannot register with it. Use a token, or add the server as a Custom server with a header of its own.» |
| 200 с ответом MCP на `initialize` (результат JSON-RPC, который называет версию протокола, в JSON или в event stream): публичный сервер | Только «No sign-in»: ни поля token-а, ни окна входа. Add добавляет Integration и показывает её tool-ы. |
| Что-то другое: redirect (например, на страницу входа), 200 с ответом не по MCP (страница HTML), ошибка JSON-RPC, 401 без metadata OAuth | Только поле token-а. |
| Ничего: нет ответа за 15 секунд или нет соединения | Ошибка с адресом сервера и поле token-а. |

Под описанием форма показывает, куда worfy будет подключаться: «Server: <адрес>», полный адрес, и «Plugin page», которая
открывает страницу plugin-а на GitHub в той версии, которую закрепил файл данных. Оба стоят там при любом способе
входа. Подсказка поля token-а говорит, что страница plugin-а объясняет, где взять token; та же кнопка «Plugin page» есть
в окне token-а при следующем входе. Вход через страницу сервиса, который сервер отверг, дописывает: «The server may let in only the clients it knows:
Remove this Integration and add it again with a token, or as a Custom server.»

После Add Integration из plugin-ов Claude хранит способ, который сказал сервер (страница входа, token или без входа), и
ничем не отличается от любой другой: вторая с другой меткой — для второго аккаунта, те же Project settings, те же
Session-ы Claude Code и Codex. Её строка в разделе и в Settings → Integrations показывает имя сервера, а не его ключ.

#### Раздел Project-а

Под «worfy integrations» у каждой Integration Project-а — строка:

- **Метка и где она**: site и аккаунт, если вход их называет, иначе адрес сервера (host) или команда stdio. Вход через
  страницу сервиса не называет ни аккаунта, ни site, поэтому его строка показывает адрес. У token-а Basic аккаунт —
  e-mail. «Also used in <Projects>» называет другие Project-ы, где она включена.
- **Статус**: `Signed in`, `Sign-in needed` (с Sign in), `Error` с ответом сервиса, `Checking`. У `Sign-in needed` есть
  пояснение: Session-ы получают от её tool-ов «Sign-in needed». Пока идёт вход, строка говорит `Signing in`. Вход,
  который отменили или который не удался, возвращает то, что строка показывала до нажатия Sign in, если прежний
  сохранённый вход при этом не потерян. Когда сервис отверг код, он теряется, и строка говорит `Sign-in needed`.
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
  Строка Vendor-а видна, когда у него на Machine два аккаунта и больше или когда Integration уже ограничена частью его
  аккаунтов; при одном аккаунте и All выбирать нечего, и строки нет. Accounts сильнее On in и Enabled: Integration, не
  разрешённая аккаунту Project-а у какого-то Vendor-а, выключена для Session-ов этого Vendor-а, и её строка говорит
  почему — «Off: not allowed for "Personal"», если она выключена для обоих Vendor-ов, и «Off in Codex: not allowed for
  "Work"», если для одного. Когда у Vendor-а на Machine два аккаунта и больше, одна подсказка над строками говорит, что
  All пускает рабочую Integration и в личный аккаунт. Если после выбора All строка Vendor-а исчезает, фокус переходит на
  On in той же строки.
- **«…»**: Test (заново спрашивает у сервиса tool-ы; при `Sign-in needed` — только пока хранится token, см. ниже),
  Rename (метка меняется на всей Machine), Re-sign in и Sign in in a worfy window (только у Integration со входом через
  страницу сервиса), Sign out, Disable или Enable in this Project и Remove from Machine…, который сначала спрашивает
  подтверждение, если Integration включена в другом Project-е, а потом убирает её из всех Project-ов Machine.

**Token, введённый, пока сервис был недоступен** (нет сети, 429, 5xx), сохраняется, хотя его ещё никто не принял. Как
только сервис впервые покажет с ним свои tool-ы в настройках worfy, Integration становится `Signed in`, и после
перезапуска worfy тоже. Если worfy перезапустили раньше, строка говорит `Sign-in needed`, а Test в «…» активен: успех
выполняет вход без повторного ввода token-а, 401 оставляет `Sign-in needed`. Test с Linked machine показывает ответ там
и ничего не записывает здесь.

**Sign out** удаляет token-ы Integration; у Integration со входом через страницу сервиса он сначала просит сервис
отозвать их (если у сервиса есть адрес отзыва) и стирает cookie её окна входа. Он стирает и клиента, которым
зарегистрирован worfy, поэтому остаётся активным при `Sign-in needed`, пока от входа хоть что-то хранится. Remove сначала
делает Sign out.

#### Вход, который идёт

Sign in и Re-sign in открывают страницу сервиса в браузере пользователя по умолчанию. Пока вход не кончился, строка
говорит «Finish signing in in your browser», и в ней три кнопки:

- **Open again** ещё раз открывает ту же страницу: если вкладку закрыли или нужно другое окно браузера.
- **Use a worfy window** прекращает вход в браузере и открывает вход в окне worfy с заголовком «Sign in — <метка>»; оно
  закрывается само, как только сервис выдал вход. У каждой Integration в этом окне свои cookie, поэтому так входят во
  **второй аккаунт того же сервиса**: браузер вошёл бы под аккаунтом, который он знает. Окно помогает и тогда, когда
  сервис не возвращает браузер на этот компьютер. В «…» то же самое делает **Sign in in a worfy window**.
- **Cancel** прекращает вход. Строка становится такой, какой была до него.

Вкладка браузера в конце показывает страницу самого worfy, которая говорит, закончен ли вход, а worfy выходит на
передний план. Вход, который не удался, говорит причину в своей строке, рядом с ней — Use a worfy window. Те же строки
стоят в Add integration, в Settings → Integrations и в chip-е «MCP n/m». Раздел и Settings, открытые, пока вход идёт,
тоже его показывают; chip показывает только те, что начаты в нём. У одной Integration одновременно идёт один вход, на
каком бы экране он ни был: если другой экран выбрал другой способ, тот, что начал вход, следит за новым. На весь вход
есть 10 минут; не законченный за это время считается неудачным. Вход, начатый, пока идёт Sign out, начинается, когда тот
кончится; до этого его строка говорит «Signing out first…», и в ней только Cancel — в том окне, где выбрали Sign out.

#### From Claude Code

Под Integration-ами группа «From Claude Code» показывает серверы и connector-ы claude.ai Claude Code со статусом,
источником и Allowed или Not allowed, как Edit profile; Allow пишет список `mcp.allowed` Profile-а, как раньше. Profile
без списка показывает список по умолчанию разрешённым, как его получают Session-ы. Серверы и их статус берутся из самой
новой Session Project-а на этой Machine. Без неё в группе только список Profile-а и строка, которая об этом говорит. У Project-а на
Linked machine группа говорит, что эти серверы видны на машине Project-а.

- У сервера, чьё имя — имя сервиса каталога («claude.ai Atlassian», `linear`), есть **Add as integration**: открывает
  Add integration на этом сервисе с адресом каталога. Так же и у сервера plugin-а Claude Code, для которого в каталоге
  есть строка из plugin-ов Claude: он называется `plugin:<plugin>:<server>` (или с `_` вместо `:`). Список Profile-а сам
  не меняется.
- Если такой сервер разрешён, а Integration того же сервиса включена в этом Project-е, строка предупреждает «Two
  <service> tool sets in this Project»: Session-ы получают оба набора и могут взять не тот аккаунт. Она предлагает «Turn
  off <server> in this Project» — убрать имя из списка Profile-а. Пока сервер не разрешён, строка предупреждает до Allow.

#### Settings → Integrations

Settings → Integrations показывает каждую Integration Machine с её статусом, сервисом, Sign out и Remove, а под ними —
«Used in» (Project-ы, которые её используют), On in и Accounts; Remove спрашивает подтверждение, если Integration
включена хоть в одном Project-е. Ответ сервиса на ошибку стоит отдельной строкой. Статус тот же, что показывает раздел
Project-а, насколько worfy знает его, не спрашивая сервис: отвергнутый вход или ошибка, случившиеся в Session, видны и
здесь. У Integration со входом через страницу сервиса, которой нужен вход или у которой ошибка, есть и Sign in — через
первый Project, который её использует, со строками [входа, который идёт](#вход-который-идёт). Integration, которую не
использует ни один Project, показывает «Not used in any Project»; включённая во всех Project-ах — «All Projects» и
называет те, что её выключили. On in и Accounts работают как в разделе Project-а, с той же подсказкой один раз над
строками; Integration, не разрешённая ни одному аккаунту Machine, говорит «Not available to any account: tick one under
Accounts.» Записи, которые Project ещё держит об Integration, которой на Machine больше нет (прерванный Remove), названы
одной строкой с Clean up. Если список Machine не прочитался (файл повреждён или другой версии и отложен в сторону),
строка называет отложенный файл и говорит, что Clean up ждёт: иначе каждая запись выглядела бы удалённой.
Список в любом окне — список этой Machine: в окне, которое показывает Linked machine, Sign in, On in, Accounts и
остальные кнопки всё равно работают с этой Machine, и вход открывается здесь.

#### В Session

- Session Project-а — его Orchestrator или Session Node, на Claude Code или Codex — получает при старте Integration-ы,
  включённые в Project-е (включённые там или включённые во всех Project-ах и там не выключенные), которые Accounts
  разрешает аккаунту Project-а у Vendor-а этой Session, каждую как сервер с именем по метке. Session, для которой worfy не нашёл Project, их не получает.
  Terminal и Terminal AI запускают Claude Code с его собственными серверами и Integration-ов не получают.
- Описание каждого tool-а начинается с метки («[Jira — client A] …»), чтобы агент с двумя аккаунтами одного сервиса
  различал их.
- Tool, чей вход сервис отверг, отвечает «Sign-in needed: <метка>. Ask the user to sign in in worfy.», а не молчит.
  Обновлённый access token Restart Session не требует.
- Refresh, на который сервис не смог ответить (5xx, оборванное соединение, страница 403 от proxy или VPN, страница без
  token-а), — не отвергнутый вход; отвергнутый — только отказ OAuth (`invalid_grant`, `invalid_client`,
  `unauthorized_client`). Tool отвечает «<метка>: the sign-in could not be refreshed: … The sign-in is kept; try again
  later.», строка показывает `Error`, а следующий удавшийся вызов возвращает `Signed in`, и входить никому не нужно.
  Сервис может отказать своими словами, и это каждый раз выглядит одинаково: текст говорит войти заново, если так
  продолжается, — Re-sign in в строке или Sign in в Settings.
- Обновлённые token-ы, которые диск не принимает (файл секретов держит антивирус, диск полон), используются из памяти:
  tool-ы продолжают работать, а worfy повторяет запись через секунду, потом при следующем чтении token-ов, не чаще раза
  в секунду. Пока запись не удалась, файл целиком хранит вход, который был до refresh, поэтому выход из worfy раньше
  этого может кончиться `Sign-in needed`. Sign out, Remove и новый вход убирают и token-ы в памяти.
- Новый вход сохраняется целиком или никак: если диск его не принимает или сервис отвергает его код, Sign in или Re-sign
  in кончается ошибкой, а прежний вход, если он был, продолжает работать.
- В chip-е «MCP n/m» у строки Integration — метка и источник `worfy integration`; её Sign in — собственный вход worfy, в
  браузере по умолчанию, никогда не вход Claude Code или Codex: тогда в строке стоят строки [входа, который
  идёт](#вход-который-идёт). Integration, которую Project включил после старта Session, стоит в группе
  «Enabled in this Project after this Session started.» с Restart Session: он перезапускает Session с тем же разговором и
  даёт ей Integration. Когда не запустились и другие серверы, группа у них общая: её заголовок — «Not started in this
  Session.», а свою причину говорит каждая строка. Этот Restart предлагается только Session с человеком. Подробно —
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
- С полным доступом работают галочки Enabled, Off here и Autopilot, фильтр Tools, Rename, On in, Accounts и Sign in.
  Вход открывается на Machine Project-а, в браузере по умолчанию или в окне worfy там, и строка её называет: «Finish
  signing in in your browser on <Machine>».
- Связь ждёт ответа 30 секунд, а вход может занять у человека 10 минут. Строка дальше ждёт того же входа и никогда не
  начинает второй; вход, отвергнутый или отменённый там, говорит причину здесь. Список tool-ов, на который сервису нужно
  больше времени, чем ждёт связь, тоже приходит — до собственного предела проверки, около двух минут.
- Если другая Machine не отвечает, строка говорит об этом и называет её имя: это не ответ сервиса. Когда Machine снова
  на связи, раздел перечитывает статусы: вход, который там ещё идёт, снова виден, а у отвергнутого за это время причина
  стоит в строке.
- Add integration, token, Sign out и Remove остаются на Machine Project-а: «On the Project's machine only: a token never
  crosses the link.»

### How it works

- **worfy стоит между Session и сервисом.** Integration — сервер MCP worfy, чьи tool-ы — tool-ы сервиса. worfy main
  держит соединение с сервисом — streamable HTTP или stdio процесса, который worfy запускает сам, — одно на Integration
  и Machine, общее для всех Session-ов, которые её используют. Session Claude Code получает сервер внутри процесса worfy,
  как `worfy-canvas`; Session Codex ходит к нему через endpoint worfy на `127.0.0.1` с token-ом Session. Token сервиса не
  доходит до процесса агента: ни в аргументы, ни в окружение, ни в файлы Claude Code или Codex. Секрет Integration,
  который сервис повторил в ответе, читается как `[redacted]` в текстах ответа, в тексте ресурса, в `structuredContent` и
  `_meta` и в ошибке, в том числе token, обновлённый на открытом соединении. Два аккаунта на одном адресе — два сервера с
  двумя именами, поэтому предел «один connector на сервис и аккаунт» здесь не действует. Пока worfy закрыт, tool-ы
  Integration-ов не работают.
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
  аккаунт того же сервиса не подхватывает вход первого; redirect на `127.0.0.1` там перехватывает окно, без слушающего
  порта. Вход в браузере возвращается к listener-у на `127.0.0.1` (RFC 8252): он принимает один ответ с собственным
  `state` этого входа и сразу закрывается — на этом ответе, на Cancel, на выборе другого способа, на Sign out и через 10
  минут. Ответ, который пришёл позже или с другим `state`, ничего не меняет. Страница, на которой кончается вкладка,
  говорит словами worfy, чем кончился вход, без кода, token-а и текста сервиса, и убирает код из адресной строки. Адрес
  своей страницы входа называет сервис, поэтому worfy открывает только `https://` (`http://` — только на этом
  компьютере). Адрес listener-а регистрируется вместе с портом, и следующие входы слушают на том же порту: сервис может
  сравнивать адрес буква в букву. Если порт заняла другая программа или клиента зарегистрировало окно worfy, worfy
  регистрирует другого клиента. Если сервис отказывает такому адресу при регистрации, worfy так и говорит и предлагает
  другой способ — окно worfy; если сервис показывает ошибку на своей странице, её видит только человек, поэтому строка
  говорит, что тогда делать. Сервис может забыть клиента, которого зарегистрировал worfy; тогда его страница при каждом
  входе показывает ошибку и не делает redirect обратно. Поэтому вход, который кончился без redirect-а (отменён, окно
  закрыто или вышло время), пока ни один token Integration не работает, стирает этого клиента, и следующий Sign in
  регистрирует другого. Клиент, которого ввёл человек, а не зарегистрировал worfy, уходит только с Sign out. Если token-ы
  ещё работают, прекращённый Re-sign in ничего не меняет. Access token обновляется внутри соединения, по одному refresh
  за раз: оба проверенных сервиса меняют refresh token при каждом обновлении, и второй refresh со старым стоил бы входа.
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
  провести, поэтому ответ — token. Серверу, который отвечает на `initialize` без token-а, вход не нужен: такой ответ — 2xx,
  в теле которого результат JSON-RPC с версией протокола. По redirect-у worfy не идёт, а 200 с веб-страницей или с
  ошибкой JSON-RPC таким ответом не считается, поэтому страница входа никогда не сойдёт за публичный сервер. После Add
  Integration хранит способ `oauth`, `bearer` или `none`, так что дальше ничто не зависит от того, откуда пришла строка.
- **Фильтр режет то, что получает агент.** Proxy режет `tools/list` фильтром Project-а, а вызов tool-а, который фильтр
  убрал, отказывает до сервиса. Так для Integration соблюдается цена tool-ов в каждом ходе — довод списка Profile-а
  ([ADR-0021](../../adr/0021-mcp-servers-allowlist-in-profile.md)). Цена — длина JSON имён, описаний и схем tool-ов,
  делённая на 4, как оценка token-ов. Для серверов Claude Code экран не обещает, что выключение сервера сэкономит
  контекст: предупреждение о двух наборах tool-ов — о чужом аккаунте.
- **Имена.** Имя сервера — slug метки: латиница, цифры и `-`, не длиннее 24 символов, чтобы полное имя tool-а
  `mcp__<server>__<tool>` укладывалось в 128 символов, которые хранит Claude Code. Разговор и «Always allow» узнают
  аккаунт по имени его tool-ов, поэтому среди Integration-ов Machine имя ведёт к одному аккаунту: Machine даёт
  Integration имя один раз, при добавлении, и хранит его в списке. Включение, выключение или удаление другой Integration
  ничьего имени не меняет. Slug, который есть или был у другой Integration этой Machine, и slug под собственными
  `worfy-…` worfy получают первые символы id Integration: `jira-3f9a1c`. Rename даёт новое свободное имя, если slug метки
  меняется. Имя удалённой или переименованной Integration не достаётся никакой другой, поэтому новая «Jira» после
  удалённой — не `jira`: «Always allow», данный первой, до неё не доходит. Список, созданный до того, как имена стали
  храниться, получает их, когда worfy впервые его читает. Единственный владелец slug-а сохраняет slug. Slug, который есть
  у двух и больше, не достаётся ни одной: он зависел от порядка того, что было включено в Project-е, поэтому никто не
  скажет, чьим был `jira`. Каждая получает часть своего id, `jira`, `jira-2` и так далее не достаются никому, и worfy ещё
  раз спрашивает о том, что раньше пропускал «Always allow». Integration с меткой «Jira 2» получает часть своего id и
  рядом с единственной «Jira»: там, где у Claude Code был свой сервер `jira`, эта «Jira» была `jira-2`, а список не
  говорит, где так было. То же с каждым следующим номером: из «Jira», «Jira 2» и «Jira 3» свой slug сохраняет только
  первая. Номер после единственного slug-а и позже не достаётся никому: «Sentry 2», добавленная рядом с «Sentry» из
  такого списка, получает часть своего id. Правило `mcp__jira-2__*` в настройках пользователя тогда нужно написать для
  нового имени. Не покрыт случай, когда у Claude Code были серверы и `jira`, и `jira-2`, а «Jira» была `jira-3`: «Jira 3»
  без «Jira 2» в списке сохраняет это имя. После списка, отложенного как повреждённый, каждое новое имя содержит часть
  id, потому что имена, которые он дал, неизвестны; удаление отложенного файла этого не меняет.
- **Сервер Claude Code с тем же именем** его сохраняет: в Session рядом с `linear` из Claude Code пользователя имя
  Integration содержит часть её id. При каждом старте Session Claude worfy читает имена этих серверов из файлов Claude
  Code — пользователя и Project-а в `.claude.json` и каждый `.mcp.json` от папки Session вверх — и добавляет те, что нашёл
  последний MCP inventory, поэтому уже первая Session стартует так. Старт ждёт все файлы не дольше двух секунд; файл,
  который за это время не ответил, имён не добавляет. Сервер, выключенный через `/mcp`, тоже держит своё имя: его могут
  включить снова. `linear`, добавленный в Claude Code позже или известный только inventory, забирает имя при следующем
  Restart, а удалённый возвращает его, когда inventory прошёл без него. Тогда `mcp__linear__…` из разговора ведёт к
  другому аккаунту: worfy вместе с «Always allow» помнит, к чьему серверу вело имя, поэтому о первом вызове, который
  прошёл бы, он спрашивает, всё разрешённое под этим именем забывается, а строка в чате говорит, куда имя ведёт теперь.
  Правило для `mcp__linear__*` в собственных настройках Claude Code пользователя worfy не меняет: Claude Code применяет
  его к тому серверу, у которого это имя. Два сервера самого Claude Code под одним именем для worfy — один: если `linear`
  из `.mcp.json` появляется позже рядом с `linear` из `.claude.json` и Claude Code после Restart берёт другой, «Always
  allow» переходит к нему.
- **Пределы имени.** Tool, чьё полное имя всё равно длиннее 128 символов, не показывается. Сервер пользователя из
  `config.toml` Codex с тем же именем в этой Session заменяется, и строка chip-а говорит это.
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
| Вход OAuth, listener и страница браузера, окно входа, Sign out; как входит строка из plugin-ов Claude (`signInWayOf`) | `src/main/integrations/auth/oauth.ts`, `src/main/sign-in-windows.ts`, `src/main/window.ts` |
| Proxy, фильтр, цена | `src/main/integrations/proxy.ts` |
| Имена серверов; имена, которые файлы Claude Code дают его собственным серверам; ответы «Always allow» вместе с их сервером | `src/main/integrations/server-name.ts`, `src/main/integrations/store.ts`; `src/main/vendors/claude/project-mcp.ts`; `src/main/agent/permissions.ts` |
| Какие Integration-ы получает Session: On in, Accounts, Autopilot | `src/main/integrations/session-set.ts` |
| Integration-ы Session Claude Code | `src/main/vendors/claude/query.ts`, `src/main/vendors/claude/mcp.ts`, `src/main/vendors/mcp.ts` |
| Integration-ы Session Codex и endpoint worfy | `src/main/vendors/codex/mcp.ts`, `src/main/mcp/http-server.ts` |
| Строки Integration в chip-е | `src/main/integrations/rows.ts` |
| Строки Health check | `src/main/integrations/health.ts` |
| Каналы `integrations.*`; Add to claude.ai (`integrations.claudeAi`, `integrations.addToClaudeAi`) и строки «claude.ai only» (`CLAUDE_AI_ONLY`) | `src/shared/ipc/integrations.ts`, `src/main/ipc/integrations.ts`, `src/shared/integrations/catalogue.ts` |
| Раздел, Add integration, From Claude Code, цена | `src/renderer/integrations/IntegrationsSection.tsx`, `src/renderer/integrations/AddIntegrationDialog.tsx`, `src/renderer/integrations/ClaudeServers.tsx`, `src/renderer/integrations/dialogs.tsx`, `src/renderer/integrations/model.ts`, `src/renderer/integrations/cost.ts` |
| Строки входа, который идёт, общие для раздела, Add integration, Settings и chip-а | `src/renderer/integrations/sign-in.ts`, `src/renderer/integrations/SignInLines.tsx`, `src/renderer/session/McpChip.tsx` |
| Вкладка в Project settings; Settings → Integrations | `src/renderer/shell/ProjectSettings.tsx`, `src/renderer/settings/IntegrationsSection.tsx` |

**Поток данных.** Для строки из plugin-ов Claude форма сначала вызывает `integrations.signInWay`; main отвечает на него
только для строки, за которую решает сервер, и спрашивает собственный адрес строки. Add integration вызывает `integrations.add` и `integrations.setSecret` (он проверяет token) или
`integrations.signIn` (он открывает браузер, а с `via: 'window'` — окно, и отвечает, когда вход кончился).
`integrations.signInFollow` отвечает, чем кончается вход, который идёт, и сам никакого не начинает: он для экрана,
который вход не начинал, и для случая, когда связь оборвала вызов; `integrations.signInOpenAgain` и
`integrations.signInCancel` — кнопки этого входа, а `signingIn` в списках статусов говорит, что вход идёт. Список Machine
уходит в `<WORFY_DATA_DIR>/integrations/integrations.json`, секреты — в `integrations/secrets.json` под ключами `<id>:access`, `<id>:refresh`, `<id>:client` и `<id>:env:<NAME>`, а
запись Project-а `{ id, enabled, tools, autopilot }` — в поле `integrations` файла `<Project data folder>/settings.json`.
On in и Accounts хранятся в списке Machine (`onIn`, `accounts`; без них — «Projects that turn it on» и All) и меняются
через `integrations.setOnIn` и `integrations.setAccounts`. Там же хранится имя сервера (`serverName`) и имена, которые
больше никому не достаются (`retiredNames`). На старте Session query Vendor-а спрашивает у `session-set.ts`
Integration-ы, включённые для Project-а и его аккаунта этого Vendor-а, и просит у proxy по серверу на каждую.
Proxy сообщает каждую смену статуса строкам Health check и отвечает на `integrations.status` и `integrations.tools`.

#### Test-ы

| Test | Что проверяет |
|---|---|
| `test/unit/integrations-catalogue.test.ts` | Сервисы первой версии без Slack, GitHub только по token-у, пометка Figma, условие admin-а Atlassian; строки из plugin-ов Claude на закреплённом commit-е под Apache-2.0, с пометкой, с вопросом к серверу, со ссылкой на plugin. |
| `test/unit/import-claude-plugins.test.ts` | Импорт на fixture marketplace: строка на каждый удалённый сервер с постоянным https-адресом, правила пропуска, host проверенного списка не дважды, источник и commit файла данных; лицензия и notice в сборке. |
| `test/contract/integrations-store.test.ts` | Список без секретов, секреты 0600 в папке 0700, уникальная метка, Remove вместе с секретами, секреты Integration, заменённые одной записью или оставленные в памяти, поле Project-а, ничего не записано вне папки данных worfy; имена серверов: даны один раз, сохраняются при Rename и Remove других, список времён до имён, повреждённый список и его удалённый файл. |
| `test/unit/integrations-auth-headers.test.ts` | Заголовки Bearer, Basic и свой заголовок, ни одного token-а в ошибке. |
| `test/contract/integrations-token-auth.test.ts` | Проверка token-а через `initialize`: верный, отвергнутый, 403 с текстом сервиса, две Integration-ы на одном адресе, token аккаунта `gh`; строка из plugin-ов Claude на сервере без OAuth: поле token-а, сервер, который не отвечает, Add сохраняет сказанный способ. |
| `test/contract/integrations-oauth.test.ts` | Discovery, одна регистрация на Integration, PKCE и resource, refresh без Restart и один refresh на десять вызовов, refresh, на который сервис не смог ответить, обновлённые token-ы и новый вход, которые диск не принимает, клиент, которого сервис забыл, Sign out; как входит строка из plugin-ов Claude: OAuth при регистрации клиентов, token без неё, «No sign-in» для сервера, который отвечает на `initialize` без token-а (JSON или event stream, его session закрыта), token для веб-страницы, ошибки JSON-RPC или redirect-а. |
| `test/contract/integrations-browser-sign-in.test.ts` | Sign in в браузере по умолчанию: чужой `state`, второй ответ и ответ после Cancel ничего не меняют; Cancel, другой способ, Sign out и предел времени закрывают listener; отказ и адрес, который сервис не принимает; адрес зарегистрирован вместе с портом и используется снова; ни кода, ни state, ни token-а на странице и в log-е. |
| `test/contract/integrations-over-link.test.tsx` | Две Machine через настоящую связь, которая перестаёт ждать раньше, чем закончит человек или сервис: один вход, за которым раздел и chip следят до конца, отвергнутый или отменённый там, длинный список tool-ов, потерянный ответ с именем Machine, статусы и причина отказа, перечитанные, когда связь вернулась. |
| `test/unit/integrations-oauth-redirect.test.ts` | Redirect своей Integration и своего state, окно на partition Integration; listener браузера, его единственный ответ и его страница. |
| `test/contract/web-policy.test.ts` | Окно входа может ходить по страницам сервиса; новые окна и разрешения остаются запрещены. |
| `test/unit/sign-in-windows.test.ts` | Каждый список окон в main обходит окна входа. |
| `test/unit/integration-server-name.test.ts` | Slug метки, часть id при совпадении, имена, которые список времён до имён не отдаёт никому, «Jira 2» рядом с единственной «Jira», занятое имя Claude Code. |
| `test/contract/integrations-proxy.test.ts` | Две Integration-ы на одном адресе, каждая со своими данными, одно общее соединение, секрет stdio-сервера в окружении, отменённые вызовы, сменённый секрет, скрытый секрет, который сервис повторил в ответе. |
| `test/contract/integrations-claude-session.test.ts` | Session Claude Code получает ровно свои включённые Integration-ы рядом с `worfy-canvas`, список Profile-а не тронут, Autopilot, Turn off for this Session, источник и метка строки; две метки с одним slug-ом: имя после Restart, когда одна выключена, «Always allow» не доходит до другой, строка с Restart; сервер Claude Code с именем Integration, известный до старта, после него или добавленный позже: после Restart о его tool-ах спрашивают, с одной строкой о причине. |
| `test/contract/integrations-codex.test.ts` | Integration-ы Session Codex на fake app-server, фильтр на endpoint-е, ни одного token-а там, где его видит Codex или лог. |
| `test/unit/integrations-section.test.tsx` | Строки каждого статуса, фильтр Tools и его цена, галочки, меню «…», подтверждение Remove, Add integration, закрытая через Esc, нажатие мимо или Cancel, неудача после закрытия, «two tool sets» и «Add as integration», Linked machine; строки входа, который идёт, с тремя кнопками, закрытый или неудавшийся вход возвращает прежнюю строку, Test сохранённого token-а; On in, Off here, «Off: not allowed for …»; Accounts скрыт при одном аккаунте и All, виден при двух или при ограничении; подсказка один раз; фокус на On in, когда All убирает строку; tooltip-ы Off here и Autopilot. |
| `test/unit/add-integration-dialog.test.tsx` | Каталог без Slack, «Use in this Project», уникальная Label, поля token-а, Custom server по http и stdio; поиск, который остаётся виден, пока прокручивается одна область под ним, две группы, пометка «from Claude plugins», строка на host-е списка worfy не дважды, адрес у строки из plugin-ов Claude и его нет у строк worfy; форма строки из plugin-ов Claude спрашивает main до Add, её полный адрес с «Plugin page», её поле token-а, причина, «No sign-in» без поля token-а для публичного сервера, отвергнутый вход называет другие способы; группа «claude.ai only» с аккаунтом Project-а и Browse Claude Marketplace, ничего из этого в Project-е на Codex, шаг Add to claude.ai и что открылось. |
| `test/contract/integrations-claude-ai.test.ts` | Add to claude.ai против замены Claude Code: `claude mcp add --web` с папкой аккаунта Project-а (у первого аккаунта — без неё), install link при отказе и без binary, страница, которую называет Claude Code, когда принял `--web`, запуск, остановленный на пределе (SIGTERM, затем SIGKILL), отказ для Project-а на Codex, для Project-а, чьего аккаунта уже нет, и для сервиса не из «claude.ai only», аккаунт, который называет подсказка. |
| `test/unit/integrations-service-entry.test.ts` | Строка, из которой main добавляет Integration: из файла данных или из файла-замены e2e. |
| `test/contract/integrations-screen.test.ts` | Каналы экрана: tool-ы до фильтра и цена после него, Sign out, список Machine с записями об удалённых Integration-ах и Clean up и статус, который знает proxy, token, введённый, пока сервис был недоступен, и перезапуск, Remove из Settings, token аккаунта `gh`. |
| `test/unit/settings-integrations.test.tsx` | Settings → Integrations: строка отложенного списка, Sign in через Project, который использует Integration; On in и Accounts без Project-а, «All Projects», ошибка отдельной строкой; подсказка один раз и строка, не разрешённая ни одному аккаунту; в окне, открытом на Linked machine, каждое изменение идёт на эту Machine. |
| `test/contract/integrations-session-set.test.ts` | Таблица того, что получает Session Claude Code и Codex: On in, Accounts по Vendor-у, запись Project-а, Autopilot. |
| `test/contract/integrations-autopilot.test.ts` | Autopilot получает только Integration-ы с «Available to Autopilot», набор фиксирован на Wave, окна входа нет. |
| `test/contract/integrations-health.test.ts` | Строки Health check: non-critical, по одной на Project, где Integration включена, Sign in у OAuth, без token-а, возврат в OK. |
| `test/contract/integrations-linked-machine.test.ts` | Только чтение, полный доступ с Sign in на Machine Project-а, каналы, которые Linked machine не открыты никогда. |
| `test/e2e/integrations.spec.ts` | Add integration на stub-сервере в собранном приложении, два Project-а на одном адресе, каждый со своими данными, Sign in через OAuth в замене браузера по умолчанию и в окне worfy, Restart, который даёт Integration работающей Session, отвергнутый refresh как «Sign-in needed» в строке и Settings → Health и «Sign in to use it here» в chip-е; поиск находит строку из plugin-ов Claude, и её форма спрашивает адрес-замену на этом компьютере; Add to claude.ai называет аккаунт Claude Project-а, а в Project-е на Codex такой кнопки нет. |
