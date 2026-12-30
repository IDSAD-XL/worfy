# worfy на iPhone: первая версия

Status: draft 3, 2026-12-30. На вопросы в конце владелец ответил «все да». Ждёт его взгляда на прототип всего приложения (Card `card-ddce144a`) и итога пробы.
Critic: [Defer](../../docs/product/critic/worfy-mobile-2026-12-30.md), 2026-12-30; возражения 2 и 3 внесены в этот draft, возражение 1 — раздел «Почему приложение, а не web-страница».
Source: проба на настоящем iPhone 2026-12-30; её запись, протокол и код лежат вне репозитория (`iphone-trial/result.md`, `worfy-iphone-trial`).
Номера строк — дерево worfy на commit-е `5e7ebb645`, прочитано 2026-12-30. Код только прочитан, ничего не запускалось.
«Не проверено» стоит там, где факт не подтверждён первичным источником или запуском.

## Что получает человек

Приложение — пульт к worfy на компьютере. Project-ы, агенты и файлы остаются на компьютере.

- **Пришёл push.** «Allow · shop: Bash `pnpm test`». Нажал — открылась карточка этого запроса, внизу Allow и Deny. Ответил — агент пошёл дальше.
- **Агент спросил.** Вопрос с вариантами или раунд вопросов (poll) открывается целиком. Выбрал варианты или написал своё, отправил.
- **Посмотреть, что идёт.** Одно место на телефоне: какие Project-ы работают, что делает Autopilot, какие Session-ы заняты, что написал агент.
- **Написать агенту.** Сообщение уходит в Session, как из окна worfy.
- **Написать Assistant-у.** Тот же чат и тот же список «ждёт тебя», что на компьютере. Ответ придёт push-ем, если приложение закрыто.
- **Потерял телефон.** Settings → Machines → Remove на каждом связанном компьютере. После этого телефон не входит и push-и ему не идут.

## Решено владельцем

- Пульт, а не перенос worfy. В нём: что ждёт ответа, ответы и разрешения, сообщения в Session, состояние Autopilot, push, Assistant.
- Первая версия — только для владельца, только iPhone. Связь по локальной сети и через Tailscale, без relay-сервера. Друзья — позже.
- Не один главный экран, а логика desktop-приложения (слова владельца 2026-12-30): список Project-ов → Project → его чаты, где Orchestrator стоит отдельно → сам чат;
  tab Results с Card-ами, прототипами и другими артефактами; и tab-сводка Overview. Из трёх показанных вариантов ближе всех к ней B, но в нём мало сведений.
- React Native или SwiftUI — по итогу отдельной пробы.
- Все пять вопросов в конце этого файла: «да».
- Без Face ID и других замков. Телефон — обычная Linked machine с Full access; потерянный отключает Remove.

## Чего нет в первой версии

Canvas, живые Card-ы с их данными, Terminal, файлы, Changes, браузер. Старт Autopilot и Schedule. Закрытие Session-ов. Acceptance, Pull requests и
Schedules: видно только число и «Open on the computer». Вложения в сообщениях. Кнопки ответа прямо в push. Работа без связи. iPad, Android, App Store.

## Экраны

Внизу три tab-а: **Overview**, **Projects**, **Assistant**. Projects → Project с tab-ами **Overview · Chats · Results** → чат. В Chats первым и отдельно стоит Orchestrator,
под ним Session-ы группами Needs you, Working, Earlier. Подробности показывает прототип (Card `card-ddce144a`). Overview обязан:

- показать, сколько всего ждёт, и дать ответить на первый пункт не больше чем в два нажатия;
- отличать Allow, Answer и Resume и называть Project, а при двух связанных компьютерах — и компьютер;
- вести к Project-ам и Session-ам, к состоянию Autopilot, к чату Assistant-а и к связанным компьютерам;
- сказать прямо, если компьютер не отвечает или доступ выключен, и показать время последнего списка;
- сказать «ничего не ждёт», когда это так, и что при этом работает;
- открыть нужный пункт по нажатию на push.

