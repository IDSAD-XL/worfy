# Onboarding

> Перевод [английской версии](../onboarding.md), commit `41e0de09`.

Как разработчик проходит путь от свежей установки до одного влитого Ticket-а. На странице три раздела. First run описывает
проверки Machine и действия, которые исправляют найденное. Getting started описывает список из шести шагов в панели в правом верхнем углу окна.
Demo project описывает небольшой Project, который worfy создаёт для этого списка. Термины объяснены в [Concepts](concepts.md).

## First run

### Behaviour

First run — это диалог поверх окна. Он перечисляет, что нужно worfy и Harness на этой Machine, и предлагает действие для того,
что можно исправить отсюда. Пока пользователь не подтвердит, ничего не меняется.

**Когда открывается сам.** worfy решает это один раз за загрузку окна. «Закрывался» значит, что диалог хотя бы раз закрыли на этой
Machine, любым способом.

| При запуске | Что открывается |
|---|---|
| Ни разу не закрывался, новый пользователь | Страница «Welcome to worfy», затем проверки |
| Ни разу не закрывался, существующий пользователь | Проверки |
| Закрывался, и сейчас падает проверка, которая не падала при последнем закрытии | Проверки |
| Закрывался, и новых упавших проверок нет | Ничего |

«worfy version» и строка Harness plugin при Harness старее этой сборки здесь никогда не считаются: они падают, но при запуске
о них сообщает toast, а не этот диалог. Не считаются и строка Project-а, строка, которую создал сбой фичи, и строка, проверяемая
по сети: First run — для настройки Machine. Строки, проверяемые по сети, добавляются после того, как запуск решил: запуск сеть не
ждёт. Он решает по тем строкам, которые показал бы диалог: строка, проверенная заново, пока шли проверки запуска, например потому
что Harness за это время установили, считается по своему более новому ответу.

