# worfy на iPhone: первая версия

Status: accepted, 2026-12-30
Critic: [Reorder](../../docs/product/critic/worfy-mobile-2026-12-30-draft-4.md)
Все три возражения приняты: ответ на вопрос и разрешение не ждёт экрана чата, Ticket-ы 01 и 16 разрезаны.

Владелец принял прототип всего приложения (Card `card-ddce144a`) и попросил подробный план до кода приложения. План принят в тот же день, на все [вопросы](questions.md) ответ по совету: React Native с Expo; сборки с этого Mac до конца первой версии, TestFlight потом; последний список хранится на телефоне зашифрованным; все push-и обычные; Code stories позже.
Ticket-ы: [tickets.md](tickets.md). Critic draft-а 2: [Defer](../../docs/product/critic/worfy-mobile-2026-12-30.md); его возражения разобраны в draft-е 3 и здесь.
Source: trial связи на настоящем iPhone, trial React Native, две карты данных worfy (все 2026-12-30, лежат вне репозитория).
Номера строк — дерево worfy на commit-е `e7f48acec`. Код только прочитан. «Не проверено» стоит там, где факт не подтверждён запуском или первичным источником.

## Что получает человек

Приложение — пульт к worfy на компьютере. Project-ы, агенты и файлы остаются на компьютере.

- **Посмотреть, что идёт.** Project-ы с их состоянием, в Project-е — чаты, где Orchestrator стоит отдельно, в чате — что написал агент.
- **Написать агенту.** Сообщение уходит в Session, как из окна worfy.
- **Ответить.** Вопрос, разрешение, раунд вопросов (poll), вопрос Ticket-а и остановленный Autopilot открываются целиком, один за другим.
- **Узнать сразу.** Push приходит, когда что-то ждёт человека, а за компьютером никого нет.
- **Понять день за десять секунд.** Overview: что ждёт, что идёт, что сделано, сколько осталось Limits, что начнётся само.
- **Посмотреть сделанное.** Снимки, клипы, прототипы и картинки Card-ов; «Ask about it» пишет в чат, где это сделано.
- **Написать Assistant-у.** Тот же чат и те же карточки, что на компьютере.
- **Потерял телефон.** Settings → Machines → Remove на каждом связанном компьютере.

## Решено

Владелец, 2026-12-30:

- Пульт, а не перенос worfy. Первая версия — только для владельца, только iPhone. Связь по локальной сети и через Tailscale, без relay-сервера.
- Три tab-а: Overview, Projects, Assistant. В Project-е — Overview, Chats, Results. Вид — прототип. Заголовок Project-а сжимается при прокрутке.
- Merge pull request-а с телефона пока нет.
- Без Face ID и других замков.
- Отдельный push-сервер; push только о том, что ждёт, о конце Autopilot, об ответе на сообщение с телефона и о срочном от Assistant-а, и только когда за компьютером 2 минуты никого.
- С телефона можно отвечать на вопросы чата Assistant-а о командах. Компьютер не спит, пока связан телефон с Full access и есть питание. Кнопок в самом push-е нет.

Orchestrator, для этого плана:

- Сначала то, чем уже можно пользоваться: списки Project-ов и чатов; потом чат и рядом с ним ответ на вопрос и разрешение; потом push, всё ждущее подряд и Assistant; потом Overview и Results.
- Ответ на вопрос и разрешение не ждёт экрана чата: у него своя страница из `home` и `agent.requests`.
- Одно лёгкое чтение на компьютер вместо десяти вызовов на Project.
- Правила чата переезжают в `src/shared` один раз; второй копии нет.
- Limits — только чтение. `schedules.accept` остаётся на компьютере. «Skip it today» в первой версии нет.
- Assistant работает на телефоне и с одним компьютером, только с Full access.
- Очереди сообщений без связи нет.
- Правки worfy полезны или незаметны тем, у кого телефона нет.

## Чего нет в первой версии

Canvas, живые Card-ы с данными, Terminal, файлы, Changes, браузер. Старт Autopilot с выбором Epic-а и настройка Schedule (прерванный самим человеком Run запустить снова можно).
Закрытие Session-ов. Вложения в сообщениях, кроме ссылки на Result. Кнопки в push-е. Работа без связи. iPad, Android, App Store.