| Содержание | Что показывает | Что можно сделать | Чего нет |
|---|---|---|---|
| **Needs you** | Asks всех Project-ов: глагол, Project, текст, сколько ждёт. Сначала вопросы и разрешения | открыть пункт | Review и Accept — только строка с числом |
| **Ask** | вопрос с вариантами; команда разрешения целиком; вопрос или шаг Ticket-а; причина Resume | варианты и своё слово; кнопки, которые дал запрос; Done; Resume, Discard, Continue, Dismiss, «Checked, include» | «Start again…», «Send as is» |
| **Sessions** | Project-ы; в каждом строка Autopilot, Orchestrator, живые Session-ы и их состояние | открыть Session | закрытые Session-ы, архив |
| **Session** | последние сообщения человека и агента, открытый запрос или poll, поле ввода | написать, ответить, «Load earlier», Interrupt со вторым вопросом, новая Session | вывод tools (одна строка «N steps»), Subagent-ы, настройки модели |
| **Project** | Autopilot: Epic, Wave, чего ждёт и до какого времени, чем кончился | Stop, Resume, Discard | Start, Force stop, Start now, очередь Epic-ов |
| **Results** | Card-ы, прототипы, снимки, клипы и Code stories Project-а, новые сверху, по дням | открыть на весь экран, увеличить, нажимать в прототипе, «Ask about it» — в чат Session-а, который это сделал | Pin, удаление |
| **Assistant** | что ждёт, карточки предложений, чат | написать, Snooze, Dismiss, Start на карточке | Journal, правила, настройки, перенос на другой компьютер |
| **Machines** | связанные компьютеры, связь, доступ, разрешены ли push | связать, сменить адрес, забыть, послать пробный push | настройки worfy |

Имя компьютера в заголовке обрезается (проба на iPhone, шаг 2). Поэтому оно стоит отдельной строкой, а не в заголовке.

## Что нужно от Link

Почти всё уже открыто Linked machine с Full access. Метки `read` и `write` — `src/shared/ipc/channels.ts:36-54`, проверка — `src/main/link/ipc-adapter.ts:253-275`.

| Экран | Каналы, которые есть | Где |
|---|---|---|
| Needs you | `asks.get`, событие `asks.changed` | `src/shared/ipc/asks.ts:19,22` |
| Ask: вопрос, разрешение | `agent.requests` (открытые запросы целиком), `agent.permission`, `agent.answerQuestion` | `src/shared/ipc/agent.ts:252,278,293` |
| Ask: Ticket | `workflow.open` (вопрос целиком: текст в Ask обрезан до 300 знаков, `src/shared/asks/asks.ts:81`), `orchestrator.open`, `agent.send`, `asks.answerSent` | `workflow.ts:15`, `orchestrator.ts:113`, `agent.ts:116`, `asks.ts:30` |
| Ask: Resume | `autopilot.resume`, `.discard`, `.include`, `asks.dismissRun`, `sessions.start`, `sessions.resume` | `autopilot.ts:309,316,324`, `asks.ts:43`, `sessions.ts:177,183` |
| Sessions, Project | `projects.list`, `projectPulse.get`, `sessions.views`, `agent.list`, `autopilot.state`, `autopilot.changed`, `autopilot.stop` | `projects.ts:54`, `project-pulse.ts:34`, `sessions.ts:223`, `agent.ts:229`, `autopilot.ts:345,372,281` |
| Session | `claudeHome.transcript` с `back` (кусок с конца файла), `agent.event`, `agent.send` | `claude-home.ts:180`, `agent.ts:345,116` |
| Assistant | `assistantHome.open`, `.changed`, `.do` — **телефону сегодня отказано** | `src/shared/ipc/assistant-home-view.ts:85,88,94` |

