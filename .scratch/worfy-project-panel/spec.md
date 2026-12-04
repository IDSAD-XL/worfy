# worfy-project-panel: worfy открывается на разговоре Orchestrator-а, рядом — панель Project-а

Status: принят владельцем 2026-12-03 из черновика Product Session
[docs/product/claude-projects-parity/drafts/worfy-project-panel.md](../../docs/product/claude-projects-parity/drafts/worfy-project-panel.md).
На вопросы Q46–Q55 — черновик с правками по возражениям критика, 13 Ticket-ов в 7 Wave-ах, test-ы в четырёх местах —
владелец ответил «все да».
Critic: [docs/product/critic/worfy-project-panel-2026-12-03.md](../../docs/product/critic/worfy-project-panel-2026-12-03.md)
— Split; владелец принял все три возражения 2026-12-03, правки внесены ниже. Results, Library, снимки и Pinned Card
ушли в следующий Epic, [worfy-results](../worfy-results/spec.md).
Source: карта [claude-projects-parity](../../docs/product/claude-projects-parity/map.md), решения владельца Q8, Q11, Q17,
Q25–Q27, Q30–Q34, Q37, Q41–Q45 и Q46–Q55; прототип
[prototype-панель-project-а.html](../../docs/product/claude-projects-parity/prototype-панель-project-а.html), вариант
«Three sections»; заметки [швы панели](../../docs/product/claude-projects-parity/research-швы-панели-project-а.md) и
[маршрут follow-up и граница с Assistant-ом](../../docs/product/claude-projects-parity/research-маршрут-follow-up-и-граница-с-assistant.md);
бриф PR #2270 ([brief.md](../../docs/product/claude-projects-parity/brief.md)), раздел «Canvas и Library»; просьба
Product Session
[для Orchestrator-а](../../docs/product/claude-projects-parity/для-orchestrator-а-worfy-project-panel.md). Факты сверены
с main `3169a4273`.
Ticket-ы: Epic `worfy-project-panel`, 13 Ticket-ов в 7 Wave-ах, `issues/01`–`issues/13`, нумерация с `01`. Шапка —
`Type:` / `Status:` / `Blocked by:` / `Source:`. Порядок — раздел «Волны». Когда начинать Epic, решает владелец (Q46
решил только порядок внутри темы: этот Epic, сразу за ним `worfy-results`, потом `worfy-conversation`).

Слова. **Просьба** (Ask) — одна вещь, которая сейчас ждёт владельца в одном Project-е. **Run** — один запуск
Autopilot-а. **Stage** — место Ticket-а в Pipeline. **Session view** — вид, где показан разговор одной Session.
**Subagent** — агент, которого Session запустила для части работы.

## Проблема

**На Canvas легко потеряться.** Владелец о Canvas, 2026-11-28: «на канвасе легко потеряться, в кучу смешанна информация
и по видимому антропик выбрала более удобный и выверенный вариант UX». Окно worfy всегда открывается на Canvas
(`src/renderer/session/navigation.ts:44`), настройки для этого нет.

**То, что ждёт владельца, разложено по разным местам.**

- Вопрос и запрос разрешения Session — на её Node-е и в её Session view.
- Проверки и Ticket-ы, которые ждут решения, — вид Acceptance. PR — вид Pull requests.
- Прерванный перезапуском Run — строка Autopilot-а на Canvas: кнопки Resume и Discard есть только там
  (`src/renderer/canvas/actions/AutopilotAction.tsx:525-536`).
- Правил «Ticket ждёт человека» два, и они разные. Карточка Project-а считает любой blocked Ticket и ожидание команды
  (`src/shared/ipc/project-pulse.ts:49-52`), уведомления — только владельца или Machine
  (`src/main/workflow/waits-notify.ts:51`).
- Из Attention item-ов Assistant-а такой список не собрать: item один на предмет за сутки
  (`src/main/assistant/core/attention-core.ts:195`), проверок Acceptance и вариантов ответа в них нет, а Dismiss прячет
  живую просьбу.
- Чего это стоит, видно по этой теме: запрос её Subagent-а на запись файла worfy показал 2026-11-28 в 18:29 UTC, он ждал
  19 часов и кончился отказом, работа темы стояла до 2026-12-02.

