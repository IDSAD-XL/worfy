# 0118 — Schedule: Session с принятым prompt-ом по расписанию на этой Machine; планировщик в main, согласие с отпечатком, worktree на каждый run
Дата: 2026-12-02. Статус: принят 2026-12-03 владельцем на PR #2531, вместе с Amendment-ами ADR-0114, ADR-0098 и ADR-0005
от 2026-12-02; вопрос о push решён вариантом (г), таблица уведомлений подтверждена.

Spec — [`.scratch/worfy-schedules/spec.md`](../../.scratch/worfy-schedules/spec.md), принят владельцем 2026-11-28;
критика — [`docs/product/critic/worfy-schedules-2026-11-28.md`](../product/critic/worfy-schedules-2026-11-28.md)
(Reorder), все три возражения приняты (Q7 spec-а); исследование —
[`docs/research/2026-11-28-scheduled-tasks.md`](../research/2026-11-28-scheduled-tasks.md). Ниже «Q3» — вопрос
grilling-а, «Q3 spec-а» — вопрос spec-а: это две разные нумерации. На день принятия в main уже есть
правило повтора (Ticket 02), хранилище и согласие (03), порог Limits (04), вид (07) и Linked machine (10); run-а ещё нет.

**Контекст.** Повторяющуюся работу — аудит, обзор PR, ночной прогон test-ов — пользователь запускает руками.
Единственный планировщик worfy (`src/main/assistant/schedule/scheduler.ts`) знает интервалы от 5 минут до суток и только
проверки источников Assistant-а. Start window ([ADR-0093](0093-run-mode-at-wave-boundary-and-epic-forecast.md)) ведёт
Wave-ы Epic-а, а не произвольную Session. Граница 3 [ADR-0114](0114-assistant-app-session.md) требует щелчка
пользователя перед каждой Session с текстом Assistant-а, так что повтор без щелчка запрещён правилом. Корни Approval
policy ([ADR-0098](0098-approval-policy.md), пункт 3) — только корни Run-а Autopilot.
[ADR-0005](0005-worfy-own-state-inventory.md) не даёт main делать worktree-ы в репозитории Project-а.

**Решение.**

1. **Schedule — правило «какую Session и когда запускать»** (Q1, Q2, Q4, Q5, Q8): Project, Vendor (Claude Code или
   Codex) и точный id модели, точный текст prompt-а, повтор или один раз. Один запуск — scheduled run. Schedule только
   стартует Session: ни команд worfy, ни Card-ов, ни Autopilot. Работает лишь на своей Machine, пока worfy открыт и
   Machine не спит; облачных запусков нет, будить Machine worfy не умеет. Assistant для этого не нужен (Q7).

2. **Schedule-ы лежат в папке данных Machine** (`<WORFY_DATA_DIR>/schedules/`, Amendment ADR-0005), не в репозитории и не
   в Profile: 50 последних run-ов каждого (Q20), не больше 20 активных на Machine (Q12). Assistant сам Schedule не
   создаёт, не меняет и не удаляет; удаляет кнопка Delete (Q9). Вид Schedules — седьмая View button (Q19).

3. **Accept — согласие с отпечатком** (Q3, Q4 spec-а; Amendment ADR-0114). Отпечаток — SHA-256 текста, id Project-а,
   Vendor-а и точного id модели. main сверяет его перед каждым run-ом, а текст берёт из Schedule в момент старта, не из
   карточки и не из renderer-а. Не совпало, или псевдоним модели ведёт к другому id, — run-а нет, Schedule — Needs
   Accept. Имя, правило и порог Limits меняет щелчок пользователя, но согласия они не снимают.
   - Отпечаток ловит правку без Accept. Процесс с правами пользователя, который перепишет файл вместе с отпечатком, он
     не ловит: от таких процессов worfy себя не защищает (ADR-0098, «Чего политика не закрывает»). Агенту запись в папку
     данных запрещают hard deny — в запросе, который дошёл до политики, — и hook guard Harness-а: он лексический, скрипт
     его обходит ([ADR-0115](0115-harness-guarantees-in-hook-and-land.md), «Обход скриптом»), и стоит он только там, где
     Harness подключён.
   - Согласие — на текст, а не на то, что по нему прочитает агент: `CLAUDE.md`, skills и файлы Project-а в нём не стоят.