Тексты приходят телефону после Masking, как любой Linked machine (`src/main/asks/linked.ts:14-17`): вместо скрытых значений стоят placeholder-ы.

## Что добавить в worfy

**1. worfy должен знать, что это телефон.** Сейчас телефон для worfy — ещё один компьютер. Отсюда лишние действия:

| Что происходит | Где | Что сделать |
|---|---|---|
| `ios` в HELLO молча отбрасывается | `src/main/link/messages.ts:105` | отдельный список платформ связи. Нынешний — это и список платформ проверки в Acceptance (`messages.ts:67`, `AcceptanceView.tsx:270`), туда `ios` нельзя |
| платформа живёт, пока есть соединение | `src/main/link/service.ts:313` | хранить её в записи Linked machine: решать надо и без связи |
| компьютер звонит телефону каждые 30 с без конца | `src/main/link/connections.ts:60,114,200` | телефону не звонить |
| телефон без порта связать нельзя | `service.ts:1003` | для `ios` порт не нужен. Телефон всё равно шлёт порт 9, чтобы работать со старым worfy |
| старт Autopilot пишет «Could not ask <телефон>…» | `src/main/link/autopilot-runs.ts:78`, `AutopilotAction.tsx:348-349` | телефон не спрашивать |
| прерванный Run после старта worfy ждёт связи со всеми, до 5 с | `src/main/link/first-connection.ts:61`, `src/main/autopilot/run.ts:653` | телефон не ждать |
| телефон предложен как второй дом Assistant-а | `src/main/assistant/home/move-app.ts:57` | убрать из выбора |
| Assistant ждёт «что ждёт на телефоне» | `src/main/assistant/window/app.ts:74` | убрать |

Решение — одна функция «связанные компьютеры» рядом с `linkedMachines()`, и эти места зовут её. Остальные вызовы (их около 20) проверяет Ticket 02.

**2. Тексты.** Про «оба компьютера» и «оба worfy» говорят: `src/main/ipc/link.ts:202`, `src/main/link/health.ts:22,25`,
`src/renderer/settings/MachinesSection.tsx:35`, `src/renderer/machines/LinkMachineDialog.tsx:228,305,351,352`. Для телефона нужны свои слова.

**3. Адреса для телефона.** Человек вводит один адрес, а телефону нужны локальный и Tailscale. worfy их знает (`service.ts:466`), но не отдаёт: `link.state` —
`local` (`src/shared/ipc/link.ts:203`). Добавить список адресов в `hello` для телефона. Приложение пробует все сразу и берёт тот, где сертификат прежний.

**4. Имя Session-а в Ask.** Заголовок такого Ask — id Session-а, имя окно берёт из своего Node (`src/main/asks/sources.ts:8`). Телефону и push-у нужно имя от main.

**5. Третий участник Assistant-а.** Каналы `assistantHome.*` отвечают только второй Machine пары, другой отказывают и при Full access
(`src/main/assistant/home/caller.ts:12-15`, ADR-0066:88). Без пары записи нет вовсе, и отказ тот же. Нужна вторая роль — **экран**:

- экран — телефон с Full access. Ему открыты только `assistantHome.open`, `.changed`, `.steps` и `.do`. Каналы пары (`items`, `mark`, `act`, `join`, `yield`,
  `separate`, `set`, `settings`) остаются закрыты. Домом Assistant-а телефон не бывает;
- работает и без пары, и с парой. Говорить надо с тем компьютером, где Assistant работает; другой отвечает «The Assistant does not work on this Machine»
  (`src/main/ipc/assistant-home-view.ts:40,86`), и приложение пишет, с каким компьютером связаться;
- вопросы чата («можно ли выполнить команду») сегодня не уходят с компьютера: идёт только их число, а ответ запрещён (`assistant-home-view.ts:44,70`
  в `src/shared/ipc`). Это вопрос 3 владельцу.

