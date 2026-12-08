# worfy-mcp-accounts: MCP при нескольких аккаунтах — Integration на аккаунты и Project-ы

Status: принят владельцем 2026-12-08 из черновика советника
[docs/product/project-accounts/drafts/worfy-mcp-accounts.md](../../docs/product/project-accounts/drafts/worfy-mcp-accounts.md):
«Да, начинай их все, автономно» — слова владельца Orchestrator-у, переданы Orchestrator-ом в Product Session; принят
вместе с разделом «Решения советника без владельца». Решения владельца — Q22–Q29 карты (пятый раунд, «все да») и
Q33–Q35 (шестой раунд, «все да»). Перенос —
[заметка для Orchestrator-а](../../docs/product/project-accounts/для-orchestrator-а-три-epic-а.md).
Critic: [docs/product/critic/worfy-mcp-accounts-2026-12-08.md](../../docs/product/critic/worfy-mcp-accounts-2026-12-08.md) —
Split; владелец принял возражения 1–3, правки внесены ниже: каталог коннекторов вынесен в Epic
[worfy-connector-catalogue](../worfy-connector-catalogue/spec.md); диалог смены аккаунта спрашивает свежий список
серверов старой папки и узнаёт сервис по host-у; «Add to claude.ai» идёт через `claude mcp add --web`.
Source: карта [project-accounts](../../docs/product/project-accounts/map.md), Ticket-ы 11–14; заметки
[MCP и аккаунты](../../docs/product/project-accounts/research-mcp-и-аккаунты.md),
[каталоги коннекторов](../../docs/product/project-accounts/research-каталоги-коннекторов.md); ADR-0111 (Integrations).
Строки кода в Ticket-ах сверены с main `faaa3e28f`.
Ticket-ы: Epic `worfy-mcp-accounts`, 4 Ticket-а в 3 Wave-ах, `issues/01`–`issues/04`, номера черновика. Шапка —
`Type:` / `Status:` / `Blocked by:` / `Source:`. Идёт после приёмки `worfy-integrations` владельцем (его Ticket 11) и
после Ticket-ов [worfy-accounts](../worfy-accounts/spec.md), которые нужны каждому Ticket-у: 01 ждёт
`worfy-accounts/03` (3a черновика, модель Vendor account), 02 — `worfy-accounts/05` и `09` (4 и 8 черновика), 03 —
`worfy-accounts/05` (4). Эти связи — `Status: blocked` и `Blocked reason:`, а не `Blocked by:`. Ticket 01 и
`worfy-connector-catalogue/03` меняют одни и те же экраны Integrations: в одно время их не держать.

## Проблема

Когда у человека несколько аккаунтов Claude, серверы MCP ведут себя по-разному в зависимости от того, кто держит
вход:

- **Серверы, заведённые в Claude Code** (scope `user`, `local`, plugin-ы), лежат в папке аккаунта, а их OAuth-вход — в
  той же записи Keychain, что и вход в Claude. Project переходит на другой аккаунт — серверы пропадают или просят
  нового входа. Перенести вход, не перенося вход Claude, нельзя.
- **Connector-ы claude.ai** приходят за аккаунтом claude.ai: под другим аккаунтом — другой набор.
- **Integration-ы worfy** (ADR-0111) от аккаунта не зависят: вход держит worfy. Две Jira в одной Session уже работают —
  это два сервера с именами из меток. Но Integration включается только по одному Project-у, и привязать её к аккаунту
  нельзя: рабочая Jira, включённая в Project, после его перехода на личный аккаунт будет отвечать личной организации.

Владелец 2026-12-08: «стоит разработать поддержку нескольких логинов в один и тот же сервис одновременных… нужны еще и
привязки MCP к клод аккаунтам, что бы была возможность например работать над одним проектом, переключая аккаунты, при
этом не релогая MCP, настройка должна быть гибкой как под проект, так и глобально». Третья часть его ответа —
коннекторы прямо из worfy — Epic [worfy-connector-catalogue](../worfy-connector-catalogue/spec.md) и «Add to claude.ai» здесь.

## Решение

Integration — слой MCP, который не зависит от аккаунта. У неё две новые настройки: под какими Vendor account она
работает («Accounts») и где включена («On in»: выбранные Project-ы или все). Когда Project меняет аккаунт, worfy
показывает серверы, настроенные в старой папке, и предлагает сделать каждый Integration-ом — один вход в worfy, и
дальше сервер переживает любую смену. Для сервисов, которые бывают только connector-ом claude.ai, есть «Add to
claude.ai»: connector создаётся в аккаунте claude.ai папки Project-а.

## Решения владельца

1. **Вход, который переживает смену аккаунта, держит worfy** (Q22). Серверы Claude Code и connector-ы claude.ai
   остаются у своего аккаунта. При смене аккаунта Project-а worfy предлагает «Add as integration» для серверов старой
   папки.