4. **Правило повтора — пресеты и подмножество RRULE с IANA-поясом; даты считает worfy, а не модель** (Q13), не чаще раза в
   час (Q12). Владелец 2026-12-02 (Ticket 02, «Итог», Q6): начало, которого правило не держит, — не run; Hourly идёт по
   стенному времени, с промежутком в два часа в ночь перевода назад; `COUNT` или `UNTIL`, не оба; правилу без дат
   отказывают редактор и хранилище при Accept — «This rule has no dates».

5. **Планировщик — в main, без планировщиков ОС** (Q4, Q10, Q12). Один таймер на ближайшую дату, без jitter. После сна
   или закрытого worfy: самая поздняя пропущенная дата не старше 6 часов — один catch-up run, остальные — строка «Missed
   (N)»; старше — «Missed» и Attention item. Run-ы одного Schedule не пересекаются; run идёт не дольше 2 часов; предела
   на run-ы разных Schedule-ов нет (Q6 spec-а). Три Error или Timed out подряд ставят Schedule на паузу (решено spec-ом
   без владельца).

6. **Порог Limits** (Q14, Q18; Q2 spec-а): глобальный в Settings (5-часовое окно 80 %, недельный выключен) и
   необязательный свой у Schedule. Проверяется только перед стартом; доля на пороге или выше — run пропущен со строкой
   истории.

7. **Каждый run — в своём git worktree на ветке `schedule/<slug>/<YYYY-MM-DD-HHmm>`** (Q15; Amendment ADR-0005), PR —
   только если его просит prompt. Чистый worktree main удаляет вместе с веткой, остальные оставляет; ветку с коммитами не
   удаляет никогда. Без git-репозитория Schedule не принимается.

8. **Session run-а — unattended Session на Canvas Project-а** (Q6, Q8) через seam Vendor-ов
   ([ADR-0094](0094-vendor-seam.md)), с Auto-approval Project-а (Off, Shadow, On) и своими корнями (Amendment ADR-0098).
   Исходы: Done, Needs you, Error, Timed out, Interrupted, Skipped, Missed. После Needs you Session остаётся на Canvas, и
   продолжает её человек — это уже не scheduled run.
   - **Push и `gh pr create` ждут владельца** (Q1 spec-а): правила allow для push нет. Политики для этого мало — раздел
     «Как держится Q1 spec-а».

9. **Уведомление — только на ошибку или «нужен человек»** (Q16). Spec тут расходился сам с собой. Три исхода — Error,
   Timed out, Needs you — называли «Scheduled run» и «Готово, когда» и Ticket 01, «Что строить». Таблица
   spec-а «Сбои и что видит пользователь» добавляет Interrupted и то, после чего Schedule без человека не пойдёт:
   согласие потеряно, нет Project-а или модели, пауза после трёх ошибок. ADR берёт таблицу: она держится слов Q16, и на
   неё ссылается «Готово, когда» Ticket-а 06; владелец подтвердил её 2026-12-03. Done, Missed и
   пропуск из-за Limits или идущего run-а не уведомляют никогда, и пропуск из-за паузы Project-а
   (worfy-polish 183) — тоже. Текста prompt-а нет ни в уведомлении, ни в log-е.

10. **Linked machine видит Schedule-ы только для чтения и при Full access ставит на паузу** (Q17, Q3 spec-а). Resume,
    правка, Run now и Delete — только на своей Machine: каналы `local`.

11. **Windows** (Q11, Q5 spec-а): две настройки, обе выключены, — работать в фоне, пока есть активный Schedule (со
    значком в tray), и стартовать при входе.

**Что это решение меняет и чего не меняет в прежних.**

- Меняют Amendment-ы 2026-12-02: ADR-0114 (граница 3), ADR-0098 (пункт 3), ADR-0005 (исключение и инвентарь).
- **ADR-0100 не меняется:** Epic-и в очередь ставит человек; Schedule Autopilot не запускает (Q5).
- **ADR-0091 не меняется:** пути старта Run-а прежние, а `autopilot_start` из unattended Session main отклоняет и сейчас
  (`UNATTENDED_MESSAGE`, `src/main/autopilot/chat-confirm.ts`).
- **ADR-0066 не меняется:** `schedules.list` и `schedules.history` — обычные каналы `read`, `schedules.pause` — `write`.
  Read only видит и текст prompt-а — то же доверие, что транскрипт (пункт 7).
- **ADR-0108 не меняется:** Session, оборванная перезапуском worfy, продолжается по его правилу часа и cap 2 (пункт 4).
  2 часа считаются от первого старта.
