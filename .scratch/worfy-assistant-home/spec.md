# worfy-assistant-home: один Assistant на два компьютера

Status: accepted 2026-12-27
Critic: [critic-2026-12-27.md](critic-2026-12-27.md) — Split, applied: переезд без связи убран из первой версии; «человек включил» и «работает на этой
Machine» — два разных значения; отметка на пункте другой Machine может не пройти, и срок Snooze хранится до подтверждения.
Source: Epic [worfy-assistant](../worfy-assistant/spec.md), решение владельца 6 («у каждой Machine свой Assistant») этот Epic заменяет;
[ADR-0114](../../docs/adr/0114-assistant-app-session.md) (Assistant как Session приложения и его шесть границ);
[ADR-0066](../../docs/adr/0066-read-only-access-for-a-linked-machine.md) (что доступно Linked machine);
[ADR-0079](../../docs/adr/0079-link-machines-announce-accepted-messages.md) (какие сообщения связи принимает Machine).
Номера строк сверены с main `b794937de` 2026-12-27.
Ticket-ы: Epic `worfy-assistant-home`, `issues/01`–`issues/07`. Шапка — `Type:` / `Status:` / `Blocked by:` / `Source:`. Порядок — раздел «Wave-ы»;
короткую таблицу «Waves» под ним читает команда `wave N of epic worfy-assistant-home`.

## Зачем и для кого

У человека два связанных компьютера, например Mac и PC. Сейчас на каждом свой Assistant. Если включить оба, они дважды читают Slack и Jira и дважды тратят
лимит. Если включить один, он не помогает с Project-ами другого.

После Epic-а:

- У двух связанных компьютеров один Assistant. В Settings → Assistant видно, где он работает; «Run here» переносит его.
- На обоих видно одно и то же: чат, список того, что ждёт, с работающими кнопками, Summary, Journal, настройки.
- Он следит за Project-ами обоих. Slack и Jira проверяются один раз, лимит тратится один раз.
- Правила, память, расписание проверок и отложенное переезжают вместе с ним.
- Уведомление показывает один компьютер: тот, которым человек пользовался последним.
- Выбранный компьютер спит или без сети — на другом стоит «Assistant is on PC, offline» и список того, что ждёт на нём самом, с кнопкой Open.
  При Full access его Session-ы и тогда продолжаются после сброса лимита.

**Чего нет в первой версии:**

- Переноса, пока компьютеры не видят друг друга. Если PC пропал совсем: Settings → Linked machines → Remove, затем включить Assistant здесь.
- Слияния двух наборов правил. Общим становится Assistant того компьютера, где нажали «Use one for both».
- Продолжения того же разговора: сообщения в окне остаются, но модель после переноса помнит только свои заметки.
- Изменения настроек с другого компьютера (видны, меняются там, где Assistant работает), запуска Autopilot и Schedule на другом, трёх компьютеров.

Совет в Guide: выбирать компьютер, который не спит и где в claude.ai подключены нужные Slack и Jira. Платит его вход Claude.

## Решено владельцем, здесь не обсуждается

Ответы 2026-12-27:

1. **Assistant действует в Project-ах второй Machine, если та дала Full access**, с теми же подтверждениями, что сейчас. При Read only он только смотрит.
2. **Переезд — только когда обе Machine на связи.** Пока выбранная недоступна, на другой нет чата, проверок Slack и Jira и кнопок, кроме Open.

## Слова

- **Machine Assistant-а** — та из двух, где он работает. В коде — `home`.
- **Вторая Machine** — другая из двух. В коде — `partner`.
- **Пара** — две Linked machine с одним Assistant-ом.
- **Запись** — файл `assistant/home.json`, ответ на вопрос «где работает Assistant». Он есть на обеих Machine.
- **Набор** — то, что переезжает: таблица ниже.

## Состояние сегодня и при переезде

Переезд обратно идёт так же, как туда.