**6. Push** — следующий раздел. **7. Update.** Код приложения в папке `mobile/` каждым commit-ом выглядел бы как новый Update: добавить её в список
`src/main/update/check.ts:17`, как сделано для `insights-server/`.

**ADR:** новый «Телефон как Linked machine» (меняет ADR-0052, пункт 1: Machine — компьютер с worfy; называет, что в ADR-0054 об отказе от браузерного клиента и в ADR-0070 об отказе от своего relay остаётся в силе); новый «Push: что уходит с машины» (рядом с ADR-0130);
Amendment-ы 0066 и 0129 про экран Assistant-а.

## Push

**Зачем он вообще.** iOS закрывает соединение приостановленного приложения: так говорят инженеры Apple на форуме, то же было в пробе. Нынешняя `note` идёт
только подключённой Machine и не хранится (`src/main/link/notes.ts:19-20,97`). Значит, закрытому приложению сказать о чём-то может только Apple (APNs).

**Путь.**

1. При каждом подключении телефон отдаёт компьютеру по Link свой device token и ключ шифрования, который сам создал. Ключ лежит с секретами связи
   (`link/secrets.json`, 0600) и удаляется при Remove. Apple велит не хранить token в приложении, а спрашивать при каждом запуске.
2. Появился пункт. worfy шифрует его (AES-256-GCM) и отправляет на наш push-сервер.
3. Push-сервер — маленький Cloudflare Worker. У него ключ APNs. Он добавляет подпись и передаёт запрос Apple. Ничего не хранит и не пишет в log.
4. На телефоне небольшая часть приложения (Notification Service Extension) расшифровывает текст и показывает его. Apple даёт ей около 30 секунд.

**Что видно по дороге.**

| Кто | Видит | Не видит |
|---|---|---|
| наш сервер | device token, IP компьютера, время, размер | текст, Project, команду |
| Apple | device token, время, размер, общую строку «worfy: something waits for you» | то же |
| заблокированный экран | расшифрованный текст, если в iOS не выключен показ | — |

Общая строка открытым текстом нужна: если расшифровать не вышло, iOS покажет её. Размер выравнивается до 1 KB. Предел Apple — 4 KB на push. Число на
иконке ставит Extension, чтобы и его никто не видел. Метки для замены и группировки — hash с ключом, а не id Ticket-а.

**Внутри шифра:** компьютер, Project, id пункта, глагол, текст до 300 знаков после Masking, сколько всего ждёт, время.

**О чём приходит push.** Источник — список Asks (`src/main/asks/hub.ts`), а не нынешние системные уведомления: те говорят о конце каждого turn-а
(`src/main/notify.ts:414-418`), это десятки в час.

| Приходит | Не приходит |
|---|---|
| Answer, Allow, Resume | Review и Accept |
| Autopilot закончил или остановился | конец обычного turn-а |
| ответ на сообщение, посланное с телефона (Session или Assistant) | то, что закрылось за первые 30 секунд |
| срочный пункт Assistant-а | — |

Push уходит, только если за компьютером 2 минуты никого нет. Что ждало раньше, приходит одним push-ем, когда человек отошёл. Время без ввода worfy уже умеет
спрашивать (`src/main/assistant/window/app.ts:186`).

**Телефон был выключен.** Apple хранит один push на приложение, обычно последний. Поэтому в каждом стоит общее число, а список приложение всегда читает заново.

**Ответили на компьютере.** Push на экране остаётся. Беззвучный push для уборки ненадёжен: Apple не обещает доставку и просит не больше двух-трёх в час.
Приложение убирает устаревшие при открытии, а нажатие на старый говорит «Already answered».

**Где сервер.** Отдельный Worker, не внутри `insights-server/`: тот обещает людям, что собирает только ошибки и счётчики. Аккаунт Cloudflare общий. План Free —
100 000 запросов в день. **Не проверено:** говорит ли `fetch` в Worker-е с Apple по HTTP/2, а APNs требует именно его. Проверить можно до аккаунта Apple:
запрос без ключа должен вернуть отказ самого APNs. Если нет — push шлёт сам компьютер, и ключ APNs лежит на нём.