- Не меняются и ADR-0022, [ADR-0024](0024-autopilot-wave-end-and-keep-awake.md) и
  [ADR-0097](0097-far-limits-wait-releases-keep-awake.md) (у run-а свой keep-awake, только на его время),
  [ADR-0110](0110-changes-reads-git-writes-nothing.md) (экран Changes ничего не пишет) и
  [ADR-0117](0117-claude-memory.md): hook его пункта 2 стоит в любой unattended Session Claude Code, значит и в этой.

**Как держится Q1 spec-а.**

Владелец 2026-12-03 выбрал вариант (г): на Claude Code hook worfy ждёт человека (park и Attention item), на Codex — отказ.
Остальные варианты — рассмотренные. Строят Ticket-ы 13 (судья и правило), 06 (hook, gate и Attention item) и 15 (отказ на
Codex в hook guard Harness-а).

- Политика судит только дошедший запрос. unattended Session Claude Code идёт в `bypassPermissions`
  (`src/main/vendors/claude/options.ts`), где о простом `git push` Claude Code по умолчанию не спрашивает (исключения
  — `ask` от hook-а и правило `permissions.ask` пользователя, которое в bypass не измерено); unattended Codex идёт в Full access, и запросов нет совсем (ADR-0098, «Codex»). park бывает
  только при On; в Off и Shadow дошедший запрос получает отказ. Значит, одной политикой push своей ветки не остановить.
  - **(а) Hook worfy отказывает** push и `gh pr create` scheduled run-а. Меняет Q1: отказ вместо park и Attention
    item-а, которых ждут spec («Решения владельца по вопросам spec-а», Q1; «Путь владельца», 6) и Ticket-ы 06 и 13, — Q1
    пришлось бы сменить владельцу.
  - **(б) Известная граница:** описать, не закрывать. Push в main и force push без lease держит hook guard Harness-а
    там, где Harness подключён. Цена: push своей ветки идёт без владельца, Q1 не держится.
  - **(в) Run не в `bypassPermissions` и не в Full access:** судится запрос, о котором спросил Vendor; без On каждый
    получает отказ. Меняет ADR-0022 и `launchSettings` (`src/main/agent/session-settings.ts`), а правило allow
    пользователя на push минует политику и тут.
  - **(г) Hook worfy ждёт человека — выбран:** Q1 дословно, на Claude Code. PreToolUse hook на `git push` и
    `gh pr create` задаёт вопрос на gate Session-а и ждёт ответа в любом положении Auto-approval, с пределом park-а; из
    этого — park и Attention item (Needs you). Ждать hook умеет и сейчас (`TOOL_USE_HOOK_TIMEOUT_S`,
    `src/main/vendors/claude/options.ts`; `claudeProductWriteAsker`, `src/main/vendors/claude/session.ts`), но в
    unattended Session он отвечает `unattended`: это надо поменять. Обе команды уже узнаёт
    `src/main/agent/product-guard.ts`; он лексический, и скрипт, который зовёт git сам, пройдёт. Ответ hook-а `allow`
    минует `canUseTool` и политику, поэтому hook сначала зовёт `judge`: hard deny — отказ без вопроса.
    - Проще — ответ `ask`: после него в `bypassPermissions` вызывается `canUseTool` (измерено: Epic
      `worfy-harness-guarantees`, Ticket 01, п. 4; ADR-0115), то есть политика. Но тогда park — только при On, и `ask`
      измерен на Write, не на Bash, и внутри Subagent-а не измерен.
    - На Codex — отказ: `ask` он не принимает (ADR-0115). Hook guard Harness-а на Codex работает и знает
      `WORFY_UNATTENDED` (`harness/hooks/guard.mjs`), но эта переменная стоит и у Autopilot-а, так что run-у нужен свой
      признак; без Harness на Codex не держит ничто. Отказ вместо park на Codex — тоже смена Q1, для Codex.

**Что остаётся открытым.**

1. **`git worktree add`** (Ticket 06): без upstream (`--no-track`), чтобы простой `git push` не вёл в основную ветку;
   hook `post-checkout` и filter-ы репозитория — запускать ли их из main.
2. **Attention item Schedule-а, Project которого удалён** (Ticket 06): ядро внимания уже держит пункты всей Machine
   (`<WORFY_DATA_DIR>/assistant/items.json`, ADR-0005); годятся ли они, решает Ticket.
3. **Исход run-а, который не продолжился из-за cap 2, а не из-за часа** (Ticket 06): spec называет только час. Предложение
   — тот же Interrupted.

**Последствия.**

- main впервые сам делает и удаляет ветки и worktree-ы в репозитории Project-а. Где `.claude/worktrees/` не в `.gitignore`,
  папка run-а видна как untracked в рабочей копии.
