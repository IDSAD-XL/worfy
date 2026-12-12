# worfy-accounts: Vendor account — несколько аккаунтов Claude Code и Codex, аккаунт на Project

Status: принят владельцем 2026-12-08 из черновика советника
[docs/product/project-accounts/drafts/worfy-accounts.md](../../docs/product/project-accounts/drafts/worfy-accounts.md):
«Да, начинай их все, автономно» — слова владельца Orchestrator-у, переданы Orchestrator-ом в Product Session; принят
вместе с разделом «Решения советника без владельца». Все вопросы карты решены владельцем (Q1–Q35), seam-ы test-ов
подтверждены (Q21). Перенос — [заметка для Orchestrator-а](../../docs/product/project-accounts/для-orchestrator-а-три-epic-а.md).
Critic: [docs/product/critic/worfy-accounts-2026-12-08.md](../../docs/product/critic/worfy-accounts-2026-12-08.md) —
Reorder; владелец принял возражения 1–3 («все да»), правки внесены ниже: строки `Blocked by:` дописаны, Ticket 3
черновика разрезан на 3a и 3b, Ticket бага с `CLAUDE_CONFIG_DIR` в shell заведён до Epic-а с объёмом «один модуль
отдаёт список папок» — `worfy-polish/234`. После приёмки советник дописал в Ticket-ы 7, 8 и 9 черновика места, которые
черновик пропустил: проверку входа New session по аккаунту и `CODEX_HOME` из env login shell (7), личные настройки из
папки аккаунта (8), collection qmd memory по папке аккаунта (9). Это следствие решений советника 1–4, а не новые
решения.
MCP при нескольких аккаунтах — отдельные Epic-и: [worfy-mcp-accounts](../worfy-mcp-accounts/spec.md) (Q27) и
[worfy-connector-catalogue](../worfy-connector-catalogue/spec.md) (Q33); здесь — только то, без чего аккаунты работают
неправильно.
Source: карта [project-accounts](../../docs/product/project-accounts/map.md), Ticket-ы 01–10;
[бриф Orchestrator-а](../../docs/product/project-accounts/brief.md); заметки
[Claude Code: папка входа и resume](../../docs/product/project-accounts/research-claude-code-папка-входа-и-resume.md),
[где worfy считает папку Claude одной](../../docs/product/project-accounts/research-где-worfy-считает-папку-claude-одной.md),
[Codex: папка входа](../../docs/product/project-accounts/research-codex-папка-входа.md),
[MCP и аккаунты](../../docs/product/project-accounts/research-mcp-и-аккаунты.md). Строки кода в Ticket-ах сверены с
main `faaa3e28f`.
Ticket-ы: Epic `worfy-accounts`, 12 Ticket-ов в 6 Wave-ах, `issues/01`–`issues/12`, нумерация с `01` по таблице
заметки для Orchestrator-а; в тексте ниже — номера черновика (1, 2, 3a, 3b, 4 … 11), соответствие — раздел «Волны».
Шапка — `Type:` / `Status:` / `Blocked by:` / `Source:`. `Blocked by:` держит только номера своего Epic-а
(`harness/bin/TICKETS.md`, «Blocked by»): зависимость от другого Epic-а — `Status: blocked` и `Blocked reason:`.
01 (spike) ждёт владельца (`Waits: owner`); 02 стоит blocked до merge `worfy-polish/234`.
Agent SDK остаётся на 0.3.332 до итога spike-а; 0.3.337 и 0.3.339 ставятся только в worktree spike-а
([заметка про SDK](../../docs/product/project-accounts/для-orchestrator-а-sdk-hold.md)).

## Проблема

Человек работает в нескольких аккаунтах Claude сразу: личный, рабочий Team или Enterprise, аккаунт клиента. Код и
prompt-ы рабочего Project-а должны уходить только в организацию рабочего аккаунта, личные — только в личную. worfy
сегодня знает один вход: все Session-ы, Orchestrator, Autopilot, Terminal AI и Assistant идут через ту папку Claude
Code, что видна в shell человека (обычно `~/.claude`).

Что из этого получается:

- Чтобы сменить аккаунт, человек выходит и входит заново в Claude Code. Это меняет аккаунт сразу у всех Project-ов,
  и Session, начатая под одним аккаунтом, продолжается под другим. Тестер 2026-12-08 так чуть не продолжил личную
  Session под рабочим аккаунтом Team. Защитил его диалог Claude Code 2.1.339 «This session belongs to another
  account».
- worfy не помнит, под каким аккаунтом начата Session: записан только её Vendor (ADR-0095). env процесса строится
  заново на каждом старте Session.
- Сообщество держит второй аккаунт в своей папке (`CLAUDE_CONFIG_DIR`, alias вроде `claude-work`). worfy такую папку
  не видит: все его читатели transcript-ов смотрят только в `~/.claude`. Если папка задана в профиле shell, Session-ы
  worfy пишут туда, а worfy после рестарта теряет Session Orchestrator-а и удаляет таблицы Masking. Это отдельный
  Ticket ([для Orchestrator-а](../../docs/product/project-accounts/для-orchestrator-а-claude-config-dir.md);
  `worfy-polish/234`).
