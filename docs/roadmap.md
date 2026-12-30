# Дорожная карта worfy: E2–E4

Status: принята владельцем 2026-10-06; раздел E3 переписан по решениям владельца 2026-10-07; разделы
`worfy-link` и `worfy-windows` добавлены по решениям владельца 2026-10-07, их «Готово, когда»
подтверждены 2026-10-08; разделы `worfy-review`, `worfy-terminal-ai` и `worfy-ui` добавлены по решениям владельца 2026-10-09;
раздел `worfy-browser` — по решениям владельца 2026-10-19.
Source: итог проектирования 2026-10-06; [CONTEXT.md](../CONTEXT.md); ADR
[0017](adr/0017-english-canonical-terms.md)–[0021](adr/0021-mcp-servers-allowlist-in-profile.md), 0040–0047 (E3);
0052–0056 (`worfy-link` и `worfy-windows`); 0058 (`worfy-terminal-ai`); 0078 (`worfy-browser`).

## Куда идёт worfy

worfy становится самостоятельным сервисом: любой человек ставит его на свою машину, и вместе с ним
ставится весь Harness — правила, skills, агенты, скрипты и hooks, по которым агенты ведут работу над
Project. Путь туда — E2 → E3 → E4. Между E3 и E4 параллельно идут два Epic-а: `worfy-link` —
Machine-ы одного пользователя работают с Project-ами друг друга по локальной сети, и `worfy-windows` —
полный порт worfy под Windows. До первого внешнего пользователя worfy собирается из исходников.
Подпись Developer ID и нотаризация Apple, как и подпись установщика Windows, появляются только в E4.

## E2 — worfy-daily: worfy каждый день и Autopilot

**Цель.** Владелец ведёт работу из worfy каждый день. Wave-ы Epic-а идут в Autopilot — без человека:
worfy не даёт Mac уснуть, ждёт сброса Limits и продолжает с того же места.

**Готово, когда:**

- минимум две Wave-ы подряд прошли через worfy без человека;
- каждое вмешательство человека стало Ticket-ом;
- владелец неделю работает из worfy.

**Темы по порядку:**

- A — Autopilot.
- B — устойчивость и цена.
- C — UI-баги.
- D — наблюдаемость.
- E — качество test-ов.
- F — процесс ревью UI.

Первые Wave-ы содержат только тему A. Их ведёт Orchestrator из CLI. Дальше Wave-ы ведёт
Orchestrator worfy в Autopilot на стабильной копии приложения. Внешний агент наблюдает за ним через
computer use.

Ticket-ы — в [.scratch/worfy-daily/](../.scratch/worfy-daily/spec.md).

Неделя работы владельца из worfy идёт Epic-ом `worfy-week` (решение владельца 2026-10-07):
дефекты недели — его Ticket-ы, Wave-ы ведёт Autopilot. Ticket-ы — в
[.scratch/worfy-week/](../.scratch/worfy-week/spec.md).

## E3 — worfy-harness: Harness как часть worfy

Спроектирован 2026-10-07 (решения владельца). Epic `worfy-harness`, 26 Ticket-ов — в
[.scratch/worfy-harness/](../.scratch/worfy-harness/spec.md). Решения — ADR 0040–0047 в
[docs/adr/](adr/).

**Цель.** worfy версии X ставит и обновляет Harness версии X. Project подключается к worfy без
ручной правки `~/.claude` — в Full mode, как worfy и другой проект владельца, или в Silent mode, когда в
репозитории не должно остаться следов workflow.

**Готово, когда** (песочница — отдельные `HOME` и `CLAUDE_CONFIG_DIR` во временной папке):

1. В песочнице без файлов в `~/.claude` worfy ставит Harness своей версии. Первый запуск показывает
   проверки, qmd ставится с согласия пользователя.
2. Silent Project (тестовый репозиторий) подключается, и Wave на нём проходит. После неё в
   репозитории нет файлов workflow, а в ветках, коммитах и PR — номеров Ticket-ов.
3. На машине владельца в `~/.claude` осталось только личное. Одна Wave в Autopilot прошла на plugin
   без человека.
4. Другой проект владельца остаётся в Full mode: его Profile перенесён, worfy показывает его Epic-и.
   Проверка только на чтение: писать в `~/Work/*` нельзя.
5. Ручной прогон под вторым пользователем macOS — шаг владельца.

**Решения.** ADR 0018, 0019 и 0021 остаются в силе. ADR-0020 (Profile из двух частей, общая часть —
PR-ом в репозиторий) заменён ADR-0042.