| Состояние | Где лежит | При переезде |
|---|---|---|
| Пункты Project-а | `<Project data folder>/assistant-items.json` (`docs/adr/0005:82`) | остаются на Machine Project-а |
| Пункты без Project-а: Limits, Health | `assistant/items.json` | остаются; на другой Machine не видны |
| Duties, правила, счётчики, proposals, commitments, answers | `assistant/memory.json` (`src/main/assistant/duties/memory.ts:97-109`) | переезжает |
| Сроки Snooze, оценки, 200 сообщений, показанные карточки и уведомления, Summary | `assistant/window.json` (`src/main/assistant/window/store.ts:26-53`) | переезжает |
| Что отдано модели: `delivered`, `escalated` | `assistant/wake.json` (`src/main/assistant/wake/planner.ts:61-63`) | переезжает |
| Отметки проверок | `assistant-check-marks.json` (`src/main/assistant/schedule/app.ts:17`) | Slack и Jira переезжают, `main-ci` остаётся |
| Лимит пробуждений в день, work hours, выбор проверок | `app-settings.json`: `assistant.dailyWakeLimit`, `assistantSchedule` | переезжает |
| `inWindow`, `systemNotices` | `app-settings.json`, `assistant` | остаётся: выбор этого экрана |
| Journal, 14 дней | `assistant/journal.json` (`src/main/assistant/actions/journal.ts`) | остаётся; вкладка показывает обе части |
| Расход и число пробуждений за день | `assistant/usage.json` (`src/main/assistant/budget/ledger.ts`) | остаётся: платил вход этой Machine |
| Session чата | `assistant/chat.json` и transcript (`src/main/assistant/session/chat-store.ts`) | не переезжает; на старой `conversation` очищается |
| Знакомство | `assistant/intro.json` | не переезжает, при переезде не показывается |
| `assistantRules` | `<Project data folder>/settings.json` (`docs/adr/0005:100`) | остаётся у Project-а |

**Id.** Id Project-а — имя папки и hash её пути (`src/main/projects/store.ts:93-94`), на двух Machine он может совпасть. Чужой Project пишется
`<machineId>/<projectId>`, чужой пункт — `<machineId>/<digest>`: id пункта может содержать текст источника (`src/main/assistant/window/view.ts:523-548`).
Переводит одна чистая функция `turn` — и набор, и экран.

**Прежний набор второй Machine** при создании пары копируется в `assistant/before-pair/` и не удаляется.

## Кто держит выбор

### Запись

`assistant/home.json` на обеих Machine: `{ partner, home, on, version }`. **Новую запись пишет только Machine Assistant-а** и каждый раз увеличивает
`version` на 1. Без связи запись второй Machine не могла устареть так, чтобы Assistant начал работать дважды: разрешить ей работать может только сама
`home`. Поэтому при старте ждать связи не нужно.

Запись ходит в service message `assistant-home` при соединении и при изменении, только Machine, чей `hello.accepts` его назвал. От уровня доступа это не
зависит. Правила приёма, таблица «кто что читает» и ловушки — в Ticket-е 01.

### Два значения

- **Включён** — человек включил Assistant. Лежит в записи, `on`; переезжает с ней.
- **Работает здесь** — включён, и `home` — эта Machine. Лежит в `assistant.on` файла `app-settings.json`; вне пары это то же, что сегодня. Оно хранится, а
  не только вычисляется, ради отката: старый worfy записи не знает и читает `assistant.on`.
- Третье вычисляется: **обслуживает пару** — включён, `home` — другая Machine, и она имеет здесь Full access.

### Создание пары и переезд

**«Use one for both».** Его нажимают там, чей Assistant становится общим. Эта Machine зовёт на второй `assistantHome.join`; согласие второй — её Full
access. Вторая копирует свой набор в сторону, пишет запись, останавливает свой Assistant и отвечает. Затем запись пишет первая.

**Переезд.** Начать можно с любой Machine; «Run here» на второй зовёт `assistantHome.yield` на `home`.
1. `home` проверяет, что вторая на связи и может прочитать набор (Read only или Full access). Нет — отказ с причиной, ничего не изменилось.
2. `home` останавливает Assistant и пишет запись: `home` — вторая, `version + 1`.
3. Вторая узнаёт запись, читает набор (`assistantHome.set`), пишет файлы и `assistant.on`, **последней — запись**, и начинает.

«Separate…» — тоже только при связи: обе удаляют запись, Assistant остаётся там, где работал.

### Сравнение способов

| Способ | Плюс | Минус | Итог |
|---|---|---|---|
| Переезд в любое время, побеждает больший номер | работает и без связи | Machine, спавшая во время щелчка, после сна снова работает; нужны копия набора и разбор двух щелчков | позже, если понадобится |
| Lease, который вторая Machine продлевает | двух работающих нет | вторая уснула — Assistant встал | нет |
| **Переезд только при связи** | старая всегда останавливается первой; при старте не о чем спрашивать | пока `home` недоступна, перенести нельзя | **выбран** |

