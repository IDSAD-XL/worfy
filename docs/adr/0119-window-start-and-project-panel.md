# 0119 — Окно открывается на разговоре Orchestrator-а, рядом — панель Project-а; просьбы считает main, один раз на Project
Дата: 2026-12-04. Статус: принят.

Epic `worfy-project-panel`, Ticket 01; spec — [`.scratch/worfy-project-panel/spec.md`](../../.scratch/worfy-project-panel/spec.md),
принят владельцем 2026-12-03 (Q46–Q55 — «все да»); критика —
[`docs/product/critic/worfy-project-panel-2026-12-03.md`](../product/critic/worfy-project-panel-2026-12-03.md) (Split), все
три возражения приняты. Решения владельца Q11, Q17, Q25–Q27, Q30–Q34, Q37, Q41–Q45 записаны на карте
[`claude-projects-parity`](../product/claude-projects-parity/map.md), Q46–Q55 — в разделе spec-а «Решения владельца».
Ниже **Ask** (просьба) — одна вещь, которая сейчас ждёт владельца в одном Project-е; **Project panel** — панель справа от
разговора Orchestrator-а (оба термина — в [`CONTEXT.md`](../../CONTEXT.md)). Код ещё не написан: это решение для
Ticket-ов 02–11 Epic-а.

**Контекст.**

- Окно worfy всегда открывается на Canvas (`src/renderer/session/navigation.ts:44`, `view: 'canvas'`), настройки для этого
  нет. Владелец о Canvas, 2026-11-28: «на канвасе легко потеряться, в кучу смешанна информация» (spec, «Проблема»).
- То, что ждёт владельца, разложено по разным местам: вопрос и запрос разрешения — на Node-е Session и в её Session view,
  проверки и Ticket-ы — вид Acceptance, PR — вид Pull requests, прерванный перезапуском Run — только строка Autopilot-а на
  Canvas (`src/renderer/canvas/actions/AutopilotAction.tsx:525-536`).
- Правил «Ticket ждёт человека» два, и они разные: карточка Project-а в sidebar считает любой blocked Ticket и ожидание
  команды (`src/shared/ipc/project-pulse.ts:49-52`), уведомления — только `Waits:` владельца или Machine
  (`src/main/workflow/waits-notify.ts:51`). Ядро внимания Assistant-а считает свои Attention item-ы
  (`src/main/assistant/core/attention-core.ts:195`): пункт один на предмет за сутки, проверок Acceptance и вариантов
  ответа в нём нет, а Dismiss прячет живую просьбу. Собрать из него список того, что ждёт владельца, нельзя.
- Решение Q6 Epic-а `worfy-acceptance` (2026-11-20, вариант (а)): пока идёт Autopilot, Pass и Fail неактивны, канал
  `actions.ownerCheck` отказывает с причиной (`OWNER_CHECK_AUTOPILOT_HINT`, `src/shared/actions/render-template.ts`;
  отказ — в `src/main/actions/launch.ts`).

**Решение.**

1. **Старт окна — разговор Orchestrator-а; настройка «Open worfy on»** (Q11, Q17, Q43, Q49).
   - worfy открывается на Session view Orchestrator-а открытого Project-а. Разговор — обычный Session view worfy, не
     новый вид (Q17). Canvas остаётся видом и кнопкой View button.
   - Settings → General — «Open worfy on»: Orchestrator (по умолчанию) или Canvas. Это настройка Machine. Её же
     использует e2e: spec-и, которые ждут Canvas, стартуют с Canvas (spec, «Решено советником», «Старт»).
   - «Project открывается на разговоре» — это только старт окна (Q49). Смена Project-а вид не меняет. Щелчок по «N need
     you» на карточке Project-а открывает разговор его Orchestrator-а. Esc в разговоре по-прежнему прерывает ход.