## Экраны

«Есть» — Linked machine получает это сегодня. «home» — новое чтение, раздел ниже. R — хватает Read only, W — нужен Full access.

| Экран | Что показывает | Откуда | Чего не хватает | Первая версия вместо этого |
|---|---|---|---|---|
| **Projects** | Project-ы: ждут или работают, потом тихие; слово состояния, число ждущего, строка, возраст; поиск по имени | home (R) | описания Project-а и готовой фразы о нём нет нигде | строка собирается из фактов: «Autopilot, Wave 4 of 6 of “returns”», «2 chats work», «Last: Release notes 2.4» |
| **Project: Chats** | полоса Autopilot; Orchestrator; группы Needs you, Working, Earlier | home; Earlier — `claudeHome.sessions` (`src/shared/ipc/claude-home.ts:106`, R) | «что делает сейчас» нет ни в одном списке | последний шаг или последняя строка ответа, из home |
| **Чат** | сообщения, шаги одной строкой, таблицы, код, открытый запрос, поле ввода | `claudeHome.transcript` с `back` (`claude-home.ts:180`), событие `agent.event` (`agent.ts:345`), `agent.requests` (`:252`); писать — `agent.send` (`:116`, W) | карточка pull request-а в чате не из чего | ссылка в тексте; Results чата — в меню |
| **Меню чата** | Results этого чата, Model и effort, Open Project, Interrupt | `results.get`, `agent.models`, `agent.controls`, `agent.configure`, `agent.interrupt` (W) | — | как в прототипе, плюс effort |
| **New Session** | первое сообщение, Project, модель | `sessions.new`, `agent.configure`, `agent.send` (W) | списка моделей до Session-а нет | новый канал `sessions.models` |
| **Needs you, список** | всё, что ждёт, на всех компьютерах: вид, Project, чат, текст, возраст | home (Ask-и целиком) | — | Review и Accept: строка с числом, «Open on the computer» |
| **Needs you, один пункт** | 1 of 4, текст целиком, варианты, своё слово, Next, Undo 4 секунды | `agent.requests`, `workflow.open`; ответы — `agent.permission`, `agent.answerQuestion`, `agent.send` + `asks.answerSent`, `autopilot.resume/.discard/.include`, `asks.dismissRun` | совета у обычного вопроса нет; у poll-а есть | описания вариантов; Advice только у poll-а и у варианта Ticket-а с «(recommended)». Poll отвечают в чате: он читается по истории, здесь — «Open the chat» |
| **Overview** | что ждёт, что идёт, Since you left, Limits, Next | home, `limits.open` | Limits закрыты: `local` (`src/shared/ipc/limits.ts:9`) | открыть на чтение |
| **Project: Overview** | то же для одного Project-а, Epic-и, pull request-ы | home, `workflow.open` (R), `prInbox.get` (R) | цели Epic-а и пометки нет | имя, «3 of 8 ready», полоса |
| **Epic** | Ticket-ы по Wave-ам, их состояние | `epic.read` (`src/shared/ipc/epic.ts:104`, R) | — | без цели |
| **Pull request** | название, +/−, состояние, CI | `prSearch.pull` (`src/shared/ipc/pr-search.ts:102`, R) | текста, имён проверок и числа файлов нет | CI одной строкой, Open on GitHub, Open the chat |
| **Results и просмотр** | сетка по дням, фильтры, снимок, клип, прототип | `results.get`, `results.file` (`src/shared/ipc/results.ts:28,52`, R) | маленьких картинок нет: файл бывает до 8 MB | уменьшенная копия с компьютера, Ticket 27 |
| **Assistant** | What I noticed, карточки, чат | `assistantHome.*` | телефону отказано (`src/main/assistant/home/caller.ts:12-15`) | роль «экран», Ticket 07 |
| **Computers и настройки** | компьютеры, связь, доступ, push, версии | `link.ping`, `hello`, `projects-access`, своя память телефона | — | «Last seen» по часам телефона |

## Где первая версия отличается от прототипа