- ADR-0040 — доставка: worfy копирует `harness/` своей версии в `~/.claude/worfy-harness/plugin/` и
  ставит оттуда plugin `worfy` в область пользователя; Session-ы самого worfy грузят его inline;
  состояние машины — в `~/.claude/worfy-harness/`; версия `<semver>+<SHA>`.
- ADR-0041 — правила Harness доходят до Session и Subagent-а через hooks plugin-а `SessionStart` и
  `SubagentStart`, а не через `CLAUDE.md` пользователя.
- ADR-0042 — Profile целиком на машине; Full mode и Silent mode; Workflow folder; worktree новых
  Project-ов вне репозитория; в Silent mode ветки, коммиты и PR без следов workflow; поле
  `attribution`.
- ADR-0043 — qmd — часть Harness: worfy ставит его через npm, модели — с согласия, коллекции — по
  Profile.
- ADR-0044 — Harness на английском; язык отчётов и документов Project — из Profile; машинные строки
  без языка (вердикт Gate — JSON).
- ADR-0045 — один Ticket — один репозиторий; Project над несколькими репозиториями — всегда Silent
  mode; без прав на `origin` — локальный финиш.
- ADR-0046 — Autopilot при заблокированном Ticket-е на критическом пути делает один узкий круг ревью
  без владельца, если у находок уровень только med или low.
- ADR-0047 — развитие Harness: урок — PR в `harness/` и пересборка Stable copy; `~/.claude`
  заморожен после импорта; машина владельца переходит на plugin рано; во время Autopilot Stable copy
  не пересобирается.
- ADR-0048 зарезервирован за итогом spike Ticket-а 01: доходят ли hooks до Subagent-ов
  workflow-скриптов, выдаётся ли `GH_TOKEN` аккаунта Project-а через `CLAUDE_ENV_FILE`, как ставится
  plugin. Глобальный `gh` по-прежнему не переключается.

**Этапы плана** (номера Ticket-ов `worfy-harness`; Wave вычисляется по Blocked by, план Wave-ов —
в [spec.md](../.scratch/worfy-harness/spec.md)):

1. Без блокеров: spike (01), импорт Harness из `~/.claude` в `harness/` с историей git (02), раздел
   Autopilot в F-SPEC (03), worfy понимает префикс `worfy:` и новый формат команды Autopilot (10).
2. Harness по группам файлов: версия (04), правила для hooks (05), skills `epic-wave` и `ship-ticket`
   (06), agents (07), остальные skills и скрипты (08), вердикт Gate JSON-файлом (09).
3. Plugin в worfy: Profile schema 2 на машине (11), worfy находит Harness в plugin (12), установщик
   (13), перенос файлов из `~/.claude` (14), мост Limits из `.app` (15).
4. Шаг владельца — переход машины (16).
5. На plugin: qmd (17), `GH_TOKEN` у Session-ов агентов (18), экран первого запуска (19), узкий круг
   ревью в Autopilot (20), пометка «Harness в main новее, чем в Stable copy» (21), Silent mode в
   Harness и в worfy (22, 23), подключение Project (24), аккаунт GitHub Project-а (25).
6. Приёмка по пяти пунктам «Готово, когда» (26).

**Шаг владельца — Ticket 16.** Wave-ы до установщика и переноса проходит Autopilot на замороженном
`~/.claude`. Перед Ticket-ом 16 Autopilot останавливается: переход машины владельца на plugin
делает сам владелец — кнопка в worfy и подтверждение списка «уберу / оставлю». После перехода все
Wave-ы E3 идут на plugin. Откат — восстановление из резервной копии одной командой. Ещё два шага
владельца: один `/login` в песочнице для приёмки (Ticket 26) и второй пользователь macOS для
ручного прогона.

**Перенесено из E2 и чем закрыто:**

- Раздел Autopilot в [docs/design/F-SPEC.md](design/F-SPEC.md) — кнопка «Autopilot» и строка
  состояния прогона, как они сделаны в Ticket-е 29 `worfy-daily` — Ticket 03 `worfy-harness`.
- Известный предел Autopilot: при заблокированном Ticket-е на критическом пути он не доходит до
  конца Epic-а сам (так было с Ticket-ом 15 `worfy-daily`) — решение ADR-0046, реализация — Ticket
  20 `worfy-harness`.

**Не в E3:** смена режима Project на ходу; PR из форка, когда нет прав на `origin`; eval-кейсы
перевода Harness (`claude plugin eval`) — в E4.