### Что это гарантирует

1. **Двух работающих нет.** Работает только `home` своей записи. Другую `home` назначает только нынешняя, и останавливается до того, как та узнает.
2. **В одном Project-е действует одна сторона.** Действие выполняет main его Machine; чужой вызов он берёт только от `home` своей записи с той же
   `version`.

Два исключения, оба до первого соединения или обновления: восстановлена старая папка данных; на второй Machine откатили worfy и там включили Assistant
вручную. Первое исправляет обмен записями, второе — старт новой версии.

### Случаи

| Случай | Что будет |
|---|---|
| Два щелчка сразу на двух Machine | в паре возможен один переезд — на другую. `yield` несёт `version`; второй щелчок видит новую и ничего не делает |
| Связь пропала до записи | ничего не переехало |
| Связь или worfy пропали после записи, набор не прочитан | не работает никто: «Moving to PC. It continues when PC is connected». При соединении — шаг 3 |
| Сбой новой Machine посреди шага 3 | её запись ещё прежняя, поэтому при старте `assistant.on` снова `false`; при соединении шаг 3 заново |
| Старт, когда другая недоступна | работает по своей записи, сразу |
| Ответ на `join` потерян | первая остаётся без пары; при соединении её `null` снимает запись второй. Assistant второй выключен, щелчок повторяют |
| Старый worfy на второй | выбор неактивен: «Update worfy on PC» |
| Remove связи | обе удаляют запись (вторая — когда узнает); на второй Assistant выключен, включается там же |
| Третья связанная Machine | в пару не входит и видит Project-ы как сегодня |

После Remove Assistant на второй Machine начинает с Duties и правил, которые она получила последними, и со своими прежними чатом и заметками.

## Пункты второй Machine

Ядро внимания остаётся на каждой Machine: оно слушает её Session-ы и Run-ы и работает и при выключенном Assistant-е (`src/main/assistant/core/app.ts:29`).
`home` читает снимок готовых пунктов второй: `assistantHome.items`, а событие `itemsChanged` значит «прочитай снова». Не уходят Project-ы `localOnly` и
пункты без Project-а.

`home/joined-core.ts` соединяет своё ядро и снимок под формой `WindowCore` (`src/main/assistant/window/view.ts:93-97`). Снимок лежит в
`assistant/partner-items.json`, поэтому без связи пункты остаются в списке: приглушены и модель не будят. Иначе планировщик стёр бы их `delivered`
(`planner.ts:229-242`), и каждое соединение будило бы модель заново.

**Отметка может не пройти.** Снимок меняется только после подтверждения Machine Project-а. Срок Snooze пишется до отметки и живёт, пока та не
подтверждена. Щелчок без связи отвечает причиной. Пункт `snoozed` без срока возвращается в список сам. Точные правила — в Ticket-е 02.

## Действия на второй Machine

Действие выполняет main Machine Project-а. Там уже есть все проверки (`src/main/assistant/actions/closed-list.ts:61,140,186-204`), и автоматический проход
следит за Session рядом с собой (`src/main/assistant/actions/auto.ts:54-101`). `home` передаёт второй Duties, правила и `assistantSchedule`; вторая пишет их
в свои `memory.json` и `app-settings.json`. Поэтому закрытый список и проверка CI работают там и тогда, когда `home` спит.

| Что | Канал | Full access | Read only |
|---|---|---|---|
| Разбудить Orchestrator-а, продолжить Session | новый `assistantHome.act` | да | нет |
| Dismiss, Snooze, Wake now | новый `assistantHome.mark` | да | нет |
| Prepare | `sessions.new` (`src/shared/ipc/sessions.ts:146`), `agent.send` (`src/shared/ipc/agent.ts:117`) | после Start, текст виден | нет |
| Конец Session, workflow, PR, Run-ы | новый `assistantHome.read` | да | да |
| CI основной ветки | на Machine Project-а, её входом gh | да | нет |
| Start Autopilot | подтверждение `local` (`src/shared/ipc/autopilot-confirm.ts:47-69`) | отказ, есть Open | отказ |
| Карточка Schedule | создание и Accept `local` (`src/shared/ipc/schedules.ts:48-71`) | отказ | отказ |
| Acceptance | `acceptance.get` (`src/shared/ipc/acceptance.ts:128`) | чтение, как сегодня | чтение |