2. **Две настройки Integration** (Q23). «Accounts»: All (по умолчанию) или список Vendor account — под другим
   аккаунтом Integration выключена, даже если включена в Project-е. «On in»: выбранные Project-ы (как сейчас) или все
   Project-ы Machine; любой Project может выключить её у себя.
3. **Два Slack не делаем** (Q24): сервер Slack пускает только зарегистрированное приложение Slack (ADR-0111, п. 6).
4. **«Add to claude.ai»** (Q28) — для сервисов, которые бывают только connector-ом claude.ai; человек заканчивает в
   браузере.
5. **MCP Registry — не в первой версии** (Q29).
6. **Отдельный Epic** (Q27) после `worfy-accounts`. В `worfy-accounts` уже есть: список серверов MCP и проверка
   connector-ов по аккаунту Project-а, имена серверов Integration по набору этого аккаунта, вход в MCP у Codex файлом в
   папке аккаунта (Q25).
7. **Каталог — отдельный Epic** [worfy-connector-catalogue](../worfy-connector-catalogue/spec.md) (Q33, возражение 1 критика).
8. **Диалог смены аккаунта** (Q34, возражение 2 критика): при открытии спрашивает свежий список серверов старой папки,
   показывает настроенные серверы, а не «использованные», и узнаёт сервис по host-у адреса сервера.
9. **`claude mcp add --web` — основной путь «Add to claude.ai»** (Q35, возражение 3 критика): Claude Code 2.1.332 из
   Agent SDK 0.3.332 подходит по версии (минимум 2.1.330 на Pro и Max, 2.1.332 на Team и Enterprise). Install link —
   запасной путь. Ticket начинается с проверки, что Claude Code из пакета SDK выполняет `mcp add --web` не из терминала.

## Решения советника без владельца

Их владелец принимает вместе с черновиком.

1. **«Accounts» — по Vendor-у.** Строка Claude и строка Codex, в каждой All или список аккаунтов этого Vendor-а.
   Иначе неясно, что значит список из одних аккаунтов Claude для Session Codex.
2. **«Accounts» сильнее «On in» и включения в Project-е.** Integration, не разрешённая аккаунту Project-а, выключена;
   во вкладке Integrations Project-а её строка говорит почему: «Off: not allowed for "Personal"».
3. **Autopilot не меняется.** Session без человека получает Integration только с галочкой Autopilot в этом Project-е
   (ADR-0111, п. 7). «On in: all Projects» галочку Autopilot не ставит: по умолчанию она выключена в каждом Project-е.
4. **Диалог смены аккаунта называет и потери, и выключения.** Кроме серверов старой папки с «Add as integration» он
   называет Integration-ы, которые выключатся под новым аккаунтом из-за «Accounts».
5. **Строка списка серверов несёт адрес.** Факт: «Add as integration» сейчас узнаёт сервис по подстроке имени сервера
   и только при одном совпадении (`serviceOfServer`, `src/renderer/integrations/model.ts:106-109`), а адреса в строке
   нет. Строка http-сервера в списке серверов MCP получает его адрес из конфигурации папки; адрес, как и весь список,
   не пишется на диск и в log. Не узнал сервис по host-у — открывается Custom server с этим адресом. worfy не пишет
   конфигурацию Claude Code и Codex (ADR-0111, п. 9) и не переносит серверы сам.
6. **«Add to claude.ai» — у строк «claude.ai only»** списка worfy (первая — Slack) и ссылкой «Browse Claude
   Marketplace» (claude.com/marketplace: API нет, Consumer Terms запрещают scraping, поэтому только ссылка).
   `claude mcp add --web` запускается с папкой аккаунта Project-а, и connector создаётся в аккаунте claude.ai этой
   папки. Закончить вход в сервис человек должен на claude.ai («Connect»), под тем же аккаунтом; подсказка называет его
   (метка, email, организация). Install link — если `--web` недоступен.
7. **Codex.** Integration-ы доходят до Session Codex, как сейчас (адрес на `127.0.0.1`). «Add to claude.ai» в Project-ах
   на Codex не показывается: connector-ы claude.ai до Codex не доходят.
8. **Зависимости от другого Epic-а — строкой `Blocked reason:`.** Строку `Blocked by:` инструменты читают только внутри
   своего Epic-а (возражение 2 критика `worfy-accounts`). Ticket, который ждёт Ticket `worfy-accounts`, стоит
   `Status: blocked` с `Blocked reason:`, где назван тот Ticket.

## Истории пользователя

1. Как пользователь с двумя аккаунтами Jira, я хочу включить обе Integration-ы в одном Project-е и получить обе в одной
   Session, чтобы агент работал с двумя сайтами сразу.