- Начиная с Claude Code 2.1.333 (по словам автора issue anthropics/claude-code#113656) идущая Session при смене входа
  останавливается диалогом, а текущий turn обрывается. Что этот диалог делает в режиме Agent SDK, неизвестно. Поэтому
  worfy держит Agent SDK на 0.3.332 ([для Orchestrator-а](../../docs/product/project-accounts/для-orchestrator-а-sdk-hold.md)).

Сколько пользователей worfy держат несколько аккаунтов, неизвестно: аналитики нет.

## Решение

У каждого Vendor-а (Claude Code, Codex) на Machine может быть несколько **Vendor account** — входов, у каждого своя
папка. Первый — та папка, которой Claude Code или Codex пользуется сейчас; следующие — `~/.claude-<метка>` и
`~/.codex-<метка>`. Человек добавляет аккаунт в Settings → Vendors и входит в него сам, в Terminal-е worfy.

У Project-а — один Vendor account на Vendor-а. Через него идут все Session-ы Project-а: Orchestrator, Session-ы на
Canvas, Autopilot, subagent-ы, scheduled run-ы, Terminal и служебные процессы. Session помнит, под каким аккаунтом
начата, и под другим не продолжается никогда. Если в папке аккаунта оказался другой вход, worfy ничего под этим
аккаунтом не отправляет, пока человек не решит.

Пока у Vendor-а один аккаунт, человек ничего нового не видит.

## Решения владельца (карта project-accounts)

Владелец 2026-12-08, три раунда: «все да», «7-12 да», «13-14 да», «16 да» … «20 да».

1. **Цель — только разделение** (Q1). worfy никогда сам не переводит Project или Session на другой аккаунт, в том
   числе когда окна Limits кончились. Запас Limits из нескольких аккаунтов — не цель.
2. **Аккаунт на Project** (Q2), свой на каждого Vendor-а. У Session своего выбора нет.
3. **Оба Vendor-а** (Q3). Codex — в этом же Epic-е: Ticket 03 подтвердил, что `CODEX_HOME` разделяет входы так же.
4. **Термин Vendor account** (Q4): один вход в Vendor-а на этой Machine, у каждого своя папка. У Claude Code — login
   вместе с организацией, у Codex — вход ChatGPT вместе с workspace. Один email в двух организациях — два Vendor
   account. В интерфейсе — «Claude account», «Codex account» и метка человека («Personal», «Work»).
5. **С одним аккаунтом ничего не меняется** (Q5): ни выбора, ни меток.
6. **Session помнит свой аккаунт** (Q7) рядом с Vendor-ом — в данных Node-а и Orchestrator-а, в списке живых
   Session-ов, в journal Autopilot, в записи scheduled run. Перед каждым `resume` — сверка; не совпало — не
   продолжается никогда.
7. **Смена аккаунта Project-а** (Q8) — с подтверждением; идущие Session-ы Project-а останавливаются. Старые Session-ы
   читаются, вместо Continue — New session, пустая. Orchestrator и Autopilot сами начинают новую Session. Разговоры не
   копируются, Fork from here между аккаунтами нет. Так же — Session-ы, начатые вне worfy под другим аккаунтом.
8. **Другой вход в папке аккаунта** (Q9): worfy помнит login и организацию аккаунта и сверяет их при старте каждого
   процесса. Не совпало — под этим аккаунтом ничего не уходит, даже первое сообщение; Autopilot и Schedules
   останавливаются с причиной; в Needs you — «Claude account "Work" is signed in as another account». Дальше — после
   нового входа или подтверждения человека.
9. **Limits по аккаунту** (Q10): Limits, limits ledger, ожидания и бюджет Autopilot, пороги Schedules, Plan preset.
   Со вторым аккаунтом Limits показываются строкой на аккаунт. Eco mode остаётся настройкой Project-а.
10. **Health check** (Q11): строка входа на каждый аккаунт; critical, если им пользуется открытый Project; Fix
    открывает Terminal входа.
11. **Баг с `CLAUDE_CONFIG_DIR` в shell** (Q12) — отдельный Ticket сейчас, вне Epic-а.
12. **Где живут папки** (Q13): первый аккаунт — папка, которой Vendor пользуется сейчас, без переменной; новые —
    `~/.claude-<метка>`, `~/.codex-<метка>`, не в папке данных worfy; можно подключить папку, заведённую человеком.
    Путь — всегда одной строкой: абсолютный, без `~` и `/` на конце.
13. **Добавление и вход** (Q14): Settings → Vendors — список аккаунтов (метка, email, организация, план, состояние
    входа); Add account → метка → папка → Terminal worfy, человек входит сам → подтверждение «Work: email ·
    организация». Remove папку не удаляет. `setup-token` не поддерживается.
14. **Новый Project** (Q16): с двумя аккаунтами и больше Add project просит выбрать, заранее ничего не выбрано. Со
    вторым аккаунтом Project-ы, которые уже есть, явно привязываются к первому.
15. **Assistant** (Q17) ходит аккаунтом из своих настроек (по умолчанию первым) и видит только Project-ы этого
    аккаунта. First run — на первом аккаунте.
16. **`CLAUDE_CODE_DISABLE_ACCOUNT_DIALOG` не ставим** (Q18). Если в SDK диалог вешает Session, worfy поступает как в
    пункте 8.
17. **Где видна метка** (Q19): chip «Claude · Work» в шапке Session, настройки Project-а и шапка Project panel,
    строка в Limits и Health check, пункты Needs you об аккаунте. Не на Node-ах Canvas и не в sidebar.
18. **Spike** (Q20) — первый Ticket, вместе с владельцем; до его итога Agent SDK на 0.3.332; ждут его только Ticket-ы,
    где Session идёт в папке аккаунта.

19. **Что получает новая папка** (Q15, вернулся как Q26): при Add account включена галочка «Copy settings from
    "Personal"» — CLAUDE.md, settings без status line, skills, agents, commands, plugins, один раз, без синхронизации.
    MCP-серверы не копируются: те, что нужны под всеми аккаунтами, становятся Integration-ами. Никогда не копируются:
    вход, transcript-ы, история, memory.
20. **Вход в MCP Codex — у каждой папки свой** (Q25): в папках, которые создаёт worfy,
    `mcp_oauth_credentials_store = "file"`; для первой и подключённых папок — non-critical строка Health check с Fix.
21. **MCP-часть — отдельный Epic `worfy-mcp-accounts`** (Q27). Здесь остаются: список серверов MCP и проверка
    connector-ов по аккаунту Project-а, имена серверов Integration по набору этого аккаунта и пункт 20.
22. **Seam-ы test-ов** (Q21) — раздел «Решения по test-ам».

Владелец 2026-12-08, пятый раунд: «все да».

## Решения советника без владельца

Их владелец принимает вместе с черновиком.

1. **Первый аккаунт — папка login shell.** Факт: Session-ы worfy получают env login shell человека, и если там задан
   `CLAUDE_CONFIG_DIR`, Claude Code уже работает в той папке (`src/main/agent/env.ts`; заметка Ticket-а 02). Имя
   записи Keychain строится из строки пути ровно как её передали, а явный `CLAUDE_CONFIG_DIR=~/.claude` читает другую
   запись, чем запуск без переменной (заметка Ticket-а 01). Поэтому первый аккаунт — папка из env login shell, если
   она там задана, иначе `~/.claude` без переменной; worfy передаёт её той же строкой. Для Codex — то же правило с
   `CODEX_HOME`: сейчас Codex получает env самого worfy, а не login shell, и это выравнивается.
2. **Читатели знают все папки.** Canvas, поиск, Subagent-ы, правило Resume, Orchestrator, continuity, Bindings,
   Autopilot, архив, ledger, Changes, Flight Recorder, Work track, usage index и очистка таблиц Masking читают каждую
   папку Machine: первую, папку из env агента и папку каждого Vendor account. Основа — Ticket бага с `CLAUDE_CONFIG_DIR`
   в shell, заведённый до Epic-а с объёмом «один модуль отдаёт список папок, все читатели — через него» (Q31); Epic
   добавляет в этот список папки Vendor account.
3. **Служебные процессы с текстом Project-а** — narrator Product Session, Terminal AI, Code story, черновик Profile,
   MCP inventory, проверка connector-ов — идут через аккаунт Project-а. Запасной процесс Terminal AI — свой на аккаунт.
4. **Harness.** Session-ам Claude ничего не нужно: Harness приходит из самого worfy (опция `plugins` Agent SDK). Для
   `claude`, который человек запускает в Terminal-е Project-а, Harness ставится и обновляется в папке каждого Vendor
   account так же, как в `~/.claude`. Codex: Harness ставится в каждую `CODEX_HOME`, его hooks одобряются в каждой
   папке.
5. **Guard Harness** (области, куда агентам нельзя писать) закрывает папки Vendor account так же, как `~/.claude` и
   `~/.codex`, с теми же открытыми местами memory и plans.
6. **Что хранится об аккаунте.** Список Vendor account — в папке данных worfy (на Machine, как список Integration-ов):
   id, Vendor, метка, путь папки той же строкой, email и организация (у Codex — email и workspace, с Codex 0.169 —
   ещё `userId`), время добавления. Session хранит id аккаунта и отпечаток входа — хэш email и организации, а не сам
   email. Факт: `accountInfo()` отдаёт email и организацию без id (заметка Ticket-а 01).
7. **Метка первого аккаунта.** Когда человек добавляет второй аккаунт, worfy просит назвать и первый (по умолчанию
   «Default»): иначе метки не различить.
8. **Linked machine** с Full access меняет аккаунт Project-а, как владелец, выбирая из аккаунтов Machine Project-а.
   Добавить, удалить аккаунт и войти в него можно только на самой Machine. Факт: каналы Settings → Vendors —
   `local`; так же устроены `integrations.add` и `remove` (ADR-0111, п. 8).
9. **Смена аккаунта во время Autopilot run** предлагает сначала остановить run. Иначе run потерял бы Session-ы своей
   Wave посреди работы.
10. **Ничего наполовину на main и Stable.** Кнопка Add account появляется в интерфейсе в той же Wave, где Session-ы
    начинают идти в папке аккаунта. До этого модель, список и чтение папок работают, но человек не может завести
    аккаунт, который ещё ни на что не влияет.
11. **ADR.** Решение «аккаунт на Project, записан у Session, сверка перед `resume`» трудно отменить, и без контекста
    оно удивит: нужен ADR, дополняющий ADR-0095. Его пишет Ticket записи аккаунта у Session.

## Истории пользователя

1. Как разработчик с личным и рабочим аккаунтом Claude, я хочу привязать рабочий Project к рабочему аккаунту, чтобы
   код клиента уходил только в организацию работы.
2. Как разработчик, я хочу, чтобы личный Project шёл через личный аккаунт одновременно с рабочим, чтобы не выходить и
   не входить заново.
3. Как пользователь с одним аккаунтом, я хочу не видеть ничего нового, чтобы worfy не усложнялся без пользы.
4. Как пользователь, я хочу добавить аккаунт в Settings → Vendors, назвать его и войти в Terminal-е worfy, чтобы
   worfy сам завёл папку и не видел моего пароля.
5. Как пользователь, который уже держит второй аккаунт в своей папке, я хочу подключить эту папку, чтобы не входить
   заново.
6. Как пользователь, я хочу после входа увидеть email и организацию аккаунта и подтвердить их, чтобы не перепутать
   аккаунты.
7. Как пользователь, я хочу при добавлении второго аккаунта назвать и первый, чтобы различать их по меткам.
8. Как пользователь, я хочу, чтобы Add project при двух аккаунтах просил выбрать аккаунт и ничего не выбирал за меня,
   чтобы рабочий репозиторий не ушёл в личную организацию.
9. Как пользователь, я хочу, чтобы мои Project-ы остались на прежнем аккаунте, когда я добавил второй, чтобы ничего не
   поменялось само.
10. Как пользователь, я хочу сменить аккаунт Project-а в его настройках с подтверждением, которое называет идущие
    Session-ы, чтобы знать, что остановится.
11. Как пользователь, я хочу читать старые Session-ы после смены аккаунта и начинать новую одной кнопкой, чтобы
    история не пропала, а разговор не ушёл в другую организацию.
12. Как пользователь, я хочу, чтобы Orchestrator после смены аккаунта сам начал новую Session, как после смены
    Vendor-а, чтобы Project не встал.
13. Как владелец Autopilot run-а, я хочу, чтобы смена аккаунта во время run-а сначала предлагала остановить run,
    чтобы Wave не потеряла Session-ы посреди работы.
14. Как пользователь, я хочу, чтобы Session, начатая под одним аккаунтом, никогда не продолжалась под другим, чтобы
    мои prompt-ы не переходили между организациями.
15. Как пользователь, я хочу, чтобы Session, начатая в терминале или в Claude desktop под другим аккаунтом, была
    видна на Canvas с меткой и открывалась только для чтения, чтобы видеть всю работу и не продолжить её не там.
16. Как пользователь, я хочу, чтобы worfy заметил, что в папке «Work» теперь другой вход, и ничего не отправил, пока
    я не решу, чтобы ошибка входа не стоила утечки.
17. Как пользователь, я хочу пункт в Needs you «Claude account "Work" is signed in as another account» с кнопками
    «Sign in again» и «Use this sign-in», чтобы решить в один шаг.
18. Как владелец Autopilot run-а, я хочу, чтобы run без человека остановился с понятной причиной, если аккаунт не
    совпал, чтобы утром знать, что делать.
19. Как владелец Schedule, я хочу, чтобы scheduled run шёл через аккаунт своего Project-а и останавливался при
    несовпадении входа, чтобы расписание не ходило не тем аккаунтом.
20. Как пользователь, я хочу видеть chip «Claude · Work» в шапке Session, чтобы перед отправкой prompt-а знать, куда он
    уйдёт.
21. Как пользователь, я хочу видеть аккаунт Project-а в его настройках и в шапке Project panel, чтобы проверить
    привязку.
22. Как пользователь, я хочу видеть Limits строкой на аккаунт, чтобы знать, сколько осталось у каждого.
23. Как пользователь, я хочу, чтобы Autopilot и Schedules ждали сброса окна своего аккаунта, а не чужого, чтобы
    работа не стояла зря и не шла сверх окна.
24. Как пользователь, я хочу, чтобы Plan preset (Pro или Max) был у каждого аккаунта свой, чтобы бюджет Autopilot
    считался от правильного окна.
25. Как пользователь, я хочу строку Health check на каждый аккаунт, чтобы видеть, какой вход истёк, и войти кнопкой
    Fix.
26. Как пользователь, я хочу, чтобы истёкший вход аккаунта, которым не пользуется ни один открытый Project, не красил
    Health check в красный, чтобы красный значил «работа стоит».
27. Как пользователь Terminal-а Project-а, я хочу, чтобы `claude` и `codex` в нём сами шли через аккаунт Project-а,
    чтобы не набирать переменные руками.
28. Как пользователь Terminal-а, я хочу, чтобы Harness был и в `claude`, запущенном в папке второго аккаунта, чтобы
    команды Harness работали одинаково.
29. Как пользователь Terminal AI, я хочу, чтобы подсказки в Terminal-е рабочего Project-а шли через рабочий аккаунт,
    чтобы вывод команд клиента не уходил в личную организацию.
30. Как пользователь Product Session, я хочу, чтобы её narrator ходил аккаунтом Project-а, по той же причине.
31. Как пользователь Assistant-а, я хочу выбрать, каким аккаунтом он ходит, и знать, каких Project-ов он не видит,
    чтобы состояние рабочих Project-ов не уходило в личную организацию.
32. Как пользователь Linked machine с Full access, я хочу менять аккаунт Project-а, выбирая из аккаунтов Machine
    Project-а, чтобы работать с другого компьютера, как с основного.
33. Как пользователь, я хочу удалить аккаунт из worfy без удаления его папки, чтобы не потерять transcript-ы.
34. Как пользователь, я хочу, чтобы Remove аккаунта, которым пользуются Project-ы, называл их и спрашивал
    подтверждение, чтобы не оставить Project без аккаунта случайно.
35. Как пользователь Codex, я хочу того же для аккаунтов ChatGPT — своя папка, своя метка, свой вход, — чтобы Vendor-ы
    работали одинаково.
36. Как пользователь, у которого `CLAUDE_CONFIG_DIR` задан в профиле shell, я хочу, чтобы worfy считал эту папку
    первым аккаунтом, чтобы мой вход не «пропал» в worfy.
37. Как пользователь Windows, я хочу, чтобы два аккаунта жили так же, как на macOS, чтобы Project-ы работали на обеих
    Machine.
38. Как пользователь, я хочу, чтобы новая папка аккаунта получила мои CLAUDE.md, settings, skills, agents, commands и
    plugins, но не MCP-серверы и не историю, чтобы работать привычно и не переносить чужие данные между организациями.
39. Как пользователь Codex, я хочу, чтобы вход в MCP-сервер под одним аккаунтом не был виден под другим, чтобы
    рабочий сервис не отвечал личной Session.
40. Как пользователь, я хочу, чтобы Session видела серверы MCP и connector-ы claude.ai того аккаунта, под которым идёт
    её Project, чтобы список tools совпадал с тем, что агент на самом деле получит.

## Решения по реализации

### Модель и хранение

- **Vendor account** — новое понятие на Machine рядом со списком Integration-ов: id, Vendor, метка (уникальна на
  Machine без учёта регистра и пробелов по краям), путь папки той же строкой, отпечаток входа (email и организация
  или workspace), время добавления. Первый аккаунт Vendor-а существует всегда и не имеет своей переменной папки.
- **Аккаунт Project-а** — поле в настройках Project-а рядом с `defaultVendor`: id аккаунта на каждого Vendor-а. Нет
  поля — первый аккаунт; когда появляется второй аккаунт Vendor-а, worfy записывает поле всем Project-ам этой Machine.
- **Аккаунт Session** — id аккаунта и отпечаток входа рядом с Vendor-ом: в данных Session Node-а и Node-а
  Orchestrator-а, в списке живых Session-ов Project-а, в событиях `run-started` и `wave-started` journal Autopilot, в
  записи scheduled run. Session, найденная в папке аккаунта (терминал, Claude desktop), получает аккаунт этой папки.
- Новое слово в `CONTEXT.md` — **Vendor account** (определение — решение владельца 4; _Avoid_: аккаунт без уточнения,
  профиль, Profile, Browser profile, login, identity). Запись в глоссарий — Ticket модели.

### Запуск и сверка

- Session получает папку своего аккаунта в env процесса: `CLAUDE_CONFIG_DIR` у Claude Code, `CODEX_HOME` у Codex;
  первому аккаунту переменная не ставится (решение советника 1). Папка Codex создаётся до старта app-server: без неё он
  падает (заметка Ticket-а 03).
- Аккаунт берётся из записи Session, а не перечитывается из настроек Project-а: env строится заново на каждом процессе
  Session (сбой, Restart MCP, переход между attended и unattended).
- Перед каждым `resume` worfy сверяет аккаунт записи с аккаунтом Project-а. Не совпало: Session Node — только чтение и
  New session; Orchestrator и Autopilot — новая Session, как при смене Vendor-а (ADR-0095).
- При старте каждого процесса worfy сверяет вход папки с отпечатком аккаунта (`accountInfo()` у Claude Code — его уже
  спрашивают на каждом старте; `account/read` у Codex) — до первого сообщения, если spike подтвердит, что так можно.
  Не совпало: процесс останавливается, ничего не отправив; Autopilot и scheduled run кончаются с причиной; в Needs you
  — пункт аккаунта с «Sign in again» (Terminal входа) и «Use this sign-in» (новый отпечаток; старые Session-ы аккаунта
  после этого — только чтение).
- Проверка входа New session помнит ответ «Vendor вошёл» до выхода из app, и ключ у неё — Vendor (`signInRefusal`,
  `src/main/agent/node-sessions.ts:251` на main `032f0636a`). Ключом становится пара (Vendor, аккаунт): вход одного
  аккаунта не отвечает за другой.
- Codex Session получает env агента (login shell), как Claude Code, и `CODEX_HOME` своего аккаунта. Сейчас её env —
  env самого worfy (`process.env`; заметка Ticket-а 02, раздел 3), поэтому `CODEX_HOME` из профиля shell до неё не
  доходит (решение советника 1).
- `CLAUDE_CODE_DISABLE_ACCOUNT_DIALOG` не ставится. Если spike покажет, что диалог в SDK вешает Session, worfy ловит
  это по timeout-у старта и поступает как при несовпадении входа.
- Служебные процессы с текстом Project-а идут через его аккаунт (решение советника 3). Assistant — через аккаунт из
  своих настроек; Project-ы других аккаунтов он не видит. First run — на первом аккаунте.
- Terminal Project-а получает переменную папки его аккаунта, как сейчас получает env shell-а.

### Чтение папок

- Один модуль отвечает, какие папки Claude Code и Codex есть на Machine; все читатели transcript-ов, живых процессов и
  `settings.json` спрашивают его, а не собирают путь сами (решение советника 2).
- Per-Project виды фильтруют по Project-у, как сейчас; Session из другой папки видна с меткой своего аккаунта.
- Личные настройки, которые worfy читает за человека, берутся из папки аккаунта Project-а, а не из `~/.claude` и не по
  env самого worfy. Это model, effort и autoCompactWindow из `settings.json` (`readUserModel` и соседи,
  `src/main/claude-home/user-model.ts:40`), plugin-ы и skills для списка Profile-а (`userExtensions`,
  `src/main/vendors/claude/options.ts:709`), раздел Claude memory и запись в memory по действию человека
  (`src/main/claude-home/memory.ts:103`, `memory-write.ts`). MCP-серверы Project-а из `.claude.json` (`project-mcp.ts`)
  уже читаются по переданному env и придут сами с env Project-а. Строки — на main `032f0636a`.

### Limits

- Состояние Limits — по паре (Vendor, аккаунт). Bridge status line пишет файл своего аккаунта: команда status line в
  `settings.json` каждой папки называет аккаунт. Probe — на каждый аккаунт, которым пользуется открытый Project.
- Limits ledger делит окно аккаунта только на ответы его папки.
- Проверки перед вызовом и ожидания сброса (Session, Terminal AI, Schedules, Autopilot, Assistant) смотрят окно
  аккаунта Project-а. Plan preset и бюджет Autopilot в долях окна — на аккаунт.

### Интерфейс

- Settings → Vendors: у Vendor-а список аккаунтов (метка, email, организация, план, состояние входа); Add account,
  Sign in again, Rename, Remove.
- Add account: метка → «New folder» (`~/.claude-<метка>`) или «Use existing folder» → Terminal Node с переменной
  папки, куда worfy вписывает команду входа, — так First run уже вписывает `gh auth login` → после входа worfy
  показывает email и организацию, человек подтверждает. Галочка «Copy settings from "<метка первого>"» включена по
  умолчанию (решение владельца 19); в папку Codex, которую создаёт worfy, сразу пишется
  `mcp_oauth_credentials_store = "file"` (решение владельца 20).
- Add project: выбор аккаунта на каждого Vendor-а с двумя аккаунтами и больше.
- Настройки Project-а: выбор аккаунта; смена — с подтверждением, которое называет идущие Session-ы; при идущем
  Autopilot run — сначала остановить run.
- Метка: chip в шапке Session, настройки Project-а, шапка Project panel, строки Limits и Health check, Needs you.
- Health check: строка входа на аккаунт; critical, если им пользуется открытый Project.

### Harness и guard

- Установка и обновление Harness — в папку каждого Vendor account (для `claude` в Terminal-е); Codex — в каждую
  `CODEX_HOME`, с одобрением hooks в каждой.
- Guard Harness закрывает папки аккаунтов, как `~/.claude` и `~/.codex`.
- Папка данных Harness (`~/.claude/worfy-harness`: Profile-ы, registry gate) остаётся одна на Machine: `harnessHome()`
  берёт её от домашней папки, а не от `CLAUDE_CONFIG_DIR` (`harness/hooks/eval-env.cjs:36-38` на main `032f0636a`).
- Collection qmd `<project>-memory` строит путь из `CLAUDE_CONFIG_DIR` процесса
  (`harness/bin/qmd-collections:54`, `:272`). Если collection уже есть с другим путём, скрипт отказывает (exit 1; заметка
  Ticket-а 02, раздел 4). После смены аккаунта Project-а Session-ы идут с другой папкой, и collection переводится на
  путь из папки нового аккаунта, а не отказывает.

### MCP в этом Epic-е

Факты — [заметка Ticket-а 11](../../docs/product/project-accounts/research-mcp-и-аккаунты.md). Серверы MCP, которые человек завёл в Claude Code
(scope `user`, `local`, plugin-ы), лежат в папке аккаунта, и их OAuth-вход — в той же записи Keychain, что и вход в
Claude. Connector-ы claude.ai приходят за аккаунтом claude.ai. Integration-ы worfy (ADR-0111) от папки не зависят. У
Codex OAuth-вход в MCP на macOS общий для всех папок `CODEX_HOME`.

- MCP inventory (список серверов MCP, который worfy показывает у Session и в Integrations) и проверка connector-ов
  claude.ai идут под аккаунтом Project-а. Сейчас — под аккаунтом по умолчанию.
- Имя сервера Integration (`jira` или `jira-2`) считается по набору серверов аккаунта Project-а: сейчас — по набору
  аккаунта по умолчанию.
- Codex: вход в MCP — файлом в папке аккаунта (решение владельца 20).
- Всё остальное про MCP — Epic `worfy-mcp-accounts`.

## Решения по test-ам

Seam-ы подтверждены владельцем 2026-12-08, Q21: «21 да».

- Хороший test проверяет внешнее поведение: с каким env стартовал процесс агента, ушло ли сообщение, что записано у
  Session, что показал интерфейс, — а не внутренние структуры.
- **Seam 1 — старт Session.** Contract test с fake Agent SDK и fake app-server Codex: Session Project-а на втором
  аккаунте стартует с его папкой; на первом — без переменной; две Session-ы двух Project-ов на разных аккаунтах идут
  одновременно; `resume` Session с другим аккаунтом в записи отказан, Orchestrator начинает новую Session; несовпадение
  отпечатка входа — ни одно сообщение не дошло до fake SDK, есть пункт Needs you, Autopilot run кончился с причиной.
- **Seam 2 — список папок.** Contract test с двумя fixture-папками: Canvas, правило Resume, Orchestrator, continuity и
  очистка Masking находят transcript и живой процесс в папке аккаунта; Session из чужой папки видна с меткой.
- **Seam 3 — Limits.** Contract test: события лимитов от двух аккаунтов не смешиваются; ожидание Autopilot смотрит
  окно аккаунта Project-а.
- **Seam 4 — интерфейс.** e2e test: Settings → Vendors до Terminal-а входа (с fake ответом `accountInfo()`), выбор в
  Add project, chip в шапке Session, подтверждение смены аккаунта.
- Spike и ручная проверка владельца на двух настоящих аккаунтах — на macOS и Windows; Ticket-ы папок и Keychain —
  платформенные, ждут Windows verdict.
- Prior art: `test/contract/integrations-claude-session.test.ts` и `integrations-autopilot.test.ts` — что получает
  Session и Autopilot Project-а; contract test-ы с fixture-папкой Claude Code через `WORFY_CLAUDE_HOME`;
  `test/contract/harness-plugin.test.ts` — опции Session.

## Не в этом Epic-е

- API key любого Vendor-а — никогда (решение владельца 2026-11-02).
- Запас Limits: переход на другой аккаунт, когда окна кончились (Q1).
- Выбор аккаунта у отдельной Session (Q2).
- Копия разговора в другой аккаунт и Fork from here между аккаунтами (Q8).
- `setup-token` и `CLAUDE_CODE_OAUTH_TOKEN` (Q14).
- Slack через worfy: сервер Slack пускает только зарегистрированное приложение Slack (ADR-0111, п. 6).
- Баг с `CLAUDE_CONFIG_DIR` в shell — отдельный Ticket до Epic-а (Q12).
- «Add as integration» при смене аккаунта, настройки Integration «Accounts» и «On in», «Add to claude.ai» — Epic
  [worfy-mcp-accounts](../worfy-mcp-accounts/spec.md) (Q27); коннекторы из каталога — Epic
  [worfy-connector-catalogue](../worfy-connector-catalogue/spec.md) (Q33).
- Два Slack в одной Session (Q24) и официальный MCP Registry (Q29).

## Ticket-ы (черновая нарезка)

До Epic-а (Q31): Ticket бага с `CLAUDE_CONFIG_DIR` в shell — один модуль отдаёт список папок Claude Code и Codex,
все читатели идут через него ([для Orchestrator-а](../../docs/product/project-accounts/для-orchestrator-а-claude-config-dir.md)).
Это `worfy-polish/234`; Ticket 02 (2 черновика) стоит `Status: blocked` с `Blocked reason:`, который называет его, пока
он не влит.

1. Spike вместе с владельцем: семь проверок из решения 18 на macOS и Windows, на Agent SDK 0.3.337 и 0.3.339; итог —
   в Ticket. `Waits: owner`.
2. Папки Vendor account в списке папок Machine: все читатели видят папку каждого аккаунта. Blocked: Ticket бага
   (см. выше).
3a. Vendor account: модель, хранение, отпечаток входа, метка первого аккаунта, `CONTEXT.md`.
3b. Settings → Vendors (список, Rename, Remove), Terminal входа, «Copy settings», `mcp_oauth_credentials_store =
   "file"` в новой папке Codex. Add account скрыт до Ticket-а 7. Blocked by: 3a.
4. Аккаунт Project-а: поле настроек, явная привязка Project-ов, выбор в Add project, смена с подтверждением и
   остановкой Session-ов, Autopilot run, Linked machine. Blocked by: 3a.
5. Аккаунт Session: запись рядом с Vendor-ом во всех местах, сверка перед `resume`, только чтение и New session,
   Orchestrator и Autopilot — новая Session, Fork from here; ADR, дополняющий ADR-0095. Blocked by: 3a, 4.
6. Limits по аккаунту: состояние, bridge status line, probe, ledger, ожидания, Plan preset, строки Limits. Blocked by:
   3a.
7. Запуск в папке аккаунта: env Session Claude Code и Codex (у Codex — env login shell и `CODEX_HOME` аккаунта),
   сверка входа при старте, проверка входа New session по аккаунту, Needs you, остановка Autopilot и Schedules, Add
   account виден. Blocked by: 1, 2, 3b, 5.
8. Служебные процессы и Terminal: narrator, Terminal AI, Code story, черновик Profile, MCP inventory, проверка
   connector-ов, имена серверов Integration по набору аккаунта, Assistant, env Terminal-а; личные настройки (model,
   effort, plugin-ы и skills Profile-а, Claude memory) — из папки аккаунта Project-а. Blocked by: 7.
9. Health check и Harness: строка входа на аккаунт; non-critical строка «вход в MCP Codex общий с другими аккаунтами»
   с Fix; установка Harness в папки аккаунтов и `CODEX_HOME`; guard; collection qmd `<project>-memory` переводится
   на папку нового аккаунта, а не отказывает. Blocked by: 3a.
10. Метка в интерфейсе: chip в шапке Session, Project panel, Needs you. Blocked by: 5, 7.
11. Документ функции `docs/features/` (en и ru) и ручная проверка владельца. Blocked by: все.

## Волны

Порядок по строкам `Blocked by:` (критик, возражения 1–3, приняты владельцем): в номерах черновика Wave 1 — 1, 2, 3a;
Wave 2 — 3b, 4, 6, 9; Wave 3 — 5; Wave 4 — 7; Wave 5 — 8, 10; Wave 6 — 11. Ни одна Session не идёт в папке аккаунта,
пока читатели не видят все папки (Ticket 7 черновика ждёт Ticket 2).

Нумерация Ticket-ов (заметка для Orchestrator-а), номер черновика — в скобках: 01 (1), 02 (2), 03 (3a), 04 (3b),
05 (4), 06 (5), 07 (6), 08 (7), 09 (8), 10 (9), 11 (10), 12 (11).

| Wave | Tickets | Why |
| --- | --- | --- |
| 1 | 01, 02, 03 | spike с владельцем (01 ждёт владельца); папки Vendor account в списке папок (02 ждёт `worfy-polish/234`); модель Vendor account |
| 2 | 04, 05, 07, 10 | Settings → Vendors без Add account; аккаунт Project-а; Limits по аккаунту; Health check, Harness, guard, qmd |
| 3 | 06 | аккаунт записан у Session, сверка перед `resume` |
| 4 | 08 | Session идёт в папке аккаунта; Add account виден |
| 5 | 09, 11 | служебные процессы, Terminal, личные настройки; метка в интерфейсе |
| 6 | 12 | документ функции и ручная проверка владельца |

## Риски

- **Поведение Agent SDK неизвестно.** Что делает диалог «This session belongs to another account» в режиме SDK —
  продолжает молча, отказывает или вешает Session, — по коду не узнать: CLI — native-бинарник. Против — spike первым
  Ticket-ом и SDK на 0.3.332 до его итога. Цена — пока spike не прошёл, worfy не получает исправлений новых версий
  Claude Code.
- **Keychain по строке пути.** Другая строка того же пути — другая запись Keychain, и аккаунт выглядит «не вошёл».
  Против — путь хранится и передаётся одной строкой; строка Health check и Fix. Формула суффикса в native CLI 2.1.113+
  не проверена — пункт 1 spike-а.
- **Гонки обновления token-а внутри одной папки.** Известны только между процессами одной папки — там, где worfy
  держит много Session-ов. Так уже сейчас с `~/.claude`; копировать вход между папками нельзя: refresh token
  одноразовый (заметка Ticket-а 01).
- **Личные данные в worfy.** email и организация аккаунта хранятся в папке данных worfy, как сейчас их показывает
  Settings → Vendors; у Session — только отпечаток. В репозиторий не попадают.
- **Окно наполовину.** Пока Session-ы не идут в папке аккаунта, заведённый аккаунт ничего не меняет. Против —
  решение советника 10.

## Как поймём, что работает

Аналитики нет, поэтому — проверки, а не метрики. Ручная проверка владельца на двух своих аккаунтах на Mac и Windows:
два Project-а на разных аккаунтах идут одновременно, transcript-ы лежат в разных папках; смена аккаунта Project-а
делает старые Session-ы только читаемыми; новый вход в папке «Work» останавливает её Session-ы до решения; Autopilot
на рабочем Project-е идёт через рабочий аккаунт; Limits показываются строкой на аккаунт.

## Готово, когда

- Все Ticket-ы Epic-а закрыты; итог spike-а записан, и решение о bump Agent SDK принято.
- Ручная проверка владельца на Mac пройдена, Windows verdict платформенных Ticket-ов получен.
- Документ функции, запись `CONTEXT.md` и ADR влиты.

## Заметки

- Образец «вход держит не Claude Code, а worfy» уже есть у Integration-ов (ADR-0111): список на Machine, включение в
  Project, метка уникальна на Machine, каналы добавления — `local`.
- Codex 0.168.0 сам проверяет аккаунт при продолжении thread-а, но только для своих терминальных клиентов и выключено по
  умолчанию; worfy этой проверкой не защищён (заметка Ticket-а 03).