**То, что идёт, показано исполнителями.** Rail Session view и Canvas показывают Session-ы и Subagent-ы (`impl-02`), а не
работу: название Ticket-а и где он сейчас.

Третий вопрос владельца, «что получилось», — Epic `worfy-results`.

## Решение

1. **Старт.** worfy открывается на разговоре Orchestrator-а. Canvas остаётся видом.
2. **Панель Project-а** стоит справа от этого разговора, на месте rail-а. Вкладки: Work, Context, Session.
3. **Work**:
   - **Needs you** — что нужно от меня: просьбы с глаголом. Раздела нет, когда просьб нет.
   - **In work** — что идёт: строки по работе, с тремя шагами Working → PR → Landing.
   - Место между ними займёт Results, его строит `worfy-results`.
4. **Один расчёт просьб** в main на каждый Project. На него переходят карточка Project-а в sidebar и badge-и.
5. **Context** — инструкции, которые читают агенты, и Claude memory. **Session** — блоки rail-а: Binding и Subagents.

Что не меняется:
- разговор Orchestrator-а — обычный Session view worfy (Q17); адресат сообщений, строка маршрута и карточка ответа —
  Epic `worfy-conversation`;
- Canvas, Pipeline, Pull requests, Acceptance, Runs, Schedules, Assistant и уведомления macOS;
- Esc: в разговоре он прерывает ход, как сейчас (Q49);
- Autopilot и Harness: агенты ничего нового не делают. Модель в панели ничего не решает и не вызывается.

## Решения владельца (карта claude-projects-parity)

- **Q11, Q17** (2026-11-28). Разговор Project-а — сам Orchestrator, обычный Session view worfy.
- **Q25, Q26.** Панель отвечает на три вопроса. Одна вкладка Work, разделы в порядке Needs you → Results → In work.
  Ответ: «25-29 да».
- **Q27.** Строка — это работа: название Ticket-а и полоса шагов, строки сгруппированы по Epic-ам. Просьба начинается с
  глагола.
- **Q30** (2026-12-02, «принимаю»). Когда просьб больше одной, раскрыта одна, остальные — по строке.
- **Q31.** Accept — одна просьба на всю группу Ready to check. Ticket группы Waits for you — просьба Answer к
  Orchestrator-у. Update first, Failed, In work и Older в Needs you не попадают.
- **Q32, Q33.** Строки ссылок под разделами нет. Пятый глагол — Resume.
- **Q37** (2026-12-03, «все верно»). У Ticket-а из Wave своей Session нет: его строка ведёт к Subagent-у в разговоре
  Orchestrator-а.
- **Q41.** Needs you worfy считает сам, в main, на каждый Project, из первичных источников и item-ов Schedule. Карточка
  Project-а и badge-и переходят на этот расчёт.
- **Q42.** Assistant напоминает и предлагает по всем Project-ам, панель показывает открытое в одном и принимает ответ.
  Dismiss у Assistant-а просьбу в панели не прячет.
- **Q43.** Панель стоит только в разговоре Orchestrator-а. Блоки rail-а — вкладка Session. Project открывается на этом
  разговоре.
- **Q44.** Review — одна просьба «N PRs need you». Resume: прерванный Run — Resume и Discard; остановленный —
  «Start again…»; Session с ошибкой — следующее сообщение продолжает разговор.
- **Q46** (2026-12-03, «все да»). Epic-ов два: этот и `worfy-results` сразу за ним, потом `worfy-conversation`. До
  `worfy-results` раздела Results в панели нет.
- **Q47.** Ответ на Ticket, который ждёт решения, во время Run-а сразу встаёт в очередь Orchestrator-а. Для Pass и Fail
  остаётся решение Q6 Epic-а `worfy-acceptance` от 2026-11-20: во время Run-а они неактивны.
- **Q48.** `Blocked by:` исправлены: расчёт просьб ждёт ADR, sidebar — все просьбы панели.
- **Q49.** «Project открывается на разговоре» — это старт окна. Смена Project-а вид не меняет. Щелчок по «N need you» на
  карточке Project-а открывает разговор его Orchestrator-а. Settings → General — «Open worfy on»: Orchestrator (по
  умолчанию) или Canvas. Esc не меняется.