## worfy-link — Linked machines

Спроектирован 2026-10-07 (решения владельца). Epic `worfy-link`, Ticket-ы — в
[.scratch/worfy-link/](../.scratch/worfy-link/spec.md). Решения — ADR-0052 и ADR-0053 в [docs/adr/](adr/).

**Цель.** Владелец работает с Project-ом одной своей Machine с другой: например, Project живёт на
Mac, а его Canvas, Session-ы и Terminal открыты на Windows-ПК. Работа выполняется на Machine
Project-а, оба экрана видят её вживую. Связь — только по локальной сети.

**Готово, когда:**

1. Два worfy связываются по коду — сначала dev-сборка и Stable copy на одном Mac, потом Mac и
   Windows; отзыв работает.
2. С другой Machine можно открыть Canvas Project-а, править его, писать в Session, печатать в
   Terminal, запускать и останавливать Autopilot — всё выполняется на Machine Project-а, оба экрана
   обновляются вживую, камера и ⌘Z у каждого свои.
3. Session, запущенная удалённо, переживает закрытие окна; «Add Project» на Linked machine — через
   просмотр её папок.
4. Уведомления приходят на подключённые Machine; Machine Project-а не засыпает, пока подключены; второй
   Autopilot на тот же Epic не стартует.
5. По умолчанию доступ выключен; проверка Origin/Host покрыта test-ами; токены не логируются.

Здесь «камера» — положение и масштаб Canvas на экране. Origin и Host — заголовки HTTP-запроса; их
проверка не даёт чужой веб-странице подключиться к worfy.

**Решения.**

- [ADR-0052](adr/0052-machines-and-linking.md) «Machines and linking» — Machine и Linked machine; у
  Project ровно одна Machine; host и client — роли соединения, а не виды Machine. «Link a machine»
  находит worfy в сети (Bonjour) или берёт адрес; вторая Machine показывает код из 6 цифр. Связь
  двусторонняя, по TLS с запомненным сертификатом. Переключатель «Linked machines can work with my
  Projects» по умолчанию выключен. Только LAN, проверка Origin и Host, отзыв с любой стороны. Список
  Project-ов слева сгруппирован по Machine, у каждой состояние: «в сети», «спит», «недоступна».
  «Add Project» — выбор Machine, затем папка через просмотр её файлов внутри worfy.
- [ADR-0053](adr/0053-several-screens-on-one-project.md) «Several screens on one Project» — общее
  состояние Project-а приходит на все экраны вживую. Камера Canvas своя у каждого экрана и уходит из
  общего Layout. ⌘Z отменяет только свои правки. Session живёт на Machine Project-а и не зависит от
  окна. Размер Terminal задаёт экран, где последним печатали. Системные диалоги открываются в UI
  Machine, откуда вызваны. Уведомления получают Machine Project-а и подключённые к нему Linked
  machine. Machine Project-а не засыпает, пока к ней подключены. Один Autopilot на пару Epic и
  `origin` (адрес репозитория на GitHub) на все Machine. Wake-on-LAN — позже.

**Порядок.** Начинается после закрытия E3, параллельно с `worfy-windows`. Ведёт Session на Mac
владельца. Связь сначала проверяется на одном Mac — dev-сборка и Stable copy. Пара Mac и Windows из
пункта 1 требует worfy на Windows из `worfy-windows`. Мерж в main — по очереди с `worfy-windows`
([ADR-0056](adr/0056-windows-checks-and-two-sessions.md)).

**Не в `worfy-link`:** работа вне локальной сети; Wake-on-LAN; браузерный клиент (отвергнут,
[ADR-0054](adr/0054-full-windows-port.md)).

## worfy-windows — Windows-порт

Спроектирован 2026-10-07 (решения владельца). Epic `worfy-windows`, Ticket-ы — в
[.scratch/worfy-windows/](../.scratch/worfy-windows/spec.md). Решения — ADR-0054, ADR-0055 и ADR-0056 в
[docs/adr/](adr/).

**Цель.** worfy работает на Windows целиком, а не как экран к Mac: Project, Canvas, агенты,
Session-ы, Terminal, Gate и Autopilot идут на самой Windows-машине. Пользователь, у которого есть
только Windows, тоже работает в worfy.

**Готово, когда:**

1. На чистой Windows 11 с Git for Windows, node и gh неподписанный установщик ставит worfy; первый
   запуск проходит проверки, установщик E3 ставит Harness plugin.