**Шесть границ ADR-0114.** 1–4 и 6 не меняются. Закрытый список не растёт: в `act` только имя действия и id пункта, текст пишет main второй Machine.
**Граница 5, новый текст:** «В Project-ах второй Machine Assistant действует, только если он у этих двух Machine общий и та дала Full access. Режимы,
закрытый список и подтверждения те же, проверяет и выполняет их main той Machine. Иначе он их только читает».

## Окно на второй Machine

`assistant.*` остаются `local` (`src/shared/ipc/assistant.ts:23-168`): окно говорит со своим main, а тот передаёт дальше.

| Новый канал | Уровень | Файл контракта | Ticket |
|---|---|---|---|
| `assistantHome.items`, `.itemsChanged` | `project` `read` | `src/shared/ipc/assistant-home.ts` | 02 |
| `assistantHome.mark` | `project` `write` | тот же | 02 |
| `assistantHome.open`, `.changed` | `read` | `src/shared/ipc/assistant-home-view.ts` | 03 |
| `assistantHome.do` | `write` | тот же | 03 |
| `assistantHome.serve`, `.act` | `write` | `src/shared/ipc/assistant-home-acts.ts` | 04 |
| `assistantHome.join`, `.yield`, `.separate` | `write` | `src/shared/ipc/assistant-home-move.ts` | 05 |
| `assistantHome.set`, `.settings` | `read` | тот же | 05 |
| `assistantHome.read` | `read` | `src/shared/ipc/assistant-home-acts.ts` | 06 |
| `assistantHome.tell` | `read` | `src/shared/ipc/assistant-home-view.ts` | 07 |

**Handler каждого канала сначала проверяет, что звонит Machine пары.** Любой другой Linked machine он отказывает и при Full access: в чате есть тексты Slack
и Jira. Единственное исключение — `join`: пары ещё нет.

**Доступ, который `home` дала второй:** Full access — кнопки работают; Read only — неактивны, tooltip говорит почему; Off — «Assistant is on PC. Turn
on access there: Settings → Linked machines».

**Связь.** Обрыв до 10 секунд вызов пережидает (`src/main/link/event-stream.ts:26`), ответа ждёт 30 секунд; потерянная запись не повторяется
(`src/main/link/remote-calls.ts:215-256`). Кнопка занята, затем toast с причиной.

**Уведомление** показывает компьютер, у которого меньше время без ввода. Решает `home`, показ всегда не больше одного (Ticket 07).

## Masking и учётные записи

- Тексты пунктов второй Machine закрывает она сама, как `assistant.waiting` сегодня (`src/main/ipc/assistant.ts`, `linkedAnswer`). Модель видит
  placeholder-ы. Свои пункты модель читает как сегодня, через `redactSecrets` (`src/main/mcp/app-server.ts:276`).
- Экран для второй: пункты, Journal и карточки — по правилам их Project-а. Чат к Project-у не привязан и идёт через `redactSecrets`: имя, которое модель сама
  написала, вторая Machine увидит. ADR-0129 говорит об этом прямо.
- Набор идёт без Masking. Токенов в нём нет; правило может содержать заголовок пункта.
- Пробуждения, чат, Slack, Jira и Summary платит вход Claude на `home`. Продолженная Session — учётная запись её Project-а
  (`src/main/assistant/actions/app.ts:60`).

## Решения Orchestrator-а

| Решение | Причина |
|---|---|
| Запись меняет только `home` | при старте не нужна связь, двух работающих нет |
| Общим становится Assistant той Machine, где нажали | диалогу не нужен второй вопрос |
| Старая останавливается до чтения набора | два работающих хуже короткого перерыва |
| «Separate…» только при связи | иначе после соединения пришлось бы разбирать две версии пары |
| Duties второй Machine — копия в её же файле | не нужна подмена `appDuties()`; после Remove правила уже там |
| Закрытый список на второй идёт и без `home` | иначе пара хуже двух отдельных Assistant-ов |
| Настройки со второй Machine только видны | Apply на карточке чата работает на обеих; остальное позже |
| Лимит пробуждений в день переезда считается заново | точность не стоит обмена журналами |
| Чтение Session, workflow, PR и Run-ов — один канал `assistantHome.read` | готовые каналы окна подписывают (`workflow.open`) или дают другую форму (`runs.open`) |

## ADR

- **Новый 0129** «Один Assistant на пару Machine»: запись, которую пишет только `home`; два значения; переезд только при связи; действия через main
  Machine Project-а; что в чате не закрыто Masking. Номер занят — следующий свободный.