- **Q50.** В строке Epic-а номера Wave нет: у взятых и сделанных Ticket-ов его нет
  (`src/shared/workflow/waves.ts:244-265`). У Epic-а, который ведёт Run, — chip Autopilot.
- **Q51.** Product Session, которая кончила ход и ждёт, — просьба Answer.
- **Q52.** Остановленный Run даёт просьбу только при сбое, есть Dismiss; добавлены Session, прерванная перезапуском,
  Ticket с «unknown side effects» и Schedule на паузе после трёх ошибок.
- **Q53.** Files во вкладке Context нет.
- **Q54.** Test-ы в четырёх местах.
- **Q55.** Черновик принят с этими правками.

## Решено советником

**Просьбы.**

- **Список — таблица ниже.** Порядок: Allow и Answer от Session-ов (старшие первыми) → Resume → Ticket-ы и Product
  Session → Review → Accept.

| Глагол | Откуда | Что на просьбе | Куда идёт ответ |
|---|---|---|---|
| Answer | вопрос Session с вариантами | вопрос, варианты, «Other», по одному вопросу за раз | в эту Session |
| Answer | Ticket группы Waits for you | `Blocked reason:`, поле ответа, Open Ticket | Orchestrator-у, словами владельца |
| Answer | Product Session кончила ход и ждёт | тема, первые строки её последнего сообщения, Open Session | в её Session |
| Allow | запрос разрешения | команда или действие целиком, Allow, Deny и остальные варианты | в эту Session |
| Resume | Run, прерванный перезапуском | чем прерван и когда, Resume, Discard | Autopilot |
| Resume | Run кончился сбоем | причина словами, «Start again…», Dismiss | окно Start Autopilot |
| Resume | Session в `error` | текст ошибки, поле «продолжить» | в эту Session |
| Resume | Session, прерванная перезапуском | почему worfy не продолжил сам, Continue | в эту Session |
| Resume | Ticket с «unknown side effects» | вызовы без результата, «Checked, include» | Autopilot |
| Resume | Schedule на паузе после трёх ошибок | последняя ошибка, Resume | вид Schedules |
| Review | PR групп Needs my review, Needs my answer, Needs a fix | одна просьба «N PRs need you» | вид Pull requests |
| Review | Schedule ждёт Accept | что поменялось, Review and Accept | вид Schedules |
| Accept | группа Ready to check | одна просьба «N checks are ready» | вид Acceptance |

- **Какие остановки Run-а дают Resume.** Только исход `failed` по правилу, которое уже есть у Run history
  (`STOP_OUTCOMES`): `no-progress`, `wave-unfinished`, `turn-error`, `session-error`, `main-red` и другие. Stop, Force
  stop, Interrupt, Cancel, «все Ticket-ы сделаны» и «остались Ticket-ы владельца» просьбы не дают. Просьба уходит с
  новым Run-ом Project-а или по Dismiss. Причина берётся из journal-а Run-а, чтобы просьба пережила перезапуск worfy:
  снимок в памяти его не переживает (`src/main/autopilot/run.ts:1235`).
- **Product Session ждёт**, когда её ход кончен, ни один её Subagent и ни одна её фоновая задача не работают, и после
  хода нет сообщения владельца. Без второго условия просьба появлялась бы, пока Session ждёт своего же Subagent-а.
  Уходит с сообщением владельца или с архивом Node-а.
- **Ответ на Ticket.** Уходит обычным сообщением Orchestrator-у. Первая часть — текст worfy: Ticket, его
  `Blocked reason:` и просьба записать ответ в Ticket и вернуть его в open, а во время Run-а ещё и не начинать его в
  этой Wave. Вторая часть — слова владельца без изменений. Во время Run-а под полем строка «Autopilot runs: your answer
  waits in its queue and changes the run», в journal Run-а идёт `human-input`, как у сообщения из поля разговора. После
  отправки просьба читается «Sent» и в число не входит, пока у Ticket-а не поменялись `Status:` или `Blocked reason:`;
  через 24 часа без перемены — «Not recorded yet» с Send again, как у Pass и Fail в Acceptance.