2. На Windows работают Project worfy, Canvas, Session-ы, Terminal на PowerShell, Gate, epic-status;
   одна Wave Autopilot проходит целиком (implementer, gate full на Windows, PR, мерж).
3. Скрипты Harness на Node работают на обеих системах, bash — только в test-ах, .gitattributes держит
   LF в скриптах.
4. qmd работает на Windows или grep явно запасной путь.
5. На Mac ничего не сломалось — gate full на Mac зелёный.

Здесь установщик E3 — Ticket 13 `worfy-harness`: worfy ставит Harness своей версии как plugin.
`epic-status` — скрипт Harness, который печатает строку этапа Epic-а. `gate full` — полный прогон
Gate. `.gitattributes` — файл git с правилами концов строк: LF — перевод строки, как на macOS, без
`\r` из Windows.

**Решения.**

- [ADR-0054](adr/0054-full-windows-port.md) «Full Windows port» — Windows 10 21H2+ и Windows 11, x64;
  arm64 позже. Git for Windows обязателен: worfy проверяет его и предлагает
  `winget install Git.Git`. node ≥ 22. Terminal — PowerShell: `pwsh`, если его нет — Windows
  PowerShell; Git Bash выбирается в настройках. До E4 установщик NSIS (формат установщика, который
  собирает electron-builder) не подписан. Если на ПК включён Smart App Control (защита Windows 11,
  которая блокирует неподписанные программы), вопрос подписи встаёт сразу. qmd на Windows — последним
  Ticket-ом порта, до него поиск — grep. Браузерный клиент и тонкий клиент (окно к worfy на Mac)
  отвергнуты: нужен полный порт.
- [ADR-0055](adr/0055-harness-scripts-in-node.md) «Harness scripts in Node» — всё, что вызывают hooks и
  worfy, переписывается на Node; bash остаётся только в test-ах. Причины: в Git Bash утилиты GNU
  coreutils, и `stat -f` там значит другое, чем на macOS; вызов скрипта по shebang (первая строка
  `#!` с именем интерпретатора) в hooks на Windows считается ненадёжным, но на живой Windows не
  проверен — это делает Ticket 01 Epic-а `worfy-windows`; скрипты qmd были написаны на zsh, а zsh в Git
  Bash нет (переписаны на Node в Ticket-е 15 Epic-а `worfy-windows`).
- [ADR-0056](adr/0056-windows-checks-and-two-sessions.md) «Windows checks and two sessions» — Windows-runner
  на PR в CI не добавляется. Перед мержем PR, который трогает платформенный код, `gate full` идёт на
  Windows-ПК владельца. Job «Windows» в CI запускается только вручную. Session на Mac
  (`worfy-link`) и Session на Windows (`worfy-windows`) общаются через репозиторий. Перед Wave каждая
  проверяет открытые PR второго Epic-а на общие файлы; мерж в main — по очереди.

**Порядок.** Начинается после закрытия E3, параллельно с `worfy-link`. Ведёт отдельная Session на
Windows-ПК владельца; неподписанный установщик собирает она же. Факты для Ticket-ов собраны чтением
кода и документации, на Windows ничего не запускалось. Поэтому первый Ticket — проверка фактов на
живой Windows и правка Ticket-ов порта.

**Не установлено** (проверяет первый Ticket `worfy-windows`): кодирует ли Claude Code на Windows путь
Project-а в имя папки так же, как worfy ожидает на Mac; нужна ли на Windows пересборка `node-pty`
(библиотека Terminal); работает ли qmd на Windows; хватит ли лимита длины пути Windows (260 символов)
для `.claude/worktrees/…/node_modules`.

**Не в `worfy-windows`:** Windows на arm64; подпись установщика — в E4.

## worfy-review — ревью и минимальные изменения в Harness

Заведён 2026-10-09 по решению владельца: взять в Harness приёмы трёх внешних проектов — ponytail
(prompt «минимальное изменение»), pstack (набор skills Lauren Tan для Cursor) и Thermos («thermo
nuclear code review» из `cursor/plugins`). Plugin-ы целиком не ставятся, берутся идеи и формулировки.
Разбор — [исследование 2026-10-09](research/2026-10-09-ponytail-pstack-thermos.md). Epic
`worfy-review`, Ticket-ы — в [.scratch/worfy-review/](../.scratch/worfy-review/spec.md).

**Цель.** Reviewer-ы ловят больше реальных дефектов и лишнего кода, а не больше шума; implementer
пишет минимальное изменение; зависание Electron-приложения оставляет stack trace как evidence.