## Без связи и при двойном ответе

| Случай | Что видит человек |
|---|---|
| компьютер не отвечает | последний список, бледный, со временем; «Mac is not reachable», Try again. Кнопки неактивны. На диск телефона тексты не пишутся, после перезапуска список пуст |
| приложение вернулось на экран | само соединяется и читает всё заново |
| доступ выключен | только «Access is off» и где включить. Без второй строки «No Session is running» (ошибка пробы) |
| Remove на компьютере | «This Mac removed the phone», связать заново |
| другая версия протокола | «Update worfy» или «Update the app» |
| связь пропала во время отправки | «May have been sent: check the transcript» — как в окне (`src/shared/ipc/linked.ts:43`). Само второй раз не шлёт |
| сообщение не ушло | текст остаётся в поле. Очереди на телефоне нет |
| на запрос уже ответили | канал отвечает `answered: false` (`agent.ts:275,288`): «Already answered» |
| на Ticket уже ответили | `agent.send` этого не проверяет, отказ даёт только отметка после него (`hub.ts:163`). Приложение перечитывает Asks прямо перед отправкой. Два ответа в одну секунду всё равно дойдут оба |
| на poll уже ответили | то же: перечитать конец чата перед отправкой |
| Session не запущена | `No live Session` (`src/main/agent/session/registry.ts:197`): кнопка Continue |

**Компьютер спит — пульта нет.** worfy не даёт ему спать, пока Linked machine на связи (`src/main/link/keep-awake.ts:54-57`), а телефон на связи только с
открытым приложением. Во время Autopilot компьютер не спит (`src/main/autopilot/power.ts:2`). В остальное время — вопрос 4.

## Почему приложение, а не web-страница

ADR-0054 отклонил браузерный клиент, потому что агенты остаются на Mac. Для пульта эта причина не действует, поэтому сравниваем заново. Web-страница на экране
«Домой» получает Web Push без платного аккаунта Apple и без нашего сервера: его шлёт сам компьютер.

| | Web-страница | Приложение |
|---|---|---|
| Связь | только по HTTPS, то есть через Tailscale с его сертификатом, и дома тоже; имя компьютера попадает в публичный журнал сертификатов | Link, который уже есть: дома без Tailscale |
| worfy | новый вход для браузера: сегодня Link отклоняет любой запрос с `Origin` | тот же Link, те же права и Remove |
| Push | без сервера; кнопок в нём нет | нужен маленький сервер; кнопки можно добавить позже |
| Цена | меньше: нет Apple, сборки и установки | аккаунт Apple (уже куплен), сборки, установка |

Совет: приложение. Связь с настоящего телефона уже проверена, аккаунт куплен, а web-страница открывала бы в worfy второй, браузерный вход к запуску команд.
Наш push-сервер — не relay из ADR-0070: через него не идёт связь, только зашифрованный текст одного уведомления.

## React Native или Swift: решает проба

Проба React Native против SwiftUI идёт сейчас, её запись — `rn-trial.md` (к этому draft-у её ещё нет). Здесь — только
факты из кода worfy. Проверены import-ы вместе со всем, что они тянут.