- **Просьба самого Orchestrator-а** дважды не рисуется: в панели она одной строкой, щелчок прокручивает разговор к её
  карточке.
- **Одно правило «кого ждёт Ticket»**: owner, machine, team, agent или никто. Его зовут Acceptance, уведомления, ядро
  внимания, Pipeline и Needs you. Смысл каждого места остаётся своим: Needs you берёт только owner, точка Pipeline —
  всех, кроме agent.
- **Toast о вопросе** не показывается для Project-а, чья панель открыта на Work: просьба уже видна. Уведомления macOS не
  меняются.
- **Schedule.** Item-ы `schedule` ядра внимания добавят Ticket-ы 05 и 06 Epic-а `worfy-schedules`; до них просьбы
  Schedule берутся из его списка.

**Sidebar.** На карточке Project-а остаются «N busy» и одно число «N need you» — столько просьб в его Needs you, без
«Sent». «N PR need you» и «N waits» уходят, когда в панели есть все просьбы (Ticket 9 ждёт 7 и 8). Охват badge-ей
прежний: Acceptance и Schedules — все Project-ы, Pull requests и Pipeline — открытый; меняется только источник числа.

**In work.**

- Строка Ticket-а: Stage не Queued и не Done, Ticket не blocked и не ждёт владельца. Шаги: Working — implementing; PR —
  ci, agent-review, human-review, check, release; Landing — gate-merge, awaiting-merge, deploy, closing.
- Над строками Epic-а: «worfy-memory · 5 of 7 done» и chip Autopilot, если его ведёт Run.
- Session без Ticket-а — только пока идёт её ход, под «Without a Ticket».
- Не больше пяти строк, новейшие первыми, остальные — «N more in Pipeline». Миниатюру результата в строке добавит
  `worfy-results`.
- Пустой раздел у Project-а без Epic-ов — «Plan your first epic →» (сейчас эта подсказка есть только на Canvas).

**Детали** просьбы и строки открываются на месте разделов, назад — «← Work». У Ticket-а: шаг, PR, кто работает,
состояние и время, Open Ticket. Ticket из Wave — «Open in the Orchestrator»: вкладка Session с отмеченной строкой его
Subagent-а. Работа в своей Session — «Open Session».

**Context.** Instructions — список файлов, которые читают агенты Project-а: CLAUDE.md, личный CLAUDE.md, AGENTS.md,
`rules.md` Profile-а, правила Harness-а; у каждого — откуда он, размер и Open. Claude memory — компонент из Settings как
есть.

**Место.**

- Ширина 400 px, меняется перетаскиванием левого края от 320 до 640 px и хранится на Machine, как ширина sidebar-а.
- Разговору остаётся не меньше 360 px. Не хватает — панель сужается до 320 px, потом складывается в полосу 40 px с
  числом просьб; щелчок раскрывает её поверх разговора до Esc. На окне 1280 px панель стоит целиком, на 800 px —
  полосой.
- Toast-ы и Getting started встают у правого края разговора, а не поверх панели.

**Старт.**

- «Open worfy on» использует и e2e: 100 из 184 spec-ов ждут Canvas (`canvasReady` или разметку React Flow), они
  запускаются с Canvas.
- «Starting the Orchestrator…» показывает причину отказа и Retry: сейчас причина видна только в console
  (`src/renderer/session/SessionView.tsx:81-85`).
- Причина, по которой Linked machine недоступна, видна и в Session view (сейчас только над Canvas).
- У любой другой Session в заголовке — «← Orchestrator». Code story и Run, открытые из разговора или панели, по Esc
  возвращают туда, откуда их открыли.
- Canvas при старте смонтирован, но скрыт. Как React Flow, Terminal и Browser ведут себя, если первый показ случился
  позже, никто не проверял: это первая проверка Ticket-а 11.

## Истории пользователя

Старт и место