**Темы:** проверки correctness из Thermos и сортировка находок по группам; линза «упрощение»;
предупреждение gate о файле больше 1000 строк; лестница минимального изменения и комментарии
`shortcut:`; диагностика зависаний Electron; журнал решений для Autopilot; режим max review по
запросу или по пометке риска у Ticket-а.

**Порядок.** Не блокирует E3 и `worfy-link`. Правки `harness/` действуют после `pnpm install:stable`
(ADR-0047: Harness ставится из Stable copy), линзы живут в Profile вне репозитория.

## worfy-terminal-ai — Terminal AI в Terminal-ах

Спроектирован 2026-10-09 (решения владельца). Epic `worfy-terminal-ai`, Ticket-ы — в
[.scratch/worfy-terminal-ai/](../.scratch/worfy-terminal-ai/spec.md). Решение —
[ADR-0058](adr/0058-terminal-ai-assist-process.md).

**Цель.** Модель Claude помогает владельцу набирать команды в Terminal-е worfy — на его подписке, как
Session-ы. Ничего не запускается само: команду запускает пользователь.

**Готово, когда** (подтверждено владельцем 2026-10-09):

1. В Terminal-е на zsh серый Suggestion появляется сразу из истории команд, а если история молчит —
   от модели после паузы; → принимает, Option/Alt+→ — по словам, Esc скрывает; его видят все экраны
   этого Terminal-а; история пользователя пишется как раньше.
2. После команды появляется Next command; строка `# …` и панель Cmd+I вставляют команду по
   просьбе словами; «Fix» после ошибки вставляет исправленную. Сама ни одна команда не запускается.
3. Модель зовёт один общий процесс Claude Code на подписке без MCP, tools, настроек пользователя и
   транскриптов, hooks встроенных plugin-ов проверены; его запросы видны в Limits; автоматические
   функции выключаются сами выше 80 % окна 5 часов и при `allowed_warning` или `rejected`.
4. В модель уходит только перечисленный контекст, секреты заменены; запросов нет во время команды, на
   альтернативном экране и для строки с пробелом в начале; `~/.zshrc` не меняется.
5. Всё выключается в Settings → «Terminal AI»; test-ы не тратят подписку; live-проверка владельца
   пройдена.

**Решения.** [ADR-0058](adr/0058-terminal-ai-assist-process.md) «Terminal AI: свой процесс Claude Code
на подписке» — Terminal AI не Session: отдельный процесс Claude Code без MCP-серверов, tools,
настроек пользователя и транскриптов, один на все Terminal-ы, каждый запрос самостоятельный.
Suggestion — Haiku без thinking, Next command, Command request и Fix — Sonnet. Это исключение из
правила «Session-ам haiku нельзя»: у assist-процесса нет 634 tools MCP, из-за которых правило
появилось. Подписка, а не ключ API, — решение владельца с риском: support-статья разрешает Agent SDK
на лимитах подписки, а страница legal советует разработчикам продуктов ключ API (ADR-0058, пункт 7).
Серый текст рисует сам zsh (ZLE), а не renderer поверх xterm, поэтому его видят все экраны.

**Порядок.** Идёт на Mac параллельно с Epic-ом [`worfy-ui`](../.scratch/worfy-ui/spec.md). Раздел
Settings ждёт его окно Settings (Ticket 02) и общий Select (Ticket 08). Приёмку с live-проверкой на
подписке проводит владелец.

**Не в `worfy-terminal-ai`:** bash и fish — позже; PowerShell на Windows — позже, через предикторы
PSReadLine; ключ API.

## worfy-ui — интерфейс и настройки

Спроектирован 2026-10-09 (решения владельца). Epic `worfy-ui`, Ticket-ы — в
[.scratch/worfy-ui/](../.scratch/worfy-ui/spec.md). ADR не заводится: файл настроек и каналы идут по
ADR-0005 и ADR-0052, остальное — UI, который легко отменить (spec, «Как устроено»).

**Цель.** Убрать то, что мешает владельцу в ежедневной работе: у worfy появляется окно Settings для
настроек самого приложения, масштаб интерфейса, сворачиваемая боковая панель, которая остаётся в
режиме фокуса, стилизованные списки вместо системных и окно со всеми сочетаниями клавиш.

**Готово, когда** (подтверждено владельцем 2026-10-09):

1. Окно Settings открывается по Cmd/Ctrl+, и пунктом «Settings…» в меню; разделы General, Health,
   Shortcuts, Machines; раздел другого Epic-а подключается своим файлом.