| Модуль | Файлов при запуске | Что тянет | Без изменений |
|---|---|---|---|
| `src/shared/polls/round.ts`, `answer.ts`, `text.ts` — разбор poll-а и текст ответа | 1–2 | ничего | да |
| `src/shared/agent/questions.ts` | 1 | zod | да |
| `src/shared/polls/read-polls.ts` — какой poll открыт | 37 | zod | да |
| `src/shared/asks/asks.ts`, `src/shared/ipc/asks.ts` | 41–42 | zod | да |
| `src/shared/agent/events.ts`, `ipc/agent.ts`, `sessions.ts`, `projects.ts`, `autopilot.ts` | 25–41 | zod | да |
| `src/shared/ipc/assistant-home-view.ts` | 55 | zod | да |
| `src/shared/ipc/claude-home.ts` | 44 | zod, remark, unified (через `src/shared/markdown/visible-text.ts:15-18`) | лишний вес; взять только `agentEvent` |
| `src/renderer/project-panel/needs-you.ts` — текст ответа на Ticket | 1 | ничего | да, но перенести в `src/shared` |
| `src/main/link/messages.ts` | 11 | zod, `process.platform` | нет: взять схемы frame-ов отдельно |
| `src/main/link/pairing.ts` | 12 | `node:crypto`, `Buffer` | нет |

Ни один модуль из `src/shared` в таблице не тянет Node, Electron или DOM. В них есть regex с `\p{…}` и lookbehind (`polls/round.ts:317`): документация
Hermes (движок JS в React Native) говорит, что они поддержаны. **Запуском не проверено.**

| | React Native | Swift |
|---|---|---|
| Правила Asks, poll-ов и событий | те же файлы, что в worfy | вторая копия. Ответ на poll компьютер читает по точному тексту (`answer.ts:68`): разойдутся — poll останется открытым |
| Link из пробы (`Link/`, 761 строка) | модуль на Swift под React Native | как есть |
| Расшифровка push | всё равно Swift: отдельная часть приложения | Swift |
| Агенты и test-ы | TypeScript и React, vitest в нынешнем CI | нужен macOS runner |
| Цена | мост к Swift, сборка React Native, её обновления | проще сборка, меньше приложение |
| Вид | свои компоненты, похожие на iOS | настоящие компоненты iOS |

Факты кода говорят за React Native: правила worfy уже написаны на TypeScript, и на Swift их пришлось бы повторить слово в слово. Решают ответы пробы:

- читают ли эти модули под Hermes те же fixture-ы с тем же итогом, что в worfy, и сколько занимает разбор куска чата в 256 KB;
- работает ли `Link/` как модуль (документация React Native показывает модули на Objective-C++, Expo Modules — сразу на Swift);
- собирается ли рядом Notification Service Extension на Swift;
- как ведут себя длинный чат, клавиатура и лист снизу.

Выиграет SwiftUI — порядок Ticket-ов тот же, но 04 и 05 больше: в них войдёт вторая копия правил и общий с worfy набор fixture-ов, который ловит расхождение.

**В обоих случаях меняется:**

- своя арифметика P-256 из пробы не постоянна по времени (`result.md`), её заменяет библиотека. На Mac это `@noble/curves` (`pairing.ts:21`); в React Native
  можно взять её же. Полной гарантии в JavaScript она не даёт и сама об этом пишет; код живёт 2 минуты и сгорает с первой попытки;
- секреты в пробе читаются только на разблокированном телефоне (`App/Model.swift`, `kSecAttrAccessibleWhenUnlockedThisDeviceOnly`). Ключ push-а нужен и на
  заблокированном: `AfterFirstUnlockThisDeviceOnly` и общая группа Keychain. Token и сертификат Link остаются как были.

Код — папка `mobile/` этого репозитория. Он публичный: Team ID и id приложения берутся из локального файла вне git.

## Ticket-ы по порядку

Размер: S — до 100 строк, M — 100–300, L — 300–1000, оценка без test-ов. «До аккаунта» — можно сделать и проверить, пока Apple не одобрила платный аккаунт.