1. Как владелец, я хочу, чтобы worfy открывался на разговоре Orchestrator-а, чтобы сразу видеть, что происходит.
2. Как владелец, я хочу выбрать в Settings стартовым видом Canvas, если мне так удобнее.
3. Как владелец, я хочу, чтобы смена Project-а не меняла вид, в котором я работаю.
4. Как владелец, я хочу щелчком по «N need you» на карточке Project-а открыть разговор его Orchestrator-а с панелью.
5. Как владелец, я хочу из любой другой Session вернуться к Orchestrator-у одной кнопкой.
6. Как владелец, я хочу видеть, почему Orchestrator не стартовал, и попробовать ещё раз.
7. Как пользователь Project-а Linked machine, я хочу видеть в разговоре, почему она недоступна.
8. Как владелец нового Project-а, я хочу увидеть, с чего начать, и не искать подсказку на Canvas.
9. Как владелец, я хочу менять ширину панели и найти её такой же после перезапуска.
10. Как владелец с узким окном, я хочу, чтобы разговор оставался читаемым, а панель складывалась в полосу с числом
    просьб.
11. Как владелец, я хочу открыть Canvas после старта и найти его таким, каким оставил, с живыми Terminal и Browser.

Needs you

12. Как владелец, я хочу видеть всё, что ждёт меня в Project-е, одним списком.
13. Как владелец, я хочу ответить на вопрос Session, не открывая её: выбрать вариант или написать свой.
14. Как владелец, я хочу видеть команду целиком и разрешить или отклонить её.
15. Как владелец, я хочу ответить своими словами на Ticket, который ждёт решения, и во время Run-а тоже.
16. Как владелец, я хочу видеть, что мой ответ ушёл, и узнать, если за сутки он не записан в Ticket.
17. Как владелец, я хочу знать, что мой ответ Orchestrator-у во время Run-а меняет этот Run.
18. Как Orchestrator, я хочу получить ответ владельца с номером Ticket-а и просьбой только записать его, чтобы не
    сбиться с Wave.
19. Как владелец, я хочу продолжить или отбросить Run, который прервал перезапуск.
20. Как владелец, я хочу узнать, что Run остановился сбоем и почему, и начать снова или убрать просьбу.
21. Как владелец, я не хочу просьбы о Run-е, который остановил я сам.
22. Как владелец, я хочу продолжить Session, которая кончилась ошибкой или прервана перезапуском.
23. Как владелец, я хочу видеть Ticket, который Run оставил мне из-за вызова без результата, и вернуть его в Run.
24. Как владелец, я хочу одну просьбу на все PR, которые ждут меня, и одну на все готовые проверки.
25. Как владелец, я хочу видеть, что Schedule ждёт моего Accept или встал на паузу после ошибок.
26. Как владелец, я хочу видеть, что Product Session задала вопросы и ждёт, даже когда я в другом разговоре.
27. Как владелец, я не хочу такой просьбы, пока Product Session ждёт своего Subagent-а, а не меня.
28. Как владелец, я хочу, чтобы раскрыта была одна просьба, а остальные занимали по строке.
29. Как владелец, я хочу, чтобы просьба ушла сама, когда я ответил на неё в другом месте.
30. Как владелец, я хочу, чтобы число на вкладке Work и на карточке Project-а было одним и тем же.
31. Как владелец, я не хочу видеть вопрос Orchestrator-а дважды на одном экране и toast о том, что уже видно в панели.
32. Как пользователь с доступом Read only к Linked machine, я хочу видеть просьбы и причину, почему ответить нельзя.

In work, Context, Session

33. Как владелец, я хочу видеть работу по названию Ticket-а и шагу Working, PR или Landing.
34. Как владелец, я хочу видеть прогресс Epic-а и какой Epic ведёт Autopilot.
35. Как владелец, я хочу из строки Ticket-а в Wave попасть к его Subagent-у, а из работы в своей Session — в эту
    Session.
36. Как владелец, я хочу не больше пяти строк и путь к остальным.
37. Как владелец, я хочу видеть, какие инструкции читают агенты этого Project-а, и открыть их.
38. Как владелец, я хочу видеть Claude memory рядом с разговором.
39. Как владелец, я хочу, чтобы Binding и Subagent-ы Orchestrator-а остались под рукой.

Общее

40. Как пользователь клавиатуры и screen reader-а, я хочу пройти панель по вкладкам, разделам и просьбам и услышать их.
41. Как владелец, я хочу, чтобы панель не замедляла разговор и ввод.