| В прототипе | В первой версии | Почему |
|---|---|---|
| Merge на странице pull request-а | нет | решение владельца |
| «What people get» у готового и у pull request-а | название Ticket-а или pull request-а | таких фраз в worfy нет, сочинять их не будем |
| цель Epic-а, описание Project-а и Result-а | нет строки | данных нет |
| у вопроса абзац с объяснением и Advice | описания вариантов и «Open the chat» | Claude Code таких полей у вопроса не даёт; у poll-а Advice есть |
| «Install Chromium for the upload test?» | заголовок запроса, если он есть, иначе «Allow Bash?» и команда целиком | обычно заголовка нет |
| «Always allow covers … in lantern only» | «for the rest of this Session» | так работает Claude Code (`src/shared/ipc/agent.ts`, текст над `:278`); фраза прототипа неверна |
| Accept плана на ночь прямо на телефоне | строка «Accept on the computer» | `schedules.accept` закрыт нарочно. Карточка Assistant-а без Schedule принимается как в прототипе |
| Skip it today | нет; окно Schedule только показывает | пропуска одного запуска в worfy нет, а Pause с телефона снималась бы только на компьютере |
| Let Claude fix it | Resume, Discard или своё сообщение Orchestrator-у | готового действия нет |
| Stop «After this Wave, about 16:10» | «When the Tickets in work are ready» | `autopilot.stop` не ждёт конца Wave: новых Ticket-ов не берёт, начатые доделывает (`src/shared/ipc/autopilot.ts:281`) |
| Ends about 19:40 | «By about 19:40», и только когда по прошлым Wave-ам хватает данных | worfy знает p90 длительности Wave, а не среднее |
| Ticket в работе открывает свой чат | открывает чат Orchestrator-а | в Wave это обычно Subagent, а не Session; чат Subagent-а позже |
| New Session «in a copy of its own» | «It works in the folder of <Project>» | `sessions.new` работает в корне Project-а |
| Без связи: «What you write goes out when it is back» | «Not connected. Your text stays here», Send неактивен | очереди нет |
| Живая Card в просмотре | её картинка | нужны `window.worfy` и данные; прототип `.html` работает |
| Code story по шагам | строка в Results, «Open on the computer» | свой экран |
| Who used the week | нет | отдельное чтение на каждый Project |
| Room for checkout-speed tonight | «At this pace about 95 % by the reset» | первое worfy не считает, второе — простая арифметика |

## Одно чтение на компьютер: `home`

Сегодня для Overview телефону нужны на каждый Project `asks.get`, `sessions.views`, `claudeHome.sessions`, `autopilot.state`, `autopilot.estimate`, `workflow.open`, `results.get` и ещё общие
списки. Для 20 Project-ов это больше ста вызовов, а `workflow.open` и история чатов приходят целиком. main всё это уже держит: список Ask-ов строится из тех же источников (`src/main/asks/app.ts`).

**Каналы** (`src/shared/ipc/home.ts`, `project`, `read`): `home.watch`, `home.unwatch`, событие `home.pushed`. Они стоят на готовом механизме worfy `src/main/push/scheduler.ts`: ответ читается не чаще раза в секунду,
одинаковый не шлётся, по медленной связи идёт только последний, а вместо целого списка — изменение (`src/shared/push.ts`, `ArrayPatch`: неизменившийся Project — это его номер). Имя `home.watch` добавляется в `PATCHED_PUSHES`, телефон называет его в `patches` своего `hello`.

| Поле Project-а | Что в нём |
|---|---|
| `id`, `name`, `path`, `paused`, `at` | `path` нужен телефону для чтения чата; `at` — последнее движение, ms |
| `asks` | Ask-и видов Answer, Allow, Resume целиком (`askSchema`), до 20; дальше `asksMore` — число |
| `counts` | `review`, `accept`: сколько ждёт на компьютере |
| `run` | null или `epic`, `status`, `stopping`, `stoppedByYou`, `cutOff`, `waitingFor`, `resumesAt`, `wave`, `waves`, `endsBy`, `tickets` текущей Wave: `num`, `title`, `state` |
| `orchestrator` | чат или null |
| `live` | чаты, что живут сейчас, до 30: `nodeId`, `sessionId`, `sdkSessionId`, `kind`, `title`, `state`, `at`, `now` (до 120 знаков), `tasks` — сколько фоновых задач |
| `finished` | до 10 последних готовых Ticket-ов: `epic`, `num`, `title`, `at`, `pr`; время — `statusAt` Ticket-а (`src/shared/workflow/types.ts`) |
| `results` | до 4 последних: `id`, `kind`, `title`, `at` |
| `next` | до 5 запусков Schedule за сутки: `id`, `name`, `at`, `state` |