| № | Ticket | Что получает человек | Размер | Ждёт | До аккаунта |
|---|---|---|---|---|---|
| 01 | Основа приложения в `mobile/` на том, что выбрала проба: сборка, test-ы в CI, Link зовёт `link.ping` | ничего | M | итог пробы | да |
| 02 | worfy знает телефон: платформа, без звонков, без «Could not ask», тексты, адреса, `mobile/` не Update | в Machines стоит iPhone, лишних строк нет | M | — | да |
| 03 | Связь в приложении: код, оба адреса, поиск дома по Bonjour, Machines, состояния связи, библиотека P-256 | телефон связан один раз и сам находит компьютер дома и в дороге | L | 01, 02 | да |
| 04 | Каркас: tab-ы Overview, Projects, Assistant; Projects → Project → Chats с Orchestrator-ом отдельно; строка Autopilot со Stop, Resume и Discard | видит, что идёт, и может остановить | L | 03 | да |
| 05 | Чат: сообщения, шаги одной строкой, вопрос, разрешение, poll, ответ на Ticket, своё сообщение; новая Session | читает агента, отвечает и пишет ему | L | 04 | да |
| 06 | Needs you: страница одного пункта, следующий пункт, Resume; имя Session-а в Ask | отвечает на всё подряд, не ища чат | M | 05 | да |
| 07 | worfy: экран Assistant-а для телефона, ADR | ничего | M | 02 | да |
| 08 | Assistant в приложении | пишет Assistant-у, разбирает, что ждёт | M | 05, 07 | да |
| 09 | Push-сервер | ничего | S | — | код и проверка HTTP/2 — да; выкладка с ключом — нет |
| 10 | Push от worfy и расшифровка на телефоне: Answer, Allow, Resume, Autopilot | телефон сам зовёт, когда нужен | L | 06, 09 | код и test-ы — да; настоящий push — нет |
| 11 | Push: ответ на своё сообщение, срочное от Assistant-а, «человек отошёл» | закрыл приложение и узнал об ответе | M | 08, 10 | нет |
| 12 | Overview: что ждёт, что идёт, что сделано с прошлого раза, Limits, Schedules; то же для одного Project-а | за десять секунд знает всё важное | M | 06 | да |
| 13 | worfy не даёт компьютеру спать, пока с ним связан телефон с Full access и есть питание от сети; switch | нажал на push, а компьютер отвечает | S | 02 | да |
| 14 | Results: список с картинками, просмотр, живой прототип, «Ask about it» | смотрит сделанное и сразу пишет о нём | M | 05 | да |
| 15 | Приёмка на телефоне, Guide, страница Feature | работает каждый день | S | всё | нет |

Results телефону уже открыты: `results.get`, `results.changed` и `results.file` доступны Linked machine с правом read (`src/shared/ipc/results.ts:33,65`). Картинку делает компьютер, телефон её только читает.
Живая Card с её данными (`window.worfy`) на телефоне в первой версии не работает: показываем её картинку; прототип — один файл `.html`, его открывает WebView без сети.

Wave-ы: 1 — 01, 02, 09; 2 — 03, 07, 13; 3 — 04; 4 — 05; 5 — 06, 08, 14; 6 — 10, 12; 7 — 11; 8 — 15.

С бесплатным аккаунтом приложение на телефоне живёт 7 дней, потом ставится заново по кабелю. Push и Time Sensitive Notifications ему недоступны, Keychain
sharing и App Groups — доступны (таблица Apple). То есть после Wave 5 пультом уже можно пользоваться, только без push.

**Как проверяем.** Правила — test-ы на fixture-ах worfy. Связь — `test/contract/link-bench.ts` и e2e из пробы (`UITests/HandsTest.swift`, `mac/zz-phone.spec.ts`)
в Simulator. Push — один общий набор «зашифровано worfy, прочитано телефоном». Настоящий push, Wi-Fi и Tailscale — владелец, на телефоне.

## Риски