## Решения по реализации

- **Модули.**
  - Общие чистые функции: правило «кого ждёт Ticket»; список просьб из снимка источников; Stage → шаг.
  - Hub просьб в main, один на worfy: держит список на каждый Project, слушает события источников и сам ничего не
    опрашивает. Сборка не чаще раза в секунду на Project, одинаковый ответ второй раз не отправляется. Образец — hub
    живого состояния Project-ов.
  - Список инструкций Project-а в main.
  - Окно: панель с вкладками, два раздела, детали на месте разделов; настройка стартового вида; возврат из Code story и
    Run; «← Orchestrator».
- **Контракт просьбы, по смыслу.** Устойчивый id; глагол; вид; название работы; текст до 300 знаков; с какого времени; к
  чему ведёт (Session, Ticket, Run, вид); можно ли ответить здесь; отправлен ли ответ и когда. Список просьб Project-а
  несёт revision: окно берёт больший.
- **Ответы** идут каналами, которые уже есть: ответ на вопрос и на разрешение, сообщение в Session, Resume, Discard и
  include Autopilot-а, окно Start Autopilot. Новые записи две: «Sent» ответа на Ticket и Dismiss остановленного Run-а.
- **Права.** Список просьб — чтение с правом Project-а: окно Linked machine его видит. Ответы — запись: при Read only
  отказ с причиной. Claude memory и содержимое Instructions — только на своей Machine.
- **Где живёт состояние.** Ширина и сложенность панели, стартовый вид — настройки Machine. «Sent» и Dismiss — папка
  данных Project-а. В репозиторий ничего не пишется.
- **Вкладка Session** — нынешний rail без правок. Панель появляется по Layout (Node — Orchestrator), чтобы на мгновение
  не встать у другой Session.
- **Скорость.** Скрытая вкладка не рисуется. Hub держит бюджет main-потока ADR-0116 (p99 не больше 50 мс, ни одной
  остановки дольше 200 мс) — для него пишется свой сценарий. Время старта меряется и на разговоре, не только на Canvas.
- **ADR-0119** (номер проверить при заведении): старт окна и панель; один расчёт просьб и граница с Assistant-ом; ответ
  на Ticket во время Run-а и чем он отличается от Pass и Fail (решение Q6 Epic-а `worfy-acceptance` остаётся).
  Дополнение: ADR-0005 (собственное состояние worfy).
- **Глоссарий**: Project panel, Ask. «Needs you» панели — не «Needs you now» Assistant-а, «In work» панели — не группа
  In work у Acceptance.

## Решения по test-ам

- Хороший test проверяет, что увидел владелец и что ушло агенту, а не внутренние вызовы.
- **Seam 1 — чистые функции.** Unit: каждая строка таблицы просьб, порядок, «Sent» и «Not recorded yet», все 24 причины
  остановки Run-а, Product Session с работающим Subagent-ом и без, Stage → шаг, правило «кого ждёт Ticket» против
  прежних мест. Образец — очередь Acceptance.
- **Seam 2 — hub через канал.** Contract: событие источника меняет список у окна; окно Linked machine видит только
  Project-ы с доступом; одинаковый список не отправляется; сценарий бюджета. Образец — contract-test живого состояния
  Project-ов.
- **Seam 3 — панель через Session view.** Component: вкладки, одна раскрытая просьба, ответ уходит и просьба уходит,
  узкое окно, Linked machine, Read only, ответ на Ticket во время Run-а. Образец — панель Product Session.
- **Seam 4 — один e2e вида Orchestrator-а**: старт на нём, ответ на вопрос из панели, первый показ Canvas после старта,
  снимки двух тем, axe.

## Не в этом Epic-е

- Results, Library, снимки Card-ов и прототипов, Pinned Card, «+» — Epic `worfy-results` (Q46).
- Строка маршрута, `@Session`, карточка ответа, разделитель, tool Orchestrator-а — Epic `worfy-conversation` (Q45).
- Задачи по расписанию — Epic `worfy-schedules`.
- Pass и Fail во время Run-а: остаются неактивными, как решено 2026-11-20.
- Files во вкладке Context. Сводка разговора моделью. Поиск по всем Project-ам.
- Панель в других видах и у других Session.