2. Как пользователь, я хочу переключить Project на другой аккаунт Claude и не входить заново в Jira и Linear, чтобы
   смена аккаунта не стоила десяти входов.
3. Как пользователь, я хочу разрешить рабочую Jira только аккаунту «Work», чтобы её данные не попадали в личную
   организацию, даже если я включу её в личном Project-е.
4. Как пользователь, я хочу включить Integration сразу во всех Project-ах Machine, чтобы не включать её в каждом.
5. Как пользователь, я хочу выключить глобальную Integration в одном Project-е, чтобы там её tools не мешали.
6. Как пользователь, я хочу видеть во вкладке Integrations Project-а, почему Integration выключена («not allowed for
   "Personal"»), чтобы не искать причину.
7. Как пользователь, я хочу, чтобы диалог смены аккаунта показал серверы MCP, настроенные в старой папке, и предложил
   «Add as integration» для каждого, чтобы они пережили смену.
8. Как пользователь, я хочу, чтобы «Add as integration» узнавал сервис по адресу сервера, чтобы не заполнять Custom
   server руками.
9. Как пользователь, я хочу, чтобы тот же диалог назвал Integration-ы, которые выключатся под новым аккаунтом, чтобы
   знать, что потеряю.
10. Как владелец Autopilot run-а, я хочу, чтобы Integration, включённая «во всех Project-ах», не попадала в Autopilot
    без галочки в этом Project-е, чтобы Session без человека не получила лишнего.
11. Как пользователь Slack, я хочу кнопку «Add to claude.ai», которая создаст connector в аккаунте claude.ai моего
    Project-а, чтобы Slack оказался в нужном аккаунте.
12. Как пользователь, я хочу, чтобы подсказка у «Add to claude.ai» назвала аккаунт, под которым закончить вход на
    claude.ai, чтобы не перепутать.
13. Как пользователь Codex, я хочу получать в Session Codex те же Integration-ы, что и в Session Claude, чтобы Vendor-ы
    работали одинаково.
14. Как пользователь Codex, я хочу не видеть «Add to claude.ai» в Project-е на Codex, чтобы не добавлять то, что до
    Codex не дойдёт.
15. Как пользователь, я хочу, чтобы worfy не трогал мои настройки Claude Code и Codex, когда я делаю сервер
    Integration-ом, чтобы мои терминальные Session-ы остались как были.
16. Как пользователь Linked machine с Full access, я хочу менять «On in» и «Accounts» Integration-ов Project-а, а
    добавлять их и входить — только на Machine Project-а, как сейчас с Integration-ами.

## Решения по реализации

### Модель

- Integration (список на Machine, ADR-0111, п. 2) получает два поля: «Accounts» — по Vendor-у All или список id
  Vendor account; «On in» — `projects` (как сейчас) или `all`.
- Запись Integration в настройках Project-а (`{ id, enabled, tools, autopilot }`) остаётся. При «On in: all» Project
  без записи получает Integration включённой, tools All, Autopilot выключен; запись с `enabled: false` выключает её в
  этом Project-е.
- Один модуль отвечает, какие Integration-ы получает Session Project-а P под Vendor account A: включена в P (своей
  записью или «On in: all» без выключения) и разрешена A. Для Autopilot — ещё галочка Autopilot в P. Все места, где
  Session и Autopilot получают Integration-ы, спрашивают этот модуль.

### Смена аккаунта

- Диалог смены аккаунта из Epic-а `worfy-accounts` получает два списка. Первый — серверы, настроенные в старой папке
  для этого Project-а (scope `user`, `local`, plugin-ы): диалог при открытии спрашивает список серверов MCP старой
  папки заново. У каждого — «Add as integration», сервис узнаётся по host-у адреса. Второй — Integration-ы, которые
  выключатся под новым аккаунтом.

### «Add to claude.ai»

- `claude mcp add --web <name> <url>` с папкой аккаунта Project-а; после него worfy открывает страницу claude.ai, где
  человек нажимает Connect и входит в сервис. Если `--web` недоступен — install link custom connector-а.
- Строки «claude.ai only» в списке worfy (первая — Slack) и ссылка «Browse Claude Marketplace» в окне Add integration.

### Интерфейс

- Settings → Integrations: у Integration — «Accounts» (строка на Vendor) и «On in».
- Вкладка Integrations Project-а: глобальные Integration-ы с выключателем «Off here»; причина выключения из-за
  «Accounts».

## Решения по test-ам

- Хороший test проверяет внешнее поведение: какие серверы MCP получил процесс агента, что показал интерфейс, какая
  команда запущена с какой папкой.
- **Seam 1 — какие Integration-ы получает Session.** Contract test на таблице случаев: «Accounts» All или список,
  «On in» projects или all, запись Project-а есть, нет или выключена, аккаунт Project-а в списке или нет, Session
  обычная или Autopilot, Vendor Claude или Codex. Проверяется набор серверов, который получил fake Agent SDK или fake
  app-server.