2. Масштаб интерфейса 80–150 % — ползунок в Settings → General и View ▸ Bigger / Smaller / Actual
   size (⌥⌘= / ⌥⌘− / ⌥⌘0, на Windows Ctrl+Alt); ⌘= и ⌘− по-прежнему масштабируют Canvas; масштаб
   переживает перезапуск.
3. Секции боковой панели сворачиваются и помнят это; списки растут с окном (от 3 до 15 строк);
   Machines свёрнута по умолчанию, у заголовка — точка состояния; её переключатели — в Settings.
4. Режим фокуса оставляет боковую панель; Cmd/Ctrl+B прячет и показывает её везде; видимость
   помнится отдельно для обычного вида и режима фокуса.
5. В палитре — группы с заголовками; в composer-е effort — ползунок, Model и Permission mode —
   стилизованные списки; native `<select>` в renderer нет.
6. Окно Keyboard shortcuts показывает сочетания из одного реестра, с подписями своей системы.

Здесь Settings — настройки самого worfy на этой Machine, а не Profile Project-а и не «Project
settings…» одного Project-а ([CONTEXT.md](../CONTEXT.md), термин Settings).

**Решения** (владелец, 2026-10-09). Settings — модальный диалог внутри окна; настройки приложения —
новый файл в папке данных worfy, каналы только для своей Machine. Масштаб — zoom всего окна, а не
размеры текста. Переключатели Machines переезжают в Settings, в боковой панели остаются список машин
и «Link a machine…». Один общий Select заменяет каждый native `<select>`. Ctrl на Windows делает
Ticket 11 Epic-а `worfy-windows`; реестр сочетаний ждёт его.

**Порядок.** Идёт на Mac сразу, параллельно с `worfy-terminal-ai`. Окно Settings — Ticket 02, общий
Select — Ticket 08; их ждёт раздел «Terminal AI» — Ticket 08 Epic-а
[`worfy-terminal-ai`](../.scratch/worfy-terminal-ai/spec.md). Реестр сочетаний — после Ticket-а 11
`worfy-windows`. Проверка на Windows — после приёмки `worfy-windows`.

**Не в `worfy-ui`:** смена сочетаний пользователем; свои меню worfy на общем Select; синхронизация
Settings между Machine-ами.

## worfy-browser — Browser Node на Canvas

Спроектирован 2026-10-19 (решения владельца, четыре раунда вопросов). Epic `worfy-browser`, Ticket-ы —
в [.scratch/worfy-browser/](../.scratch/worfy-browser/spec.md). Решение —
[ADR-0078](adr/0078-browser-node.md); термины Browser и Browser profile — [CONTEXT.md](../CONTEXT.md).

**Цель.** На Canvas Project-а открывается Browser — сайт или веб-приложение под сохранённым входом
одной роли (Browser profile: «admin», «moderator», «user»). Им пользуется и пользователь, и Session-ы:
по просьбе в чате и чтобы проверить Ticket глазами нужной роли. Итог проверки — найденные проблемы и
Playwright-тесты, которые Session по ним пишет. Browser-ы, с которыми не работают, засыпают и не
тормозят Canvas.

**Готово, когда** (предложение docs-PR Epic-а, по ADR-0078):

1. Прототип слоя Live Browser-ов проверен — pan, zoom, перекрытие Node-ов, drag, обрезка; итог («go»
   или запасной вариант) записан.
2. Browser открывается из меню Canvas, guest-страница — без preload и без `nodeIntegration`, только
   на partition-ах Browser profile-ов; e2e-тест ловит поломку при обновлении Electron.
3. Пользователь создаёт Browser profile Project-а, сам входит в аккаунт, задаёт список origin-ов и
   флажок «доступен Autopilot».
4. Session через MCP server `worfy-browser` (CDP) открывает Browser, кликает, печатает, читает
   страницу, консоль и сеть — только по origin-ам из списка; пользователь перехватывает управление.
5. Live одновременно не больше N (по умолчанию 3), остальные Asleep; пороги — в Settings.
6. Browser Session-ы входит в её Family и уходит с Canvas вместе с ней.
7. Второе окно и Linked machine видят Browser кадрами и передают ввод; read-only экран — только рамку.
8. Агенты Wave в Autopilot проверяют acceptance criteria в Browser; без входа — «нужен вход под
   <роль>».

**Решения.** [ADR-0078](adr/0078-browser-node.md): хост — `<webview>` с `persist:` partition на
Browser profile; управление — свой MCP server через CDP, не Claude in Chrome; Browser исполняется на
Machine Project-а, Linked machine получает кадры; вход в аккаунт и создание Browser profile — только
пользователь.