- «С какого времени» решает телефон: он сам помнит, когда его отложили, и режет `finished` и `results`. worfy ничего о телефоне не хранит.
- `wave` и `waves` считаются по таблице Wave-ов из spec Epic-а, как в `epic.read`; без таблицы оба null, и телефон пишет только «3 of 8 ready».
- `now` меняется часто, поэтому Project шлётся из-за него не чаще раза в 5 секунд.
- Тексты проходят Masking, как в нынешних ответах Linked machine; Project-ов «только на этом компьютере» в ответе нет.
- **Размер.** Посчитан на выдуманных данных с такими полями: тихий Project 1,2 KB, обычный 3,6 KB, самый занятый (4 Ask-а, 14 чатов, Autopilot) 10,7 KB. Двадцать Project-ов (13, 5 и 2) — 55 KB, все двадцать занятые — 214 KB. Изменение — один Project, 1–11 KB. Настоящие размеры меряет Ticket 17.
- **Правило состояния** Project-а (Waits, Stopped, Works, Quiet) и строка о нём — функция в `src/shared/home/`. Desktop может взять её позже.
- **Кто платит.** Пока телефон не подключён, `home` ничего не читает.

**Чат тоже надо облегчить.** Сегодня каждое событие каждого живого Session-а уходит каждому клиенту (`src/main/agent/client-events.ts:511`), вместе с выводом tools. На телефоне открыт один чат.
Новый вызов `agent.follow { sessions, brief }` (Ticket 18): этот клиент слышит `agent.event` только названных Session-ов; с `brief` вывод и длинные входы tools обрезаны до 2 000 знаков. Кто его не звал, получает всё, как раньше.
То же поле `brief` — у `claudeHome.transcript`: компьютер читает кусок файла в 1 MB, а шлёт заметно меньше. Сколько именно — не измерено, это делает Ticket 18.

## Что ещё добавить в worfy

| Что | Ticket | Кому, кроме телефона |
|---|---|---|
| платформа `ios`, без звонков телефону, адреса в `hello`, имя Session-а в Ask, ADR-0133 | 02, строится | имена в Ask-ах точнее для всех |
| роль «экран» у Assistant-а, вопросы чата о командах | 07 | незаметно |
| push-сервер, ADR-0134 | 09, на review | незаметно |
| компьютер не спит, пока связан телефон | 13 | видно только со связанным телефоном |
| две строки Masking без `(?i:…)`, `scripts/hermes-check.mjs`, Linux-job `mobile` | 24 | незаметно |
| правила чата без React в `src/shared/chat/` | 16 | незаметно |
| строка шагов без `draw` и состояние чата отдельно от `store.ts` | 25 | незаметно, если снимки до и после совпали |
| `home.*` | 17 | второй компьютер может взять для списка Project-ов |
| `agent.follow`, `brief` | 18 | второй компьютер может взять для медленной связи |
| Limits на чтение, без подписей аккаунтов | 21 | видны в окне второго компьютера, если захотим |
| `sessions.models` | 20 | New Session в окне сможет выбирать модель сразу |
| уменьшенная картинка в `results.file` | 27 | второй компьютер может взять для сетки Results |

Каждый новый канал стоит в `test/unit/link-access.test.ts` со своим уровнем доступа.

## Состояния приложения: что видит человек