## Ticket-ы (черновая нарезка)

1. **ADR-0119 и термины глоссария.** Blocked by: —.
2. **Правило «кого ждёт Ticket» и список просьб — чистые функции.** Blocked by: —.
3. **Каркас панели в Session view Orchestrator-а.** Вкладки Work и Session, ширина, узкое окно, полоса, место toast-ов и
   Getting started, «← Orchestrator». Blocked by: —.
4. **Hub просьб в main** с каналом, Linked machine и сценарием бюджета. Blocked by: 1, 2.
5. **In work.** Строки, детали, Subagent и Session, пустой раздел. Blocked by: 2, 3.
6. **Context: Instructions и Claude memory.** Blocked by: 3.
7. **Needs you: Answer, Allow, Review, Accept.** Раскрытие, просьба Orchestrator-а, ответ на Ticket и «Sent», toast.
   Blocked by: 3, 4.
8. **Needs you: Resume и Product Session.** Run, Session, side effects, Schedule, Product Session. Blocked by: 7.
9. **Sidebar и badge-и на расчёт просьб.** Blocked by: 4, 7, 8.
10. **Возврат из Code story и Run туда, откуда их открыли.** Blocked by: —.
11. **Старт окна**: «Open worfy on», e2e, первый показ Canvas, причина отказа Orchestrator-а и недоступной Linked
    machine. Blocked by: 1, 5, 7, 8.
12. **Feature page EN и RU, статья Guide.** Blocked by: 6, 9, 10, 11.
13. **Приёмка владельцем.** Blocked by: 12.

Старт ждёт Ticket 8: Resume и Discard прерванного Run-а сейчас есть только на Canvas, и без них старт на разговоре их
спрятал бы.

## Волны

| Wave | Ticket-ы | Что можно показать |
|---|---|---|
| 1 | 1, 2, 3, 10 | панель на месте rail-а с вкладкой Session |
| 2 | 4, 5, 6 | In work и Context |
| 3 | 7 | Needs you: ответы, разрешения, PR и проверки |
| 4 | 8 | Needs you целиком |
| 5 | 9, 11 | одно число в sidebar, старт на разговоре |
| 6 | 12 | документация |
| 7 | 13 | приёмка |

## Риски

- **Старт окна.** 100 из 184 e2e-spec-ов рассчитаны на Canvas. Мера: они стартуют с Canvas настройкой; новый spec
  проверяет старт на разговоре.
- **Canvas, скрытый с самого старта**: React Flow, Terminal и Browser не проверены. Мера: первая проверка Ticket-а 11;
  если первый показ ломает их, Canvas до него не монтируется или worfy показывает его один раз невидимо.
- **Ответ на Ticket меняет Run.** Мера: текст просит только записать; переспросить Orchestrator во время Run-а не может,
  поэтому слова владельца уходят целиком.
- **Панель у всех на виду тормозит ввод.** Мера: бюджет ADR-0116, скрытая вкладка не рисуется.
- **Число в sidebar меняет смысл**: «N waits» считал и ожидание команды. Мера: точка Pipeline остаётся, feature page
  говорит об этом прямо.
- **Рядом идут `worfy-schedules` 05, 06, 08, 09, 11 и 12** и правки Session view из `worfy-polish`. Мера: Ticket-ы 3 и 7
  начинать, когда открытые PR в Session view влиты.

## Как поймём, что работает

- Владелец неделю открывает worfy и не уходит на Canvas, чтобы узнать, что от него нужно.
- Число «N need you» совпадает с тем, что он нашёл сам в Acceptance, Pull requests и Session-ах.
- Ни одна просьба не осталась без ответа потому, что её не было видно.

Аналитики использования нет: это проверяется словами владельца.

## Готово, когда

Ticket-ы 1–12 влиты с зелёным gate, и владелец принял Ticket 13.

## Заметки

- В прототипе раздел Results есть: он показывает, как панель выглядит после `worfy-results`. «Simulate» умеет его
  спрятать.
- Варианты A и A-light остаются в прототипе для сравнения, в Epic не входят.