**Порядок.** Первый — Ticket 01 (прототип слоя): он решает, как рисуется Browser, остальные ждут его
итога. Дальше Wave-ы по `spec.md`. Платформенные ли PR, меняющие main, — по списку путей ADR-0071 при
PR.

**Не в `worfy-browser`:** вход Browser profile в Playwright-тесты (`storageState`); Dock со встроенным
браузером; Browser как регрессионный набор в CI.

## worfy для соло-разработки продукта

**Принят владельцем 2026-11-07** («тогда да, верно»). Составлен 2026-11-07 по карте
[worfy-product](../.scratch/worfy-product/map.md) (решения владельца 01–09). Термины Product owner, Product Session и
Mind map — [CONTEXT.md](../CONTEXT.md).

**Кто пользователь.** Product owner — человек, который один ведёт продукт целиком: решает, что строить, для кого и
зачем, и строит это с worfy. Разработчик — одна из его ролей. Его идеи — ресурс ограниченный и часто ошибочный (слова
владельца 2026-11-07), а второго человека, который поспорит с планом, рядом нет.

**Цель.** worfy даёт Product owner-у советника, а не только разработку: Product Session предлагает идеи, спорит с
планом и пишет черновики Epic-ов. Решает человек: Epic-и и их порядок принимает Product owner, worfy сам Epic-и не
выбирает и в очередь Run-а не ставит ([ADR-0100](adr/0100-run-epic-queue.md)).

**Порядок Epic-ов:**

1. [`worfy-skills`](../.scratch/worfy-skills/spec.md) — skills Matt Pocock (wayfinder, grilling, research, prototype,
   to-spec и другие) переезжают в plugin worfy и замораживаются на версии 1.3.1. На них стоит процесс Product Session.
2. [`worfy-product-session`](../.scratch/worfy-product-session/spec.md) — первый Epic направления: Product Session —
   отдельный вид Session, который не меняет код; Mind map — живая схема разговора; агент-критик перед приёмкой spec
   нового Epic-а (Keep, Reorder, Split или Defer, до трёх возражений с фактами); 3–5 идей по просьбе; доля принятых
   советов как мерка пользы. Wave-ы вида Session, Mind map и экрана стартуют сразу; Wave-ы Harness — после
   `worfy-skills`. Pilot — сначала на этом roadmap, потом на другом проекте владельца.
3. Второй Epic — обзор рынка с поиском в сети: кто уже так делает, цены, отзывы, жалобы пользователей из issues
   GitHub. Spec — после pilot-а первого Epic-а.
4. [`worfy-human-review`](../.scratch/worfy-human-review/map.md) — черновик ревью голосом команды проекта по истории
   его PR. Идёт после `worfy-skills` (генератор — skill plugin-а worfy); карта ещё не закончена.