| Случай | Что видит |
|---|---|
| первый запуск | «Link your computer»: где взять код, поле адреса, поле кода. Дома компьютеры находятся сами по Bonjour |
| код неверен | «Wrong code. The computer shows a new one»: каждая попытка сжигает код |
| связан, доступ Off | только «Access is off. On <компьютер>: Settings → Machines» и путь к switch-у. Никаких других строк |
| Read only | всё видно, поля ввода и кнопок нет: «Read only. Full access is set on <компьютер>». Tab Assistant говорит то же |
| Full access | всё |
| соединяется | прежний экран; через 2 секунды маленькая строка «Connecting…» |
| вернулся за 10 секунд | связь продолжается с того же места (`link.continue`), экран не мигает |
| вернулся позже | новая связь: `home.watch`, для открытого чата — `agent.requests` и продолжение чтения с прежнего места. Черновик, прокрутка и открытая страница на месте |
| компьютер не отвечает | последнее прочитанное бледным, со временем: «Studio Mac is not reachable, last seen 14:05», Try again; рядом «Is Tailscale on?», если дома компьютер не нашёлся. Кнопки неактивны |
| компьютер сказал, что засыпает | «Studio Mac sleeps» вместо «not reachable» |
| запущено без связи | последний список с пометкой, когда он прочитан; до первой связи — «Nothing read yet». Чаты на диск не пишутся никогда |
| связь пропала при отправке | «May have been sent: check the chat». Само второй раз не шлёт |
| сообщение не ушло | текст остаётся в поле |
| на пункт уже ответили | «Already answered», следующий пункт. Перед ответом на Ticket и на poll приложение перечитывает его: worfy повтор там не ловит |
| Session не запущена | «This chat is closed», Continue (`sessions.resume`) |
| Undo | ответ уходит через 4 секунды. Человек закрыл приложение раньше — ответ уходит сразу |
| Remove на компьютере | «<компьютер> removed this phone», связать заново; всё прочитанное с него стёрто |
| два компьютера | списки сложены: сначала ждущее, потом по возрасту. Имя компьютера стоит там, где имена Project-ов совпали или компьютер не на связи. Один и тот же repo на двух компьютерах — две строки |
| Assistant на другом компьютере | «The Assistant works on Office PC», и чат оттуда, если телефон с ним связан |

**Где что лежит.** Keychain: своя пара ключей и сертификат, token-ы и fingerprint-ы компьютеров, ключ push-а. Файл приложения: адреса, имена, «last seen», когда отложили телефон, черновики, последний список. Всё остальное — память.

**Разные версии приложения и worfy.** Они обновляются врозь, поэтому:

- протокол связи сверяется, как у компьютеров (версия 3). Не совпал — «Update worfy» или «Update the app»;
- незнакомый канал worfy отклоняет словами «not open to Linked machines». Приложение тогда прячет свою часть и пишет один раз «worfy on Studio Mac is older: update it for …»;
- списки читаются по одному пункту. Незнакомый вид показан строкой «Open on the computer» и не роняет остальные. Для этого в `src/shared/home/read.ts` своя терпимая функция: `askListSchema` сегодня строгая;
- в Settings приложения стоят обе версии. Test каждой версии: ответы worfy без новых полей и с незнакомыми.

## Устройство кода

React Native с Expo. Trial показал: связь, список и сообщение настоящему окну worfy работают; код контракта, poll-ов и чата worfy загрузился в Hermes (движок JavaScript в React Native).

```
mobile/                      свой package.json и package-lock.json, как у insights-server/ и push-server/
  app.config.ts              имя, права, доступ к локальной сети; bundle id и Team ID — из mobile/local.json, его нет в git
  metro.config.js            видит ../src/shared; zod, unified и remark берёт из mobile/node_modules
  src/link/                  transport.ts (вызов и событие), computers.ts (несколько компьютеров, адреса, состояния)
  src/data/                  home.ts, chat.ts, needs.ts, results.ts, assistant.ts, seen.ts — без React Native
  src/screens/               projects, project, chat, needs, overview, results, assistant, settings
  src/kit/                   цвета и размеры прототипа, строка, карточка, лист снизу, поле, markdown
  src/demo/                  выдуманный компьютер: те же данные, что в прототипе
  modules/worfy-link/ios/    Swift: сертификат, TLS, WebSocket, Keychain, Bonjour, файл Result-а на диск
  targets/push/              Swift: расширение, которое расшифровывает push
  scripts/install.mjs        сборка и установка на телефон
  test/                      vitest
  uitests/                   XCUITest: рука на телефоне
scripts/hermes-check.mjs     проверка общего кода компилятором Hermes; есть раньше mobile/ (Ticket 24)
src/shared/chat/             из src/renderer: fold, history, line-ends, asking, agent-status, approved-calls, quote-comments (Ticket 16);
                             steps, work-rows и функция «событие → состояние чата» (Ticket 25)
src/shared/home/             правило состояния, строка о Project-е, терпимое чтение
```