2. **Project panel — только в разговоре Orchestrator-а, на месте rail-а; вкладки Work, Context, Session** (Q25, Q26, Q43,
   Q53).
   - Panel стоит справа от разговора Orchestrator-а и больше нигде: ни в других видах, ни у других Session (spec, «Не в
     этом Epic-е»). Появляется она по Layout — Node этой Session помечен как Orchestrator, — чтобы на мгновение не
     встать у другой Session.
   - Work — разделы Needs you (просьбы с глаголом; раздела нет, когда просьб нет) и In work (строки работы с шагами
     Working → PR → Landing). Место между ними займёт Results Epic-а `worfy-results` (Q46); до него раздела Results нет.
   - Context — инструкции, которые читают агенты Project-а, и Claude memory ([ADR-0117](0117-claude-memory.md)); Files
     там нет (Q53). Session — нынешние блоки rail-а, Binding и Subagents, без правок.
   - Скрытая вкладка не рисуется. Hub просьб (пункт 3) держит бюджет main thread
     [ADR-0116](0116-main-thread-budget.md): p99 не больше 50 ms и ни одной остановки дольше 200 ms, со своим сценарием.

3. **Один расчёт просьб в main на каждый Project; граница с Assistant-ом** (Q41, Q42, Q44, Q48, Q51, Q52).
   - **Кто считает.** Один hub просьб в main на весь worfy держит список просьб каждого Project-а. Он слушает события
     источников и сам ничего не опрашивает; список собирает не чаще раза в секунду на Project и одинаковый список второй
     раз не отправляет. Список несёт revision: окно берёт больший. Образец — hub живого состояния Project-ов. Модель
     в расчёте не участвует и не вызывается.
   - **Из чего.** Только первичные источники: вопросы и запросы разрешения Session-ов, Session в `error` и прерванные
     перезапуском, Run-ы Autopilot-а и их journal, Ticket-ы, PR вида Pull requests, группа Ready to check вида
     Acceptance, Product Session, которая кончила ход и ждёт, Schedule-ы ([ADR-0118](0118-schedules.md)). Глаголы —
     Answer, Allow, Resume, Review и Accept; полная таблица источников, порядок и что на каждой просьбе — spec, «Решено
     советником», «Просьбы».
   - **Одно правило «кого ждёт Ticket»**: owner, machine, team, agent или никто. Его зовут Acceptance, уведомления, ядро
     внимания Assistant-а, Pipeline и Needs you, и два прежних правила (`project-pulse.ts`, `waits-notify.ts`) уходят.
     Смысл каждого места остаётся своим: Needs you берёт только owner, точка Pipeline — всех, кроме agent.
   - **Кто переходит на расчёт.** Карточка Project-а в sidebar показывает «N busy» и одно число «N need you» — столько
     просьб в его Needs you, без отправленных («Sent»). Badge-и View button-ов берут число из того же расчёта; охват
     прежний: Acceptance и Schedules — все Project-ы, Pull requests и Pipeline — открытый.
   - **Граница с Assistant-ом** ([ADR-0114](0114-assistant-app-session.md)). Assistant напоминает и предлагает по всем
     Project-ам Machine; Project panel показывает открытое в одном Project-е и принимает ответ. Из ядра внимания расчёт
     берёт только item-ы источника `schedule` (Q41; `src/shared/assistant/attention.ts`), остальные Attention item-ы он
     не читает. Dismiss у Assistant-а закрывает его Attention item, но просьбу в Project panel не прячет: она уходит,
     только когда её предмет больше не ждёт владельца.
   - **Права** ([ADR-0066](0066-read-only-access-for-a-linked-machine.md) не меняется). Список просьб — канал `read` с
     правом Project-а: окно Linked machine его видит. Ответ — канал `write`: при Read only отказ с причиной. Claude
     memory и содержимое Instructions — только на своей Machine.
   - Ответы идут каналами, которые уже есть: ответ на вопрос и на разрешение, сообщение в Session, Resume, Discard и
     include Autopilot-а, окно Start Autopilot. Новых записей две — «Sent» ответа на Ticket (пункт 4) и Dismiss
     остановленного Run-а: Run с исходом `failed` (`STOP_OUTCOMES`, `src/shared/flight-recorder/from-journal.ts`) даёт
     просьбу Resume, она уходит с новым Run-ом Project-а или по Dismiss. Причину просьба берёт из journal-а Run-а, чтобы
     пережить перезапуск worfy.