- Worktree-ы с правками копятся (Hourly — до 24 в день): их убирает человек кнопкой Remove worktree.
- Run тратит Limits подписки: против — порог до старта и пределы Q12. В долю Assistant-а он не входит.
- Catch-up может пойти в обед: карточка и история его помечают.

## Considered Options

- **Планировщик в main worfy. Выбран** (Q4): один код на обе ОС, Session на Canvas, Limits и согласие рядом.
- **launchd и Task Scheduler.** Не выбраны: две платформенные реализации с установкой и удалением, launchd Mac не будит
  (`pmset` требует root), а запуск worfy из ОС спорит с единственным экземпляром.
- **Облачные routines Claude Code.** Не выбраны (Q4): идут при закрытом ноутбуке, но это свежий clone вместо worktree и
  Canvas, только Claude, вход claude.ai.
- **cron как правило повтора.** Не выбран (Q13): нет конца (`COUNT`, `UNTIL`), пояс — отдельная договорённость, читается
  плохо. **Готовый пакет RRULE** — тоже: полей мало, а правила DST и проверка частоты — свои.
- **Щелчок перед каждым run-ом** (граница 3 без поправки). Отклонён (Q3): повтор без щелчка и есть функция.
- **Run в рабочей копии Project-а.** Отклонён (Q15): run трогал бы ветку пользователя.
- **Правило allow для push своей ветки `schedule/*`** — отложено (Q1 spec-а): может быть позже, своим Ticket-ом.
- **Исключение ADR-0005 одной строкой инвентаря** — отклонено (возражение 1 critic-а): worktree-ы и ветки — не состояние
  worfy, а запись в репозиторий, и её принимает владелец.

## Amendments

- 2026-12-09 — Epic `worfy-accounts`, Ticket 07 (решение владельца 9 spec-а Epic-а): пункт 6 — порог Limits — это доля окна
  **Vendor account Project-а** Schedule-а, а не единого окна Machine. Project называет аккаунт для каждого Vendor-а в своём
  `settings.json` (Ticket 05); не назвал — первый аккаунт Vendor-а, как до аккаунтов. Сами пороги (глобальный в Settings
  и свой у Schedule-а) остаются настройкой Machine и Schedule-а: меняется только окно, долю которого они меряют. Run
  Project-а на аккаунте «Work» пропускается по окну Work и не пропускается по окну другого аккаунта. Согласие Schedule-а
  (отпечаток, пункт 3) не меняется.
- 2026-12-23 — `worfy-polish` 316, PR #3303: пункт 8 — run кончается не всегда с первым ходом агента. **Он ждёт своих
  фоновых задач**, как Autopilot ([ADR-0029](0029-autopilot-waits-for-background-tasks.md)): пока у Session есть живая задача,
  конец хода run не кончает; его судит ход, который начал конец задачи. Задач не осталось, а ход за 2 минуты не начался —
  run кончается исходом последнего хода. Предел 2 часа включает это ожидание. Codex о фоновых задачах worfy не сообщает.
  **Человек может забрать run себе:** он прервал ход или написал в Session — run кончается Needs you сразу, Session,
  worktree и задачи остаются человеку, и это уже не scheduled run. Нового исхода нет. В счёт трёх неудач такой run не
  идёт. Текст Schedule-а и сообщение, которым worfy продолжает run после перезапуска, — сообщения самого worfy, а не
  человека: agent, который упал до первого хода, — это Error.