| Риск | Что делаем |
|---|---|
| Разблокированный телефон в чужих руках — это запуск команд на компьютере | решение владельца: замков нет. Remove — на каждом компьютере отдельно, Guide говорит об этом прямо |
| Текст push виден на заблокированном экране | Guide: Settings → Notifications → Show Previews. В тексте уже работает Masking |
| Tailscale на телефоне выключен | «Mac is not reachable. Is Tailscale on?». Совет включить VPN On Demand |
| Порт компьютера сменился (бывает, если прежний занят) | дома найдёт Bonjour; через Tailscale — «Change address» |
| Приложение и worfy разных версий | незнакомый вид Ask показывается строкой «Open on the computer», а не роняет список. Схема списка сегодня строгая (`asks.ts:60`): приложение читает её по одному пункту |
| Человек за PC, а ждёт Project на Mac | лишний push возможен. Время без ввода на двух компьютерах сравним, если будет мешать |
| Большой чат по мобильной сети | начинать с 256 KB с конца, а не с 4 MB, как окно (`claude-home.ts:156`); измерить в Ticket-е 05 |
| Итог пробы задержится | 02, 07, 09 и 13 от него не зависят, их можно начинать |

## Что проверено у Apple и других

- Предел 4 KB; секретное шифровать и расшифровывать в Extension: [Generating a remote notification](https://developer.apple.com/documentation/usernotifications/generating-a-remote-notification). 30 секунд: [Modifying content](https://developer.apple.com/documentation/usernotifications/modifying-content-in-newly-delivered-notifications).
- HTTP/2, один хранимый push, `apns-collapse-id` до 64 байт: [Sending notification requests](https://developer.apple.com/documentation/usernotifications/sending-notification-requests-to-apns). Беззвучные: [Pushing background updates](https://developer.apple.com/documentation/usernotifications/pushing-background-updates-to-your-app).
- Возможности бесплатного аккаунта: [Supported capabilities](https://developer.apple.com/help/account/reference/supported-capabilities-ios); 7 дней: [Developer account](https://developer.apple.com/help/account/basics/about-your-developer-account). Сборка TestFlight живёт до 90 дней: [TestFlight](https://developer.apple.com/help/app-store-connect/test-a-beta-version/testflight-overview/).
- Соединение приостановленного приложения: [форум Apple](https://developer.apple.com/forums/thread/757385). Это слова инженеров, не документация.
- Regex в Hermes: [RegExp.md](https://github.com/facebook/hermes/blob/main/doc/RegExp.md). Модули: [React Native](https://reactnative.dev/docs/turbo-native-modules-introduction), [Expo](https://docs.expo.dev/modules/overview/).
- **Не проверено:** HTTP/2 из Worker-а к APNs; как Extension живёт в сборке Expo; запускает ли Simulator Extension от пробного push; срок сборки, поставленной по кабелю с платным аккаунтом (по памяти — год).

## Вопросы владельцу

Владелец ответил 2026-12-30: «все да».

1. **Отдельный маленький push-сервер в твоём аккаунте Cloudflare?** Совет: да. Он видит зашифрованный текст, номер устройства, IP и время, и ничего не хранит. Без сервера ключ Apple лежал бы на Mac и PC, где его могут прочитать агенты.
2. **Push только о том, что ждёт тебя, о конце Autopilot об ответе на твоё сообщение с телефона и о срочном от Assistant-а — и только когда за компьютером 2 минуты никого?** Совет: да. О конце каждого turn-а приходили бы десятки в час.
3. **Разрешить с телефона отвечать на вопросы чата Assistant-а («можно ли выполнить команду»)?** Совет: да, при Full access. Сейчас на них отвечают только на том компьютере, где он работает; без этого чат с телефона будет вставать.
4. **Не давать компьютеру спать, пока с ним связан телефон с Full access и он включён в розетку?** Совет: да, отдельным switch-ем, включённым сразу. Иначе вне Autopilot и Schedules компьютер уснёт, и нажатие на push покажет «Mac is not reachable». Если «нет», пульт честно обещает работу только во время Autopilot и Schedules.
5. **Кнопки Allow и Deny прямо в push — не в первой версии?** Совет: да, позже. Сейчас нажатие открывает карточку, где команда видна целиком, а отказ связи есть где показать.