Что значит новый и существующий пользователь, сказано в разделе [Getting started](#getting-started).

**Другие входы.** «First-run checks» в Command palette открывает проверки в любой момент, с Project-ом и без него. То же делает
«Open checks» в шаге 1 Getting started. То же делают кнопки «First-run checks…» в диалоге «Add project», когда Harness останавливает
подключение или нет gh. Settings → Health показывает те же строки, действия и «Check again». Открытие этого раздела запускает
проверки, а закрытие Settings не считается закрытием First run. Settings → Health — это Health check: его открывают кнопка
Health check на rail sidebar-а и строка «Health check» в Command palette ([app-shell.md](app-shell.md#sidebar)).

**Страница «Welcome to worfy».** Она коротко объясняет три понятия: Project + Harness, Orchestrator и Canvas. Под ними ссылка
«worfy Guide» открывает [worfy Guide](app-shell.md#worfy-guide) поверх First run, а First run остаётся на этой странице. Проверки
уже идут за ней. «Next» ведёт к ним. «Close» закрывает диалог как любое другое закрытие, поэтому сама страница больше не появится. При любом
другом входе First run начинается с проверок.

**Страница «Meet Assistant».** Между страницей приветствия и проверками worfy один раз предлагает [Assistant](assistant.md), пока
предложение в силе: Assistant выключен, никогда не представлялся, а пользователь его не включал и от него не отказывался. Страница
говорит, что Assistant делает и чего никогда не делает и что он расходует Claude Limits пользователя; цены она не показывает. «Turn
on and meet» включает Assistant, и он представляется в своей секции. «Not now» отказывается от предложения насовсем. Обе кнопки ведут
дальше к проверкам. Если закрыть First run на этой странице, он закрывается как со страницы приветствия, а предложение остаётся
наверху секции Assistant.

**Проверки.** В каждой строке есть chip (OK, Warning, Failed, Unknown или Running…, пока идёт её действие), что найдено, строка о
том, что делать, и иногда команда с «Copy» или кнопка действия. Строка не в OK называет свой уровень рядом с именем:
«Critical» или «Non-critical». Строка, которую не удалось проверить, вместо найденного говорит «Couldn't check: <reason>», и её
chip серый, а не цвета поломки. У строки, проверка которой ещё идёт, chip «Checking…», и таких слов в ней нет. Chip наверху
подводит итог: «Everything is ready» или
«2 failed · 1 warning · 1 not checked · 1 being checked». Пока идёт проверка, этого chip-а нет: вместо него кнопка «Check again» пишет
«Checking…» со spinner-ом.

**Порядок.** Самые важные строки идут первыми — и в First run, и в Settings → Health: critical-строки не в OK, затем другие строки
не в OK, затем строки в OK. Строки остаются в своей группе; внутри группы они идут в этом порядке, а группы — по своей первой
строке. Группы, строки которых весят одинаково, сохраняют порядок таблицы ниже. Строки Project-а — отдельная группа на каждый
Project, «Projects · <name>»; у входа в Codex и у Linked machine-ов тоже свои группы.

**Fix.** Строка, которую чинит безопасная кнопка (она делает только то, что можно отменить, и не трогает чужих данных), показывает
эту кнопку как «Fix» основным цветом; её tooltip говорит, что она делает («Use alice»). Остальные кнопки строки сохраняют свои
имена.

| Группа | Строка | Что спрашивает | Когда не OK |
|---|---|---|---|
| Claude Code | Sign-in | Учётную запись у процесса Claude Code, за 60 с | Failed, если вход не выполнен: запустить `claude`, затем /login — в Terminal Node, а пока нет ни одного Project-а, в терминале; если `claude` в терминале нет, строка сначала советует установить Claude Code. Failed и при отсутствии ответа. Когда аккаунтов Claude Code два или больше, название строки заканчивается меткой первого аккаунта, и строка critical, только пока этот аккаунт использует какой-то Project из списка |
| Claude Code, Codex | Sign-in · `<label>` | По строке на каждый [Vendor account](vendors.md), добавленный после первого: вход, прочитанный в его папке | Failed, если вход не выполнен, с «Sign in…», которая открывает Terminal для входа в этот аккаунт. Строка аккаунта Claude Code critical, только пока его использует какой-то Project из списка; строка аккаунта Codex никогда не critical |
| Codex | MCP sign-ins · `<label>` | Когда аккаунтов Codex два или больше: хранит ли каждая папка Codex свои входы MCP в файле (`mcp_oauth_credentials_store = "file"` в её `config.toml`) | Warning, non-critical, если нет: тогда аккаунты делят их в системном keychain. «Fix» сначала спрашивает, затем пишет эту строку в `config.toml` той папки; если это ссылка, она остаётся ссылкой, а запись идёт в файл, на который она ведёт, с сохранением его прав. Если верхний уровень файла не читается (строка или массив без конца) или ключ задан в нём дважды, ничего не пишется, а ошибка называет строку, которую надо исправить руками |
| Claude Code | Claude Code in the terminal | `claude --version` против версии в этой сборке | Warning, если его нет, он старее или версия не читается, с `claude update`, кроме случая, когда его нет. Session-ы в worfy в любом случае работают на своей копии |
| Command-line tools | git, gh, jq | `--version` | Failed, с `brew install <tool>`, которой нужен Homebrew, о чём и говорит строка; git macOS без Command Line Tools — Failed с `xcode-select --install`, а остановленный лицензией Xcode — с `sudo xcodebuild -license accept` (ниже); `unknown`, без команды установки, если ответа не было за 15 с |
| Command-line tools | git identity | `user.name` и `user.email`, вне любого репозитория | Warning, с двумя командами `git config --global` |
| Command-line tools | node | Версия 22 или новее | Failed, с `brew install node`; `unknown`, без команды установки, если ответа не было за 15 с |
| GitHub | GitHub accounts | `gh auth status` | Failed, если нет gh и если ни одна учётная запись не вошла, с «Sign in…»; `unknown`, без кнопки, если gh не ответил за 15 с |
| worfy | worfy version | Состояние Update этой копии; только там, где Update включён (упакованная копия Stable или `WORFY_UPDATE=1`) | Failed с «<version> available», пока ждёт Update (но не после отката с него), с «update failed», последней строкой log сборки и «Show log» после упавшей сборки, и с «<tool> not found» и командой его установки, когда сборка не нашла git, node или pnpm |
| Harness | Harness plugin | Состояние установщика | Failed, если не установлен («Install»), при ошибке установщика («Retry») и если стоит более старая версия («Update»). Warning, если выключен, с `claude plugin enable worfy@worfy-harness`, или если стоит та же версия из другой сборки («Replace»); такая строка становится Failed с «Update», когда GitHub говорит, что установленная сборка старее. OK, как `<SHA> from <source>` с «Replace», если Harness установлен вручную с GitHub или из clone; Failed, как `not installed, the marketplace from <source>` с «Replace», если вручную добавлен только его marketplace ([Harness](harness.md#a-harness-installed-by-hand)) |
| Harness | Plugin dependencies | Plugin-ы, нужные plugin-у Harness | Failed, если какого-то нет, с «Install…». Warning, если проверить их пока не удалось |
| Harness | Harness scripts | `profile --help`, запущенный так же, как при чтении Epic-ов, за 15 с | Failed с exit code или сигналом и словами script-а: тогда worfy не читает Epic-и. Warning без Harness или без этого script-а |
| Harness | Harness on Claude Code | Contract-набор Harness (настоящий binary против заменителя Messages API: без модели, без ключа, без входа) с копией Harness этой сборки: один раз на собственном Claude Code worfy («<version> (worfy)») и один раз на том, что в терминале («<version> (terminal)»; без `claude` в PATH этой строки нет). Он запускается один раз на пару из версии Claude Code и версии Harness, и ни одна другая строка его не ждёт: пока ответа нет, строка говорит «running the checks…». Ответ хранится в папке данных worfy (`harness-claude.json`), если выполнились все проверки, а «Run again» запускает набор заново. Выход из worfy останавливает идущий запуск | Failed, если упала проверка из набора: строка называет её («guard-reset-hard: the guard did not refuse…»), приходит toast с «Open Health», а «Copy details» копирует ответ каждой проверки. Не проверено, если набор не смог запуститься (binary не стартовал, `claude.cmd` из npm на Windows): о Harness это ничего не говорит. Warning, если Claude Code называет предупреждение plugin-а. У строки терминала на версии новее копии worfy есть «Changelog». Платные eval здесь не запускаются |
| Harness | Old Harness in ~/.claude | Файлы старого Harness | Warning, с «Move…» |
| qmd | qmd | Версия 2.8.3 | Warning, если стоит другая версия, или если не установлен: «Install…» либо команда установки node, если node нет или он старше 22.14 (или это 23.0–23.5) (`brew install node`, на Windows `winget install OpenJS.NodeJS.LTS`). Установленный qmd на таком node тоже даёт Warning |
| qmd | qmd models | Дан ли ответ на вопрос о моделях | Warning с размером и «Skip…», и «Download…», когда qmd установлен. После пропуска строка OK, а «Download…» остаётся, пока qmd установлен |
| qmd | qmd collections | Коллекции каждого подключённого Project-а с Profile и папки всех коллекций, у которых есть команда для обновления | Warning с «Set up…» или с тем, что поставить сначала. Warning и для коллекции, папки которой больше нет: qmd её не обновляет. Это касается и коллекции удалённого Project-а: строка называет её с командой, которая снова делает clone этой копии или удаляет коллекцию |

Codex — необязательный [Vendor](vendors.md). Строка «Codex sign-in» есть, когда Codex входит в сборку и им здесь пользовались: OK с
аккаунтом, Warning с «Sign in to Codex…», когда вход не выполнен, Warning с путём, когда `CODEX_HOME` называет папку, которой нет, Unknown, когда его app-server не запустился. Сама она First run
никогда не открывает.

Размер моделей — 2.4 GiB или 2.2 GiB, если у какого-то Profile документы на русском. Строки qmd сообщают о найденном только как
Warning, потому что без qmd Harness ищет через grep. Они ищут qmd в PATH, затем в глобальной папке npm (`npm prefix -g`), как и
script-ы Harness, поэтому этой папке не обязательно быть в PATH. На ответ инструменту даётся 15 с. Проверка, которая бросила
исключение, — Failed
с этой ошибкой, остальные строки всё равно работают.

**Действия.** Действие, которое что-то меняет, сначала показывает нативный диалог с «Confirm» и «Cancel», где названо, что произойдёт:
команда, папка и загрузка. Запускает его только «Confirm». Исключение — «Use <login>»: щелчок сразу записывает `github.account`, без диалога. Действия идут по одному, и пока идёт действие, диалог First run нельзя
закрыть. После действия проверки запускаются снова, кроме «Sign in…». Действие, которое упало, делает строку своей проверки Failed с
«The last attempt failed: …» до следующей попытки или пока сама проверка не пройдёт.

- «Install», «Update», «Replace», «Retry» и «Install…» в строках Harness запускают установщик Harness. Сборка для разработки показывает
  состояние и такой кнопки не предлагает, если `WORFY_CLAUDE_HOME` не указывает на sandbox.
- «Install…» в строке qmd запускает `npm install -g` для qmd в login shell. Модели — отдельный шаг. Если npm завершился
  успешно, а qmd нет ни в PATH, ни в глобальной папке npm, действие падает и называет эту папку.
- «Download…» и «Skip…» отвечают на вопрос о моделях. «Set up…» запускает script коллекций для каждого Project-а, у которого их нет.
  На установку даётся 10 минут, на загрузку — 2 часа, на script — 30 минут на каждый Project: по истечении лимита worfy завершает команду вместе со всем, что она запустила, и
  строка говорит, какой лимит истёк. При выходе из worfy он просит их завершиться: программа, которая игнорирует SIGTERM, может его
  пережить, как и программа на Windows, если `taskkill` не успел запуститься. После лимита или выхода уже загруженные модели
  остаются, а следующий «Download…» загружает модель, оборванную посередине, с начала, до 1.2 GiB.
- «Sign in…» спрашивает, затем ставит Terminal Node на Canvas активного Project-а с набранным `gh auth login`, и диалог закрывается.
  Пользователь отвечает на вопросы gh там и проверяет снова. Без Project-а кнопки нет, строка показывает команду для копирования.
  В окне, которое показывает Linked machine, она ничего не открывает, см. [На Linked machine](#на-linked-machine).
- «Move…» открывает форму переноса старого Harness, которая спрашивает сама.
- «Fix» запускает безопасную кнопку своей строки. Она есть у строки GitHub access Project-а, для найденного
  логина, и у строки входа в MCP server аккаунта Codex.

**«Check again»** сначала заново читает окружение login shell, поэтому инструмент, добавленный rc-файлом после запуска, становится
виден. Project в sidebar, у которого не прочитался Layout, затем пробует снова сразу. Ответ приходит, когда ответили и строки,
проверяемые по сети.

**git остановлен лицензией Xcode.** Когда Xcode установили или он обновился сам, git macOS отвечает на каждую команду
ошибкой, пока человек не примет лицензию Apple. Тогда строка git говорит «git is stopped by the Xcode license» и даёт
`sudo xcodebuild -license accept`; рядом сказано, что эта команда принимает лицензию Apple. worfy не запускает её и ничего
не принимает за вас. Остальным экранам в это время неоткуда читать git, поэтому и каждое окно говорит об этом один раз —
сообщением с «Copy command» и «Open Health»; оно уходит само, когда git снова отвечает. Закрытое, оно не возвращается,
пока git в промежутке не заработал. На macOS строка спрашивает и тот git, который находит сам worfy: у worfy, открытого из
Finder, нет PATH вашего терминала, и git Xcode может стоять, когда в терминале другой. Две строки git проверяются заново,
когда чтение worfy встретило отказ, когда git этих чтений после него ответил (fetch, который прошёл через другой git, не
считается) и, пока строка об этом говорит, каждый раз, когда окно
worfy получает фокус.

**Отчёт между проверками.** Строки всегда приходят со своим уровнем: `critical`, когда основная работа без строки не идёт,
`non-critical`, когда фича только работает хуже. `gh` и аккаунты GitHub critical, только пока у Project-а этой Machine `origin` на
GitHub. Строка, которую не удалось проверить (нет сети, timeout), — `unknown`, и она никогда не critical. Фича, у которой сбой на
строке, сообщает об этом отчёту, и строка сразу выходит из `ok`, без запроса в сеть. Затем идёт одна проверка этой строки, не
чаще раза в минуту на Project. Когда та же фича снова работает, строка возвращается в `ok` без проверки. Когда окно worfy
получает фокус, строки не в `ok`, последняя проверка которых старше 5 минут, проверяются снова. Так проверяется только строка со
своей собственной проверкой, в том числе GitHub accounts; остальные строки Machine ждут «Check again» или Settings → Health. Таймера нет. Каждое изменение отчёта уходит
в окна.

Строка Harness проверяется снова и после каждой установки Harness из worfy. Из двух ответов для одной строки остаётся тот, чья
проверка началась позже: проверка всех строк, которая началась до установки, не возвращает старую версию — ни при запуске worfy, ни
после «Check again». Строки, проверяемые по сети, подчиняются тому же правилу.

**«Start Getting started»** стоит рядом с «Close» у нового пользователя, пока шаг 6 Getting started не отмечен. Кнопка закрывает
First run так же, как «Close», и показывает панель Getting started, развёрнутую и с фокусом на её заголовке.

**Что отправляет worfy.** Пока у worfy есть адрес для [ежедневного Report-а](storage-and-diagnostics.md#ежедневный-report) и включён switch «Send
daily reports», между проверками и кнопками стоит «worfy now reports its own errors», всегда на виду. Это текст notice-а, который остальные
видят после старта; «Close» или 3 секунды на переднем плане значат, что человек предупреждён.

#### Windows

Список тот же, с такими отличиями. Первая строка диалога говорит «PC» вместо «Mac». Инструменты ищутся в PATH окружения, которое worfy
строит для Session, а не login shell. Команда для отсутствующего инструмента — `winget install` с `Git.Git`, `GitHub.cli`, `jqlang.jq`
или `OpenJS.NodeJS.LTS`. У инструмента, который не ответил, завершается всё дерево процессов.

- jq не обязателен: если его нет, он сломан или не ответил вовремя, это Warning.
- **Git Bash** (Command-line tools): ищется так же, как его ищут Session-ы. Failed, если не найден и если
  `CLAUDE_CODE_GIT_BASH_PATH` называет несуществующий файл или файл в папке Windows, например запускатель WSL.
- **Windows version** (группа Windows): сборка 19044, Windows 10 21H2, или новее, иначе Failed. Нечитаемая сборка — Warning.
- **Architecture** (группа Windows): всё, кроме x64, — Warning. Предпочитается архитектура машины, а не процесса worfy.
- **PowerShell** (группа Windows): OK с PowerShell 7. Только с Windows PowerShell — Warning с `winget install Microsoft.PowerShell`.
- **Limits from terminal** (Claude Code): запускает ли status line Claude Code bridge Limits из Harness home
  (`~/.claude/worfy-harness/statusline-bridge.mjs` на Windows) и есть ли там его файл — в папке каждого аккаунта Claude Code, иначе
  Warning, который называет каждый аккаунт без него. «Set up…» читает аккаунты в момент щелчка, копирует bridge из приложения в
  Harness home и меняет в каждой папке только эту настройку, после диалога с нынешней и новой командой. `settings.json`,
  который сам — ссылка, например в папку dotfiles, остаётся ссылкой: запись идёт в файл, на который она ведёт, а ссылка,
  которая никуда не ведёт, получает отказ. Два аккаунта Claude Code, у которых `settings.json` — один файл, получают отказ до
  диалога, потому что команда называет один аккаунт. У сборки для разработки своего bridge нет, и кнопки в строке нет.

#### На Linked machine

First run и Settings → Health всегда описывают Machine, на экране которой показаны. Linked machine не может запускать эти проверки и
действия здесь. В «Add project» для папки на Linked machine диалог говорит, что Harness настраивается на той Machine, в её собственных
first-run checks, и что вход в gh делается там же.

Окно, которое показывает Linked machine, всё равно проверяет эту Machine, но Canvas в нём принадлежит Linked machine. Поэтому «Sign
in…» строки GitHub accounts и строки Vendor account-а там ничего не спрашивает и не открывает Terminal. Её tooltip и строка в диалоге
после нажатия говорят `Open a Project of this Machine first: this sign-in is this Machine's, and its Terminal opens on that Project's
Canvas.` Команду строки GitHub по-прежнему можно скопировать. Входы, которым Canvas не нужен, работают как обычно и открываются на этой
Machine: Codex — в браузере, Integration — в своём окне.

### How it works

**Проверки только читают, а действия всегда спрашивают.** Проверка ничего не пишет. worfy не ставит git, gh, node и jq: он даёт команду
для копирования. То, что он запускает сам, он сначала называет.

**Окружение то же, что получают агенты.** Пройденная здесь проверка должна значить, что Session найдёт инструмент. Поэтому инструменты
запускаются с окружением login shell ([ADR-0007](../../adr/0007-claude-code-launch-environment.md)), а на Windows с окружением,
построенным для Session ([ADR-0057](../../adr/0057-agent-environment-on-windows.md)). Строка Harness scripts использует runner и окружение
чтения Epic-ов, поэтому падает по тем же причинам, что и это чтение.

**Вход — это вопрос к Claude Code.** Процесс Claude Code стартует как для Session и отвечает на `accountInfo()`
([ADR-0009](../../adr/0009-claude-code-login-check-account-info.md)). Он не получает prompt, не может использовать инструменты и
закрывается после ответа, ошибки или timeout-а.

**Отметка.** Закрытие диалога пишет собственный файл worfy `first-run.json` в папке данных
([ADR-0005](../../adr/0005-worfy-own-state-inventory.md)) с проверками, которые падали в этот момент. При каждом следующем запуске main
гоняет проверки и открывает диалог только из-за нового падения, поэтому известное падение не возвращается при каждом запуске. Упавшее
действие считается, только пока его проверка не проходит, поэтому причина, исправленная вне worfy, диалог не откроет.

### Implementation

- `src/main/first-run/checks.ts` содержит все проверки и `runChecks`. Система, её release, архитектура и ответы инструментов приходят
  через `CheckDeps`, поэтому test-ы проверяют Windows на любой машине.
- `src/main/first-run/actions.ts` содержит `FirstRunActions`: диалоги, одно действие за раз и падения по строкам. Сама работа — в
  `src/main/harness/install.ts`, `src/main/harness/qmd.ts` и, для Limits from terminal, `src/main/harness/migrate/apply.ts`.
- `src/main/first-run/health-reports.ts` держит отчёт между проверками: строки последних проверок, строки, проверенные по сети,
  сообщения фич (`reportFailure`, `reportOk`) и проверки одной строки. Уровень каждой строки — в `src/shared/health/severity.ts`,
  там же худший уровень отчёта.
- `src/main/first-run/git-row.ts` проверяет две строки git заново, когда лицензия Xcode останавливает git и когда отпускает. Что git
  ответил чтениям worfy, отмечает `src/main/git/xcode-license.ts`, сообщение окна — `src/renderer/shell/xcode-license-toast.ts`,
  команда — в `src/shared/health/xcode-license.ts`.
- `src/main/ipc/first-run.ts` связывает их с приложением, пишет и читает отметку и сообщает Getting started о каждом отчёте. Каналы — в
  `src/shared/ipc/first-run.ts`, все с отметкой доступа `local`; `firstRun.reportChanged` несёт каждое изменение отчёта.
- `src/renderer/shell/FirstRun.tsx` — диалог. `src/renderer/shell/FirstRunConcepts.tsx` — страница приветствия.
  `src/renderer/shell/FirstRunChecks.tsx` рисует строки в их порядке (`checkBlocks`, `rowRank`) с уровнем и Fix и запускает действия
  для диалога и для `src/renderer/settings/HealthSection.tsx`. `src/renderer/shell/first-run-store.ts` держит состояние вне React.
- `WORFY_FIRST_RUN_AUTO=0` не даёт диалогу открыться самому, для e2e-запусков, кроме его собственных.
- Главные test-ы: `test/contract/first-run-checks.test.ts`, `test/contract/health-reports.test.ts`,
  `test/contract/health-git-row.test.ts`, `test/unit/xcode-license-toast.test.tsx`,
  `test/unit/health-severity.test.ts`, `test/unit/settings-health.test.tsx`, `test/unit/first-run-windows.test.ts`,
  `test/unit/first-run-concepts.test.tsx` и `test/e2e/first-run.spec.ts`, который использует подставные инструменты из
  `test/fixtures/first-run-tools/`.

## Getting started

### Behaviour

Getting started — плавающая панель в правом верхнем углу окна, под toolbar. Пока окно показывает Session view, панель стоит ниже:
под заголовком Session и местом её find bar, поэтому «Detailed», Interrupt и find bar по ⌘F панель не перекрывает. Ширина панели около
320 px, высота — по содержимому, до 70 % окна; содержимое прокручивается внутри только в окне поменьше. В ней шесть шагов, которые
проводят один Ticket Demo project от Orchestrator-а через ревью до merge. Она ничего не блокирует и никогда не бывает модальным окном.

**Слой панели.** Панель стоит над Canvas, Session-ами и sidebar и под любым диалогом и меню: First run, Add project, Connect, выбор
папки, Command palette, Settings и меню открываются поверх неё. У неё нет затемнения фона, и она не удерживает фокус. Клик вне её
рамки доходит до того, что под ней. Toast-ы не заходят на панель и на её pill: они встают под ней в той же колонке.

**Свёрнутая.** Кнопка справа от заголовка панели, с tooltip «Collapse», оставляет в том же углу только pill «Getting started ·
n/6», где n — число отмеченных шагов. Клик по pill снова разворачивает панель. Свёрнута панель или нет, хранится в настройках
приложения, поэтому переживает перезапуск и одинаково во всех окнах Machine. Pill — это не скрытый Getting started: «Skip» скрывает
и то и другое.

**Новый и существующий пользователь.** worfy решает это один раз, до первого окна, и больше не пересматривает.

| Пользователь | Чем определяется | Что получает |
|---|---|---|
| Новый | В списке нет Project-ов, не считая Demo project | Панель показывается сама, а First run, если ни разу не закрывался, начинается со страницы приветствия |
| Существующий | В списке есть Project, или список не прочитался и отложен в сторону | Панель скрыта, pill нет. Один notice в углу, «New: Getting started — a guided demo of worfy.», с «Open» и «Not now» |

Notice держится, пока пользователь не ответит или не закроет его. Как бы он ни ушёл, в следующем окне или при следующем запуске
он не вернётся. «Open» показывает панель.

Существующему пользователю так же один раз предлагают Assistant, пока предложение в силе: один notice в углу, «New: Assistant,
worfy’s own agent, tells you what waits across your Projects and why. It is off until you turn it on.», с «Meet Assistant» и «Not
now». «Not now» отказывается от предложения насовсем. «Meet Assistant» открывает секцию Assistant, где стоит то же предложение с «Turn
on and meet». Если notice закрыть любым другим способом, он не возвращается, а предложение остаётся в секции. Новый пользователь
получает вместо этого предложение на странице «Meet Assistant» в First run. Ничего не навязывается: Assistant остаётся выключенным,
пока пользователь его не включит.

**Шаги.** Шаг отмечается сам, когда факт верен, в любом порядке, и когда работа сделана другим путём. Первый неотмеченный шаг — текущий,
и только у него есть кнопка. Кнопка — это короткий путь, а не условие. Отмеченный шаг показывает галочку, а в tooltip — время.

| Шаг | Когда отмечается | Кнопка |
|---|---|---|
| 1 Check your setup | В отчёте проверок нет упавшей строки среди нужных demo (ниже). Warning не считается | «Open checks» |
| 2 Open the demo project | Demo project существует и стоит в списке Project-ов | «Create demo project» |
| 3 Meet the Orchestrator | Закончился ход Orchestrator-а demo | «Open the Orchestrator» |
| 4 Ship the ticket | Ticket demo прошёл Implementing | «Ship the ticket» |
| 5 See the review | Ticket demo прошёл Agent review | Нет |
| 6 Merge | Status Ticket-а demo — `done` | Нет |

Шаг 1 смотрит на проверки Sign-in, git, git identity, node, jq, Harness plugin, Plugin dependencies и Harness scripts. Считается любой
отчёт: при запуске, «Check again», после действия или в Settings → Health. git identity только предупреждает, поэтому шаг 1 может быть
отмечен, а «Create demo project» всё равно откажет из-за отсутствия автора commit-а.

Шаги 3 и 4 делают demo Project-ом окна, открывают его Orchestrator и кладут в поле ввода готовый текст: «What is planned in this
project?» и `/worfy:ship-ticket todo 01`. Ничего не отправляется: отправляет пользователь. Текст не ложится поверх того, что пользователь
уже набрал.

**Кольцо на том, что нажать дальше.** Пока панель развёрнута, кольцо цвета акцента с мягкой пульсацией отмечает один элемент: кнопку
текущего шага; «Check again» в First run, пока текущий шаг 1 и First run открыт; кнопку отправки в поле Orchestrator-а demo, пока в
нём лежит текст шага 3 или 4 или правка его пользователем. Когда это поле что-нибудь отправило, кольца нет, пока шаг не отмечен,
так что ничто не просит о ходе второй раз. Опустевшее поле возвращает кольцо кнопке шага, которая снова кладёт текст. Цель, которой
нет на экране, например кнопка отправки в закрытом Session view или неактивная, уступает кнопке шага, которая снова её открывает.
Пока создаётся demo, на шагах 5 и 6, на экране Done, на pill и пока панель скрыта, кольца нет. Ничего не затемняется и не
блокируется, фокус и порядок Tab остаются прежними. При reduced motion кольцо не пульсирует. Screen reader слышит текущий шаг, как
и раньше.

Удаление Demo project снимает шаги 2–6. В остальном отмеченный шаг остаётся: упавшая позже проверка не снимает шаг 1. Шаги продолжают
отмечаться, пока панель скрыта или свёрнута или окно показывает другой Project.

**Подсказки.** Пока Getting started виден, панелью или её pill, и Ticket demo стоит на Stage с подсказкой, подсказка — строка под текущим шагом, а когда отмечены все и «Show steps» вернул список,
под шагом 6. Кроме того, каждая подсказка один раз становится toast, с учётом всех окон и перезапусков. Этот toast принадлежит Demo project,
поэтому виден, только пока этот Project активен.

| Ticket demo | Подсказка |
|---|---|
| Queued, шаг 3 отмечен, шаг 4 нет | An Epic is a goal; a Ticket is one piece of work in it. Both are files in the project, under .scratch/. |
| Implementing | The Orchestrator started the work in its own worktree — a separate checkout, so main stays untouched. |
| Agent review | The reviewer started. It reads the change and runs the project's checks itself. |
| Снова Implementing после упавшего ревью | The reviewer found a problem — this is the rework round. The Orchestrator fixes it on the same branch. |
| Gate & merge | Review passed. The Orchestrator runs the Gate — the project's full checks — and merges. |
| Done | Merged. The ticket is done. |

**Ревью, которое ничего не нашло.** Demo устроен так, что ревью, вероятно, найдёт проблему, но это не гарантировано. Если шаг 5 отмечен, а
круга доработки не было, шаг говорит «This time the review found nothing.» и предлагает «Show an example». Это раскрывает на месте записанный
пример: REJECTED ревьюера с находкой, правка Orchestrator-а и VERIFIED ревьюера.

**Done.** Когда шаг 6 отмечен, панель показывает «Done — the ticket is merged» вместо шагов, с «Connect your own project» и «Remove the demo
project». «Show steps» возвращает список до следующего монтирования панели.

**worfy Guide.** «worfy Guide» внизу панели, слева от «Skip», — и под шагами, и под Done — открывает
[worfy Guide](app-shell.md#worfy-guide). Панель остаётся как была.

**Выйти и вернуться.** «Skip» внизу скрывает панель и не оставляет pill, ничего не удаляет и говорит, откуда она возвращается. «Getting started»
в Command palette показывает панель снова в любой момент, развёрнутой и с фокусом на её заголовке, с Project-ом и без него. «Connect your own project» под шагами не
входит в demo: «Connect…» открывает тот же «Add project», что и «+» в Projects, и то же делает «Connect your own project» на экране
Done. Обе кнопки работают при свёрнутом sidebar и оставляют его свёрнутым.
Пока Codex есть в этой сборке, в нижней строке панели между «worfy Guide» и «Skip» стоит ссылка «Use Codex too» — и под шагами, и
под Done. Она необязательна и не является шагом: её ничто не отмечает, и счёт `n/6` её не учитывает. Она открывает Settings →
Vendors, где находится вход ([Vendors](vendors.md)). Если её не трогать, ничего не меняется; вход в Claude Code остаётся проверкой
шага 1. Высоты панели она не добавляет, поэтому toast-ы по-прежнему помещаются под панелью в Session view.

#### Windows

Шаги и тексты те же. Шаг 1 смотрит ещё на Windows version, Architecture, PowerShell и Git Bash.

#### На Linked machine

Состояние принадлежит той Machine, на которой лежит, и Linked machine не может его прочитать или изменить. Окно, показывающее Linked machine,
всё равно показывает Getting started своей Machine.

### How it works

**Вид над фактами.** Шаги берутся из того, что произошло, а не из того, что нажато: проверки, список Project-ов, Session-ы, Stage-ы и Status
Ticket-а. Поэтому считается и шаг, сделанный другим путём, и ревью, прошедшее, пока окно было в другом месте. main не пишет Status Ticket-а:
источником остаются Stage-ы и файлы Harness ([ADR-0002](../../adr/0002-worfy-is-a-view-over-the-workflow.md)). Само состояние — собственный файл
worfy `getting-started.json` ([ADR-0005](../../adr/0005-worfy-own-state-inventory.md)).

**Сообщения отправляет пользователь.** Кнопки шагов 3 и 4 только готовят текст, чтобы Orchestrator был виден как Session, которая делает работу.

### Implementation

- `src/main/getting-started/state.ts` — файл состояния. Каждая запись — одно синхронное чтение, изменение и запись, в памяти между вызовами ничего
  не хранится, поэтому несколько источников не теряют отметки друг друга. Ключи, неизвестные этой сборке, сохраняются.
- `src/main/getting-started/progress.ts` отмечает шаги. Его `GettingStartedProgress` подписан на состояние, список Project-ов, все события Session-ов
  и Stage-ы demo; эта подписка закрывается, когда Project уходит из списка. `firstRunPasses` содержит проверки, на которые смотрит шаг 1.
- `src/main/ipc/getting-started.ts` содержит handler-ы и `startGettingStarted`, который `src/main/index.ts` запускает до первого окна. Это первое чтение
  решает, новый пользователь или существующий. Каналы — в `src/shared/ipc/getting-started.ts`, все с отметкой доступа `local`.
- `src/renderer/getting-started/GettingStartedPanel.tsx` — панель и её pill, нарисованные в `<body>` с z-index 80 и смонтированные
  `src/renderer/shell/AppShell.tsx`. Её корень и pill несут `data-toast-keep-out`, который размещение toast-ов обходит стороной. Свёрнутость —
  `sidebar.collapsed.GettingStartedSection` в настройках приложения, ключ раздела sidebar, который заменила панель.
  `src/renderer/getting-started/store.ts` держит снимок main в окне. Окно не отмечает шаги: состояние оно меняет только запросами к
  main — показать или скрыть Getting started (`section`), notice, показанная подсказка, стоимость, создание и удаление demo.
  `src/renderer/getting-started/hints.ts` выбирает подсказку. `src/renderer/getting-started/notice.ts` — notice.
  `src/renderer/getting-started/ReviewExample.tsx` и `src/renderer/getting-started/DoneScreen.tsx` — записанный пример и экран Done.
  `src/renderer/session/pending-input.ts` держит готовый текст и то, что с ним стало: предложен, в поле или отправлен.
- `src/renderer/getting-started/highlight.ts` выбирает цель кольца. Панель ставит `data-getting-started-ring` на тот один элемент, у
  которого этот `data-getting-started-target`: её кнопки шагов, «Check again» в `src/renderer/shell/FirstRunChecks.tsx` и кнопку
  отправки в `src/renderer/session/MessageInput.tsx`, которая ещё и называет свой Node. Выбор повторяется после каждого изменения
  состояния и страницы. `src/renderer/getting-started/highlight.css` рисует кольцо как outline самого элемента.
- `WORFY_GETTING_STARTED_AUTO=0` оставляет панель скрытой для нового пользователя и считает notice показанным, для e2e test-ов.
- `WORFY_ASSISTANT_OFFER_AUTO=0` не даёт notice с предложением Assistant существующему пользователю показаться самому, для e2e
  test-ов.
- Главные test-ы: `test/contract/getting-started-state.test.ts`, `test/unit/getting-started-progress.test.ts`,
  `test/unit/getting-started-panel.test.tsx`, `test/unit/getting-started-hints.test.ts`, `test/unit/getting-started-notice.test.tsx`,
  `test/unit/getting-started-highlight.test.ts`, `test/e2e/getting-started.spec.ts`, `test/e2e/getting-started-entry.spec.ts`,
  `test/e2e/getting-started-hints.spec.ts`, `test/e2e/getting-started-done.spec.ts` и `test/e2e/getting-started-highlight.spec.ts`.
  `test/e2e/onboarding-codex.spec.ts` проверяет «Use Codex too» — с Codex в сборке и без него.
  `test/e2e/guide-entry-links.spec.ts` проверяет ссылки на worfy Guide в панели и в First run.

## Demo project

### Behaviour

Demo project — небольшой todo CLI в локальном git-репозитории, без GitHub. В нём один Epic, `todo`, и один Ticket, `01`: добавить `done <n>`, который
отмечает задачу сделанной. Агенты работают по-настоящему и расходуют лимиты Claude Code пользователя. worfy говорит об этом под шагом 2, без цен.

**Создание.** «Create demo project» в шаге 2 ничего не спрашивает и не тратит токены. Шаг показывает каждый этап строкой:

1. Creating the folder: `worfy-demo` в домашней папке, или `worfy-demo-2`, `-3` и так далее до `-100`, если имя занято. Папку пользователь не выбирает.
2. Writing the files.
3. Making the first commit, автором, которого знает git, с выключенными подписью и hook-ами `pre-commit` и `commit-msg` для этого
   одного commit-а.
4. Connecting the project to the Harness, со своим Profile `worfy-demo`.
5. Adding the project: Project попадает в список.
6. Opening the Orchestrator. Затем Project становится активным. Сообщение не отправляется. Если на странице Project-а,
   который на экране, могут быть несохранённые изменения, он остаётся, пока нет ответа на «Leave with unsaved changes?»
   ([Browser](browser.md)); после «Stay» demo ждёт в списке.

**Когда создать нельзя.** Шаг показывает «Could not create the demo project:» и причину. Главные причины:

| Причина | Что делать |
|---|---|
| Домашняя папка лежит внутри временной папки системы, которую система чистит | Там ничего не создаётся никогда |
| git не знает автора commit-а | Выполнить две команды `git config --global` из сообщения |
| git не запускается | Поставить git |
| Заняты имя и 99 папок после него | Освободить одну из папок |
| Harness не запускается или не знает `--no-qmd` | Проверить или обновить Harness в first-run checks |
| У Harness есть Profile `worfy-demo`, созданный не этим demo | Удалить или переименовать его. worfy оставляет его как есть |
| В Gate registry ещё есть запись demo, но его Profile уже нет, потому что удаление оборвалось | Убрать запись с профилем `worfy-demo` из `gate/config.json` в Harness home и попробовать снова |
| Harness отказывает в Project-е по другой причине | В сообщении слова Harness |

Сбой при создании отменяет сделанное этим вызовом: Project уходит из списка, активным снова становится прежний активный Project, если вы не открыли тем временем третий, Profile снимается, папка
удаляется. То, что отменить не удалось, названо после «Not undone:». Проверки автора и домашней папки идут первыми, поэтому отказ на них ничего не создаёт.

**Когда demo должен уйти из списка.** Project demo, папку которого удалили руками, Project оборванного создания и Project, который
не удалось создать, уходят из списка, и их страницы закрываются. Если на странице могут быть несохранённые изменения, сначала
спрашивает нативный диалог: «Remove with unsaved changes?», с перечнем Browser-ов. «Stay» — вариант по умолчанию, он ничего не
меняет: шаг говорит, что Project остаётся, а следующее «Create demo project» спросит снова.

**Когда worfy закрыли посередине.** Следующее «Create demo project» это исправляет:

- То, что осталось от создания, удаляется, и demo создаётся заново, если папку называют и собственная запись worfy, и Profile
  `worfy-demo`. Уходят Profile, строка в списке и папка. Папка Project-а в папке данных worfy остаётся, и её берёт новый demo. Вопроса
  нет, пока папка точно такая, какой её оставил worfy, вместе с `.git`, и в ней не работает ни одна Session и ни один Terminal.
  Иначе нативный диалог спрашивает «Create the demo project again?» и называет папку. Он называет и git worktree-ы репозитория demo
  в других папках: они перестают работать, а их файлы остаются. «Cancel» — вариант по умолчанию, он ничего не меняет.
- Папка, которую не называет ни один Profile, потому что worfy закрыли до этапа 4, остаётся, а demo получает следующее свободное имя.
- Demo, который потерял свой Profile, потому что его удаление оборвалось, снова подключается к Harness. Его папка остаётся как есть.

**Когда demo удаляется.** «Create demo project» ждёт, пока удаление закончится, а удаление ждёт, пока закончится создание.

**Чем отличается от другого Project-а.** Это Full mode, и Ticket заканчивается локально: зелёный Gate full, затем ветка вливается в `main` этого репозитория.
PR и CI нет. В Pipeline пять Stage-й: Queued, Implementing, Agent review, Gate & merge и Done. Линзы ревью — correctness и tests. qmd для него не настраивается.

**Почему вероятен круг доработки.** Проверка изменения и Gate fast запускают только быстрые test-ы, которые покрывают `add` и `list`. Gate full запускает все
test-ы, в том числе уже сделанную задачу и номер вне списка. Ticket об этих случаях не говорит. Пока Ticket не сделан, быстрые test-ы проходят, а весь набор
падает только в test-ах `done`.

**Стоимость.** Под шагом 2, пока demo есть, переключатель «Demo agents» предлагает «Sonnet — a bit cheaper» и «Opus — a bit more expensive». Demo начинает на
Sonnet с effort medium. Opus использует effort модели по умолчанию. Выбор сохраняется для Orchestrator-а demo и доходит до работающей Session со следующего хода.
Если та Session отказывает, переключатель говорит, что выбор сохранён до следующего запуска, а работающая Session оставила свои настройки. Переключатель меняет
только demo.

**Удаление.** «Remove the demo project» стоит на экране Done, то есть доступна, когда шаг 6 отмечен. «Remove project…» в
контекстном меню строки demo в Projects запускает то же удаление на любом шаге. Сам demo не удаляется: ни от Skip, ни от Done, ни от
перезапуска. Сначала, ещё до любого вопроса, worfy проверяет, что папка — это созданный им demo, а иначе отказывает, ничего не трогая. Папка не может быть корнем
диска, домашней папкой или папкой над ней и не может пересекаться с папкой данных worfy. Кроме того, Harness должен знать её как `worfy-demo`, и этот Profile должен
быть привязан только к этой папке. Если worfy закрыли во время прошлого удаления, Profile может уже не быть: когда Profile `worfy-demo` нет, запись Gate другого
Project-а эту папку не называет, а в папке по-прежнему лежит репозиторий demo с его Ticket-ом, удаление идёт без шага 2 ниже. Сначала оно спрашивает, как всегда.
Запись demo, которая ещё есть в Gate registry, остаётся там, а следующее создание говорит, что с ней делать.

Затем нативный диалог спрашивает «Remove the demo project?», называет папку и говорит, что это нельзя отменить. Он называет и git worktree-ы репозитория demo
в других папках. «Cancel» — вариант по умолчанию, он ничего не делает.
После «Confirm»:

1. Orchestrator demo останавливается и не может открыться, пока удаление не закончится, а все Session-ы и Terminal-ы,
работающие внутри папки или в git worktree репозитория demo в другом месте, закрываются, и worfy ждёт их завершения. Папка
такого worktree не удаляется: то, что в ней лежит, остаётся, но без своего репозитория.
2. Снимается Profile с записями в Gate registry и его runs. Если это не удалось, ничего не удаляется, и панель говорит почему.
3. Project уходит из списка, его папка в папке данных worfy удаляется.
4. Снимаются шаги 2–6. Шаг 1 остаётся.
5. Удаляется папка, не больше 5 попыток с паузой 1 с.

Toast «The demo project was removed.» говорит, что всё получилось. Если что-то осталось, панель называет это с причиной. Транскрипты demo в Claude Code остаются:
это данные Claude Code. После удаления список шагов возвращается, и шаг 2 может создать новый demo.

#### Windows

Создание и удаление demo работают на обеих системах одним кодом. Отвергаемая временная папка — `%TEMP%`. Profile пишет команды worktree с разделителями `/` и
одинарными кавычками, для Git Bash.

#### На Linked machine

Для Linked machine Demo project не существует. Его нет в списке, который она получает. Вызов, который называет его по id или по пути внутри него, получает отказ
`<name> is local to this Machine`, а события, которые его называют, не передаются, как и уведомления его Session-ов и Ticket-ов. «Linked machines can work with my Projects» этого не меняет.

### How it works

**Шаблон, а не черновик.** При подключении другого Project-а черновик Profile пишет Session. У demo Profile уже готов в шаблоне, поэтому токены не тратятся, пока
пользователь не отправит первое сообщение.

**Файлы.** Шаблон — это код, а не ресурс сборки, поэтому упаковка ради него не меняется:

```text
worfy-demo/
  package.json                          без зависимостей; script-ы test:fast и test
  bin/todo.js                           CLI: add и list
  src/todo.js                           читает и пишет todo.json в текущей папке
  test/fast/todo.test.js                add и list
  test/full/cli.test.js                 CLI глазами пользователя, включая done и его крайние случаи
  README.md
  .gitignore                            todo.json и .claude/worktrees/
  .scratch/todo/spec.md                 Epic
  .scratch/todo/issues/01-done-command.md   Ticket
```

**Отметки без GitHub.** Отметка агентов `review` обычно — commit status на GitHub, а у этого репозитория нет `origin`. В Full mode с `workflow.finish` `local-green`
и без `origin` команда `bin/ticket mark` пишет файл отметок, который использует Silent mode, и worfy читает Stage-ы из него
([ADR-0045](../../adr/0045-one-ticket-one-repository.md), [ADR-0067](../../adr/0067-pipeline-in-profile-and-sha-bound-agent-marks.md)). Обе стороны применяют одно
правило. Файл — `<Harness home>/runs/worfy-demo/marks/todo-01.json`.

**Sonnet или Opus на всё demo.** Переключатель меняет только настройки Orchestrator-а. Работу Orchestrator делает сам, а ревьюер, которого он запускает, наследует его модель (`model: inherit`); effort ревьюера берётся из его определения ([harness/agents/reviewer.md](../../../harness/agents/reviewer.md)), потому что профиль demo не задаёт `agents`.

**Создание оставляет запись раньше, чем может сорваться.** Имя Profile можно занять один раз, поэтому Profile, оставшийся от оборванного создания, не дал бы создать demo
никогда больше. Поэтому worfy пишет папку и digest её содержимого в `getting-started.json` (`creatingDemo`) до подключения Project-а, а в конце её место занимает запись
`demo`. Сама по себе запись ничего не удаляет: Gate registry должен привязывать `worfy-demo` к той же папке. Digest охватывает и `.git`, поэтому после commit-а, stash,
hook-а или файла, который git игнорирует, worfy спрашивает; index сравнивается через `git status`. Сначала сравниваются число записей в папке и их размер, поэтому содержимое
большой папки не читается, когда и так ясно, что в неё что-то добавили. Лишний вопрос возможен, удаление без вопроса — нет. Когда worfy закрывается, ещё работающий
`project-connect` demo завершается принудительно, а новый не запускается.

**Каждый Profile demo отличается от прежних.** Его правила заканчиваются строкой «Connected at» со временем. Удаление, оборванное до commit-а в Harness home, оставляет там
старый Profile в commit-е, и если записать тот же текст снова, `project-connect` было бы нечего commit-ить.

**Удаление сначала доказывается.** Удаление стирает папку, которую называет файл, поэтому файлу верят, только если Harness согласен. Orchestrator держится закрытым, потому
что окно, открывшееся в это время, иначе запустило бы Session в этой папке. Запись уходит раньше папки, потому что Stage-ы следят за папкой, пока запись её называет, а на
Windows папка под наблюдением может быть занята.

### Implementation

- `src/main/getting-started/demo-template.ts` содержит файлы и черновик Profile, включая запись Gate registry с fast script `test:fast` и full script `test`. Ввода и вывода
  в нём нет.
- `src/main/getting-started/demo.ts` содержит `createDemo`, его `DemoCreator` (одно создание за раз, второй вызов получает тот же ответ), `DemoCostSwitch` и `DemoQueue`,
  в которой создания и удаления идут одно за другим. Запись, папка которой на месте, открывает этот demo снова, если только ни Harness, ни содержимое папки не говорят, что это demo:
  тогда снимается только запись. Запись, папка которой исчезла, снимается, а её Profile удаляется, только пока Gate registry ещё привязывает его к этой папке.
  `clearUnfinished` убирает то, что осталось от оборванного создания.
  Orchestrator открывается с `CHEAPER_SETTINGS` раньше, чем Project становится активным: приложение само открывает Orchestrator активного Project-а, и он стартовал бы на
  настройках по умолчанию.
- `src/main/getting-started/remove.ts` содержит `removeDemo`, `removeUnfinished`, `DemoRemover` и `protectedReason`. `keepClosed` из `src/main/agent/app-orchestrators.ts` держит Orchestrator
  закрытым.
- `harness/bin/project-connect` подключает с `--no-qmd` и снимает с `--remove`. `harness/bin/ticket` пишет отметки, а `marksInFile` из `src/main/workflow/stages.ts` читает
  то же правило.
- `localOnly` из `src/main/projects/store.ts` помечает Project. `src/main/link/caller.ts` и `src/main/link/ipc-adapter.ts` отказывают в вызовах и отбрасывают события.
- git, script-ы Harness, список Project-ов, Orchestrator-ы и состояние приходят через `DemoDeps`, `CostDeps` и `RemoveDeps`. `src/main/ipc/getting-started.ts` подключает
  настоящие. `src/renderer/getting-started/CostSwitch.tsx` — переключатель.
- Главные test-ы: `test/contract/getting-started-demo.test.ts`, `test/contract/getting-started-remove.test.ts`,
  `test/contract/getting-started-wiring.test.ts`, `test/contract/getting-started-cost.test.ts`,
  `test/contract/demo-template.test.ts`, который запускает собственные test-ы шаблона и настоящий `project-connect --check`, `test/unit/demo-template.test.ts`,
  `test/unit/getting-started-cost-switch.test.tsx` и `test/unit/link-caller-local-only.test.ts`.
