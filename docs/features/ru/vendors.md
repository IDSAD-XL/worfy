# Vendors

> Перевод [английской версии](../vendors.md), commit `41e0de09`.

Один Feature. **Vendor** — производитель агента, на котором идёт [Session](sessions.md): Claude Code (Anthropic) или Codex
(OpenAI). Страница описывает, как пользователь выбирает Vendor-а и входит в него, что есть и чего нет у Session Codex, как
Orchestrator, Subagent-ы, Binding и Harness работают на Codex и как worfy ведёт каждого агента через одну границу. Сама Session (состояния, очередь, Resume, история) — на странице
[Sessions](sessions.md), панель Limits — на странице [Transcripts and usage](transcripts-and-usage.md). Термины объяснены в
[Concepts](concepts.md).

## Vendors

### Behaviour

**Два Vendor-а.** Claude Code обязателен: проверки первого запуска требуют входа в него ([Onboarding](onboarding.md)). Codex
необязателен. Пользователь, который не входит в Codex, нигде не видит ошибки, и сборка без Codex работает так же: Settings →
Vendors говорит, что Codex в ней нет. worfy входит в каждого Vendor-а только по его подписке: в Codex — аккаунтом ChatGPT.
API-ключ worfy не спрашивает никогда, а Codex, в который вошли по API-ключу, считается Codex-ом без входа.

**Выбор Vendor-а.** «New session» в боковой панели открывает список «New session on» со всеми Vendor-ами этой сборки: первым —
Vendor по умолчанию Project-а с пометкой `default`, за ним остальные. Vendor, в которого никто не вошёл, остаётся в списке
неактивным, и его tooltip называет причину: `Sign in to Codex in Settings → Vendors`. Выбор запускает Session на этом
Vendor-е; Esc или щелчок мимо закрывают список. При каждом открытии списка main проверяет вход в каждого Vendor-а, вход в
которого ещё не находил. Linked machine на сборке без списка сразу запускает Session на Vendor-е по умолчанию своего
Project-а. «New session» в Command palette тоже берёт Vendor по умолчанию. Vendor по умолчанию — поле «Default vendor» в
[Project settings](projects.md); пока его не выбрали — Claude Code. Session, которую запускает «Ship ticket», всегда идёт на
Claude Code. В одном Project Session-ы обоих Vendor-ов живут рядом.