**Куда идут идеи PR #1314 и PR #1580** (переоценка по пользователям worfy —
[оценка PR #1580](research/2026-11-07-оценка-идей-pr-1580.md), раздел 8; [оценка PR #1314](research/2026-11-07-оценка-идей-pr-1314.md)):

- **В это направление:**
  - #1580/12 (критик roadmap) — ядро `worfy-product-session`: критик и идеи;
  - #1580/2 (реестр неоднозначностей черновика spec) — работа советника, не отдельный gate; кандидат после первого
    Epic-а;
  - #1580/1 в узкой форме — сценарии приёмки, которые Product owner пишет словами, а агенты превращают в e2e; кандидат;
  - #1580/9 для пользователя — проверка миграции на копии данных до merge; кандидат;
  - #1580/11 для пользователя — тема ревью «безопасность» по умолчанию для Project-ов с авторизацией; кандидат.
- **Для самого worfy, уже Ticket-ы:** #1580/9 — [worfy-polish 63](../.scratch/worfy-polish/issues/63-старая-сборка-не-откладывает-state-файлы-новой.md),
  #1580/10 — [worfy-polish 64](../.scratch/worfy-polish/issues/64-electron-44-5-1-последний-patch-линии-44.md),
  #1580/11 — один прогон аудита безопасности ([audit-security-2026-11-07](../.scratch/audit-security-2026-11-07/map.md)).
- **В отдельную карту «команда на большом проекте»:** #1314/1, #1314/3, #1314/5 (экран и группировка падений),
  #1580/4, #1580/5, #1580/6, #1580/10.
- **Нет:** #1580/3, #1580/8, #1314/4, #1314/6 (кроме записанного исследования узкого варианта), #1314/7,
  #1314/8 как функция для пользователя; #1314/2 сделано (`worfy-evidence`). #1580/7 остаётся отложенным.

**Команда на большой многолетней кодовой базе** — отдельная карта позже (решение владельца 2026-11-07). Linked
machines — это Machine-ы одного пользователя; общего состояния для нескольких людей в worfy нет. Поэтому эта карта —
не раньше E4 и первого внешнего пользователя.

**Готово, когда:**

- `worfy-product-session` закрыт: Product Session с Mind map, критиком, идеями и долей принятых работает на Mac;
- pilot на roadmap worfy и на другом проекте владельца прошли, доля принятых советов записана;
- spec второго Epic-а (обзор рынка) принят владельцем.

**Не в направлении:** аналитика продукта — её нет ни у советника, ни у Project-а (счёт использования самого worfy уходит только
его разработчику: [что уходит](features/insights.md), [ADR-0130](adr/0130-first-data-that-leaves-the-machine.md)), и советник
говорит вслух, что не знает, какой функцией пользуются; Epic-и, которые worfy выбирает или ставит в очередь сам.

Пересмотрено 2026-11-20: «советник по расписанию» убран из этого списка. Агент worfy делает регулярные проверки
источников и утреннюю сводку (решения владельца 2026-11-20, тема `docs/product/proactive-runtime/`). ADR-0100 не
меняется: очередь Epic-ов Run-а задаёт человек.

## E4 — Для других людей

**Цель.** Любой человек ставит worfy вместе с Harness на свою машину и работает без помощи
владельца.

**Готово, когда** (черновик, уточняется при проектировании E4): первый внешний пользователь
поставил подписанную и нотаризованную сборку и подключил свой Project.

**Темы:** подпись Developer ID и нотаризация; подпись установщика Windows — до E4 он не подписан
([ADR-0054](adr/0054-full-windows-port.md)). Делаются только при первом внешнем пользователе. E4 идёт после
`worfy-link` и `worfy-windows`.

Умный onboarding для своего репозитория: сводка того, что worfy нашёл при чтении (стек, команды сборки и test-ов, CI,
`CLAUDE.md` и `AGENTS.md`), предложение интеграций и первые задачи с кнопкой Start. Шаг Draft в Add project и skill
connect-project уже читают репозиторий без записи; новое — сводка находок и первые задачи. Из PR #2270, тема
[claude-projects-parity](product/claude-projects-parity/brief.md) (решение владельца 2026-11-28, Q5, пункт 5б).

## Сознательно вне E2–E4

- Подпись и нотаризация до появления первого внешнего пользователя. До тех пор на Mac достаточно
  сборки из исходников и ad-hoc подписи, на Windows — неподписанного установщика NSIS (ADR-0054).
- Личные skills, MCP-серверы и память пользователя. Они не входят в Harness, и worfy их не ставит и
  не переносит. Исключение — qmd: он часть Harness (ADR-0043).
- Переключение глобального `gh`.
- Идеи PR #1314 (восемь функций автономии): три сделаны (`worfy-evidence`, `worfy-failures`, `worfy-faults`),
  остальные отложены владельцем 2026-11-07 — [оценка](research/2026-11-07-оценка-идей-pr-1314.md).
- Прямая запись worfy в репозиторий Project. Profile в репозиторий не попадает совсем: он целиком
  лежит на машине (ADR-0042).
- Всё, что было вне worfy-mvp и не названо выше:
  - Dock со встроенным браузером — сначала Browser Node (Epic `worfy-browser`, ADR-0078, пункт 17);
    позже Dock сможет показывать тот же Browser;
  - другие провайдеры моделей;
  - несколько окон;
  - синхронизация состояния worfy (Card-ы, Layout) с облаком (решение владельца 2026-10-07).
    Состояние Project-а живёт на его Machine; Linked machine работает с ним по локальной сети
    (ADR-0052).

Пересмотрено 2026-11-28: «управление с телефона» убрано из этого списка. Работу без включённого Mac и телефон как пульт
владелец принял направлениями 1 и 2 от 2026-11-14
([README исследования конкурентов](research/2026-11-13-competitors/README.md), раздел «Направления, принятые владельцем
2026-11-14»). Spec для них не написан. Его пишет своя тема Product Session, и там явно пересматриваются ADR-0054
(браузерный клиент отклонён) и ADR-0070 (свой relay отклонён).