- **Общее.** Приложение import-ирует из worfy только `src/shared/`. Test идёт по всем import-ам и отказывает файлу из `src/main`, `src/renderer` и новому npm-пакету. Версии `zod`, `unified` и `remark` в двух package.json сверяет test.
- **Правила чата, часть без React** (Ticket 16). Семь файлов переезжают с той же логикой, меняются пути import-ов. Одно отличие: `fold.ts` сегодня отдаёт дальше `row-window` (`src/renderer/session/fold.ts:399`), окно возьмёт его прямо.
- **Правила чата, часть с React** (Ticket 25). Здесь код окна меняется:
  - шаг `WorkStep` сегодня несёт `draw`, то есть готовый React-элемент (`src/renderer/work-strip/steps.ts:32`), и на нём стоит `work-rows.ts`. Шаг станет данными, а рисовать открытый шаг `WorkStrip` будет функцией, которую ему даёт чат Session-а или Assistant-а;
  - `store.ts` (1 123 строки) стоит на React и zustand. Из него выделяется чистая функция «событие → состояние чата», её зовут и окно, и телефон. Таймеры, подписки и удержание шагов остаются в окне.
  - Держат это снимки обоих чатов до и после, нынешние test-ы чата, новый test «история и живые события» и `test:perf`.
- **Markdown.** Разбирает тот же `remark`, что в worfy, рисуют свои компоненты.
- **Swift** — только то, чего нет в JavaScript: сертификат, TLS со своей проверкой, Keychain, Bonjour, расширение push-а. Картинки и прототипы Swift складывает во временную папку и отдаёт путь: base64 в 4 MB через JavaScript не идёт.
- **Код связывания.** Своя арифметика P-256 из trial-а не постоянна по времени. Её заменяет `@noble/curves`, та же библиотека, что в worfy (`src/main/link/pairing.ts:21`); случайные байты даёт Swift.
- **Расширение push-а.** Expo его не описывает. Два пути: пакет `@bacons/apple-targets` (не от Expo; его README говорит, что проверены не все виды расширений) или свой config plugin. Не выйдет — папка `ios/` входит в git. Решает Ticket 23, до push-а от worfy.
- **ADR:** «Приложение для iPhone: React Native, папка `mobile/`, что общее с worfy» — в Ticket-е 01.

## Проверка и доставка