**Orchestrator и Autopilot на Codex.** Orchestrator Project-а тоже идёт на Vendor-е по умолчанию; Vendor читается при его
следующем старте: «New Orchestrator Session» или следующий запуск worfy. Пока Orchestrator работает, он держит этот Vendor, и так же
его держит каждая новая Session Orchestrator-а, которую Autopilot запускает для Wave. Сохранённая Session другого Vendor-а не
продолжается: начинается новая, а старая остаётся в истории ([Sessions, Orchestrator](sessions.md#behaviour)). Autopilot ведёт
Orchestrator на Codex так же, как на Claude Code: unattended, в preset-е Full access. Budget он взвешивает по окнам Codex,
ждёт сброса исчерпанного окна Codex и останавливается с `vendor-quota`, когда Codex отказывает в ходе, хотя ни одно окно не
исчерпано. Run на Codex отказан, пока hook-и Harness не подтверждены в `/hooks` Codex. Подробности — на странице
[Autopilot](autopilot.md#во-время-run-а).

**Вход в Vendor-а.** В Settings → Vendors строка на каждого Vendor-а этой сборки: Claude Code с пометкой `required`, Codex —
`optional`. Строка, где вход выполнен, показывает `Signed in: <email> · <plan>`, как проверка входа при первом запуске. У
Vendor-а без входа — «Sign in to <Vendor>». Для Codex main начинает вход ChatGPT и открывает его страницу в браузере; строка
пишет «Finish the sign-in in your browser…», даёт «Cancel», а потом показывает аккаунт, которым вход закончился. Пока
этот вход идёт, повторное нажатие кнопки, в Health check или после закрытия Settings, снова открывает страницу того же входа.
Адреса этой страницы нет ни в одном сообщении и ни в одном log-е. Вход,
оставленный открытым, отменяется через 10 минут и при выходе из worfy. Для Claude Code строка называет команду для терминала, своего или
Terminal Node, `claude`, говорит, где взять Claude Code, если терминал этой команды не знает, и даёт «Check again»; в окне, которое показывает Linked machine, она говорит, что Node должен быть в Project-е
этой Machine, чей вход показывает строка. Vendor, которого в этой сборке нет, пишет `Codex is not part of this build of
worfy.` и ничего не предлагает. Проверка или вход, которые не удались, — строка в их ряду; ничего не всплывает. worfy не
хранит token-ов: каждый Vendor хранит свой вход в своей домашней папке.

**Аккаунты Vendor-а в Settings → Vendors.** У Vendor-а с одним аккаунтом остаётся строка, описанная выше. У Vendor-а с двумя
аккаунтами и больше вместо неё список: метка, под кем вход в аккаунт был подтверждён (`<email> · <organisation>`), и состояние
входа в его папке сейчас — `Signed in · <plan>`, `Not signed in` или `Signed in as another account: …`, когда в папке не тот
вход, который подтверждён. У каждого аккаунта есть «Sign in again», «Rename» и, у всех кроме первого, «Remove». Метка,
набранная в «Rename» и не сохранённая, не теряется: другой раздел и закрытие Settings сначала спрашивают. «Sign in
again» открывает Terminal Node на Canvas активного Project-а и набирает команду с папкой аккаунта перед ней,
`CLAUDE_CONFIG_DIR='<folder>' claude` (Codex: `CODEX_HOME='<folder>' codex login`; в PowerShell `$env:CODEX_HOME =
'<folder>'; codex login`; у первого аккаунта такой переменной нет), поэтому профиль shell, который сам задаёт эту
переменную, её не перебивает. Пользователь входит там и нажимает «Check again»; Node исчезает, когда кончается его shell.
Аккаунты принадлежат этой Machine. В окне, которое показывает Linked machine, «Sign in again» ничего не открывает, а его строка
просит сначала открыть Project этой Machine.
«Remove» сначала спрашивает и говорит, что папка остаётся: worfy убирает аккаунт из своего списка и никогда не удаляет папку.
Когда аккаунтом пользуются Project-ы (его называют их настройки, см. [Projects](projects.md)), вопрос называет их и убирает
аккаунт только по «Remove anyway». Второй аккаунт Vendor-а привязывает каждый Project этой Machine, который не называет
никакого, к первому аккаунту Vendor-а, поэтому новый аккаунт не переносит ни одного Project-а. Последовательность, которая
добавляет аккаунт, уже сделана: метка (и метка первого аккаунта, по умолчанию `Default`), затем «New folder»
(`~/.claude-<label>`, `~/.codex-<label>`) или «Use existing folder», Terminal для входа и `<label>: <email> ·
<organisation>` для подтверждения. Набранное в ней тоже не теряется: пока аккаунт не добавлен, другой раздел или закрытие
Settings сначала спрашивает. Но ни одна кнопка её пока не открывает: кнопка появится, когда Session-ы начнут работать в
папке аккаунта. «Copy settings from "<first label>"», для New folder по умолчанию включённая, один раз копирует CLAUDE.md,
settings.json без его status line, MCP-серверов, ключей входа и token-ов и переменных папок в его `env`, skills, agents,
commands и plugins (Codex: AGENTS.md, prompts, skills); вход, MCP-серверы, transcript-ы, история и memory не копируются
никогда. Когда копирование не удалось, новая папка удаляется, аккаунт не добавляется, а ошибка называет код, а не путь. Папка
Codex, которую создаёт worfy, начинается с `mcp_oauth_credentials_store = "file"` в её config.toml. В существующую папку
ничего не пишется. Эти каналы — `local`: Linked machine никогда не добавляет и не убирает аккаунт этой Machine и не входит в
него. Каждая папка аккаунта получает свою строку входа в Health check ([Onboarding](onboarding.md)), Harness, который в неё
ставится и в ней обновляется ([Harness](harness.md)), и защиту guard-а, как у `~/.claude` и `~/.codex`
([Auto-approval](auto-approval.md)).

**Значок Vendor-а.** Vendor показан именем рядом со своим логотипом цвета текста (звезда Claude у Claude Code, знак OpenAI у
Codex): на live Session Node перед папкой, коротко (`Claude`, `Codex`, полное имя — в tooltip); в шапке Session view после
заголовка; в первом блоке rail-а, «Vendor»; в списке Vendor-ов «New session». Панель Limits и строки «In transcripts»
показывают только логотип, имя — в tooltip. У Orchestrator-а значка нет. Сообщения агента в transcript подписаны именем
Vendor-а, `claude` или `codex`; у Orchestrator-а остаётся `orch`.

**Чат Session Codex.** Он работает как у Session Claude Code ([Sessions](sessions.md)). Сообщение, отправленное во время хода,
ждёт в очереди Session и уходит после результата хода. Interrupt отменяет открытые запросы подтверждения и останавливает ход;
сразу после `/compact`, пока Codex не назвал его ход, — как только тот будет назван.
Конец хода не закрывает запрос подтверждения из thread-а Subagent-а: он кончается вместе с ходом этого thread-а. Закрытие,
падение и Resume ведут себя как у Claude Code; Resume продолжает тот же thread Codex. Размышления Codex видны в виде
сводки, которую даёт сам Codex. Ход заканчивается, когда Codex говорит, что он завершён, в любом статусе, или сообщает об ошибке,
которую не повторяет; Session тогда idle. После ответа ход ждёт Stop hook-ов Codex, а под Codex Stop hook Harness запускает gate,
что может занять минуты: пока идёт Stop hook, transcript после ответа показывает строку «Stop hook» со spinner-ом. Исключение —
Session в main checkout репозитория, не в linked worktree, например Orchestrator: её Stop gate не запускает и только
задерживается, пока лежит red marker прошлого run-а; остановка Subagent-а там gate по-прежнему запускает. Запуск hook-а,
который закончился молча, убирает свою строку; тот, что заблокировал, упал или что-то сказал, остаётся, как hook Claude Code.

Поиск Codex в сети и его просмотр файла с картинкой — тоже вызовы в чате; у поиска видно, что он искал или какую страницу
открыл. Вызов, который Codex так и не закончил, например вызов MCP tool, прерванный через Interrupt, кончается вместе со
своим ходом и говорит `Cut off before it had a result: it may or may not have run.` Команда хода, который завершился, может
работать в фоне дальше и кончается, когда об этом скажет Codex. Когда Codex ведёт ход на другой модели, чем выбрана, notice говорит
об этом один раз на каждую такую модель, а tooltip пикера модели и расход этого хода называют ту модель, которая отвечает; следующий
ход снова на выбранной. Notice говорит и о том, когда он не смог принять свою настройку и когда он задал вопрос формой, которую worfy не показывает: Codex
продолжает без ответа, а notice повторяет вопрос. План хода, который ведёт Codex, не показывается.

**Model, effort и permissions Session Codex.** Три пикера под полем ввода предлагают то, что предлагает Codex.

- Model: модели, которые называет запущенный Codex; первой — «Default (<model>)», модель, которую Codex отмечает как модель
  по умолчанию. Смена действует со следующего хода. На «Default» tooltip пикера называет модель, на которой Codex работает, как
  только начинается ход.
- Effort: уровни выбранной модели, от низшего. Если уровень не выбран, tooltip пикера называет уровень, на котором работает
  Codex: тот, который он назвал при старте или Resume Session, если он есть у модели, иначе уровень модели по умолчанию из
  списка Codex. При старте названный уровень — это `model_reasoning_effort` из `config.toml` пользователя, при
  Resume это может быть уровень последнего хода. «Default», выбранный после уровня, возвращает уровень, показанный раньше. После
  Resume с выбранным уровнем «Default» — это уровень модели по умолчанию.
- Permissions: три preset-а словами Codex; описание — tooltip каждой строки.

| Preset | Описание |
| ------ | -------- |
| Read only | Codex reads files and asks before it edits a file or runs a command. |
| Auto | Codex edits files and runs commands in the project folder; it asks before anything outside it. |
| Full access | Codex edits any file and runs any command, with network access, without asking. Когда hook-и Harness подтверждены, его guard всё равно отказывает в записи в защищённые места домашней папки, в `.git/hooks/` и в `.git/config`, в команде, которая меняет настройки ОС, и в скачанном скрипте, который запускает shell ([Skills, agents and hooks](skills-agents-and-hooks.md)). |

Новая Session Codex переводит сохранённый выбор в термины Codex: Bypass permissions, режим по умолчанию, — это Full access;
Accept edits — Auto; Ask before tools и Plan only — Read only. Каждый уровень effort Claude Code есть и у Codex, включая `max`;
вместо уровня, для которого у Codex нет имени, берётся уровень модели по умолчанию. Выбор сохраняется у Node, как у Claude Code,
и остаётся после перезапуска worfy и после Resume.

**Запросы подтверждения Session Codex.** Codex спрашивает перед командой, правкой файлов или вызовом MCP tool-а (ниже), и в
transcript появляется та же карточка, что у Claude Code, с заголовком «Permission request». Команда показана целиком с папкой,
где она идёт, `in <folder>`; правка файлов — её файлы, по одному в строке. У файла, который правка ещё и переносит, видны оба
пути целиком: старый, стрелка и новый; файлы, которые правка удаляет, стоят под списком ещё раз, `Deletes: <files>`. Что правка
пишет в файл, видно в строке вызова над карточкой. Шапка карточки называет файлы так же, и так же — Journal unattended run-а о
запросе, в котором он отказал при выключенном Auto-approval. У запроса доступа к сети есть строка с host-ом и протоколом,
`Network access to <host> (<protocol>)`, с командой или без неё. У запроса на ввод в уже работающую команду есть строка `Input
to a running command`, а его заголовок говорит «Codex wants to send input to a running command». Needs you, уведомление и
status block Orchestrator-а называют эти два запроса так же: `Input to a running command: <text>`, а доступ к сети без команды —
его строкой. Вызов MCP tool-а, который worfy не может назвать, там читается `A tool of the MCP server <server>`. Когда Codex говорит,
зачем он просит команду или правку файлов, эта причина стоит под шапкой, на месте заголовка, и больше нигде на карточке. Скрытые
символы, в том числе в этой причине, записаны как `\uXXXX`, как на каждой карточке разрешения ([Sessions](sessions.md)): имя файла с переводом строки внутри остаётся
одной строкой. Ответы — варианты Codex в его порядке:

- Accept: только этот запрос.
- Accept for this Session: этот запрос и такой же снова, до конца Session. Команда та же, когда совпадают её текст, папка,
  окружение и вид (команда или ввод в работающую команду), а если она просит доступ к сети — то и host с протоколом. Правка
  файлов та же, когда она называет те же файлы, переносит каждый переименованный файл в то же место и просит ту же папку для
  записи до конца Session или не просит никакой. Когда что-то из этого отличается, запрос Codex снова открывает карточку.
- Decline: отказ в этом запросе, ход продолжается.
- Decline and stop the turn: отказ и остановка хода.

Запрос, чью команду или файлы worfy назвать не может, не предлагает «Accept for this Session». Запрос доступа к сети — один из
таких: Codex присылает его без команды и папки. Interrupt, закрытие Session и падение отменяют открытый запрос.

**Вызов MCP tool-а.** В Read only и Auto Codex спрашивает, прежде чем вызвать tool MCP-сервера, если сервер не пометил tool
как безопасный (например, только читающий): одинаково для tool-ов worfy (Canvas, Browser), Integration и собственных серверов
человека. Карточка называет вызов `mcp__<server>__<tool>`, как и его строка в transcript, говорит «Codex wants to call the
tool <tool> of the MCP server <server>» и показывает аргументы. Когда Codex формулирует вопрос иначе, карточка показывает
этот вопрос, а tool worfy берёт из вызова, который идёт в том же thread-е; если и это не помогает, карточка называет только
сервер. Карточка, Ask и блок состояния Orchestrator-а показывают скрытые символы в именах и в вопросе кодом (`\u200B`),
перенос строки тоже. На Linked machine Masking читает текст до этого, поэтому слово сразу после такого символа
маскируется. Ответы:

- Accept: только этот вызов.
- Accept this tool for this Session, когда Codex его предлагает и worfy знает tool: этот tool этого сервера с любыми
  аргументами. Этот ответ хранит сам Codex, пока не кончится его процесс, поэтому после Restart он спрашивает снова. Ответ
  навсегда, который Codex записал бы в свой config, не предлагается.
- Decline: отказ в вызове, ход продолжается. «Decline and stop the turn» здесь нет: из-за отказа в вызове MCP Codex ход не
  останавливает.

Запрос Subagent-а кончается вместе с ходом этого Subagent-а, как и другие его запросы. Unattended Session отвечает через
[Auto-approval](auto-approval.md#во-время-run-а). При Auto-approval All worfy принимает каждый запрос любой Session Codex этого
Project-а, каждый раз только этот один запрос ([Auto-approval](auto-approval.md#all)).

MCP-сервер может и сам попросить у человека ввод: форму для заполнения или страницу, которую надо открыть. Формы для этого у
worfy нет: запрос отклоняется, а Session говорит «The MCP server <server> asked for input, which worfy does not show here: the
request was declined.»

В результате правки файлов в transcript по строке на файл: `add`, `update` или `delete` и его путь, а у перенесённого
файла — оба пути со стрелкой между ними. Скрытые символы в путях показывает кодами окно, как и в имени MCP-сервера выше:
событие несёт их как есть, чтобы Masking узнал слово рядом с таким символом раньше, чем его прочтёт Linked machine.
Перенос строки в пути стоит как `\u{A}` уже в событии, потому что одно изменение — одна строка. Session Codex, которая
переносит файл в папку Card, считается последней, кто правил Card, как и та, что пишет туда файл.

**Slash-меню Session Codex.** «/» открывает то же меню, что у Claude Code. В нём две команды, которые выполняет app server
Codex, `/compact` и `/review`, затем включённые skills Codex, каждый со своим описанием. `/review` делает ревью
незакоммиченных изменений или следует инструкциям, набранным после команды. `/compact` и `/review` выполняются только между
ходами: отправленные во время хода, они возвращаются notice с просьбой отправить снова, когда ход закончится. Ревью — такой же
ход, как любой другой: Interrupt его останавливает, его текст показывается один раз, а сообщение, отправленное за это время,
ждёт в очереди и начинает следующий ход. Сообщение,
которое начинается с имени skill-а, вызывает этот skill. Последняя строка меню, «Not every command is listed», неактивна; её
tooltip говорит, что остальные команды Codex работают только в его собственном терминале.

**Subagent-ы Session Codex.** Codex хранит каждого Subagent-а отдельным thread-ом, и worfy строит дерево Subagent-ов Session
из этих thread-ов. Они видны на Canvas и в rail так же, как у Claude Code ([Sessions, Subagent](sessions.md#subagent)): с
именем и типом, которые им дала модель, моделью, первой строкой preview thread-а и статусом:

| Статус | Когда |
| ------ | ----- |
| `running` | Codex сообщает, что агент начал работу, снова работает после сообщения, идёт или ещё стартует, или сообщений нет, а его thread активен |
| `done` | Codex сообщает, что он закончил или выключен, или сообщений нет, а его thread не активен |
| `interrupted` | Codex сообщает, что он прерван, или Subagent, которого Session запустила сама, ещё работал, когда прервали последний ход Session, или неизвестно, чем он кончился, а с запуска worfy или уже 90 минут от него нет признаков жизни |
| `error` | Codex сообщает об ошибке или что агент не найден, его запуск не удался, или его thread кончился системной ошибкой |

Сообщения берутся из thread-а агента, который его запустил. Если конца Subagent-а там нет, worfy читает собственный thread
Subagent-а: когда последний ход в нём закончен, не удался или прерван, Subagent — `done`, `error` или `interrupted`. Ход без
записанного конца может ещё идти, в том числе ход самой Session, а с ним и её Subagent-ы. В thread-е, который начала worfy, он кончился, если последний признак жизни старше
запуска нынешней worfy: его Codex завершился вместе с прежней. В любом thread-е, и в thread-е терминала тоже, Subagent, который 90 минут
не подаёт признаков жизни, как и все, кого он запустил, показан `interrupted`, как и в чате ниже. После нового признака он снова `running`, когда worfy в следующий раз прочитает дерево.

Дети, которых Codex запускает сам (ревью, сжатие контекста, сведение памяти, guardian), не показываются, и всё под ними
тоже. У Subagent-а Codex нет transcript-а, который читает worfy, поэтому его Node ничего не открывает. Пока один из них
работает, worfy спрашивает дерево снова каждые 5 секунд, и каждый запрос запускает короткоживущий процесс Codex; два окна на
одной Session делят эти запросы. Thread законченного Subagent-а не читается снова, пока Codex не скажет, что он изменился. Если Codex
завершился или не ответил посередине, остаётся последнее дерево; один thread, который он отказался прочитать или отдал в виде, непонятном worfy, остальных не прячет.

Пока идёт ход Session, его Sequence показывает дорожку каждого Subagent-а, которого запустила сама Session, а transcript —
строку, как у Claude Code и как их потом показывает история. Subagent, который ещё работает, когда ход кончился, — background
task этой Session: Autopilot, «Restart when idle», Close и Restart ждут его или спрашивают о нём. Он остаётся таким, пока не
кончится его собственный ход или thread, пока не прервут следующий ход Session или пока не кончится процесс Codex; того, кто 90
минут не подаёт признаков жизни, worfy больше не ждёт, поэтому конец, который Codex не прислал, ничего не держит вечно.
Остальные кончаются вместе с ходом. Когда такой task кончается, Codex хода не начинает, поэтому Autopilot продолжает сразу, без
двух минут, которые он даёт Claude Code. В thread Session конец Subagent-а, который работал дальше после хода, Codex не записывает, поэтому история
показывает его работающим, а после перезапуска worfy — остановленным, хотя разговор и продолжается; его Node и строка в rail
показывают конец из его собственного thread-а. Subagent, которому агент
дал новую задачу, снова работает в той же строке и на той же дорожке и кончается так, как кончилась эта задача.

**Binding Session Codex.** Session Codex связывается с Ticket-ом по тем же правилам, что Session Claude Code
([Workflow, Binding](workflow.md#binding)). Её сигналы берутся из команд её thread-а Codex: последний `ticket claim`, папка
последней команды (иначе папка самого thread-а) и ветка, которая сейчас checked out в этой папке. Правка файла Ticket-а
Binding не даёт, как у Claude Code. Skills и Subagent-ы Session Codex сигналов не дают. Правило «ticket done» автоматического
Archive доходит до Session Codex так же.

**Harness в Codex.** Единственный installer Harness — тот, что в popover-е версии и в First run, — ставит его и в Codex, как plugin
Codex, и пишет три его агента, `worfy-implementer`, `worfy-reviewer` и `worfy-scout`, в папку агентов Codex. Codex держит
hook-и нового или обновлённого plugin-а выключенными, пока пользователь не подтвердит их в `/hooks`, и строка Codex
popover-а версии показывает, как это сделать. Установка, подтверждение и то, как каждая гарантия workflow держится на Codex, — на странице
[Harness](harness.md#in-codex).

**Чего у Session Codex нет.** worfy не эмулирует то, чего у Vendor-а нет. Capability `hooks` у Codex выключена, с причиной
«worfy does not run hooks in Codex yet.»; hook-и Harness исполняет сам Codex, после подтверждения. Разовые запросы —
черновик профиля Project, [Terminal AI](terminal.md), Code story и вопрос о её строках — идут только на Claude Code: на Project-е
Codex Code story не начинается, вопрос тоже, а progress bar показывает эту причину. `@path` в тексте такого запроса остаётся
текстом: Claude Code не прикладывает к нему файл (`src/main/vendors/claude/attachments.ts`).

**Limits по Vendor-ам.** В панели Limits на toolbar раздел на каждого Vendor-а: окна Claude Code, 5 часов и 7 дней, и, пока
выполнен вход в Codex, окна, которые сообщает его план, с подписью по длине (`5h`, `weekly`), которую toolbar сокращает (`weekly`
показывается как `7d`).
Отдельная квота, которую Codex ведёт для одной модели, не показывается и ни одно из этих окон не меняет. Подробности — в
[Limits](transcripts-and-usage.md#limits).

**Session-ы Codex на Canvas.** Thread-ы Codex этого Project-а, начатые в worfy или в терминале, есть в истории Session-ов как
`worfy · Codex` или `terminal · Codex`. Thread, начатый вне worfy и изменённый за последние 10 минут, сам получает read-only
Node с transcript, прочитанным у Codex, и Resume продолжает его на live Node. Подробности — на странице
[Sessions](sessions.md).

**GitHub в Session Codex.** Hook Codex не может задать окружение Session, поэтому worfy кладёт `GH_TOKEN` аккаунта
`github.account` Profile-а в окружение процесса Codex. Когда этот token получить нельзя, например потому что в gh нет входа для
этого аккаунта или не удалось прочитать Profile, Session всё равно стартует. Её transcript открывается notice-ом о том, что GitHub
этой Session недоступен и
почему, со ссылкой «Open Health check»; в окне на Linked machine на её месте строка «Open Health check on <name>», которая
называет ту Machine. Когда в gh нет входа для аккаунта, GitHub ему отказал или не удалось прочитать Profile, строка
GitHub access её Project-а сразу падает в Health check и там проверяется снова. Для непрочитанного Profile совет строки
зависит от причины, как его даёт эта проверка (см. [Gate and GitHub](gate-and-github.md)). Когда gh не установлен или не
ответил вовремя, строка остаётся как была. Ни
notice, ни строка, ни log не содержат token-а.

**Вход в Codex в Health check.** В Health check есть строка «Codex sign-in» в группе Codex, всегда non-critical, потому что
Vendor по умолчанию — Claude Code, а Session Codex сама говорит, чего ей не хватает. При выполненном входе строка показывает
`<email> · <plan>`. Без входа она предупреждает и предлагает «Sign in to Codex…» — тот же вход, что в Settings → Vendors,
и второе нажатие снова открывает его страницу; когда он закончен, проверки идут снова. Когда `CODEX_HOME` называет папку, которой нет, строка предупреждает и показывает её путь. Codex app-server, который не стартует или не отвечает, делает строку «Couldn't check»
вместо поломки. В сборке без Codex или на Machine, где Codex ни разу не запускали (нет домашней папки Codex), строки нет, поэтому
пользователь, который никогда не выбирал Codex, не получает о нём предупреждения. Сама строка никогда не открывает First run.

**Tool-ы worfy в Codex.** Session Codex в Project получает те же MCP-серверы, что Session Claude Code, `worfy-canvas` (Canvas
и Cards с `worfy.ask`) и `worfy-browser`, по HTTP на `127.0.0.1` с token-ом своего процесса. Подробности — на страницах
[Cards](cards.md) и [Browser](browser.md). Вызова tool-а `worfy-canvas` Codex ждёт до 11 минут, а не свои 60 секунд по
умолчанию, поэтому `autopilot_start` и `profile_propose` могут ждать пользователя 10 минут. О вызове `profile_propose` Codex не
спрашивает никогда: само предложение — запрос разрешения с Accept и Decline, та же карточка, что в Session Claude Code. О
других tool-ах canvas и о Browser Codex спрашивает по preset-у, как о любом MCP tool-е («Вызов MCP tool-а» выше). Включённые
Integrations Project-а приходят тем же путём, каждая под своим именем сервера, с фильтром tool-ов Project-а; token сервиса
остаётся в worfy ([MCP servers of a Session](mcp-servers.md#codex)).

**MCP-серверы в Codex.** У Session Codex тот же chip «MCP n/m» и тот же popover, что у Session Claude Code, с Reconnect и
Sign in. Собственные серверы пользователя показаны как есть: список Profile к ним в Codex не применяется, поэтому ни одна
строка не «not allowed», и Allow нет ни у одной. Turn off for this Session нет, потому что Codex не умеет выключить сервер
только для одного thread-а, а открытие popover-а новых серверов не подхватывает. Подробности — на странице
[MCP servers of a Session](mcp-servers.md#codex).

**Поиск.** «In transcripts» в Command palette ищет по thread-ам Codex этого Project-а вместе с transcript-ами Claude Code
([App shell](app-shell.md)).

**Getting started.** Пока Codex есть в сборке, в панели Getting started есть необязательная ссылка «Use Codex too», которая
открывает Settings → Vendors ([Onboarding](onboarding.md)).

### How it works

- **Одна нейтральная модель.** Остальной worfy говорит только в типах worfy: события Session (`AgentEvent`), записи
  transcript, окна Limits (`LimitWindow`) и capabilities. Driver каждого Vendor-а переводит своего агента в них. Зачем:
  третий Vendor — это новый driver, а не правка всего приложения ([ADR-0094](../../adr/0094-vendor-seam.md)).
- **Capabilities, а не имена.** Интерфейс никогда не проверяет, на каком Vendor-е идёт Session. Он читает capabilities
  Vendor-а Session: флаги «да или нет» (Subagent-ы, hook-и, MCP в процессе приложения, tool-ы canvas, steer, resume, список
  прошлых Session-ов, стабильная смена модели, разовый запрос без tool-ов, полное slash-меню, Harness), откуда берутся Limits,
  preset-ы permissions и уровни effort. У каждого отсутствующего флага есть причина, которую показывает tooltip. Session, чьи
  capabilities main дать не может, считается Session Claude Code, как Node, сохранённый без Vendor-а.
- **Driver из частей.** У driver-а каждого Vendor-а одни и те же части, и `harnessHooks` необязательна:

  | Часть | Что даёт | Claude Code | Codex |
  | ----- | -------- | ----------- | ----- |
  | capabilities | Флаги и списки | Статические, с моделями live Session | Статические, с моделями live Session |
  | session | Старт и resume Session | Agent SDK `query()` | `thread/start`, `thread/resume`, `turn/start` |
  | account | Кто вошёл; вход | `accountInfo()` | `account/read`, `account/login/start` |
  | limits | Окна Limits | `rate_limit_event`, status line, запрос usage | `account/rateLimits/read`, `account/rateLimits/updated` |
  | history | Прошлые Session-ы и их transcript-ы | JSONL-файлы в `~/.claude/projects` | `thread/list`, `thread/read` |
  | commands | Slash-меню | `supportedCommands()` | `skills/list` и две встроенные команды |
  | mcp | MCP-серверы worfy | В процессе приложения | HTTP на `127.0.0.1` |
  | oneShot | Разовый запрос | `query()` | Отказ |
  | harnessHooks | Исполняет ли Vendor сейчас hook-и Harness | Нет: Claude Code исполняет hook-и plugin-а без подтверждения | `hooks/list` |

- **Agent SDK импортирует только driver Claude Code.** Больше никто в worfy его не импортирует, поэтому сообщения SDK не
  доходят ни до слоя Session, ни до renderer.
- **Codex идёт как `codex app-server`.** worfy говорит с ним JSON-RPC через stdin и stdout. У каждой Session свой процесс.
  Каждая проверка аккаунта, опрос Limits и чтение истории запускают свой короткоживущий процесс и закрывают его после ответа;
  они идут в собственной пустой папке worfy, а не в Project. Handshake называет клиента `worfy` и не просит experimental API,
  поэтому worfy не может опереться на experimental-методы: сервер в них отказывает. Каждое входящее сообщение проверяется по
  JSON Schema закреплённого Codex; не прошедшее становится событием `unknown` и строкой в log, а не падением.
- **Item-ы Codex становятся событиями worfy.** Текст по мере прихода даёт `delta`, законченное сообщение агента — `text`,
  сводка размышлений — `thinking`. Команды, правки файлов, вызовы MCP tool-ов, поиски в сети и просмотры картинок дают
  `tool_use` и `tool_result`; вызов, который его ход оставил открытым, даёт `tool_result` с `cutOff`, а его поздний конец — ничего. Конец хода
  даёт `result`, расход token-ов — `context`, запрос подтверждения — `permission_request` с ответами, которые принимает
  Codex: четыре для команды или правки файлов, до трёх для вызова MCP tool-а, который Codex присылает как elicitation
  (`mcpServer/elicitation/request`). События других thread-ов процесса, то есть Subagent-а, в transcript Session не
  показываются: наружу идут только команды, правки файлов и вызовы MCP этого Subagent-а, как `tool_use` и `tool_result` под
  id его thread-а, для его строки статуса (Sessions, Subagent), а его начало и конец — как события `subagent` (`subagent-events.ts`). Дерево Subagent-ов читается из
  thread-ов (`thread/list`, `thread/read`) в отдельном короткоживущем процессе. В thread-е, прочитанном из истории, item-ы
  Codex о Subagent-ах становятся событиями `subagent`, поэтому история Session показывает строку на каждого Subagent-а, а
  упавший или прерванный ход даёт свой `result`, кроме последнего хода, конец которого не записан, если только thread начал не worfy или признак жизни в нём был уже при этом запуске worfy (`updatedAt` — не такой признак: его может сдвинуть Resume); ход внутри `/review`, который Codex всегда записывает прерванным, не даёт его.
- **Очередь — у worfy.** Session Codex держит очередь сообщений в main, как Session Claude Code. Своя очередь Codex —
  experimental-метод. Driver умеет направить сообщение в идущий ход (`turn/steer`), но Session отдаёт ему сообщение только
  между ходами.
- **Закреплённый Codex.** worfy запускает ту версию Codex, которую поставляет, и никогда не ту, что установил пользователь:
  `@openai/codex` 0.166.0, точная версия в `package.json`. Типы протокола и JSON Schema в репозитории сгенерированы этой
  версией, и lint проверяет, что они ей соответствуют. Codex — под Apache-2.0: его LICENSE и NOTICE лежат в ресурсах сборки,
  в папке `codex`.
- **Домашняя папка Codex — пользователя.** Codex хранит вход и thread-ы в `CODEX_HOME`, иначе в `.codex` в домашней папке.
  `CODEX_HOME`, заданный в файле login shell, например в `.zshrc`, действует, как бы worfy ни открыли: Session-ы первого
  аккаунта работают в этой папке, в неё же входит `codex login` в Terminal-е, и там же worfy читает и пишет его аккаунт,
  Limits, настройки и Harness. Если shell её не задаёт или не дал окружение вовремя, действует `CODEX_HOME` самого worfy.
  Папка берётся один раз и не меняется до перезапуска worfy, даже если shell ответил поздно. До него папка — догадка:
  Orchestrator сохраняет разговор, которого Codex там не нашёл, а Resume и пустой transcript говорят, что shell не ответил и
  что worfy нужно запустить снова. Относительный путь не
  считается, `~` в начале — домашняя папка. Папку, которой нет, называют строка «Codex sign-in» в Health check, когда эта
  строка показана, и log worfy.
- **Разговоры из другой папки.** worfy не переносит thread-ы: начатые в `~/.codex` до того, как `CODEX_HOME` назвал другую
  папку, остаются там, и в списке их нет. Resume и пустой transcript такой Session, а также Orchestrator, который начинает
  вместо неё новый разговор, пишут «Codex looked in <folder>; older conversations are in ~/.codex». Их по-прежнему открывает
  `CODEX_HOME=~/.codex codex resume` в Terminal-е, а в worfy — после того, как `CODEX_HOME` убрали из файла shell и worfy
  перезапустили.
- **Какие папки ищет worfy.** worfy смотрит на `.codex` в домашней папке и на `CODEX_HOME` из окружения login shell, того же, которое получают Session-ы
  (`src/main/storage/vendor-homes.ts`), и только на то, есть ли хоть одна из этих папок: без них Codex считается Codex-ом без
  входа, и процесс Codex не запускается ни для аккаунта, ни для Limits, ни для истории.

#### Windows

Бинарник — `codex.exe` из пакета платформы, x64 или arm64. Процесс запускается без shell. Папка thread-а сравнивается с корнем
Project-а с любым разделителем и без учёта регистра.

### Implementation

| Что | Где |
| --- | --- |
| Id Vendor-ов, подписи, логотипы, подсказка о входе | `src/shared/vendors/vendor.ts` |
| Capabilities и capabilities Claude Code | `src/shared/vendors/capabilities.ts` |
| Интерфейс driver-а и его частей | `src/main/vendors/driver.ts`, `src/main/vendors/session.ts`, `src/main/vendors/account.ts`, `src/main/vendors/limits.ts`, `src/main/vendors/history.ts`, `src/main/vendors/commands.ts`, `src/main/vendors/mcp.ts`, `src/main/vendors/one-shot.ts`, `src/main/vendors/harness-hooks.ts` |
| Driver Vendor-а | `src/main/vendors/registry.ts` |
| Driver Claude Code | `src/main/vendors/claude/`; перевод сообщений SDK — `src/shared/vendors/claude/events.ts` |
| Driver Codex | `src/main/vendors/codex/index.ts`, по файлу на часть: `capabilities.ts`, `session.ts`, `account.ts`, `limits.ts`, `history.ts`, `commands.ts`, `mcp.ts`, `one-shot.ts`, `harness-hooks.ts` |
| Процесс Codex, клиент JSON-RPC, проверка по схеме | `src/main/vendors/codex/launch.ts`, `src/main/vendors/codex/app-server.ts`, `src/main/vendors/codex/rpc.ts`, `src/main/vendors/codex/schema.ts` |
| Item-ы Codex в события, approval-ы | `src/main/vendors/codex/items.ts`, `src/main/vendors/codex/approvals.ts` |
| Строка входа в Codex в Health check | `src/main/first-run/vendor-checks.ts` (test-ы: `test/contract/codex-account.test.ts`); Session без GH_TOKEN: `test/contract/codex-session-gh-token.test.ts` |
| Закреплённый бинарник | `src/main/vendors/codex/binary.ts`, `electron-builder.yml`, `build/codex/` |
| Сгенерированные типы и схема протокола | `src/main/vendors/codex/protocol/`, `scripts/codex-protocol.mjs` |
| Vendor Session и «New session» | `src/main/agent/node-sessions.ts`, `src/main/agent/app-registry.ts` |
| Выбор Vendor-а и значок | `src/renderer/session/NewSessionVendor.tsx`, `src/renderer/session/VendorBadge.tsx`, `src/renderer/session/rail/VendorRail.tsx` |
| Settings → Vendors | `src/renderer/settings/VendorsSection.tsx`, `src/main/ipc/vendors.ts`, `src/shared/ipc/vendors.ts` |
| Аккаунты Vendor-а: список, New folder и Copy settings, вход, прочитанный в папке аккаунта, Terminal для входа | `src/main/vendors/accounts-store.ts`, `src/main/vendors/account-folders.ts`, `src/main/vendors/account-sign-in.ts`, `src/main/vendors/claude/account-folder.ts`, `src/renderer/settings/sign-in-terminal.ts` (test-ы: `test/contract/vendor-account-folders.test.ts`, `test/contract/vendors-accounts-ipc.test.ts`, `test/unit/settings-vendor-accounts.test.tsx`, `test/e2e/vendor-accounts.spec.ts`) |
| Пикеры, карточка подтверждения и slash-меню по capabilities | `src/renderer/session/useCapabilities.ts`, `src/renderer/session/composer/Pickers.tsx`, `src/renderer/session/PermissionCard.tsx`, `src/renderer/session/SlashMenu.tsx` |
| Session-ы Codex этого Project-а | `src/main/vendors/codex/sessions-on-canvas.ts` |
| Subagent-ы Session Codex | `src/main/vendors/codex/subagents.ts`, `src/main/vendors/codex/subagent-events.ts`, `src/main/ipc/claude-home.ts`, `src/renderer/claude-home/subagents.ts` |
| Сигналы Binding Session Codex | `src/main/vendors/codex/binding.ts`, `src/main/ipc/bindings.ts`, `src/main/layout/archive.ts` |
| Vendor Orchestrator-а, отказ Run-а на Codex | `src/main/agent/app-orchestrators.ts`, `src/main/agent/orchestrator.ts`, `src/shared/ipc/orchestrator.ts` |
| Harness в Codex | `src/main/harness/codex-install.ts`, `src/main/harness/codex-agents.ts`, `src/renderer/harness/CodexHooksStep.tsx` |

**Поток данных.** «New session» с Vendor-ом уходит в main, который проверяет вход через часть account этого Vendor-а и
запускает Session на его driver-е. Session получает `AgentEvent` от SessionHandle driver-а, каким бы ни был Vendor, и
отправляет их во все окна. Renderer спрашивает `agent.capabilities` о capabilities Session и строит по ним пикеры, карточку
подтверждения и slash-меню.

**Фейк Codex.** Test-ы никогда не запускают настоящий Codex, не входят в аккаунт и не читают `~/.codex` разработчика. Под
`WORFY_CODEX=fake` driver запускает `test/fixtures/codex-app-server/fake-app-server.mjs` вместо бинарника: под исполняемым
файлом самого worfy в запуске разработки, под `node` из PATH в собранном приложении, у которого fuse RunAsNode выключен
(`scriptRunner` в `src/main/program.ts`). Фейк играет сценарий из `test/fixtures/codex-scripts/` по шагам: `WORFY_CODEX_SCRIPT` называет сценарий
(по умолчанию `turn`), `WORFY_CODEX_LOG` — файл, куда фейк пишет request-ы worfy, `WORFY_CODEX_HOME` хранит его thread-ы.
Фейк также исполняет hook-и plugin-а, установленного в его `CODEX_HOME`, по правилам закреплённого Codex
(`test/fixtures/codex-app-server/hook-runner.mjs`): hook запускается, только когда подтверждён с верными hash-ами,
`PreToolUse` может отказать tool-у, `Stop` и `SubagentStop` могут удержать ход, а `SessionEnd` получает не больше 3 s. На
`hooks/list` фейк отвечает по этому plugin-у. Он держит sandbox thread-а: `read-only` отказывает в правке файла и в
команде, которая пишет, и ни один sandbox не пускает правку файла за пределы папки thread-а. `WORFY_CODEX=absent` означает
сборку без Codex. Под vitest настоящий бинарник не запускается и без `WORFY_CODEX`.
`test/setup-contract.ts` и `test/e2e/launch-env.ts` выставляют `WORFY_CODEX=fake` и `CODEX_HOME` во временной папке для каждого
run-а.

**Compatibility suite.** `test/contract/codex-compat.test.ts` связывает test-ы с закреплённым Codex. Записи живого app-server в
`test/fixtures/codex-messages/` должны быть сняты с закреплённой версии, каждое записанное сообщение должно проходить её JSON
Schema, а у каждого шага сценариев фейка должны быть вид, пути ключей и типы, которые есть в записях, или исключение с
причиной. Записи снимает владелец командой `scripts/codex-capture.mjs --use-my-login`, которая запускает закреплённый Codex с
`CODEX_HOME` во временной папке; без этого флага и под CI скрипт отказывает.

**Основные test-ы.**

- Граница: `test/contract/vendor-sdk-imports.test.ts` (SDK импортирует только driver Claude Code),
  `test/contract/vendor-imports.test.ts`, `test/unit/vendor-driver-types.test.ts`, `test/contract/session-vendor-parts.test.ts`.
- Driver Codex: `test/unit/codex-capabilities.test.ts`, `test/unit/codex-items.test.ts`, `test/unit/codex-rpc.test.ts`,
  `test/unit/codex-binary.test.ts`, `test/unit/codex-in-build.test.ts`, `test/unit/codex-protocol.test.ts`,
  `test/unit/codex-limits.test.ts`, `test/unit/codex-history.test.ts`, `test/contract/codex-app-server.test.ts`,
  `test/contract/codex-session.test.ts`, `test/contract/codex-account.test.ts`, `test/contract/codex-history.test.ts`,
  `test/contract/codex-session-limits.test.ts`, `test/contract/codex-session-mcp.test.ts`, `test/contract/codex-fake.test.ts`,
  `test/contract/codex-fake-hooks.test.ts` (hook-и и sandbox фейка).
- Subagent-ы и Binding: `test/contract/codex-subagents.test.ts`, `test/unit/subagent-trees.test.tsx`,
  `test/e2e/codex-subagents.spec.ts`, `test/contract/codex-binding.test.ts`.
- Orchestrator и Harness на Codex: `test/contract/codex-orchestrator.test.ts`,
  `test/contract/app-orchestrators.test.ts`, `test/contract/codex-harness-hooks.test.ts`,
  `test/contract/harness-codex-install.test.ts`, `test/contract/codex-parity.test.ts`, `test/e2e/codex-hooks-step.spec.ts`.
- Интерфейс: `test/contract/sessions-vendor.test.ts`, `test/contract/vendors-ipc.test.ts`,
  `test/unit/settings-vendors.test.tsx`, `test/unit/vendor-badge.test.tsx`, `test/unit/permission-card.test.tsx`,
  `test/e2e/vendor-picker.spec.ts`, `test/e2e/codex-session.spec.ts` (preset-ы, slash-меню и approval на фейке),
  `test/e2e/onboarding-codex.spec.ts`, `test/e2e/limits-vendors.spec.ts`, `test/e2e/codex-sessions-on-canvas.spec.ts`,
  `test/e2e/codex-transcript-search.spec.ts`.