4. **Ответ на Ticket во время Run-а встаёт в очередь Orchestrator-а; Pass и Fail остаются неактивными** (Q31, Q47).
   - Ticket группы Waits for you даёт просьбу Answer. Ответ уходит обычным сообщением Orchestrator-у Project-а. Первая
     часть — текст worfy: Ticket, его `Blocked reason:` и просьба записать ответ в Ticket и вернуть его в open; во время
     Run-а — ещё и не начинать его в этой Wave. Вторая часть — слова владельца без изменений.
   - Во время Run-а ответ не получает отказа: он сразу встаёт в очередь Orchestrator-а, под полем — строка «Autopilot
     runs: your answer waits in its queue and changes the run», в journal Run-а пишется `human-input`, как у сообщения
     из поля разговора.
   - После отправки просьба читается «Sent» и в число не входит, пока у Ticket-а не поменялись `Status:` или `Blocked
     reason:`. Через 24 часа без перемены — «Not recorded yet» с Send again, как у Pass и Fail в Acceptance.
   - **Чем это отличается от Pass и Fail.** Решение Q6 Epic-а `worfy-acceptance` остаётся: Pass и Fail во время Run-а
     неактивны: приёмку готовит сам Orchestrator, значит к ней он и так свободен (довод варианта (а) того решения).
     Ticket, который ждёт решения владельца, наоборот, появляется посреди Run-а
     ([`.scratch/worfy-acceptance/spec.md`](../../.scratch/worfy-acceptance/spec.md), строка 2026-12-03 у Q6), и пока
     ответа нет, Wave идёт без него. Ответ меняет Run, поэтому текст worfy просит только записать его в Ticket, а слова
     владельца уходят целиком: переспросить Orchestrator во время Run-а не может (spec, «Риски»).

5. **Где живёт состояние; в репозиторий ничего не пишется** (spec, «Решения по реализации», «Где живёт состояние»).
   - Ширина Project panel (от 320 до 640 px; по умолчанию 320 px, было 400 — Amendment 2026-12-04), её сложенность и
     стартовый вид «Open worfy on» — настройки Machine, как ширина sidebar-а (`src/main/settings/store.ts`).
   - «Sent» ответа на Ticket и Dismiss остановленного Run-а — файлы в папке данных Project-а (`<Project data folder>` в
     `WORFY_DATA_DIR`), Amendment [ADR-0005](0005-worfy-own-state-inventory.md) от 2026-12-04. Пишет только main.
   - В репозиторий Project-а, в Ticket и в Profile worfy ничего не пишет ([ADR-0002](0002-worfy-is-a-view-over-the-workflow.md)):
     ответ в Ticket записывает Orchestrator своими инструментами.

**Что это решение меняет и чего не меняет в прежних.**

- Меняет Amendment ADR-0005 от 2026-12-04: две новые записи в папке данных Project-а.
- **Решение Q6 Epic-а `worfy-acceptance` не меняется:** Pass и Fail во время Run-а неактивны.
- **ADR-0114 не меняется:** Assistant остаётся над всеми Project-ами, его Attention item-ы и их состояния — его.
- **ADR-0066 не меняется:** новые каналы — обычные `read` и `write` с правом Project-а.
- Не меняются Canvas, Pipeline, Pull requests, Acceptance, Runs, Schedules, уведомления macOS и Autopilot с Harness-ом:
  агенты ничего нового не делают.

**Последствия.**

