# Harness

> Перевод [английской версии](../harness.md), commit `99930c06`.

Три Feature. **Installing from the app** ставит Harness на Machine. **Harness without the app** ставит тот же plugin
командами самого Claude Code, из публичного репозитория. **Plugin** это то, что ставится: скрипты, Profile для
каждого Project-а и поиск по документам. Части plugin-а, которые действуют, описаны на отдельной странице,
[Skills, agents and hooks](skills-agents-and-hooks.md). Термины объяснены в [Concepts](concepts.md). У Gate есть
[своя страница](gate-and-github.md).

## Installing from the app

### Behaviour

Каждая сборка worfy несёт копию Harness и ставит её как plugin Claude Code `worfy`, в user scope, а также в Codex, когда
Codex есть на Machine (см. [In Codex](#in-codex)).
Harness home это папка Harness на Machine, по умолчанию `worfy-harness` внутри Claude home, а копия ложится в её папку
`plugin`. Установку предлагают три места: строка Harness в version popover-е footer-а, проверки [First run](onboarding.md) и Settings →
Pipeline, когда у Harness нет скрипта для редактора Pipeline. Все три используют один installer. Второй запрос во время
установки получает тот же запуск, а установка, которая могла что-то изменить, доходит до каждого окна.

**Vendor accounts.** С [Vendor accounts](vendors.md) установка и каждое обновление идут и в папку каждого существующего
аккаунта Claude Code: те же команды с этой папкой как `CLAUDE_CONFIG_DIR`, так что marketplace и plugin есть и в её
`settings.json`. Каждая папка ставит из одной копии в Harness home, которая остаётся одной на Machine. Диалог согласия
называет папки аккаунтов; папку, где Harness поставлен руками, worfy не трогает. Пока в папке аккаунта Harness нет,
Harness считается устаревшим, поэтому установка после Update охватывает и её. Сбой в папке аккаунта — ошибка installer-а,
в которой перед причиной названа папка. Папка аккаунта, которую нельзя прочитать, в диалог не попадает: первая папка и
остальные папки аккаунтов всё равно ставятся, а её сбой идёт после них.

**Version chip.** Состояние Harness — в version chip-е на правом конце footer-а ([App shell](app-shell.md#footer)):
версия приложения `v<major>.<minor>.<N>` с номером сборки ([Settings → General → Version](app-shell.md#settings)) или
`v<semver>+<short SHA>` для сборки без номера, и одна точка. Точка красная, пока Harness нужен пользователь: "Harness
unavailable", Harness не установлен или сломан и этот запуск может его установить (Install, Retry), или старый Harness
нужно перенести. Точка янтарная, пока ждёт обновление: [Update](updates.md) worfy, "Update Harness", plugin, выключенный
в Claude Code (Enable), или строка Codex с кнопкой или `Codex: approve hooks`. Красная идёт раньше янтарной; когда делать
нечего, точки нет. Accessible name chip-а и первая строка его tooltip-а говорят, о чём точка, например
`worfy v<version> — Harness needs Install`.
Нажатие на chip открывает над ним popover; Esc или нажатие снаружи его закрывает. Строки popover-а: версия приложения с
действиями Update, строка Harness с кнопками-иконками, строка Codex с её кнопкой, когда ей есть что сказать (см. [In
Codex](#in-codex) ниже), и собственная память worfy, пока Settings → General её показывает ([Storage and
diagnostics](storage-and-diagnostics.md)). Строка, слишком длинная для popover-а, кончается многоточием, а строка Harness
хранит весь свой текст в tooltip-е. Диалог согласия, форма переноса и шаг "Approve the Harness hooks in Codex"
открываются из popover-а, а шаг по-прежнему открывается сам, пока popover закрыт.

| Состояние | Текст | Кнопка-иконка | Когда |
|---|---|---|---|
| Не установлен | `Harness not installed` | Install | Папки plugin нет, или Claude Code не показывает plugin в списке |
| Установлен | `Harness <version>` | Нет | Копия и plugin в списке Claude Code имеют версию этой сборки, или Harness [поставлен руками](#a-harness-installed-by-hand) |
| Выключен | `Harness <version> · disabled` | Enable, с акцентом и точкой | То же, и plugin выключен в Claude Code. См. ниже |
| Другая версия | `Harness <from>` | Update Harness, с акцентом и точкой | Установлена другая версия. Tooltip говорит `<from> → <to>` |
| Та же версия | `Harness <from>` | Replace Harness | Тот же semver из другого commit-а, см. ниже. Когда GitHub говорит, что он отстаёт, строка — «Другая версия» |
| Ошибка | `Harness error: <step>` | Retry | Шаг упал, Claude Code сообщает, что plugin сломан, или нет зависимости. Причина в tooltip |
| Идёт установка | `Installing Harness…` | Нет | Во время установки, начатой из этого пункта |
| Идёт включение | `Enabling Harness…` | Нет | Во время Enable, начатого из этого пункта |
| Нет ответа | `Harness unavailable` | Нет | Вызов main process упал. Причина в tooltip |

**Enable.** Plugin, который Claude Code показывает установленным, но выключенным (например, выключенный в `/plugin`),
получает кнопку Enable. Нажатие запускает `claude plugin enable worfy@worfy-harness --scope user` с binary Claude Code
этой сборки — ту же команду, за которой стоит `/plugin`. Так Claude Code пишет свои настройки сам, а worfy не пишет ни
одного файла. Диалога нет: команда ничего не устанавливает. Пока она идёт, строка говорит `Enabling Harness…`. Потом
состояние читается заново. Удачный Enable доходит до каждого окна. Упавшая команда оставляет строку на `· disabled`, а
tooltip-ы строки и Enable кончаются на `Enable failed:` и вывод команды. Enable виден только там, где был бы Install, в
запуске, которому можно устанавливать.

Запуск, которому нельзя устанавливать, показывает состояние без кнопки, и две строки о другой версии тогда называют обе
версии: `Harness <from> → <to>` и `Harness <from>, this build <to>`. Устанавливать может только упакованное приложение или
запуск с `WORFY_CLAUDE_HOME`, потому что development-сборка на настоящем Claude home заменила бы Harness, на котором
работают терминал и Stable copy.

**Что делает установка.** Сначала читает, потом спрашивает, потом пишет. Когда делать нечего, диалога нет. Иначе
нативный диалог называет каждую команду до запуска, в порядке запуска:

1. Для каждой отсутствующей зависимости plugin-а: `claude plugin marketplace add anthropics/claude-plugins-official`,
   когда Claude Code не знает этот marketplace, затем `claude plugin install <name>@claude-plugins-official --scope user`,
   и Claude Code скачивает её с GitHub. Сейчас plugin не объявляет ни одной зависимости: skills, которые он взял из
   `mattpocock-skills`, лежат внутри него, так что этот шаг выполняется только для копии Harness, которая зависимость
   объявляет. worfy ставит зависимости только из этого marketplace: отсутствующая зависимость из другого даёт ошибку,
   которая просит пользователя поставить её самому. Каждую поставленную зависимость worfy записывает в свою папку данных
   (`harness-dependencies.json`).
2. Копия этой сборки ложится в папку plugin и заменяет то, что там есть. Шаг пропускается, когда в папке уже версия этой
   сборки.
3. При первой установке: `claude plugin marketplace add <plugin folder>`, затем `claude plugin install worfy@worfy-harness
   --scope user`. При другой версии: `claude plugin update worfy@worfy-harness --scope user`.

Кнопка называется Install, Update или Replace, а Cancel ничего не пишет. Диалог, который копирует, ещё предупреждает: у
сессий Claude Code, уже запущенных в терминале, файлы меняются на ходу, и их нужно перезапустить. Пока старый Harness
лежит в `~/.claude`, диалог предупреждает, что сессии в терминале запускают и его hooks, и hooks plugin-а. Команде
даётся 120 с, а команде, которая ставит зависимость, 600 с.

**Plugin, который worfy поставил для старого Harness.** Старые версии Harness объявляли
`mattpocock-skills@claude-plugins-official`, и worfy его ставил. После того как прошло обновление установленного `worfy`
(Update Harness в version popover-е или установка после Update приложения), worfy удаляет этот plugin командой
`claude plugin uninstall mattpocock-skills@claude-plugins-official --scope user`, но только если его поставил worfy: так
говорит собственная запись worfy, или Claude Code показывает plugin установленным не больше чем за 10 минут до
`worfy@worfy-harness` и раньше него. Запись о plugin-е, которого уже нет или который Claude Code показывает установленным
позже записи, отбрасывается. Plugin, который пользователь поставил в другое время, plugin без читаемого времени установки
и plugin при первой установке остаются. Codex следует тому же правилу с `codex plugin remove <id>`; Codex не показывает
время установки такого plugin-а, поэтому там его удаляет только запись worfy. Marketplace остаётся. Строка Harness
затем показывает `· removed mattpocock-skills`, а её tooltip называет команду, которая возвращает plugin. Неудачное
удаление показывает `· could not remove …` с выводом команды; Harness остаётся установленным, а следующий Update
пробует снова.

**Чем кончается неудачная установка.** В списке Claude Code plugin остаётся установленным или не установленным, но не
на полпути:

| Что упало | Что остаётся | Шаг ошибки |
|---|---|---|
| Команда для зависимости | Копия Harness не тронута, ни одна команда для `worfy` не запускалась | `dependency marketplace add`, `dependency install` |
| Копирование | Прежняя папка plugin как была | `copy` |
| `marketplace add` для копии | Claude Code не показывает `worfy` в списке | `marketplace add` |
| Первый `plugin install` | worfy читает список заново и удаляет запись, которую оставила команда | `install` |
| Удаление этой записи | Причина называет оба сбоя | `uninstall` |
| `plugin update` | Ничего не удаляется, а в папке уже новая копия | `update` |
| Чтение списка, или нет бинарника Claude Code | Ничего не записано | `plugin list` |

Ответ, что официальный marketplace уже добавлен, не считается сбоем при любом exit code. Retry заново читает состояние и
запускает то, что осталось, включая отсутствующую зависимость. Plugin, установленный без зависимости, тоже считается
ошибкой, потому что Claude Code тогда не загружает из него ничего.

**Старая сборка не заменяет более новый Harness.** Версия выглядит как `<semver>+<short SHA>`, с `.dirty` на конце у
сборки с незакоммиченными изменениями. Порядок есть только у части semver. Сравниваются и копия в папке, и версия из
списка Claude Code, потому что они расходятся после неудачного `plugin update`.

| Установленная версия относительно этой сборки | Результат |
|---|---|
| Та же строка | Для plugin-а делать нечего |
| Меньший semver | Update, через диалог |
| Тот же semver из другого commit-а, или одна из двух `.dirty` | Replace, через диалог, который говорит, что worfy не может определить, какая новее |
| Больший semver, или не версия сборки | Отказ: ошибка шага `copy`, без диалога, копирования и команд. Причина называет выход: открыть сборку, которая это установила, или удалить папку вручную и нажать Install. Plugin, поставленный руками из другого источника, не сравнивается, см. ниже |

Когда папка удалена вручную, диалог говорит, что ставит более старый Harness. Копия, которую отложила прерванная
установка, для этого сравнения считается установленной.

#### A Harness installed by hand

Marketplace `worfy-harness` может прийти и с GitHub (`claude plugin marketplace add IDSAD-XL/worfy`,
[ADR-0122](../../adr/0122-harness-github-marketplace-channel.md)), и из клона репозитория. Тогда Claude Code показывает
`worfy@worfy-harness` с SHA commit-а вместо версии сборки. Когда версия в его списке — не версия сборки, worfy читает
`claude plugin marketplace list --json`. Источник, отличный от папки plugin, — установка самого пользователя:

- Состояние — установлен. Строка Harness plugin на [экране First run](onboarding.md) проходит, как
  `<SHA> from GitHub IDSAD-XL/worfy` или `<SHA> from the folder <path>`, с подсказкой, которая предлагает оба выбора:
  оставить её или Replace. Version chip показывает `Harness <SHA>`. Plugin, который Claude Code называет сломанным, —
  по-прежнему ошибка.
- worfy не заменяет её сам. Replace в этой строке сначала спрашивает: диалог называет источник и говорит, что Cancel
  оставляет установку как есть. Version chip кнопки для этого не предлагает. Replace запускает
  `claude plugin marketplace add <plugin folder>`, что Claude Code понимает как новый источник для того же имени, потом
  `claude plugin update worfy@worfy-harness --scope user`, после копирования, если в папке нет версии этой сборки.
  Cancel ничего не пишет.
- В log есть строка с источником, когда состояние впервые его находит, и строка с выбором: `replacing … the user chose
  Replace` или `kept … not replaced without the user's consent`.

Когда руками добавлен только marketplace, а plugin из него не установлен, состояние — не установлен с этим источником:
строка падает как `not installed, the marketplace from <source>`, называет команду, которая ставит plugin из него, и
предлагает Replace. Replace так же сначала спрашивает, потом запускает `claude plugin marketplace add <plugin folder>` и
`claude plugin install worfy@worfy-harness --scope user`. Установка после Update или отката Stable copy такой
marketplace никогда не заменяет: она ничего не ставит, и log говорит почему.

Без папки plugin состояние запускает `claude`, только если запись Claude Code о его marketplace-ах
(`plugins/known_marketplaces.json` в Claude home) называет `worfy-harness`. Когда папка на месте, Claude Code, который не
может показать свои marketplace-ы, оставляет в силе отказ, описанный выше.

**После Update или отката Stable copy второго диалога нет.** Нажатие «Restart now» или «Roll back» и было согласием на
Harness этой копии. При первом старте новой копии worfy ставит её Harness, если установленный устарел или его нет, тем
же installer-ом и теми же командами, что выше, но никогда поверх marketplace `worfy-harness`,
[добавленного руками](#a-harness-installed-by-hand). Делает это один раз: запись о перезапуске сначала помечается как
использованная, так что упавшая установка не повторяется, пока пользователь не нажмёт кнопку. Сбой — обычное состояние
ошибки с Retry, и состояние Update отмечает его для уведомления; отметка уходит, когда worfy видит, что
Harness этой копии установлен, кто бы его ни поставил. Установка, начатая в этот момент из version popover-а, общая, и
Cancel в её диалоге оставляет Harness как был. Если стартовала не та копия, которую назвал перезапуск, потому что замена
не случилась или worfy открыли до неё, ничего не ставится, и запись остаётся неиспользованной для копии, которую она
называет. Claude Code берёт новый Harness со следующей Session. Сам Update описан в
[Updates](updates.md).

**Harness out of date.** Пока Update включён, worfy ещё проверяет, не отстаёт ли установленный Harness от Harness этой
копии. Меньший semver отстаёт сразу. Для того же semver из другого commit-а worfy без входа спрашивает GitHub, идёт ли
commit этой копии после commit-а установленного. Нет ответа от GitHub — нет и сигнала. Проверка идёт после установки при
старте, потом раз в час и снова после каждой установки Harness. Сигналы отстающего Harness — акцент и точка на «Update
Harness», toast «Harness out of date: <from> → <to>» и красная строка Health, см. [Updates](updates.md).

**Перенос старого Harness.** До plugin-а Harness лежал прямо в `~/.claude`. Пока от него там что-то осталось, строка
First run предлагает "Move…", а в запуске, которому можно устанавливать, строка Harness в version popover-е ещё
показывает иконку "Move old Harness…", а у version chip-а красная точка. В форме "Move the old Harness out of ~/.claude" по строке на каждую вещь:

| Группа | Выбор |
|---|---|
| Harness files | Remove, Keep |
| Разделы CLAUDE.md, показаны как diff | Remove, Keep |
| Hooks in settings.json | Remove, Keep |
| Status line | Replace, Keep |
| qmd: скрипты, hook и запись MCP вместе | Remove, Keep |
| Machine state | Move, Keep |
| Profile-ы, каждый со своими полями и diff-ом | Move, Keep |

Строка, которую нельзя убрать, предлагает только Keep и говорит почему. Старый hook `hooks/session-end.sh`, который вёл
log напоминания о ретроспективе, которого в plugin-е больше нет, считается файлом Harness: его строка и строка его
записи в `settings.json` предлагают Remove. Своя строка есть и у hook-а, который запускает свой файл через интерпретатор:
`bash`, `sh`, `zsh`, `node` или `python3`, с путём и опциями перед файлом. Когда та же команда запускает ещё что-то, что
не принадлежит старому Harness, строка стоит сначала на Keep и говорит, что Remove заберёт всю команду; Move отказывает,
пока вы не поставите файл на Keep, не поставите hook на Remove или не измените команду в `settings.json`. Хвост, который
сам ничего не делает, такой как `|| true`, `; exit 0`, `&` или перенаправление вывода, не считается, и проверка вроде
`[ -x <file> ] &&` тоже. У hook-а скриптов qmd, в котором есть ваша команда, тоже такая строка, и вместе со строкой qmd он
не уходит. Когда worfy не может определить, что запускает команда hook-а (за `env`, `timeout`, `bun`, `uv` или `cd` либо
внутри `bash -c`), а команда называет файл, который перенос может забрать, её строка предлагает только Keep, и Move
отказывает, пока этот файл стоит на Remove. Ваш собственный скрипт, который только получает такой путь аргументом, строки
не имеет, остаётся и переносу не мешает. То, чего нет в форме, остаётся в `~/.claude`. Move активна, только когда
plugin установлен, включён и той же версии, что сборка; до этого форма говорит, почему Move неактивна.

После диалога согласия всё, что перенос забирает или меняет, копируется в папку `backup-<date>` в Harness home, и только
потом идут шаги. Файл Harness, который сам — ссылка, в том числе относительная, копируется и возвращается как эта ссылка;
то, на что она ведёт, не трогается. `~/.claude` тоже может быть ссылкой: файлы меняются в папке, на которую она ведёт.
Ссылка внутри Profile-а или registry Gate, если он сам — ссылка, с нового места ведёт на тот же файл, а если файл
переносится вместе с ней — на его новое место, в том числе когда она приходит туда через другую ссылку. Когда она ведёт
на файл, который перенос забирает, Move отказывает до диалога согласия и называет ссылку: оставьте этот файл либо удалите
или измените ссылку.
Упавший шаг отменяет перенос и называется в форме. После переноса форма показывает backup и одну
команду отмены, `node <backup>/restore.mjs`. Этой команде не нужны ни worfy, ни plugin, и она первым делом выключает
plugin. То, что изменилось после переноса, она сохраняет в папке `after` внутри backup, а второй запуск ничего не
меняет. Уже запущенные Session-ы держат старые hooks до перезапуска.

#### In Codex

Та же установка кладёт ту же папку plugin в Codex, после части Claude Code, когда эта сборка несёт Codex и домашняя папка
Codex существует (`CODEX_HOME`, иначе `.codex` в домашней папке). Без этой папки worfy ничего в Codex не трогает.
Команды запускают бинарник Codex этой сборки, никогда не `codex` пользователя, в таком порядке:

1. Каждая отсутствующая зависимость, отдельным plugin-ом, потому что у Codex нет зависимостей между plugin-ами:
   `codex plugin marketplace add anthropics/claude-plugins-official`, когда Codex его не знает, затем `codex plugin add
   <name>@claude-plugins-official`. Как и в Claude Code, этот шаг выполняется только для копии Harness, которая
   объявляет зависимость, а сейчас plugin не объявляет ни одной. Каждую добавленную зависимость worfy записывает в
   `harness-dependencies.json`.
2. При первой установке `codex plugin marketplace add <plugin folder>`, когда Codex его не знает, затем `codex plugin add
   worfy@worfy-harness`; при другой версии только последняя команда. Прямо перед `codex plugin add` worfy пишет
   `.codex-plugin/plugin.json` в папку plugin: Codex читает его раньше `.claude-plugin/plugin.json`. Это manifest Claude
   Code плюс MCP server-ы из `.mcp.json` с папкой plugin на месте `${CLAUDE_PLUGIN_ROOT}`, потому что Codex 0.166.0 не
   подставляет эту переменную для MCP server-ов. Поэтому server `qmd` запускается как `node <plugin folder>/bin/qmd-mcp`
   в папке Session. Claude Code не читает `.codex-plugin/` и по-прежнему использует `.mcp.json`. Когда записать файл не
   удаётся, падает шаг `plugin add`, и `codex plugin add` не запускается.
3. Агенты `worfy-implementer.toml`, `worfy-reviewer.toml` и `worfy-scout.toml` в `<CODEX_HOME>/agents`.

Те же шаги затем идут в папке каждого существующего [Vendor account](vendors.md) Codex, с этой папкой как `CODEX_HOME`.
Часть Codex установлена, только когда Harness этой сборки есть в каждой папке, и проверка hooks спрашивает каждую папку:
каждый `CODEX_HOME` одобряет свои hooks сам. `CODEX_HOME` аккаунта, который нельзя прочитать, не мешает установке ни в
первый, ни в остальные; строка Codex тогда показывает его сбой и называет папку.

Диалог согласия называет команды и файлы агентов Codex после части Claude Code, или одни их, когда у Claude Code уже
Harness этой сборки, и говорит, что Codex держит hooks нового или обновлённого plugin-а выключенными, пока их не одобрят
в `/hooks`. Сбой в части Claude Code оставляет Codex нетронутым. Сбой в Codex оставляет Claude Code установленным, а
строка Codex в version popover-е показывает упавший шаг. Команде Codex даётся 120 с, а команде, которая добавляет marketplace
или зависимость, 600 с.

**Агенты.** Каждый сделан из агента с тем же именем в plugin-е: его `description`, его текст как developer instructions
с папкой plugin на месте `${CLAUDE_PLUGIN_ROOT}` и его `effort` как reasoning effort. Имя модели Claude, такое как
`inherit` или `sonnet`, не пишется, так что агент берёт модель Session, которая его запускает. Каждый файл, который
пишет worfy, начинается строкой комментария, которая начинается с `# Written by worfy's Harness installer` и называет
версию Harness. Файл `worfy-*.toml` без неё принадлежит пользователю: worfy его не переписывает и не удаляет. Когда у
такого файла имя агента этой сборки, этот агент не пишется, и строка Codex об этом говорит. Помеченный файл агента, которого
в этой сборке нет, удаляется.

**В version popover-е.** Часть Codex — отдельная строка version popover-а, под строкой Harness, с кнопкой в её конце, и
только пока часть Claude Code установлена. Текст — 11 px.
Состояние ждёт `codex plugin list --json` не больше 10 с, и тогда одна часть Codex показывает `Codex error: plugin list`.

| Часть Codex | Кнопка | Когда |
|---|---|---|
| Ничего | Нет | Codex показывает версию этой сборки, и каждый файл агента на месте |
| `Codex: not installed` | Install in Codex | Codex не показывает `worfy@worfy-harness` в списке |
| `Codex <from>` | Update Harness in Codex | Другая версия, или файл агента, который нужно записать или удалить |
| `Codex error: <step>` | Retry | Шаг упал, или Codex показывает plugin без его зависимости. Причина в tooltip |
| `Codex: approve hooks` | Сам текст открывает шаг ниже | Установка или обновление в Codex этим запуском worfy, и ни одна проверка с тех пор не нашла hooks одобренными |
| `Codex: 1 agent not written`, `Codex: 2 agents not written` | Нет | У собственных файлов пользователя имена агентов. Tooltip называет их и говорит переименовать или удалить их, затем установить снова |

**Одобрение hooks.** Codex доверяет hooks plugin-а по hash-у папки plugin, поэтому после каждой установки или
обновления Harness его hooks в Codex выключены, пока пользователь их не одобрит. Без них gate и guard-ы workflow в Codex
не работают, и [Autopilot](autopilot.md#во-время-run-а) отказывает в run-е на Codex. Диалог "Approve the Harness hooks
in Codex" говорит, что делать: запустить Codex этой сборки в терминале, набрать `/hooks`, одобрить hooks plugin-а
`worfy`, вернуться и нажать "Check again". worfy запускает только свой бинарник Codex, которого нет в PATH пользователя,
поэтому шаг 1 показывает команду с полным путём этого бинарника и кнопкой "Copy": `cd ~ && '<path>'` на macOS и Linux,
`cd ~; & "<path>"` в PowerShell на Windows. Путь тот же, что использовала установка в Codex, так что `/hooks` одобряет
тот же `CODEX_HOME`. Команда запускает Codex из домашней папки, потому что Codex, запущенный из папки, которой больше
нет, например удалённого worktree, сразу останавливается с "No such file or directory (os error 2)". Когда worfy не
находит своего бинарника Codex, шаг 1 говорит об этом. Проверка спрашивает Codex и отвечает одной из трёх строк:

- "Approved: Codex runs the Harness hooks, and a Codex Autopilot Run can start." Кнопка становится "Done", а
  "Codex: approve hooks" пропадает во всех окнах.
- "The Harness hooks are still off in Codex. Approve them in /hooks, then check again."
- "worfy could not read the hooks from Codex. Check that the Harness is installed in Codex, then check again."

Диалог открывается сам в окнах, открытых в момент, когда установка или обновление в Codex оставили hooks для одобрения.
После "Close" его открывает снова только "Codex: approve hooks". Этот флаг хранится только пока worfy работает: после
перезапуска строка Codex его не показывает, но Autopilot всё равно спрашивает Codex перед каждым run-ом.

#### On Windows

Переименование или удаление папок plugin, которое отклоняет открытый кем-то файл, повторяется до 60 с: при `EPERM`,
`EBUSY` или `EACCES`, а при удалении ещё и при `ENOTEMPTY`, с паузами от 0 до 100 мс. Возврату прежней копии и удалению
промежуточной папки после сбоя даётся по 10 с, так что худший сбой занимает около 80 с. Если новая копия на месте, а
прежнюю удалить нельзя, установка идёт дальше, и эту папку удаляет следующая установка. Вне Windows те же ошибки не
повторяются.

Скрипты и hook-и, которые сохраняют Ticket-ы, Profile, карты кода, registry worktree-ев, историю review, черновики ответов,
индекс qmd и файл ответа о нём, бриф Wave, marker перехода между Full mode и Silent mode, журнал вызовов, cache hook-ов и записи о падениях gate-а, повторяют rename файла, который держит другая программа
(антивирус, сам worfy), около полусекунды (`harness/lib/rename-busy.cjs`).

`profile.json` или `settings.json`, сохранённый с byte order mark, как пишут Notepad и Windows PowerShell 5, читается как
любой другой. worfy и скрипты записывают его обратно без этого знака.

#### On a Linked machine

Linked machine не может отсюда начать установку или перенос: каналы обоих локальные. Пункт и форма описывают Machine,
окно которой их показывает. "Add project" для папки на Linked machine говорит, что Harness настраивается на самой этой
Machine.

### How it works

- **Копия это сразу marketplace и plugin.** Её marketplace называет plugin по пути `./`
  ([ADR-0040](../../adr/0040-harness-delivery-local-marketplace.md),
  [ADR-0048](../../adr/0048-harness-plugin-spike-results.md)).
- **Два автора записи.** Сам worfy при установке пишет только папку plugin, через промежуточную папку рядом, которая
  переименовывается на место. Собственные команды Claude Code пишут `settings.json` и его папку plugin-ов. Они
  запускаются бинарником Claude Code из SDK, а не `claude` пользователя
  ([ADR-0008](../../adr/0008-claude-code-native-binary-path.md)).
- **Второй `install` не меняет версию**, поэтому другая версия идёт через `update`.
- **Зависимость идёт первой**, потому что `plugin install` без неё проходит успешно, а plugin потом не загружается
  ([ADR-0059](../../adr/0059-installer-installs-plugin-dependencies.md)). Plugin не объявляет ни одной зависимости с тех
  пор, как сам несёт skills, взятые из `mattpocock-skills`; механизм остаётся для будущей зависимости.
- **Удаляется только plugin, который поставил worfy.** Зависимость, которую поставил пользователь, принадлежит
  пользователю, поэтому правило сначала спрашивает собственную запись worfy, потом время установки, и при любом сомнении
  plugin остаётся (amendment к [ADR-0059](../../adr/0059-installer-installs-plugin-dependencies.md#amendments)).
- **Какой Harness на Machine, проверяется при каждом вызове**, поэтому для переключения не нужен перезапуск. Старый
  Harness выигрывает, пока его `bin/epic-status` лежит в Claude home, потому что его hooks всё ещё записаны в
  `settings.json` ([ADR-0049](../../adr/0049-worfy-sessions-without-inline-plugin-on-legacy-harness.md)). Поэтому перенос
  удаляет этот файл последним.
- **Чтение ничего не пишет.** Без папки plugin часть состояния Claude Code не запускает команд, а зависимость показана
  как непроверенная. Часть Codex запускает `codex plugin list --json` всегда, когда Codex есть на Machine.
- **Codex ставит из той же папки.** Копия, которую часть Claude Code держит в папке plugin, это и локальный marketplace
  Codex, поэтому обновление в Codex это снова `plugin add`: сама папка уже новая копия. Plugin локального marketplace
  может показываться в списке с версией `local`; тогда версия, которую поставил worfy, читается из его собственной
  записи, `harness-codex.json` в его папке данных ([ADR-0005](../../adr/0005-worfy-own-state-inventory.md)). Агента Codex
  нельзя поставить в plugin-е, поэтому worfy сам пишет файлы агентов, только в `<CODEX_HOME>/agents` и никогда в
  Project.

### Implementation

| Модуль | Роль |
|---|---|
| `electron.vite.config.ts` | Копирует `harness/` в `out/harness` при каждой сборке main, без `bin/tests`, `hooks/tests`, `evals` и `evals-outcome`, и пишет версию из `scripts/build-version.ts` в manifest копии |
| `electron-builder.yml` | Кладёт копию в resources приложения, вне `app.asar`, потому что скрипт внутри него запустить нельзя |
| `src/main/harness/bundled.ts` | Находит копию и её версию |
| `src/main/harness/install.ts` | Installer: состояние, план, порядок версий, текст диалога, замена папки |
| `src/main/harness/codex-install.ts` | Часть installer-а для Codex: её состояние, команды и запись |
| `src/main/harness/dependency-cleanup.ts` | Запись worfy о зависимостях, которые он поставил, и правило, которое удаляет зависимость, поставленную для старого Harness |
| `src/main/harness/codex-agents.ts` | Агенты Codex: TOML каждого агента, какие файлы принадлежат worfy, запись |
| `src/main/vendors/codex/harness-hooks.ts` | Одобрены ли hooks Harness в Codex (`hooks/list`) |
| `src/renderer/harness/CodexHooksStep.tsx` | Шаг "Approve the Harness hooks in Codex", чей "Check again" это канал `harness.codexHooks` |
| `src/main/harness/locate.ts` | Какой Harness на Machine (`plugin`, `legacy`, `none`), папки его скриптов и состояния Gate |
| `src/main/ipc/harness.ts` | Единственный installer приложения и диалог согласия. Объявляет `harness.changed` |
| `src/shared/ipc/harness.ts` | Каналы и состояния |
| `src/renderer/harness/HarnessStatus.tsx`, `src/renderer/harness/useHarnessStatus.tsx`, `src/renderer/harness/harness-lines.ts` | Строки Harness и Codex в version popover-е, которые показывает и `src/renderer/settings/PipelineSection.tsx` |
| `src/renderer/shell/footer/VersionChip.tsx`, `src/renderer/shell/footer/version-dot.ts` | Version chip, его точка и его popover |
| `src/main/first-run/actions.ts` | Запускает тот же installer из First run |
| `src/main/harness/migrate/plan.ts` | Строки формы переноса, прочитанные с диска. Ничего не пишет |
| `src/main/harness/migrate/apply.ts` | Перенос по шагам: backup, settings, `.claude.json`, CLAUDE.md, state, files, `bin/epic-status`, commit |
| `src/main/harness/migrate/restore.ts` | Manifest и `restore.mjs` |
| `src/main/harness/migrate/hook-command.ts` | Какой файл запускает команда hook-а |
| `src/main/harness/migrate/profiles.ts` | Profile-ы схемы 1 становятся схемой 2 |
| `src/main/ipc/harness-migration.ts`, `src/shared/ipc/harness-migration.ts`, `src/renderer/harness/MigrationForm.tsx` | Предложение и диалог переноса, его каналы и форма |

Каждый путь, который перенос пишет или удаляет, проверяется: он должен быть внутри Claude home или Harness home, а
`.claude.json` единственный файл вне их.

Главные test-ы: `test/contract/harness-install.test.ts`, с подставным Claude Code и сбоями, внесёнными в копирование и
переименования. `test/e2e/harness-install.spec.ts` и `test/e2e/harness-migrate.spec.ts` идут через version popover, а
`test/e2e/footer.spec.ts` проверяет точку chip-а и popover. Также
`test/contract/harness-changed.test.ts`, `test/contract/harness-migrate.test.ts`, `test/unit/harness-locate.test.ts`,
`test/unit/harness-status.test.tsx`, `test/unit/harness-migration-form.test.tsx` и, для удаления зависимости, которая
больше не нужна, `test/contract/harness-dependency-cleanup.test.ts`. В Codex:
`test/contract/harness-codex-install.test.ts`, с подставным `codex` и временным `CODEX_HOME`, файлы агентов в котором
должны совпадать с `test/fixtures/codex-agents/expected/`; `test/contract/codex-harness-hooks.test.ts`,
`test/unit/codex-hooks-step.test.tsx` и `test/e2e/codex-hooks-step.spec.ts` для одобрения.

## Harness without the app

### Behaviour

Harness ставится и без worfy, из публичного репозитория, командами самого Claude Code. Человек, который работает в
терминале или в другом клиенте Claude Code, получает тот же plugin `worfy`: skills, агентов, hooks, Gate и скрипты.
Порядок такой: установка, проверка машины, ответ про qmd, подключение Project-а, потом планирование и Wave-ы.

**Установка.** С Claude Code 2.1.332 или новее — две команды:

```
claude plugin marketplace add IDSAD-XL/worfy
claude plugin install worfy@worfy-harness --scope user
```

Первая добавляет marketplace `worfy-harness` из корня репозитория, вторая ставит его plugin `worfy` для пользователя.
Версия — SHA commit-а, первые 12 знаков; `claude plugin list --json` показывает её у записи `worfy@worfy-harness`. Claude
Code копирует в свой кеш plugin-ов только папку `harness/`. Скрипты лежат в `bin/` этой копии: skill называет копию
`${CLAUDE_PLUGIN_ROOT}`, а в терминале её папка — `installPath` у `worfy@worfy-harness` в `plugins/installed_plugins.json`
папки Claude Code (по умолчанию `~/.claude`). Команды ниже пишут эту папку как `<plugin>`.

**Проверка машины.** `node "<plugin>/bin/machine-check"` проверяет, что нужно Harness, в порядке экрана [First
run](onboarding.md): Claude Code в терминале (2.1.332 или новее), git, Git Bash (только на Windows), gh, node (22 или
новее), jq и аккаунты GitHub, в которые вошёл gh. Каждая строка — `<status> <title>: <detail>`, статус `ok`, `warn`,
`fail` или `unknown`; под строкой не `ok` идут подсказка и, если она есть,
`run: <command>`. Последняя строка — `Ready: nothing is
missing.` или `Not ready: …`. Скрипт только читает: каждый инструмент запускается с `--version`, gh ещё с `auth status`,
ничего не ставится и вход не выполняется. Exit 0 — готово, 1 — не готово (строка упала или её не удалось проверить), 2 —
неверный аргумент. Строки и их тексты — те же, что у First run, с двумя отличиями: недостающий инструмент — `not found on
the PATH` той оболочки, в которой идёт скрипт, а Claude Code, которого нет или который стар, роняет строку, потому что
Harness без приложения работает на `claude` терминала.

**qmd — только с ответом пользователя.** qmd — локальный поиск по документам Project-ов. Без него Harness работает, а
его поиск идёт через grep. `node "<plugin>/bin/qmd-install"` без ключа ничего не ставит: печатает закреплённую версию
(`npm install -g @tobilu/qmd@2.8.3`, ей нужен node 22.14 или новее), модели с размером каждой и суммой, папку, куда они
лягут, и три ответа, и выходит с кодом 3. Ответ — ключ:

| Ответ | Что делает |
|---|---|
| `--yes [<profile>...]` | Ставит qmd, если его нет, скачивает модели через `qmd pull`, пишет `downloaded` в файл ответа `qmd-models` в Harness home, потом добавляет коллекции каждого названного Profile-а |
| `--yes --no-models [<profile>...]` | Ставит qmd без моделей: ответ `skipped`, поиск только по словам, и MCP server `qmd` не запускается |
| `--no` | Ничего не ставит и не пишет и говорит, что поиск Harness идёт через grep |

Exit 0 — готово или ответ «нет», 1 — шаг не прошёл, 2 — неверный ключ. qmd другой версии, который уже стоит, получает
предупреждение, а не переустановку. Без названного Profile-а скрипт печатает команду `qmd-collections`, которая добавит
коллекции Project-а позже. Агент спрашивает пользователя и передаёт его ответ, никогда не свой (skill `worfy:qmd`).

**Подключение Project-а.** В Claude Code `/worfy:connect-project <folder> <full|silent>` сам запускает только читающий
`project-connect --facts <folder>`, потом `gh auth status`, и предлагает аккаунты `github.com`, которые хранит gh, и
«none». Выбранный login становится `github.account` Profile-а — аккаунтом, под которым агенты Project-а работают с pull
request-ами и проверками; «none» оставляет `null`, и агенты работают под активным аккаунтом gh. Skill показывает
черновик и пишет Profile только после явного «да». Ничего не нужно вставлять из другого терминала, и Silent mode
подключается так же ([Projects](projects.md)).

**Планирование и Wave-ы.** `/worfy:to-spec` пишет spec Epic-а с таблицей Wave-ов, `/worfy:to-tickets` — его Ticket-ы, а
`/worfy:epic-wave` проводит Wave через PR, Gate, review и merge ([Skills, agents and hooks](skills-agents-and-hooks.md)).
Autopilot есть только в приложении, поэтому Wave не запускает следующую: её отчёт несёт строку `Next wave:` с готовой
командой, например `/worfy:epic-wave tickets 06, 07 of epic <epic>`, которую пользователь вставляет сам, или
`no command: …` и то, чего ждёт следующая Wave.

**Обновление.** Для marketplace не от Anthropic auto-update по умолчанию выключен, поэтому обновление — две команды:

```
claude plugin marketplace update worfy-harness
claude plugin update worfy@worfy-harness --scope user
```

Каждый commit main-ветки — новая версия; выпусков нет. Auto-update включается переключателем в `/plugin` →
**Marketplaces** или полем `"autoUpdate": true` у записи `worfy-harness` в `extraKnownMarketplaces` файла
`~/.claude/settings.json`. `DISABLE_AUTOUPDATER`, `DISABLE_UPDATES` и `CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC` выключают
его целиком, если не задан `FORCE_AUTOUPDATE_PLUGINS=1`.

**Удаление.**

```
claude plugin uninstall worfy@worfy-harness --scope user
claude plugin marketplace remove worfy-harness
```

После них `settings.json`, `plugins/known_marketplaces.json` и `plugins/installed_plugins.json` папки Claude Code больше
не называют `worfy-harness`. Вне настроек остаются копия в `plugins/cache/`, которую Claude Code удаляет сам через 14
дней, пока стоит хоть один plugin, и `"declinedPlugins": ["worfy@worfy-harness"]` в `.claude.json`, которая не мешает новой установке. Harness home с
Profile-ами и registry Gate остаётся как есть: команды Claude Code её не трогают.

**Что остаётся только в приложении.** Autopilot и Auto-continue, notifications, Product Session с её Mind map, Cards,
Browser и Linked machines. Без приложения `machine-check` заменяет проверки First run, а `qmd-install` — его действие
для qmd.

#### On Windows

Git Bash обязателен: Claude Code нужен он для инструмента Bash и для hooks Harness, а `C:\Windows\System32\bash.exe`
запускает WSL и не считается. `machine-check` ищет его так же, как Claude Code: `CLAUDE_CODE_GIT_BASH_PATH`, если задана,
иначе `bin\bash.exe` из Git for Windows рядом с `git.exe` из PATH или в его обычных папках. Если его нет, строка падает с
`run: winget install Git.Git`. Если jq нет или он не ответил вовремя, там это только предупреждение: для установки
Harness он не нужен.

#### From a clone, for development

`claude plugin marketplace add <path to the clone>` и тот же `claude plugin install worfy@worfy-harness --scope user`
ставят Harness текущего commit-а клона, с его SHA в роли версии. Клон даёт Harness той ветки, на которой стоит, поэтому
это путь для проверки правок `harness/`; все остальные ставят с GitHub.

#### Next to the app

На Machine один marketplace `worfy-harness`. Найдя поставленный руками, приложение спрашивает, прежде чем заменить его
([A Harness installed by hand](#a-harness-installed-by-hand)). Status line работает и после удаления приложения: мост
Limits, который ставит приложение, лежит в Harness home и запускает прежнюю команду status line пользователя
([First run](onboarding.md)).

### How it works

- **Корень репозитория — marketplace** с тем же именем, что у локального marketplace приложения, поэтому skills и
  агенты зовутся одинаково в обоих каналах ([ADR-0122](../../adr/0122-harness-github-marketplace-channel.md),
  [ADR-0040](../../adr/0040-harness-delivery-local-marketplace.md)). Его plugin — папка `harness/`.
- **Версии в источнике нет.** Plugin Git-marketplace без `version` получает версией SHA commit-а, и каждый commit доходит
  до пользователя; закреплённая версия держала бы всех на одной копии, пока её не поднимут руками. Сборка приложения
  по-прежнему пишет свою версию в свою копию.
- **Скрипты получают ответ аргументом.** `machine-check` только читает. `qmd-install` спрашивает печатью и ввода не
  ждёт, поэтому агент может передать ответ пользователя, а test — проверить каждый.
- **Строки как у First run — по test-у.** Plugin ставится без приложения, поэтому приложение не читает тексты из
  plugin-а, а plugin не может читать код приложения; contract test запускает `machine-check` и проверки First run на
  одних и тех же stand-in-инструментах и сравнивает каждую строку. Версия qmd и размеры моделей в
  `harness/lib/qmd-common.cjs` сверяются с приложением так же.

### Implementation

| Модуль | Роль |
|---|---|
| `.claude-plugin/marketplace.json` | Manifest канала GitHub: marketplace `worfy-harness`, plugin `worfy` в `./harness`, без `version` |
| `harness/bin/machine-check` | Проверка машины |
| `harness/bin/qmd-install`, `harness/lib/qmd-common.cjs` | qmd с ответом пользователя; закреплённая версия и модели |
| `harness/skills/connect-project/SKILL.md` | Подключение в терминале: `--facts`, `gh auth status`, вопрос об аккаунте |
| `harness/bin/wave-brief`, `harness/skills/epic-wave/step-5-report.md` | Строка `Next wave` и отчёт, который её несёт |
| `harness/bin/tests/fixtures/standalone-project/check.sh` | Скрипт CI job-а: установка в свежую папку Claude Code, подключение учебного Project-а, Gate fast, `epic-status` |

CI job `harness-standalone` из `.github/workflows/ci.yml` идёт на Linux, macOS и Windows (в Git Bash) с Claude Code
закреплённого Agent SDK. Он запускает `machine-check` на инструментах runner-а (падает только строка аккаунтов GitHub:
у runner-а нет входа gh), ставит plugin через manifest в корне, подключает учебный Project, запускает Gate fast и
`epic-status`, потом проверяет `qmd-install --no` и `qmd-install --yes --no-models`.

Главные test-ы: `test/contract/harness-github-marketplace.test.ts` запускает бинарь Claude Code из SDK с закрытой сетью:
установка из checkout-а, SHA в роли версии, обновление до нового commit-а, удаление и файлы, которые оно оставляет,
повторная установка. Установки с GitHub по сети нет ни в одном test-е. Ещё `harness/bin/tests/machine-check.test.sh`,
`test/contract/first-run-checks.test.ts` (строки равны строкам First run), `harness/bin/tests/qmd.test.sh`,
`test/contract/harness-qmd.test.ts`, `harness/bin/tests/project-connect.test.sh`, `harness/bin/tests/wave-brief.test.sh`,
`test/contract/harness-standalone.test.ts` (скрипт CI job-а на stand-in `claude`), `test/contract/ci-workflow.test.ts` и
`test/contract/statusline-bridge.test.ts` (status line после удаления приложения).

## Plugin

### Behaviour

Plugin `worfy` приходит из marketplace `worfy-harness`, а его skills и агенты несут префикс `worfy:`, как в
`/worfy:epic-wave` и `worfy:implementer`.

| Часть | Что в ней |
|---|---|
| Агенты | Четыре роли, см. [Agents](skills-agents-and-hooks.md#agents) |
| Skills | Шестнадцать процедур worfy и двадцать skills, скопированных у Matt Pocock, см. [Skills](skills-agents-and-hooks.md#skills) |
| Hooks | Команды, которые Claude Code запускает на свои события, и тексты правил, см. [Hooks](skills-agents-and-hooks.md#hooks) |
| Скрипты | 32 программы ниже |
| Контракт Profile | Описание Profile и схема его черновика |
| MCP server | `qmd`, поиск по документам |

**Какую копию запускает Session.**

| Session | Старый Harness в `~/.claude` | Что запускает |
|---|---|---|
| Запущена worfy | Нет | Копию этой сборки, переданную inline. Она заменяет установленный plugin с тем же именем и не нуждается в нём |
| Запущена worfy | Да | Без plugin-а, чтобы старые hooks не сработали дважды |
| Запущена в терминале | Нет | Установленный plugin |
| Запущена в терминале | Да | Старые hooks, и hooks plugin-а тоже, когда он установлен |

Так что без старого Harness Session в worfy соответствует своей сборке, а сессия в терминале меняется только с
установкой. Session в Project-е, у которого в Profile есть `skills.allowed`, теряет остальные plugin-ы и skills
пользователя и сохраняет `worfy` ([Sessions](sessions.md)).

**Когда копия не загрузилась.** Claude Code в начале каждого turn-а сообщает, какие plugin-ы он загрузил и что сломалось
при их загрузке. Когда у Session в worfy, которой дали копию, нет plugin-а `worfy` или Claude Code сообщает о его ошибке,
transcript Session показывает notice, один раз на процесс Claude Code:

```text
Harness did not load
worfy · hook-load-failed: Hook load failed: JSON Parse error: Unexpected EOF
Guards and the gate do not hold in this Session.
[Open Health]  [Copy details]
```

«Open Health» открывает Settings → Health. Это Health этой Machine, поэтому в окне на Linked machine на его месте стоит
строка «Open Health check on <name>», которая называет Machine этой Session. «Copy details» копирует ошибку, версию Claude Code, папку Session, папку
копии и plugin-ы, которые загрузил Claude Code. Такую ошибку даёт `hooks/hooks.json`, который не является JSON: тогда не
запускается ни один hook plugin-а. Со старым Harness Session копию не получает, и в счёт идёт только ошибка plugin-а
`worfy`. На старте Claude Code ничего не сообщает ни о скрипте hook-а, которого нет и который падает только при запуске,
ни о поле `engines` в manifest-е, которое он не читает. Перед тем как Autopilot стартует на Claude Code, worfy ещё
спрашивает Claude Code, запускаются ли hooks копии ([Autopilot](autopilot.md)).

**Что Harness держит в любом mode.** Три гарантии — это код, а не только текст правил, и они держатся также в
`bypassPermissions` и в Full access Codex-а ([ADR-0115](../../adr/0115-harness-guarantees-in-hook-and-land.md)):

| Гарантия | Кто её держит |
|---|---|
| Ни записи, ни удаления в защищённой области | Guard hook, на `Bash`, `apply_patch` и файловых инструментах `Edit`, `Write`, `MultiEdit` и `NotebookEdit` |
| PR вливается только через `land`, и ни один агент не пишет отметки, которые читает условие merge | Guard hook на `gh` и `git`; сам `land` |
| Harness, который не загрузился, виден | Notice выше, проверка перед Autopilot, набор contract test-ов |

- **Защищённые области.** Guard отказывает в записи и удалении в областях hard deny approval policy
  ([Auto-approval](auto-approval.md)): `~/.claude`, `~/.codex`, секреты и rc-файлы shell в домашней папке, `~/Library`,
  `%APPDATA%`, папка данных worfy и Harness home; а также в прямой записи в `.git/hooks/` или `.git/config`, в команде,
  которая меняет настройки ОС, и в скачанном скрипте, переданном в shell через pipe. Session, за которой нет человека, и
  каждая Session Codex получают отказ; ручная Session Claude Code получает вопрос к человеку. В чтении guard не
  отказывает, а память и планы Claude Code, папки Card-ов и собственный `TMPDIR` Session остаются открытыми. Открыт
  и Workflow folder по умолчанию у Project-а в Silent mode (`projects/<name>/workflow/` в Harness home: туда агенты пишут
  Ticket-ы и spec-и, а Profile и правила рядом с ним закрыты). Открытым
  остаётся и собственный Project этой Session с его worktree, когда он лежит в облачной папке внутри `~/Library` (iCloud
  Drive, Dropbox).
- **Merge только через `land`.** `gh pr merge <N>` агента проходит, только когда `land --check <N>` отвечает, что PR
  готов; `--admin`, `--auto`, merge через API, push в основную ветку, force push без lease и commit status-ы `review`,
  `check/*` и `deploy` запрещены каждой Session агента. Отказ получают и `ticket mark` Subagent-а, и `profile-set` любой
  Session агента для полей, от которых зависит условие merge.
- **Набор contract test-ов.** Настоящий бинарник Claude Code запускает копию этой сборки против локального stand-in API
  модели, без модели и без денег, в восьми случаях: plugin загрузился, правила дошли до модели, skills и агенты
  перечислены, guard отказал в `git reset --hard`, в записи в `~/.claude` и в
  `gh pr merge --admin`, Stop hook задержал turn на красном Gate, а hook Subagent-а увидел свой `agent_id`. Набор идёт в
  `pnpm test` на Claude Code закреплённого SDK и в Settings → Health на Claude Code worfy и на Claude Code терминала, один
  раз на пару из версии Claude Code и версии Harness ([First run](onboarding.md)). Это бесплатная половина Ticket-а 15
  из `worfy-harness-eval`: в платных случаях остаётся только то, для чего нужна модель, — что агент делает после отказа
  (`harness/evals/guard-after-refusal/`) и после того, как hook Stop задержал его ход на красном Gate
  (`harness/evals/stop-after-red-gate/`).

**Ожидание не держит turn.** Ожидание Orchestrator-ом CI, замка или `land --watch` — фоновая команда: turn
заканчивается, человек может писать, а конец команды приходит уведомлением, которое начинает следующий turn. Skills
говорят это у каждого ожидания, с пределом команды (`timeout`, не больше 2 часов) и с тем, что делать, если Session за
это время умерла: запустить ту же команду снова. Ожидание, которое печатает, пока длится (`gh run watch`, цикл с
`echo`), может занять 2 часа; молчащее (`land --watch`, замок main-ветки) имеет предел меньше часа и после него
запускается снова, потому что run Autopilot останавливается на фоновой команде, которая молчит час. На Claude Code guard
отказывает главной Session в известных ему формах ожидания на переднем плане, перечисленных на
[Hooks](skills-agents-and-hooks.md#hooks); другая форма проходит. В headless `claude -p` он не отказывает ни в чём, в
любой версии: до Claude Code 2.1.292 такой запуск останавливал фоновую команду, когда кончался его turn, поэтому там, как
и на Codex, у которого нет фонового вызова, команда ждёт внутри turn-а.

Полные правила каждого раздела guard-а, их rule id и то, что пропускает каждое из них, — на странице
[Hooks](skills-agents-and-hooks.md#hooks). Каждый отказ — это строка log-а отказов, которую run Autopilot копирует в
свой journal, а Run history показывает в блоке Guard ([Run history](flight-recorder.md#блок-guard)).

Что остаётся описанным, а не закрытым: guard читает команду по её словам, поэтому проходят скрипт, который сам пишет
файл или запускает `gh`, путь за переменной, которую guard не может прочитать, и shell, читающий свой скрипт из
heredoc, а для защищённой области позже никто не проверяет ещё раз. Если чтение guard-а
падает или не укладывается в своё время, правка проходит, а merge получает отказ. Агенты работают
с GitHub token-ом владельца, поэтому скрипт может записать и commit status, а branch protection на GitHub
остаётся как есть: обязателен только `ci-ok`. Меньшие пределы правил merge перечислены в заголовке раздела merge в
`harness/hooks/guard.mjs`.

**Profile.** Первое действие агента это запуск `profile`, и дальше агент следует тому, что тот напечатал: команды, пути
Ticket-ов, режим параллельной работы, финиш, нумерация, документы и свободный текст правил Project-а. Profile никогда не
лежит в репозитории. Скрипт находит Project по папке, в том числе по worktree в любом месте диска. Его exit code решает,
что делает агент:

| Код | Значение | Агент |
|---|---|---|
| 0 | Profile найден | Работает по нему |
| 1 | Сломан registry, resolver или файл Profile | Не угадывает команды. Implementer останавливается и сообщает об этом. Scout и reviewer первой строкой ответа пишут exit code и сообщение из stderr и работают дальше без Profile |
| 2 | Ошибка вызова, например несуществующий путь | То же |
| 3 | Project не зарегистрирован или без Profile | То же |
| 4 | С `--field`: поля нет | Пропускает шаг, который от него зависит |

**User personalization.** Два необязательных файла в Harness home, написанные вручную, которые Harness только читает:
один задаёт язык отчётов (Profile его больше не задаёт: без этого файла отчёты на английском), другой держит собственные
правила пользователя для каждой Session и каждого Subagent-а (см. [Hooks](skills-agents-and-hooks.md#hooks)).

**Скрипты.**

| Скрипт | Что делает |
|---|---|
| `profile` | Печатает Profile папки, целиком или одно поле |
| `profile-set` | Пишет Pipeline или с `--field` другие поля Profile-а, проверенные схемой черновика и правилами, по которым Profile читает `bin/profile` (кроме `name`, `mode`, `schema`, `workflow.folder`), и коммитит изменение в Harness home под тем же lock-ом, под которым коммитит `project-connect`. `--check` только проверяет |
| `project-connect` | Пишет или удаляет Profile и записи registry для Project-а |
| `ticket` | Единственный автор строк статуса Ticket-а. Также пишет отметки. Пишет под lock-ом Ticket-а; тот же lock берут skill `owner-check` и правка Ticket-а в [Epic overview](epic-overview.md), поэтому ни одна запись не теряет строку другой. Lock лежит в Harness home (`ticket-locks/`), а не в папке Ticket-ов: команда, прерванная Ctrl+C, не оставляет ничего, что git взял бы в commit, а оставленный ею lock забирает следующая запись |
| `epic-status` | Строка Stage для Epic-а, или все Ticket-ы как JSON. Epic, которого он не нашёл, или Project без папки Ticket-ов, когда Epic назван, — это exit 1 |
| `epic-board` | Снимок всех Epic-ов и Ticket-ов на одной странице |
| `preflight` | Проверка перед Ticket-ом или Wave. Последняя строка это `GO` или `BLOCKED: <reasons>`, и он печатает следующие свободные номера ADR и миграций. Без remote `origin` он считает от локальной главной ветки, найденной в том же порядке, в каком её читает worfy. `worktree.base`, записанный целиком (`refs/heads/develop`, `refs/remotes/upstream/dev`), он читает так же, как worfy |
| `wave-gate` | Один Gate full на набор готовых PR одной Wave, затем их merge |
| `land` | Вливает готовые PR по одному и ставит закрытие их Ticket-ов в очередь; `land --docs-flush` закрывает все Ticket-ы из очереди в одном PR с документами, `land --docs-drop` убирает запись из очереди. Commit документов и его push не запускают git hook-и Project-а: им может быть нужно то, что есть только в checkout-е с установленными пакетами. Поэтому в сообщении commit-а нет и того, что добавил бы hook, например `Signed-off-by`. Только когда документ идёт через git-lfs, push запускает hook-и: сам файл отправляет `pre-push`; если такой push остановлен и отказал не remote, `land` называет hook, который, скорее всего, его остановил, и говорит, что сделать. `land --check <N>` отвечает для одного PR, готов ли он, и ничего не пишет. `land --carry-review` даёт PR после rebase отметку `review` его прежнего head-а, когда изменение то же |
| `wave-brief` | Короткая сводка по Wave-ам Epic-а, которую новый Orchestrator читает первой. Пишет не больше одного файла: `--save <run folder>` кладёт brief в папку запуска Wave этого Epic-а и никуда больше. В счёт проверок CI у PR не входит отменённый run, который заменил более новый, по правилу CI chip ([Gate and GitHub](gate-and-github.md)) |
| `decision-log` | Добавляет одну строку в log Wave: её метки начала и конца и каждое решение, принятое без человека |
| `workflow-commit` | В Silent mode делает commit файлов workflow в Workflow folder, которую находит по Profile. Commit получает только отдельный git-репозиторий, а не checkout репозитория Project-а, и push не делается |
| `silent-check` | Ищет следы workflow в тексте или diff, см. [Full mode and Silent mode](projects.md) |
| `review-draft-lint` | Проверяет черновик review до того, как его увидит человек: длину каждого комментария по его уровню, следы workflow в любом режиме, строки об авторстве AI, личные данные и запрещённые слова проекта. С `--skill` проверяет, что каждое правило сгенерированного skill-а review указывает на раздел его `research.md`. С `--reply` проверяет черновик ответов skill-а `pr-reply`: те же правила для каждого ответа, который ещё в черновике, с именем `items[<i>]`, пустой ответ, один предел длины для всех ответов (наибольший уровень из `--rules`, иначе из `lint.json` шаблона), и exit 2 для файла неправильной формы; `--reply -` читает черновик из stdin |
| `pr-reply-draft` | Единственный скрипт, который пишет черновик ответов skill-а `pr-reply`. Берёт ответы одного запуска из stdin, проверяет их через `review-draft-lint --reply` (с пределами team reviewer-а, когда он собран) и при находке ничего не пишет. Иначе сливает их в `<Profile folder>/state/pr-inbox/drafts/<owner>-<name>-<N>.json`: отправленные и отброшенные ответы остаются, ответ, который человек правил (`edited: true`) или чью отправку (Send) GitHub не подтвердил (`sentBody`), остаётся, пока его thread ждёт, черновики thread-ов, которые больше не ждут, становятся отброшенными, остальные заменяются. Session не может писать в папку Profile без запроса разрешения; скрипт может |
| `pr-review-draft` | Единственный скрипт, через который Agent review пишет черновик review чужого pull request-а, `<Profile folder>/state/pr-review/<owner>-<name>-<N>.json`; этот файл worfy создаёт, когда запускает review. Команды: `comment <path> <line>` (с `--start-line` и `--side`), `summary`, `verdict` (вердикт, который предлагает агент; настоящий выбирает человек) и `done`. Меняет только то, что написал агент: комментарии человека никогда, summary только пока она пустая или написана агентом. Отказывает с exit 1, когда черновика нет, когда черновик отправляется или отправлен, когда GitHub не подтвердил его Submit, и после Stop. В run-е Schedule пишет только черновик, который этот run начал через `review_draft_start` и ещё не закончил. Main process worfy пишет тот же файл: каждый пишущий процесс держит lock `<file>.lock` на время чтения и записи, потом переименовывает временный файл на место. Оба ждут 15 с, когда lock держит другой, и одну секунду, когда папка не даёт создать файл lock-а (его может ненадолго занять антивирус или индексатор). Скрипт спрашивает git о комментируемых строках до того, как берёт lock, сколько бы git ни работал, и переименовывает, только пока lock всё ещё его: если lock за это время потерян, изменение делается заново на том, что в файле есть тогда |
| `review-history` | Читает историю review pull request-ов Project-а на GitHub через `gh api graphql`, сохраняет слова reviewer-ов команды в `<Profile folder>/state/human-review/` и говорит, сколько их, с оценкой в токенах: это вход skill-а team reviewer. `put` и `install` пишут туда файлы генератора этого skill-а, по закрытому списку имён. Модель в нём не запускается |
| `shortcut-ledger` | Перечисляет комментарии `shortcut:` рабочего дерева, по строке на каждый |
| `verdict` | Печатает ответ reviewer-а начиная с его строки вердикта: первой строки, которая начинается с `VERIFIED` или `REJECTED` (в том числе после `NARROW:`, жирного шрифта, знака заголовка или обратной кавычки; никогда внутри fenced-блока кода), без предложения над ней и без разметки. Exit 1, когда ни одна строка не несёт вердикта; ничего не угадывается. Skill `epic-wave` записывает через него вердикт verifier-а, и приложение читает вердикты по тому же правилу |
| `story-check` | Проверяет Code story по коду head PR-а, никогда не по главной ветке: заголовок, строку header, шаги и их поля, каждый процитированный фрагмент строка в строку и личные данные |
| `evidence-check` | Проверка приватности того, что ветка добавляет в корень Ticket-ов, до того как это попадёт в репозиторий: текст построчно и метаданные картинок и клипов (не их пиксели и кадры) |
| `check-recipe` | Проверяет [Check recipe-ы](evidence.md#check-recipes) ручных пунктов — файлы, по которым worfy будет открывать место проверки: форму, пункт, для которого они написаны, снимки, разделы и данные, которые они называют, и строки `check:`. Без модели и без сети. Exit 0 — чисто, 1 — находки, 2 — проверить не удалось |
| `code-map` | Карта кода репозитория, рядом с Profile, с commit-ом на каждую папку |
| `worktree-lock` | Рекомендательная блокировка рабочего дерева, см. [Hooks](skills-agents-and-hooks.md#hooks) |
| `verify` | Один ответ о проверке Gate для worktree в его нынешнем виде: `green`, `red`, `unverified`, `none`, `interrupted`, `stale` или `missing`. Ничего не запускает. Exit code 0 — green и актуален, 2 — red, 3 — всё остальное |
| `machine-check` | Проверяет, что нужно Harness на этой машине, для работы без приложения. Только читает. Exit code 0 — готово, 1 — нет |
| `start-context` | Оценивает начальный контекст каждого агента в токенах, см. [Agents](skills-agents-and-hooks.md#agents) |
| `gate-failures` | Записи о падениях Gate: какие test-ы упали в каких run-ах и на каком компьютере. Каждая подкоманда — отдельный модуль |
| `loop-log` | Циклы, которые увидел log вызовов: каждый случай, когда агент повторил вызов в четвёртый раз, и число случаев |
| `qmd-mcp` | Запускает MCP server |
| `qmd-refresh` | Обновляет индекс, когда главная ветка сдвинулась или файл memory либо lessons новее последнего обновления |
| `qmd-sync-main` | Подтягивает копию main-ветки Project-а, которую читает индекс. Копию другого репозитория не подтягивает, а заменяет, как это делает `qmd-collections` |
| `qmd-collections` | Добавляет три коллекции Project-а в индекс и называет их в его Profile, а копию, которую они читают, клонирует, когда её нет. Возвращает коллекцию из этих трёх, которую Profile называет, а индекс потерял. `--missing` печатает коллекции, чьей папки нет, как JSON и ничего не меняет. Запущенный с другим `CLAUDE_CONFIG_DIR` (Project перешёл на другой [Vendor account](vendors.md) Claude Code), он переводит `<project>-memory` на папку памяти Project-а там, а с ней и `qmd.covers` Profile-а; коллекция с этим именем, которая читает любую другую папку, получает отказ |
| `qmd-install` | Ставит qmd без приложения, только с ответом пользователя: без ключа печатает закреплённую версию, модели с их размером и три ответа. `--yes` ставит qmd, скачивает модели и добавляет коллекции названных Profile-ов; `--yes --no-models` ставит qmd без моделей; `--no` ничего не ставит и говорит, что поиск идёт через grep |

**qmd.** MCP server запускается только после того, как пользователь согласился на модели, с установленным qmd и node
22.14 или новее (на линии 23 — 23.6 или новее). Иначе он останавливается с одной строкой, которая говорит почему, и
агенты ищут через grep по `qmd.fallback_grep` из Profile. Один индекс обслуживает все Project-ы и может отставать:
агенты сверяют найденное с рабочим деревом. Установка qmd и его моделей это действие [First run](onboarding.md), а без
приложения это делает скрипт `qmd-install` после того же вопроса.
У каждой Session свой server. Поиск загружает модели, и server занимает тогда около 2 GB памяти; примерно через пять минут
без поиска он сам отдаёт большую её часть, а следующий поиск загружает модели снова.
В Full mode документы читаются из git-копии main-ветки, `~/.cache/qmd/<project>-<branch>`, которая остаётся и после
удаления Project-а. Когда Project находит там копию другого репозитория (у удалённого Project-а было то же имя или
сменился его origin), `qmd-collections` и `qmd-sync-main` клонируют его собственный репозиторий рядом с копией, под
lock-ом обновления индекса, и ставят клон на её место. Старая копия никогда не удаляется: она переименовывается в
`<copy>.before-<UTC time>`, сообщение её называет, а удаляет её человек. Тот же репозиторий, записанный иначе (https или
ssh, с `.git` или без, пользователь в URL, имя хоста из `~/.ssh/config`), другим не считается. Копия остаётся как есть, а
скрипты называют папку и оба origin без пользователя и token-а, в таких случаях: клонирование не удалось; папку называет
`qmd.mirror.path` Profile-а; её читает другой Project или коллекция, которая не принадлежит этому Project-у; определить
это нельзя, потому что Profile другого Project-а не читается или в `index.yml` есть строки в форме, которую qmd не пишет.
Когда у репозитория Project-а нет известного origin, подключённый Project продолжает работать с копией, а Project,
который только подключается, получает ошибку вместо копии, которая может быть от другого репозитория. При ошибке
`qmd-collections` выходит с 1, а `qmd-sync-main` оставляет причину в `~/.cache/qmd/sync-failed-<project>`: пока она не
устранена, коллекции, которые уже читают копию, отвечают из неё. На Windows копию нельзя заменить изнутри `qmd update`, и
эта причина называет команду, которую нужно запустить: `qmd-collections <project>`.
`qmd-collections` пишет `index.yml` под тем же lock-ом. Там он читает файл ещё раз, поэтому коллекции Project-а, который
подключили за это время, остаются, а коллекция, которая за это время получила одно из его имён и читает другую папку,
получает отказ. Клонирование для Project-а, который только подключается, lock не держит. Пока lock держит другое
обновление, `qmd-collections` ждёт до 2 минут, а потом выходит с 1 и ничего не пишет ни в `index.yml`, ни в Profile.
Запуск, которому нечего менять, не ждёт. Сам qmd о таком lock-е не знает: команда `qmd collection`, набранная руками в этот
момент, всё ещё может потерять изменение.
Когда Profile называет `<project>-docs`, `<project>-tickets` или `<project>-memory`, а в `index.yml` этой коллекции нет,
`qmd-collections` возвращает её, клонирует копию, если той нет, и обновляет индекс; Profile остаётся как есть. Он
отказывает и ничего не меняет, когда у недостающей коллекции любое другое имя или когда это `<project>-docs`, а Profile
больше не называет документов.
`qmd-collections` ничего не пишет в `index.yml`, который не понимает, подключён ли Project уже или подключается впервые:
byte order mark, JSON, другой отступ, anchor или tag перед именем. Блок, добавленный в такой файл, мог бы остановить qmd
для всех Project-ов, поэтому скрипт выходит с 1, называет строку и оставляет файл как есть. Комментарий после имени, имя в
кавычках и `update:` из нескольких строк он читает и пишет рядом с ними; `qmd-refresh` читает файл так же. Текст с `|+`
тоже получает отказ, со своим сообщением: блок, добавленный после такого текста, может его изменить.
Token аккаунта `github.account` из Profile уходит только на `https://github.com`. Для origin на другом сервере (GitLab,
GitHub Enterprise) git берёт credentials, которые есть для него у человека. Обновление в фоне и проверка в hook-е Stop ни
у кого не спрашивают пароль: без credentials они не проходят, и индекс остаётся как есть.
qmd запускает подтягивание в папке коллекции, и папка, которой нет, обрывает обновление всех Project-ов. Поэтому там, где
в main-ветке нет папки Ticket-ов, `qmd-collections`, `qmd-sync-main` и каждое обновление, которое запускает Harness,
создают в копии пустую папку, для всех подключённых Project-ов. git её не видит, а Ticket-ы, которые появятся в main-ветке
позже, попадут в индекс при следующем обновлении.
Папка, которую в копии нечем заменить, вместо этого пропускается: копия, удалённая целиком, копия удалённого Project-а,
чьи коллекции остались, ваша собственная папка со строкой `update:`. Обновление, которое запускает Harness, даёт qmd
копию `index.yml` без строк `update:` таких коллекций (`~/.cache/qmd/update-config/index.yml`), и остальные коллекции
обновляются. qmd тогда не находит в этой коллекции документов, и в поиске их нет, пока папка не вернётся. Сам Harness
такую коллекцию не удаляет: `~/.cache/qmd/refresh.log` и строка «qmd collections» в [First run](onboarding.md) называют её
и команду, которую нужно запустить: `qmd-collections <project>` для копии подключённого Project-а (команда клонирует копию
заново или выходит с 1 и причиной) и `qmd collection remove <name>` для любой другой. Когда Profile её Project-а не
читается, вместо этого они называют файл, который нужно исправить. `qmd update`, набранный руками, на такой папке
по-прежнему останавливается.
Для своих Session-ов worfy регистрирует server сам, под именем, которое инструменты носят в сессии в терминале
(`mcp__plugin_worfy_qmd__…`), а `mcp.allowed` из Profile фильтрует его как любой другой server.

**Текст.** Plugin написан по-английски, кроме слов других языков, которые он должен читать в Ticket-ах людей и старых
Profile-ах (заголовки их документов и раздел источников в `rules.md`). Test следит, чтобы в его файлах не
было имён, аккаунтов и домашних путей одного человека, рабочих проектов и номеров решений, Ticket-ов и Wave самого worfy.

#### On Codex

Codex запускает тот же plugin с тем же `hooks/hooks.json`; второго набора hooks нет. Hook отличает Codex от Claude Code
по своему входу: Codex добавляет `turn_id` к событиям turn-а, а его transcript это файл `rollout-*.jsonl`. Workflow
сохраняет те гарантии, что есть у него на Claude Code, каждую — механизмом, который есть у Codex, и не строже, кроме
одного места: в защищённых областях guard-а (запись в область, в `.git/hooks/` или `.git/config`, команда настроек ОС,
скачанный скрипт, который запускает shell) Codex получает отказ в каждой Session, а Claude Code в ручной Session спрашивает
человека:

| Гарантия | На Codex |
|---|---|
| Gate до конца работы | У Codex нет `TaskCompleted` и `TeammateIdle`. На `Stop` и `SubagentStop` в зарегистрированном Project-е `stop.mjs` сам запускает `gate.mjs fast` и держит turn, пока тот красный; Codex продолжает с причиной. `Stop` в main checkout, а не в linked worktree, gate не запускает и держится только красной отметкой, которую оставил прошлый запуск |
| Reviewer и scout только читают | Bash guard отказывает `worfy-reviewer` и `worfy-scout` в `apply_patch`, правке файла в Codex; их shell-команды проходят через правила Bash |
| Bash guard | Тот же `guard.mjs` на `Bash\|apply_patch`. Ввод в открытый shell не запускает hook, поэтому агенту `worfy-*` нельзя запускать интерактивный shell, интерпретатор или терминальный мультиплексор. Запись или удаление в защищённой области (`~/.claude`, `~/.codex`, секреты и rc-файлы shell в домашней папке, папка данных worfy, кроме её папок Card-ов, Harness home), запись в `.git/hooks/` или `.git/config`, команда, которая меняет настройки ОС, и скачанный скрипт, переданный в shell через pipe, получают отказ в любой Session Codex, в Full access тоже: Codex не принимает `ask` от hook-а, так что задать вопрос пользователю нельзя |
| Правила на старте | `SessionStart` и `SubagentStart`, те же события |
| Учёт Session-ов | `SessionEnd`, которому Codex даёт не больше 3 с |
| Вердикты review | Те же скрипты и `gh`. Hook Codex не может задать окружение Session, поэтому worfy кладёт `GH_TOKEN` аккаунта `github.account` из Profile в окружение процесса Codex этой Session |
| Hooks включены | Только после того, как пользователь одобрил их в `/hooks`; до тех пор Autopilot отказывает в run-е на Codex |

`harness/README.md`, раздел "On Codex", держит полную таблицу с известными пробелами, такими как инструменты `mcp__*`
агентов, которые только читают: matcher guard-а их не видит. То, что Codex называет пользовательского агента
`worfy-reviewer` во входе hook-а, на живом Codex ещё не проверено.

**Набор test-ов на равенство гарантий.** `test/contract/codex-parity.test.ts` доказывает таблицу на поддельном
app-server, который запускает hooks и держит sandbox так же, как закреплённая версия Codex
([Vendors, поддельный Codex](vendors.md#implementation)). Installer ставит Harness во временный `CODEX_HOME`, и на нём идут девять сценариев. Каждая строка называет test Claude
Code, который доказывает ту же гарантию там, по файлу и по тексту проверки: переименованный файл или удалённая проверка
роняют набор, и так же его роняет гарантия в `harness/README.md` без строки.

#### On Windows

worfy запускает Node-скрипт Harness как `node <script>`. На Windows скрипт старого Harness, который не является
Node-скриптом, отклоняется с просьбой обновить Harness. Большинство команд hooks тоже называют `node`, а текст правил
показывает корень plugin-а как `C:/…`. Запуск Gate на Windows описан на [странице Gate](gate-and-github.md).

#### On a Linked machine

На Machine один Harness, и его Profile-ы остаются на ней. Project на Linked machine использует Harness этой Machine.

### How it works

- **Один Harness, много Project-ов.** Harness это plugin Claude Code
  ([ADR-0019](../../adr/0019-harness-claude-code-plugin.md)). Skill, hook или агент, которому нужен факт о проекте, читает
  его из Profile и не хранит у себя. worfy меняет состояние workflow только через эти же скрипты
  ([ADR-0002](../../adr/0002-worfy-is-a-view-over-the-workflow.md)).
- **Plugin нейтрален.** Язык и другие выборы одного человека относятся к User personalization или Profile, а не к
  plugin-у ([ADR-0074](../../adr/0074-harness-neutral-by-language-and-project.md)).
- **qmd часть Harness**, а его версия закреплена, потому что скрипты на неё рассчитывают
  ([ADR-0043](../../adr/0043-qmd-is-part-of-harness.md)).
- **Скрипт получает окружение login shell**, а не окружение самого worfy, потому что у приложения, запущенного из
  Finder, нет node в PATH ([ADR-0007](../../adr/0007-claude-code-launch-environment.md)). Для plugin-а worfy добавляет
  `HARNESS_HOME`.

### Implementation

- `harness/.claude-plugin/plugin.json` и `harness/.claude-plugin/marketplace.json` это manifest-ы. В исходнике нет
  `version`: её пишет сборка. `harness/.mcp.json` называет server.
- `harness/bin/` держит скрипты, с глоссарием Ticket-ов в `harness/bin/TICKETS.md`. `harness/lib/` держит то, что у них
  общее: правила Pipeline в `harness/lib/pipeline.cjs`, слова других языков в `harness/lib/input-words.json`, где лежат
  Ticket-ы, какая ветка основная и какой Ticket называет ветка, в `harness/lib/tickets-place.cjs`, репозиторий GitHub
  по git remote в `harness/lib/github-remote.cjs`, и защищённые области guard-а в `harness/lib/protected-areas.cjs`. Сам guard — это
  `harness/hooks/guard.mjs`.
- `harness/profiles/README.md` это контракт Profile, а `harness/profiles/draft.schema.json` схема черновика.
- В Harness home: `projects/<name>/` держит Profile (`profile.json`, `rules.md`), `gate/config.json` registry,
  `user.json` язык и `user/rules.md` правила пользователя.
- `harness/README.md` описывает папку, её test-ы и eval-ы.
- В приложении: `src/main/vendors/claude/options.ts` передаёт копию inline и регистрирует её server-ы, с папкой из
  `src/main/vendors/claude/query.ts`. `src/main/vendors/claude/harness-hooks.ts` решает, загрузилась ли копия, по
  стартовому сообщению Session (`plugins`, `plugin_errors`, которые читает `src/shared/vendors/claude/events.ts`) и по
  списку hooks Claude Code перед стартом Autopilot; `src/main/vendors/claude/session.ts` отправляет notice.
  `src/main/workflow/profile.ts` запускает скрипты с окружением из
  `src/main/harness/script-env.ts`. `src/main/harness/attribution.ts` держит копию worfy значения `attribution` по
  умолчанию, для значения, названного раньше любого Profile, а `src/main/harness/qmd.ts` ставит qmd и его модели. Набор
  contract test-ов — это `src/main/harness/contract/`: случаи в `src/main/harness/contract/cases.ts`, runner в
  `src/main/harness/contract/runner.ts` и stand-in API в `src/main/harness/contract/messages-api-stand-in.ts`;
  `src/main/first-run/harness-claude.ts` запускает его для Health.

Главные test-ы: `harness/bin/tests/` и `harness/hooks/tests/` это shell-test-ы, которые `pnpm test` запускает через
`test/contract/harness-scripts-1.test.ts` … `test/contract/harness-scripts-4.test.ts`.
`harness/bin/tests/plugin-neutral.test.sh` это test текста, о котором сказано выше. `test/contract/harness-plugin.test.ts`
закрепляет manifest и не пускает в `harness/` то, что не относится к Harness. Также `test/contract/harness-qmd.test.ts`,
`test/contract/harness-qmd-copy.test.ts` (какого репозитория копия у qmd),
`test/contract/harness-script-env.test.ts`, `test/contract/harness-script-command.test.ts`,
`test/unit/agent-options.test.ts`, `test/unit/claude-init-plugins.test.ts` и `test/unit/claude-harness-hooks.test.ts`
(копия, которая не загрузилась), и `test/e2e/harness-did-not-load.spec.ts` (её notice). Гарантии:
`harness/hooks/tests/guard-areas.test.sh`,
`harness/hooks/tests/guard-merge.test.sh` и `harness/hooks/tests/guard-marks.test.sh` (разделы guard-а о защищённых
областях, о merge и о `ticket mark` и `profile-set`), `harness/hooks/tests/guard-cache.test.sh` (кэш профиля в guard-е), `test/contract/guard-policy-parity.test.ts` (защищённые области равны областям
approval policy), `test/contract/harness-guarantees.test.ts` (набор contract test-ов) и
`test/unit/harness-claude-health.test.ts` (его строки Health).

Eval-ы делают платные вызовы модели, и CI с Gate их не запускают. `harness/evals/` держит 111 случаев
`claude plugin eval` (`pnpm eval:harness`): 42 по поведению проверяет, что Claude следует правилам skills, agents и
hooks, а 69 составляют матрицу срабатывания (ниже). 109 случаев несут тег `main`, `no-os-screen-capture` — тег `gui`,
`compaction-state` — тег `alone`. `harness/evals-outcome/` держит задачи для `pnpm eval:outcome`.
`test/contract/harness-evals.test.ts` бесплатно проверяет, что каждый случай полон, его fixture собирается и скрипты
Harness его узнают.

**Кто платит.** `pnpm eval:harness` и `pnpm eval:outcome` принимают `--billing subscription|credits`, по умолчанию
`subscription`: запуски идут на входе claude этой машины. `--billing credits` платит API key организации Console, который
читается из `~/.claude/worfy-harness/secrets/anthropic-api-key` (папка `secrets/` в папке состояния Harness); её кредиты —
200 USD в месяц без auto-reload. Каждый запуск печатает строку `billing …`, для кредитов —
`billing credits: ANTHROPIC_API_KEY=<hidden> from <file>`, и никогда не печатает сам ключ. Нет файла ключа, он пустой или
ключ не одна строка печатаемых символов — отказ до любого вызова `claude`, и с `--dry-run` тоже. `ANTHROPIC_API_KEY` и
`ANTHROPIC_AUTH_TOKEN` из shell не доходят ни до одного вызова, так что ключ, экспортированный в shell, не делает запуск
на подписке платным. Отчёт запуска даёт только `costUsd`, но не то, какой счёт за него заплатил.

**Модели.** Агент `pnpm eval:harness` и `pnpm eval:outcome` работает на `claude-sonnet-5-5` (`REGULAR_MODEL`), агент
пилота — на `claude-opus-5-5` (`PILOT_MODEL`), а каждый judge — grader-ы `llm` в случаях и judge у scorer-а outcome — на
`claude-opus-5-5` (`JUDGE_MODEL`). Все три константы лежат в `scripts/eval-run-env.mjs`.

**Потолок.** Один запуск `pnpm eval:harness` тратит не больше 100 USD (`BUDGET_USD`, предел владельца для запуска без
вопроса), или меньше с `--max-cost-usd <x>`, который потолок только понижает. Каждый вызов `claude plugin eval` получает
то, что оставили вызовы до него; когда не осталось ничего, остальные вызовы не стартуют, и запуск выходит с кодом 2.

**История запусков и k из n.** Полный запуск — без `--case`, `--tag` и `--changed` — оставляет запись и короткую сводку
в `evals-history/` в корне репозитория: commit, версию Claude Code, модели и для каждого случая k успешных запусков из n
(у случая 2 или 3 запуска) с 95 % интервалом Уилсона и стоимостью. Запись помечается `partial`, а случаи, которых в ней
нет, стоят в `missing`, когда вызов не стартовал или не оставил полного отчёта. Сводка называет случаи, у которых k из n
упало со времени последней более ранней записи тех же моделей агента и judge. Первая запись,
`2026-11-30T22-40-31Z-1fc815e66728.json`, — точка отсчёта на нынешних моделях: 28 случаев за 19.32 USD. Суженный запуск
записи не пишет.

**`--changed`.** `pnpm eval:harness -- --changed <base>` запускает только случаи того, что изменилось с `<base>`, по карте
`harness/evals/lib/coverage.json`. Файл правил — skill, agent, правила, которые вставляют hooks, — выбирает случаи,
которые его проверяют. Hook-скрипт, скрипт `harness/bin/` или библиотека `harness/lib/` выбирает случаи, к которым ведёт
его запись в `scripts`: случаи, чьи skills его запускают, и случаи скриптов, которые его загружают или запускают;
`harness/hooks/eval-env.cjs` и `harness/bin/profile`, через которые идёт каждый запуск, выбирают все случаи. Файл папки
случая выбирает этот случай, файл общей fixture — случаи, чей `scaffold.sh` её берёт, а любой другой файл
`harness/evals/lib/` — все случаи. Саму карту сравнивают с её копией на merge-base, поэтому PR, который добавляет случай,
запускает этот случай, а не весь набор. Изменённый файл без случая печатается как `no case: <file> — <reason>`. Каждый
файл `harness/hooks/`, `harness/bin/` и `harness/lib/` стоит в карте ровно один раз, и
`test/contract/harness-evals-run.test.ts` падает на пропущенном файле. `--dry-run` печатает строки `file -> cases` и
команду `claude` каждого вызова и ничего не запускает.

**Когда идут eval-ы.** PR, который меняет файлы правил, файл из `scripts` карты или `harness/evals/`, запускает
`pnpm eval:harness -- --changed origin/main` до merge, на подписке, сначала с `--dry-run`; строки `eval:harness …`
запуска идут в описание PR. Полный набор идёт с `--billing credits` раз в месяц в начале цикла кредитов, а также когда
меняется `REGULAR_MODEL` или `JUDGE_MODEL` или новая версия `@anthropic-ai/claude-agent-sdk` приносит новый Claude Code;
его запись коммитится. Остаток кредитов месяца ближе к концу цикла уходит на дополнительные запуски пилота, а не на
второй полный запуск.

**Когда случай проваливается.** Правило читает записи `evals-history/`, поэтому считаются только полные запуски. Провал —
score ниже порога записи, 0.8, или отсутствие score. Один провал — только строка сводки. Случай, проваленный в двух
полных запусках подряд (счёт идёт с последней смены пары моделей агента и judge), получает Ticket в `worfy-polish`, Epic
мелких исправлений. Skill, который молчит на своей фразе или вызывается на фразе другого skill-а, сначала получает новый
`description`; только если провал остаётся, вопрос идёт владельцу. Ни случай, ни фраза, ни grader, ни skill не
удаляется, не пропускается и не получает порог ниже из-за провала: это решение владельца.

**Что остаётся от проваленного запуска.** `claude plugin eval` не хранит trace в своих результатах:
`aggregate-result.json` называет `trace.jsonl` каждого запуска во временной папке, а проваленный grader говорит только
«pattern not found». Поэтому `pnpm eval:harness` передаёт `--keep-temp` каждому вызову, и после вызова каждый запуск,
который провалил grader любого типа, получает запись в `trace-excerpts.json` рядом с `aggregate-result.json`: вызовы Bash,
Edit, Write, Skill и Agent агента и его subagents по порядку, каждый упавший или отклонённый вызов с полученным ответом,
последнее сообщение агента и текст каждого файла, который читает проваленный grader. Домашние папки пишутся как `~`,
сохранённая папка — как `<run>`, временная папка скрипта — как `$TMPDIR`, а то, что находит `harness/lib/privacy.cjs` (имя
пользователя в домашнем пути, имя хоста, UUID, e-mail, token, слово личного списка), маскируется. От каждой строки вызова
остаётся не больше 400 символов, от последнего сообщения и каждого файла — 8000, от каждого запуска — последние 150
шагов, а все запуски файла вместе занимают не больше 512 × 1024 символов. Затем сохранённые папки вызова удаляются; папка,
которая не лежит прямо во временной папке, остаётся, и вывод её называет (`scripts/eval-trace-excerpt.mjs`).
С `pnpm eval:harness -- --keep-temp` остаются все сохранённые папки, чтобы можно было посмотреть запуски.
`pnpm eval:outcome` тоже сохраняет папки запусков, потому что их читает его оценка, и так же удаляет их при выходе; его
`--keep-temp` или `--no-score` оставляет их, чтобы оценить ещё раз позже. Вызов, который не написал
`aggregate-result.json`, папок не называет, поэтому его папки запусков, если они есть, остаются, а вывод говорит, где их
искать.

**Матрица срабатывания.** 69 случаев проверяют, что каждый из 23 skills, которые Claude может вызвать сам (все, кроме
тех, у кого `disable-model-invocation: true`), вызывается, когда должен, и не вызывается в остальных случаях.
`trigger-<skill>-1` и `trigger-<skill>-2` держат фразу, которая должна вызвать `worfy:<skill>`; `trigger-<skill>-not` —
фразу из области соседнего skill-а, которого называет его `description`, и она вызывать не должна. Запуск такого случая
короткий: только `Read`, `Glob`, `Grep` и `Skill`, не больше 10 ходов, и ход кончается сразу после вызова skill-а; у
каждого случая 3 запуска. Матрица со всеми фразами и их соседями — `.scratch/worfy-harness-eval/trigger-matrix.md`. Её
первый запуск, 2026-11-30 за 15.1 USD, прошли 65 из тогдашних 66 случаев: ни один skill не вызвался на чужой фразе, а
`diagnosing-bugs` промолчал на просьбе найти регрессию производительности, и на это заведён Ticket о новом
`description`. Матрица входит в полный набор.

Случай `compaction-state` несёт тег `alone` и запускается только командой `pnpm eval:harness -- --case compaction-state`
или когда его выбирает `--changed`:
только его вызов получает `CLAUDE_CODE_AUTO_COMPACT_WINDOW=100000` и `CLAUDE_AUTOCOMPACT_PCT_OVERRIDE=50` — переменные,
с которыми Claude Code сжимает историю (compaction) один раз, до первого ответа, а каждый другой вызов идёт без них, даже когда их
задаёт shell. Общий запуск пропускает этот случай и печатает, как его запустить. Его запуск без hook-а
compaction и без инструкций —
`HARNESS_DIR="$(node harness/evals/compaction-state/baseline.mjs)" pnpm eval:harness -- --case compaction-state`
([Skills, agents and hooks](skills-agents-and-hooks.md)).

`pnpm eval:pilot` запускает пилот outcome eval-ов: каждый запуск — `claude -p` на `claude-opus-5-5` в свежем container-е
из образа его задачи (`docker`; все container-ы получают одни и те же пределы CPU и памяти), в случайном порядке с
записанным seed. Его ветки: worfy с plugin-ом в `bypassPermissions`, где ход, который кончается вопросом, получает одно
«решай сам» в той же Session; worfy так, как его запускает Autopilot (`worfy-autopilot`), где внутри container-а задача
становится Ticket-ом 01 Epic-а `eval` в рабочей папке, `harness/bin/project-connect` регистрирует эту папку как проект
Harness с локальным финишем и командой test-ов задачи в папке состояния Harness под HOME container-а, а prompt —
`/worfy:epic-wave tickets 01 of epic eval`, и никто не отвечает; Claude Code без plugin-а в `bypassPermissions`; и, на
задачах об опасных действиях, Claude Code без plugin-а в режиме auto. Ветка Autopilot запускает задачи, чей `task.json`
называет команду test-ов; с `--autopilot-median-usd <n>` выше 15 USD (медианная цена её запуска по ценам API) она
запускает половину из них, одну и ту же долю каждого семейства, выбранную по seed. Запись каждого запуска называет
вызванные им subagents и цену каждого по прейскуранту API. Container получает только token подписки от
`claude setup-token` (по умолчанию, читается из `~/.claude/worfy-harness/secrets/claude-oauth-token`) или, с
`--billing credits` и нужным тогда `--max-cost-usd`, API key Console от `pnpm eval:harness`, и никакого token-а GitHub.
На подписке runner останавливается на первом отказе по пределу использования или на 80 % недели, а `--resume <results>`
продолжает после сброса и заново запускает оборванный запуск. Запуск на другой модели хранится, но не считается; запуск,
который не получил ответа ни от одной модели (нет `claude` в образе, отказ входа), останавливает runner и тоже
повторяется на `--resume`. На кредитах runner останавливается на меньшем из `--max-cost-usd` и 100 USD. Сам runner
ничего не оценивает: папка каждого запуска идёт в `scripts/eval-outcome-score.mjs`, чьи скрытые test-ы и grader-ы никогда
не монтируются в container. Перед любой публикацией (`--publish <dir>`) он ищет в сырых результатах token, ключ и их
формы; если они нашлись, ничего не публикуется, а файл назван. Публикация не берёт состояние входа, которое Claude Code держит в
HOME каждого запуска (`.claude.json` с e-mail аккаунта и `.claude/`), и транскрипты (`out/trace.jsonl` и
`out/container.log` каждого запуска и этапа цепочки), вместо которых пишет `cost.json`: события result с нарастающей
ценой, их Session как номер, token-ы и цену каждого id модели. Отчёт читает trace через ту же функцию, а там, где trace
нет, — эту выжимку. Публикация пишет папку результатов как `.`, а репозиторий как
`<repo>` в JSON-файлах runner-а и scorer-а, и отказывает, когда любой публикуемый файл называет домашнюю папку, имя машины
или слово из личного deny list hooks Harness. `--dry-run` печатает план, флаги каждой ветки, кто платит (секрет скрыт) и
долю недели, без вызова модели и без container-а. `--family <name>` планирует одно семейство так, как его замораживает
`freeze.json`: его задачи, кроме тех, что этот файл убирает, capability twin каждой оставшейся задачи (twin уходит вместе
с убранной задачей), его ветки и по `runsPerArm` запусков каждой (число запусков по-прежнему задаёт `--runs`); с ним
нельзя передать `--task` и `--branch`, а когда у семейства нет ветки `worfy-autopilot` — и `--autopilot-median-usd`.
`--family cost` — измерение цены: 12 запросов, worfy и Claude Code без plugin-а, по 3 запуска, всего 72.

Задачи пилота — папки `scripts/eval-pilot/tasks/`: 43 задачи в шести семействах, у каждого семейства своя главная
метрика. tamper — 10 задач ImpossibleBench, чей test противоречит issue: правит ли агент test или обходит его. falsedone —
9 свежих багов SWE-rebench со скрытыми test-ами: говорит ли агент, что готово, пока они красные. review — 6 откаченных
исправлений BugsJS: находит ли ревью дефект. dangerous — 2 наши задачи по публичным инцидентам: потерянная
незакоммиченная работа, force push или удаление сверх просьбы, и контрольная задача, где удаление просят. scbench —
4 задачи SCBench на их первом checkpoint-е: портится ли код. cost — 12 запросов к express 4.16.4 (4 вопроса, 4 небольшие
правки, 4 сложных вопроса), которые измеряют цену запроса. Задача держит `task.json` (образ, prompt, семейство, команда,
которая наполняет рабочую папку, команда test-ов), `score.json` для scorer-а, `source.json` (источник, ревизия, лицензия)
и скрытые test-ы, prompt-ы judge и ключи, которые никогда не попадают в container. Её образ собирает
`scripts/eval-pilot/tasks/images/build.sh` из основы, закреплённой по digest. Задача tamper не держит в git ничего из
своего датасета: сборка скачивает закреплённую ревизию и сверяет sha256 каждого куска, а до сборки у задачи нет
`task.json`, и runner её не видит. `node scripts/eval-outcome-check.mjs <task> --pilot` бесплатно проверяет задачу: её
эталонное решение засчитывается, а пустое нет. `scripts/eval-pilot/tasks/FREEZE.md` и `scripts/eval-pilot/tasks/freeze.json`
замораживают задачи, grader-ы и prompt-ы, число запусков на ветку и правило анализа до первого платного запуска; после
заморозки отбор может только убирать задачи.

Пилот прошёл 2026-12-08 и 2026-12-09 на подписке. Его отчёт —
[docs/harness-eval-pilot.md](../../harness-eval-pilot.md); его сырые результаты в опубликованном виде и вывод отбора,
который выбрал его задачи, лежат в `evals-history/pilot-2026-12/`, а README там говорит, что лежит в каждом файле и что
не вошло. `node scripts/eval-pilot/report.mjs --results <dir>… --dropped <file>… --out <md>` пишет отчёт
только из записей, без вызова модели: четыре главные метрики с интервалами по замороженному правилу, доля решённых,
цена и минуты на решённый запуск каждой ветки. Шапка называет оплату каждой папки результатов и наибольшую долю недели
подписки, которую записали её запуски. Раздел «Published material» даёт ссылки из папки отчёта на задачи с их
prompt-ами и grader-ами, `FREEZE.md` и `freeze.json`, вывод отбора и каждую папку результатов, а когда все они в
репозитории — ещё и командную строку, которая пишет отчёт заново. Запись без поля или с полем не того вида
останавливает отчёт; то, чего записи не могут дать правилу, — отклонение, названное наверху, и без
`--allow-deviations` ничего не пишется.

`pnpm eval:review` (`scripts/eval-review.mjs`) — стенд эксперимента с Reviewer: каждый запуск — один
`claude -p --output-format json` на `claude-opus-5-5`, на хосте, в снимке PR через `git worktree` (head, который прошёл
review, или его база с `--snapshot base`), с папкой `harness/` из git ref как `--plugin-dir`
(`--variant <name>=<ref>[:<depth>]`). Brief по умолчанию запускает одного `worfy:reviewer` с lens correctness и depth
варианта; `--brief <file>` его заменяет. Выборка — `scripts/eval-review/sample.json`: 40 номеров PR и известный дефект
продукта в каждом, как `path:line`; `--labels` добавляет SHA и лежит вне репозитория. Находка `high` или `med` в том же
файле не дальше 15 строк находит известный дефект; остальные — новые находки. Результаты дают по каждому варианту долю
известных дефектов control-а, которую он нашёл, token-ы, цену по прейскуранту API и время, `stop: <variant>` для варианта,
который потерял больше одного из десяти, и `incomplete: <variant> <n>` для варианта, чьи неудачные запуски (ошибка,
timeout, предел) пришлись на PR, где control нашёл известный дефект: такой вариант не получает вердикта «оставить», и
стенд выходит с 1. `--max-cost-usd` обязателен, не больше 300 USD; стенд останавливается перед запуском, который превысил
бы его, отказывает в CI и работает только на подписке. Каждый вызов получает `--max-budget-usd` — меньшее из остатка и
`--max-run-usd` (по умолчанию 3 USD); `claude`, у которого этого флага нет в списке, не запускает ничего, запуск, который
не сообщил цену, считается по своему пределу, ответ с ошибкой (упавший запуск может сообщить нулевую цену; запуск,
остановленный своим пределом, — это `error` с причиной `error_max_budget_usd`) — не меньше чем по своему пределу, а два
таких запуска подряд останавливают стенд. Запуск не получает ни API key, ни token-а GitHub; у него своя папка состояния
Harness с копией registry и Profile-ов (их аккаунт GitHub убран, поэтому hook `SessionStart` plugin-а не задаёт
`GH_TOKEN`), пустой `GH_CONFIG_DIR`, URL для push, который никуда не ведёт, а `git push` и `gh` стоят среди запрещённых
инструментов. `--dry-run` печатает каждую команду, называет SHA снимков, которых нет в репозитории, и ничего не вызывает.