- 2026-12-23 — `worfy-polish` 342 (решение владельца 2026-12-23: Schedule-ы и для Project-а из нескольких репозиториев):
  пункт 7 — в Project-е, папка которого сама не git-репозиторий, **run работает над всем Project-ом: по worktree в каждом
  репозитории** из `_resolved.repos` его Profile-а на момент старта. Папка run-а
  `<Project>/.claude/worktrees/schedule-<slug>-<YYYYMMDD-HHmm>/` — обычная, без `.git`; worktree лежит в ней под тем же
  относительным путём, что репозиторий в Project-е, и Session стартует в этой папке. Имя ветки одно на все репозитории;
  занятое хотя бы в одном — занято для всех. База, `git fetch` и «offline» — свои у каждого. Project с одним
  репозиторием работает как прежде.
  - **Всё или ничего.** Не удался worktree одного репозитория — run не стартует, уже сделанные worktree-ы и ветки этого
    run-а уходят, строка истории — Error с именем репозитория. Репозиторий вне папки Project-а, за ссылкой, вложенный в
    другой из списка или названный дважды — отказ до первой правки. Profile не называет репозиториев — «Project not
    found», Schedule на паузе, как у папки без git; Profile не прочитался, в том числе когда скрипта `profile` нет, —
    Error без паузы. Папка Project-а со своим `.git` — это Project с одним репозиторием, и без единого commit-а тоже. Папка
    внутри чужого репозитория (домашняя папка под git) сама репозиторием не считается: важен верх репозитория.
  - **После run-а** каждый worktree судится отдельно: чистый уходит со своей веткой, остальные остаются; папка run-а
    уходит, когда в ней ничего нет. Remove worktree убирает все оставшиеся и то, что лежит рядом с ними; отказ одного
    назван, остальные убраны. Репозиторий, который появился в папке во время run-а, worfy не удаляет.
  - **Пути сравниваются по тому, куда они ведут**: git печатает настоящий путь worktree, а строка хранит написание
    Project-а; `.claude` может быть ссылкой, а имя папки на macOS — записано двумя видами Unicode. Ветка не удаляется, пока
    на месте папка её worktree или пока git называет на ней worktree в другом месте (`git worktree move`).
    Через ссылку, которая появилась на месте папки run-а или worktree, Remove worktree не идёт; уборка не удаляет ни её саму,
    ни пустую папку за ней.
  - **Commit на detached HEAD**, с которого run вернулся на свою ветку, знает только reflog worktree. Такой worktree
    остаётся, пока commit не держит ни одна ветка и ни один tag; правило действует и в Project-е с одним репозиторием.
  - **Перезапуск** продолжает run, только если на месте все его worktree-ы; иначе Interrupted.
  - **Запись run-а** хранит список репозиториев: место, worktree, ветка, база, offline, PR. PR ищется по ветке и
    репозиторию: имя ветки общее. `base` самой строки пуст, поэтому после возврата к прежней сборке worfy незаконченный
    run кончается Interrupted, а Remove worktree такой строки отклоняет git: папка Project-а не репозиторий. Удалено
    ничего не будет. Но прежняя сборка списка не знает и теряет его, когда переписывает историю Schedule-а; после этого и
    новая сборка worktree-ы этой строки не уберёт, их убирают руками: `git worktree remove` в каждом репозитории.
  - **Инструкции Project-а.** Claude Code читает `CLAUDE.md` (без него `AGENTS.md`) всех папок выше той, где стартовал.
    Codex ищет корень проекта по `.git` и без него читает только свою папку, поэтому run на Codex получает в папку run-а
    копию `AGENTS.override.md` и `AGENTS.md` Project-а; нет `AGENTS.md` — копию `CLAUDE.md` под этим именем. Неизменённая
    копия уходит с папкой. Не доходит до Session в папке run-а то, что Claude Code привязывает к самой папке Project-а:
    её `.claude/settings.json`, Claude memory Project-а и MCP-серверы, добавленные `claude mcp add` для этой папки.
  - Accept для такого Project-а открывает `worfy-polish` 343; до него действует последняя фраза пункта 7.
- 2026-12-23 — `worfy-polish` 343: последняя фраза пункта 7 («Без git-репозитория Schedule не принимается») больше не
  действует. **Schedule принимается, если папка Project-а — git-репозиторий или Profile называет репозитории и каждый из
  них — git-репозиторий.** Accept спрашивает main, и main смотрит тем же кодом, что run на старте, поэтому форма и run не
  расходятся: папка внутри чужого репозитория и репозиторий без commit-а тоже не подходят. Причина отказа называет
  репозиторий, которого не хватает. Выбора репозиториев нет: run получает все, и форма их называет («Runs in: …»).
  Согласие (отпечаток, пункт 3) списка репозиториев не хранит: он читается из Profile-а на каждом старте.
- 2026-12-24 — `worfy-polish` 369 и 373: вариант (г), которым держится Q1, назван для `git push` и `gh pr create`; ждёт человека теперь
  **любая запись run-а на GitHub**: комментарий, review, merge, issue, пишущий `gh api`, `curl` к github.com. На Claude
  Code — тот же hook и park (369), на Codex — отказ guard-а Harness-а, как у push-а (373). Команды чтения идут без вопроса.
  Правило одно на обоих Vendor-ов: `scheduledRunCommand` в `src/main/agent/product-guard.ts`. Harness запускается простым node без сборки,
  поэтому `scripts/build-scheduled-rule.mjs` собирает из неё модуль `harness/lib/scheduled-run-command.mjs`; test красный, если
  модуль не совпал с исходником. Команда, которую правило не смогло прочитать, считается записью. Autopilot и Session с
  человеком пишут как раньше.