- Пользователь, который привык к Canvas, после обновления видит разговор: вернуть Canvas можно настройкой «Open worfy on».
- Canvas при старте смонтирован, но скрыт; как React Flow, Terminal и Browser ведут себя при первом показе позже, ещё не
  проверено — это первая проверка Ticket-а 11 (spec, «Риски»).
- Число «N waits» на карточке Project-а считало и ожидание команды; «N need you» его не считает. Точка Pipeline
  остаётся, feature page говорит об этом прямо.
- Toast о вопросе Session не показывается для Project-а, чья Project panel открыта на Work: просьба уже видна.

## Considered Options

- **Старт на разговоре с настройкой «Open worfy on». Выбран** (Q49): Canvas остаётся для тех, кому он нужен, и для e2e.
- **Старт на Canvas, как сейчас.** Отклонён: владелец на Canvas теряется, а просьбы на нём не собраны (spec, «Проблема»).
- **Project panel во всех видах и у каждой Session.** Не выбран (Q43): панель стоит на месте rail-а только у
  Orchestrator-а; у других Session rail остаётся.
- **Список из Attention item-ов Assistant-а.** Отклонён (Q41): пункт один на предмет за сутки, проверок Acceptance и
  вариантов ответа нет, Dismiss прячет живую просьбу.
- **Расчёт в renderer каждого окна.** Не выбран; spec этот вариант не разбирает, он называет только hub в main
  («Решения по реализации», «Модули»). Довод этого ADR: правило снова разошлось бы по местам, и каждое окно, в том числе
  окно Linked machine, тянуло бы все источники к себе. Один hub в main отдаёт один список всем окнам.
- **Вкладка Work по варианту A-light прототипа** (всё в одном списке). Отклонена владельцем 2026-11-28: «Тут все
  смешано в одну кучу, так не пойдет»; выбран вариант «Three sections».
- **Ответ на Ticket во время Run-а — отказ, как у Pass и Fail.** Отклонён (Q47): такие Ticket-ы появляются посреди Run-а,
  и Wave стояла бы до его конца.
- **Pass и Fail во время Run-а — тоже в очередь.** Не выбран: решение Q6 Epic-а `worfy-acceptance` (2026-11-20) владелец
  оставил (Q47).

## Amendments

- 2026-12-04, пункт 5: ширина Project panel по умолчанию — 320 px, самая узкая, а не 400 (пределы 320–640 те же).
  Причина: worfy открывается в окне 1280 × 800 снаружи. Внутри это 1280 px на macOS и 1264 px на Windows: 16 px
  занимает рамка окна. Sidebar по умолчанию — 264 px. Панель в 400 px оставляла разговору Orchestrator-а 616 px на
  macOS и 600 px на Windows. Строке ввода нужно 672 px на macOS, чтобы Send стоял на строке pickers. На Windows Send
  держался при 676 px (решение владельца по кнопке Modes от 2026-11-05; `test/e2e/session-controls.spec.ts`). С 320 px
  у разговора 696 px на macOS и 680 px на Windows. Первая попытка, 336 px, давала на Windows 664 px, и Send уходил
  под pickers (CI run 47418843769). Решение Orchestrator-а при ревью PR #2615 (Ticket 03 Epic-а
  `worfy-project-panel`); владелец может его отменить. Файл настроек без ширины берёт новое значение по умолчанию;
  ширина, которую человек сохранил, остаётся как есть. spec.md (строка о 400 px) не менялся.
- 2026-12-26, пункт 4: «Sent» снимает и новый вопрос Ticket-а, а не только перемена `Status:` или `Blocked reason:`.
  Причина: `ticket block` без причины на уже заблокированном Ticket-е меняет только `Question:` (или `Action:`), и новый
  вопрос до 24 часов читался «Sent», без поля ответа и вне числа «N need you». Запись об ответе хранит вопрос или шаг
  Ticket-а (необязательное поле `asked` в `asks.json`); запись без него живёт по прежнему правилу (Ticket 495 Epic-а
  `worfy-polish`).