**CI.** Репозиторий публичный: обычные runner-ы GitHub бесплатны, [в том числе macOS](https://docs.github.com/en/actions/reference/runners/github-hosted-runners). Цена — место: macOS-job-ов идёт не больше пяти сразу (`scripts/ci-scope.mjs`).

| Job | Когда | Что делает | Цена |
|---|---|---|---|
| `mobile` (Linux) | изменились `mobile/` или `src/shared/` | `scripts/hermes-check.mjs` (Ticket 24); типы, lint, vitest и сборка bundle приложения (Ticket 01) | один Linux-job; время измерят 24 и 01 |
| `mobile-ios` (macOS, метка `xcode-27`) | изменились Swift, `app.config.ts` или зависимости; push в main с изменением `mobile/` | сборка для Simulator, test-ы Swift, загрузка общего кода в настоящем Hermes, XCUITest на выдуманном компьютере | одно из пяти мест macOS. На Mac владельца `pod install` 85 s, чистая сборка около 50 s; на runner-е не измерено |

Обе job входят в `ci-ok`. Папка `mobile/` не делает новый Update (Ticket 02).

**Почему две проверки Hermes.** Компилятор `hermesc` есть и для Linux. Я проверил его 2026-12-30: регулярное выражение в коде с `(?i:…)` он отклоняет, а то же самое строкой в `new RegExp("…")` пропускает. Обе известные ошибки worfy
(`src/shared/masking/command-forms.ts:36`, `detectors.ts:1088`) — именно строки. Поэтому script загружает общий код в Node, собирает все созданные выражения, пишет их литералами и отдаёт `hermesc`.
На семи файлах контракта и чтения poll-ов со всем, что они import-ируют, это уже сработало: 93 выражения, три отказа, все из этих двух мест. Выражение, которое функция создаёт только при вызове, script не видит; настоящую загрузку проверяет macOS-job.

**Где стоит script.** В `scripts/` корня, а `hermes-compiler` — в devDependencies корня (47 MB на диске, в приложение worfy не входит): проверяется `src/shared/`, а `mobile/` до Ticket-а 01 нет. Пока приложения нет, script идёт от списка файлов контракта; потом берёт и import-ы приложения.

**Без телефона.**

- Правила и данные — vitest на fixture-ах worfy. `src/data/` не знает React Native, поэтому работает в Node с настоящим `LinkService` из `test/contract/link-bench.ts`: вместо Swift под ним клиент worfy.
- Swift-связь — test-ы Swift (векторы SPAKE2 и scrypt уже есть) и trial-ная пара «XCUITest на телефоне, Playwright в окне worfy» в Simulator, местно, перед каждой сборкой владельцу.
- Вид — снимки экранов в обеих темах и с крупным текстом, рядом с прототипом.
- Без телефона не проверить: плавность, локальную сеть и её разрешение, Tailscale, настоящий push, Keychain после перезагрузки.

**С телефоном.** Каждый шаг кончается сборкой и списком «попробуй это» из 3–6 строк. Ответ владельца записывается в Ticket.

**Как сборка доходит.** `mobile/scripts/install.mjs` собирает и ставит приложение командой `devicectl` с этого Mac. Первый раз — кабель и «Trust», потом хватает той же сети. TestFlight — после первой версии.
С бесплатным аккаунтом сборка [живёт 7 дней](https://developer.apple.com/help/account/basics/about-your-developer-account), и push в ней нет; с платным — по памяти год, не проверено. Сборка с Mac берёт Sandbox APNs, из TestFlight — Production: смена в push-сервере описана в `push-server/README.md`.

## Push

**Путь.**

1. При подключении телефон отдаёт компьютеру device token и ключ шифрования, который создал сам. Ключ лежит с секретами связи (`link/secrets.json`, 0600) и удаляется при Remove.
2. Появился пункт. worfy шифрует текст (AES-256-GCM), выравнивает размер до 1 KB и шлёт на push-сервер.
3. Сервер добавляет подпись и передаёт Apple. Ничего не хранит. Что Worker доходит до Apple, проверено: `npm run try-apns` ответил «да».
4. На телефоне расширение расшифровывает текст и ставит число на иконку. Не вышло — видна общая строка «worfy: something waits for you».

Кто что видит по дороге и почему это не relay — ADR-0134.

**Внутри шифра:** компьютер, Project, id пункта, вид, текст до 300 знаков после Masking, сколько всего ждёт, время.

| Приходит | Не приходит |
|---|---|
| Answer, Allow, Resume | Review и Accept |
| Autopilot закончил или остановился | конец обычного turn-а: это десятки в час |
| ответ на сообщение с телефона, Session или Assistant | то, что закрылось за первые 30 секунд |
| срочный пункт Assistant-а | что угодно, пока приложение открыто: оно и так на связи |

- Источник — список Ask-ов (`src/main/asks/hub.ts`). Hub работает, только пока на него подписаны, поэтому push подписывается сам, когда есть телефон с ключом.
- «За компьютером никого» — 2 минуты без ввода, это worfy уже умеет (`src/main/assistant/window/app.ts:186`). Накопленное до этого приходит одним push-ем.
- Телефон был выключен: Apple хранит один push на приложение, обычно последний. Поэтому в каждом стоит общее число, а список приложение читает заново.
- Ответили на компьютере: push на экране остаётся. Приложение убирает устаревшие при открытии, нажатие на старый говорит «Already answered».
- Нажатие открывает пункт. Компьютер не ответил — страница пункта с «Studio Mac is not reachable» и Try again.

## Порядок работы

| Шаг | Что в сборке | После Wave |
|---|---|---|
| A | связь, список Project-ов и чатов с состоянием, Stop у Autopilot | 4 |
| B | чат: читать и писать; ответ на вопрос и разрешение на своей странице | 5 |
| C | push о том, что ждёт; tab Overview со списком Needs you, всё подряд; poll-ы в чате, New Session, Assistant | 6 |
| D | Overview целиком, Results, остальные push-и | 7 |
| E | Epic и pull request | 8 |
| F | всё вместе, приёмка | 9 |

**Начать можно сегодня, без ответов владельца и без Apple:** Ticket 24 (проверка Hermes и Masking) и 27 (уменьшенная картинка); 02 уже строится, 09 на review.

Ticket 23 (расширение push-а на настоящем телефоне) идёт в Wave 3, сразу за основой приложения: это самое неизвестное место, и его ответ может изменить папку `mobile/`. Нет аккаунта Apple — сборка C выходит без push-а.

## Риски

| Риск | Что делаем |
|---|---|
| **Перенос правил чата задевает окно worfy.** Модули Ticket-а 16 import-ируют около 60 файлов `src` и `test` | логика та же, `git diff -M` это показывает; test-ы чата проходят без правки, кроме пути import-а; review `high` |
| **Ticket 25 меняет код окна:** строку шагов и `store.ts`; их import-ируют около 69 файлов | отдельный Ticket, а не часть переноса; снимки двух чатов до и после, test «история и живые события», `test:perf`; review `high`. Ждёт его только чат (05): списки и ответы идут без него |
| Чат на настоящей длине. Trial мерил 500 простых строк, не markdown и не 256 KB событий, и не на телефоне | Ticket 05: порог для разбора и первого экрана, замер на iPhone до приёмки шага B |
| Расширение push-а не уживётся с Expo | Ticket 23 заранее; запас — `ios/` в git |
| `home` нагрузит main: он держит источники всех Project-ов, пока телефон на связи. Источники Results сегодня держит только открытое окно (`src/main/results/hub.ts:1-8`) | замер на 20 Project-ах в Ticket-е 17 под нынешним test-ом главного потока (`test/contract/main-thread-budget.test.ts`), Results отдельно; дорого — они читаются по таймеру, без слежения |
| Обновления: React Native выходил раз в два месяца, Expo — четыре раза за год | обновлять раз в квартал отдельным Ticket-ом; `mobile-ios` и снимки ловят поломку |
| `src/shared` меняют десятки Ticket-ов worfy, и они ломают приложение | job `mobile` идёт на каждый pull request с `src/shared/` |
| Разблокированный телефон в чужих руках запускает команды на компьютере | решение владельца: замков нет. Remove — на каждом компьютере, Guide говорит это прямо |
| Текст push-а виден на заблокированном экране | Masking уже сработал; Guide: Settings → Notifications → Show Previews |
| Порт компьютера сменился | дома найдёт Bonjour; через Tailscale — «Change address» |
| Закрытая крышка ноутбука усыпляет его и на питании | сказано в Machines и в Guide (Ticket 13) |
| Аккаунт Apple ещё не одобрен | сборки A–C от него не зависят, кроме push-а в C, но живут 7 дней; 23, 10 и 11 ждут |

## Почему приложение, а не web-страница

Web-страница на экране «Домой» получает push без аккаунта Apple и без сервера, но связь у неё только по HTTPS через Tailscale, и worfy пришлось бы открыть браузеру второй вход к запуску команд: сегодня Link отклоняет любой запрос с `Origin`.
Связь приложения уже проверена на телефоне. Полная таблица — в ADR-0133.

## Не проверено

- Расширение push-а в сборке Expo; запускает ли его Simulator.
- Есть ли на runner-е `xcode-27` всё для сборки, и сколько она идёт.
- Сколько живёт сборка, поставленная с Mac с платным аккаунтом.
- Плавность чата с markdown и время разбора на iPhone.
- Скорость scrypt в связывании: считать его в Swift или в JavaScript, решает замер в Ticket-е 03 (шаг связи ждёт 15 секунд).
- Настоящие размеры `home` и чата с `brief`.