- **Amendment-ы:** 0114 — пункт 8 «Две машины» (`:108-109`) и граница 5 (`:80`); 0005 (что где хранится) — `home.json`, `partner-items.json`, `before-pair/`;
  0066 — каналы `assistantHome.*` и условие «только Machine пары».

## Как проверяем

Без второго компьютера, в CI. `test/contract/assistant-two-machines.test.ts` соединяет две Machine без сети через настоящий adapter связи;
`test/contract/link-bench.ts` поднимает несколько link service в одном процессе. e2e — две сборки на одном Mac: у каждой своя папка данных, для worfy это
две Machine.

Правила для каждого test-а Epic-а:

- **Папка Project-а настоящая**, из `mkdtemp`, и `platform` не подменяется. Придуманный путь вроде `/repo` вместе с `platform: 'linux'` на Windows runner-е
  не абсолютный, и test там красный.
- Test **ждёт состояние** (`vi.waitFor`, событие), а не время. Часы Assistant-а подставные: `now` уже передаётся в каждый модуль.
- Каждый новый канал стоит в таблице `test/unit/link-access.test.ts`: в списке `read` или `write` (`:612-631`) и поимённо рядом с test-ом Assistant-а (`:173`).
- UI — только из своих компонентов: `src/renderer/theme/`, `src/renderer/theme/kit/`, `SettingRow` и `SettingSwitch`. Нативных select, checkbox и radio нет.
- Каждый test красный без своего изменения; в «Итог» Ticket-а — какой mutant это показал.

## Wave-ы

Размер: S — до 100 строк исходного кода, M — 100–300, L — 300–1000. Число строк — оценка без test-ов, не измерение. До Ticket-а 05 пару создать нельзя:
каждый merge до него ничего не меняет для человека.

| Wave | Ticket | Что получает человек | Размер | Blocked by |
|---|---|---|---|---|
| 1 | **01 Запись и два значения** | ничего; Assistant работает как раньше | M, около 300 | — |
| 2 | **02 Пункты обеих Machine и отметки** | ничего | L, около 450 | 01 |
| 3 | **03 Один экран на обеих** | ничего | L, около 400 | 02 |
| 3 | **04 Действия на второй Machine** | ничего | L, около 400 | 02 |
| 4 | **05 Выбор и переезд** | «Use one for both…», «Run here», «Separate…» — функция появляется здесь | L, около 450 | 03, 04 |
| 4 | **06 Чтение Session-ов второй Machine** | ответ, почему стоит Session на другом компьютере | M, около 150 | 04 |
| 5 | **07 Одно уведомление, страницы и приёмка** | уведомление там, где человек; Guide | M, около 120 | 05, 06 |

03 и 04 делят только `test/unit/link-access.test.ts`; 05 и 06 — тоже.

## Waves

Те же Wave-ы, что в таблице выше, в форме, которую читает worfy (`src/shared/workflow/wave-plan.ts`).

| Wave | Tickets | Why |
|---|---|---|
| 1 | 01 | блокеров нет; на записи стоит всё |
| 2 | 02 | после 01 |
| 3 | 03, 04 | после 02 |
| 4 | 05, 06 | 05 после 03, 04; 06 после 04 |
| 5 | 07 | после 05, 06 |

## Потом, не в этом Epic-е

- **Перенос без связи.** Нужны: копия набора на второй Machine, обновляемая при изменениях; вопрос другой Machine или ожидание после каждого старта и сна;
  порядок двух записей с одним номером; диалог о том, что до связи работают двое.
- Изменение настроек с любой Machine; Autopilot и Schedule на второй; Session-ы, Limits и Health второй в Summary; больше двух Machine; свои значения вместо
  placeholder-ов на своих пунктах.

## Риски

| Риск | Что делаем |
|---|---|
| Не работает никто, если связь пропала сразу после записи о переезде | экран говорит об этом; при соединении переезд доходит сам |
| Две Machine с разными новыми версиями worfy | незнакомое значение не ломает окно, строка говорит, какую Machine обновить (Ticket 03) |
| На второй Machine другой claude.ai, а отметки проверок переехали | назовёт ли connector учётную запись, не проверено; Guide советует, что проверить |
| Размер экрана по связи не измерен | измерить в Ticket-е 03; велик — отдавать чат отдельно |

## Открытые вопросы владельцу

Нет.