- **Seam 2 — диалог смены аккаунта.** e2e test: Project со своим http-сервером Claude Code в старой fixture-папке и с
  Integration, разрешённой только старому аккаунту; диалог называет обоих; «Add as integration» узнаёт сервис по
  host-у и открывает окно добавления; неизвестный host открывает Custom server с адресом.
- **Seam 3 — «Add to claude.ai».** Contract test: команда `mcp add --web` запущена с папкой аккаунта Project-а; при её
  отказе открывается install link (открытие ссылки подменено). e2e test: подсказка называет аккаунт Project-а; в
  Project-е на Codex кнопки нет.
- Prior art: `test/contract/integrations-claude-session.test.ts`, `test/contract/integrations-autopilot.test.ts`.

## Не в этом Epic-е

- Каталог коннекторов из marketplace plugin-ов Claude Code — Epic [worfy-connector-catalogue](../worfy-connector-catalogue/spec.md).
- Два Slack в одной Session (Q24).
- Официальный MCP Registry и GitHub MCP Registry (Q29).
- Управление connector-ами claude.ai из worfy, кроме «Add to claude.ai»: API нет.
- Запись конфигурации Claude Code и Codex, автоматический перенос серверов в Integration-ы (ADR-0111).
- Что уже в `worfy-accounts`: MCP inventory по аккаунту, имена серверов по набору аккаунта, вход в MCP Codex файлом.

## Ticket-ы (черновая нарезка)

1. «Accounts» и «On in» у Integration: модель, модуль «какие Integration-ы получает Session», Autopilot, Settings →
   Integrations и вкладка Project-а. Blocked: Ticket 3a `worfy-accounts` (модель Vendor account).
2. Диалог смены аккаунта: свежий список серверов старой папки с адресами, «Add as integration» по host-у,
   Integration-ы, которые выключатся. Blocked by: 1; blocked: Ticket-ы 4 и 8 `worfy-accounts` (смена аккаунта, список
   серверов MCP по аккаунту Project-а).
3. «Add to claude.ai»: проверка, что Claude Code из пакета SDK выполняет `mcp add --web` не из терминала; запуск с
   папкой аккаунта Project-а; install link как запасной путь; строки «claude.ai only» (Slack); «Browse Claude
   Marketplace»; подсказка с аккаунтом. Blocked: Ticket 4 `worfy-accounts` (аккаунт Project-а).
4. Документ функции `docs/features/` (en и ru), ADR-дополнение к ADR-0111 и ручная проверка владельца. Blocked by: все.

## Волны

Порядок по строкам `Blocked by:`: Wave 1 — 1, 3; Wave 2 — 2; Wave 3 — 4. Каждый Ticket начинается не раньше приёмки
`worfy-integrations` владельцем и Ticket-ов `worfy-accounts`, названных в его `Blocked reason:`.

| Wave | Tickets | Why |
| --- | --- | --- |
| 1 | 01, 03 | «Accounts» и «On in» у Integration (после `worfy-accounts/03`); «Add to claude.ai» (после `worfy-accounts/05`) |
| 2 | 02 | диалог смены аккаунта (после `worfy-accounts/05` и `09`) |
| 3 | 04 | документ функции, дополнение к ADR-0111 и ручная проверка владельца |

## Риски

- **`--web` вне терминала.** Выполняет ли Claude Code из пакета SDK `mcp add --web` без терминала, не проверено.
  Против — проверка первым шагом Ticket-а 3 и install link как запасной путь.
- **Integration во всех Project-ах приносит лишние tools.** Цена tools в каждом ходе (довод ADR-0021). Против —
  «Off here» и фильтр tools Project-а (All по умолчанию, Read only одним щелчком).
- **«Accounts: All» по умолчанию.** Рабочая Integration по умолчанию разрешена и личному аккаунту; ограничить — решение
  человека. Против — подсказка у «Accounts», когда на Machine два аккаунта и больше.
- **Два похожих набора tools.** Connector claude.ai и Integration одного сервиса в одной Session дают агенту два похожих
  набора; раздел Integrations уже предупреждает об этом (ADR-0111, «Последствия»).

## Как поймём, что работает

Аналитики нет. Ручная проверка владельца: две Jira в одной Session; Project переключён с «Personal» на «Work» — Jira и
Linear работают без нового входа; Integration, разрешённая только «Work», выключена в личном Project-е с причиной;
Integration «On in: all» видна в новом Project-е; диалог смены аккаунта предложил «Add as integration» для своего
сервера Claude Code; «Add to claude.ai» создал connector Slack в аккаунте Project-а.

## Готово, когда

- Все Ticket-ы закрыты, ручная проверка владельца пройдена.
- Документ функции и дополнение к ADR-0111 влиты.
