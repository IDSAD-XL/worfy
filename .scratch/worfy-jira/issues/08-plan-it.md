# 08: Plan it — из колонки `Can start` в Session, spec и Ticket-ы с ключами

Type: task
Status: open
Blocked by: 16
Source: [spec.md](../spec.md), «Основной путь», 6; «Данные»; «Чужой текст и Masking», 5; «Швы в коде» («Старт Session-а», «Нарезка», «Silent
mode»); «Решения Orchestrator-а»; «Wave-ы», Wave 6

Кто: агент. Глубина review — `high` (чужой текст доходит до обычной Session; таблица с настоящими значениями). Номера строк — по main
`225fe6286`.

**Ticket ждёт Ticket 16**: владелец решает там, продолжать ли Epic после разбора своего Jira epic-а. По коду он стоит на экране Ticket-а 09.

## Что получает человек

«Plan 3 stories» открывает обычную Session, которая пишет `spec.md` из выбранных story и ответов. Человек читает spec и принимает его, потом
он нарезается на Ticket-ы, и у каждого стоит ключ своей story. Остальные story можно взять позже вторым Epic-ом.

## Что строить

### 1. Кнопка и подтверждение

- «Plan N stories» берёт колонку `Can start`. До запуска человек видит список этих story и предложенное имя Epic-а, имя можно изменить.
- Если с Scoping были правки в Jira, их список покажет Ticket 10; здесь место для него не нужно.
- «Plan it now» после одного Triage: опирается только на грубый класс, диапазона нет, и экран так и говорит. Какие story тогда
  входят, spec не говорит; предложение — все, кроме уже взятых.
- Имя Epic-а не может быть ключом Jira (`PROJ-210`, в любом регистре), не занято другим Epic-ом и проходит `EPIC_NAME`. Причина запрета: в
  Silent mode имя Epic-а в commit-е считается следом worfy, и обычный commit команды с этим ключом не прошёл бы.
- Без Profile-а Harness или без входа в Claude Code кнопка неактивна и говорит почему.

### 2. Session

- Новое действие с шаблоном, «Plan Jira epic», среди действий Project-а. Файл настроек без него читается со значением по умолчанию. Session
  открывается так же, как у «Ship ticket»: новый Session Node, Claude Code, шаблон — первое сообщение, в нём путь к `scoping.md`.
- Session получает **только `scoping.md`**: в нём ровно то, что человек видел на экране, и его ответы. Перед запуском файл пишется заново с
  ответами, выбором story и именем Epic-а. К snapshot-у Session не направляют.
- После Ticket-а 15 это ещё не так: в `scoping.md` есть цель и факты, которые Reader взял из Jira, а на экране их нет. Поэтому в подтверждении
  «Plan N stories» стоит раскрывающееся «What the Session gets»: тот самый текст файла, который уйдёт в Session, только для чтения. Он
  показывает и то, что worfy не передал (число текстов, похожих на приказ). Размер epic-а туда не входит: замер Ticket-а 15 показал, что модель его не угадывает.
- Она пишет `spec.md` через `/worfy:to-spec`. Человек читает и принимает. Потом `/worfy:to-tickets` нарезает Ticket-ы. Оба skill-а модель сама
  вызвать не может (`disable-model-invocation`): первый приходит первым сообщением, второй отправляет кнопка «Make Tickets» (ниже).
- Имя Epic-а задаёт сообщение: Session кладёт spec в папку с этим именем. worfy проверяет, что такой Epic появился. Не появился — экран говорит, какое
  имя ждал, и «Make Tickets» не показывает.
- worfy сам не пишет ни `spec.md`, ни Ticket-ы, ни статус (ADR-0002, ADR-0005).

### 3. «Make Tickets»

**Что найдено в коде** (прочитано, в приложении не запущено): worfy может отправить вторую команду сам.

- Каждое сообщение worfy в Session Claude Code уходит как сообщение человека, `origin: { kind: 'human' }` (`src/main/vendors/claude/session.ts:683`).
- Команду, которую модель сама вызвать не может, worfy уже отправляет: «Build» шлёт `/worfy:human-review-setup` первым сообщением
  (`src/main/actions/launch.ts:413`), и у этого skill-а стоит `disable-model-invocation: true`.
- В уже открытую Session worfy пишет в `prFollow` (`:473`): `started` поднимает её, если процесса нет, `send` отправляет или ставит в очередь, `notice`
  говорит человеку, откуда текст.
- Masking имя команды в начале сообщения не трогает (`src/main/agent/session/masking.ts:216`).
- Не проверено одно: команда такого skill-а **не первым** сообщением. Проверь это в приложении до остального кода.

**Что строить:**

- Кнопка «Make Tickets» стоит у плана в виде Jira, когда spec этого Epic-а принят: `acceptedAt` из `epic-status`. До этого там «Accept the spec first».
- По нажатию worfy отправляет `/worfy:to-tickets <путь к spec.md>` в Session этого плана тем же путём, что `prFollow`. Сам worfy без нажатия её не отправляет.
- Session удалена, в архиве или не поднимается — кнопка говорит почему и даёт команду с «Copy»: человек вводит её сам. То же, если проверка в
  приложении не прошла.
- Ticket-ы у Epic-а уже есть — кнопки нет. Второе нажатие, пока первое в очереди, ничего не отправляет.

### 4. Placeholder-ы

- Session получает нужные строки таблицы этого Jira link-а в свою таблицу до первого сообщения. Тогда чат показывает значения, а новый
  секрет не получит уже занятый номер.
- Файлы, которые пишет агент, worfy обратно не раскрывает: `MODEL_LINE` просит оставить placeholder как есть. Значит, placeholder, который
  агент перенёс в `spec.md`, там и останется. Настоящих значений в репозитории быть не должно; prompt просит описать такое место словами.

### 5. Файл плана

- `epics/<id>/plans/<Epic>.json`: story плана и их основа на момент «Plan it», скопированная из `base.json`. Дальше её меняет только
  «Accept» (Ticket 10). Формат с местом для нескольких планов завёл Ticket 09.
- В `link.json` — имя Epic-а и время «Plan it»; в файле плана — id Session-а, для «Make Tickets». Принят ли spec, worfy не хранит: читает `acceptedAt`. Взятая story помечена на экране именем своего Epic-а, второй раз её не взять. Вторая «Plan it» даёт
  второй план и второй Epic.
- Session не открылась — плана нет. Запуск повторяется без следа от первой попытки.

### 6. Skills

- `harness/skills/to-tickets/SKILL.md`: в каждом Ticket-е строка `Jira: PROJ-211` в шапке, если spec назвал story. Новая story из ответа
  строки не имеет: в Jira её нет.
- Там же убрать ветку публикации в чужой tracker (`:63`) и её шаблон: `harness/bin/TICKETS.md:498` говорит, что другого tracker-а нет, а агент по
  этой ветке сам завёл бы задачи в Jira.
- `harness/skills/to-spec/SKILL.md`: если назван путь к `scoping.md`, источник — он. Spec пишется своими словами, с ключами story; `scoping.md` и цитаты в
  репозиторий не копируются.

## Чего здесь нет

- Кнопок «Split» и «Cut scope»: их нет в первой версии. Записи в Jira.
- Напоминания о непросмотренных изменениях перед «Plan it» — Ticket 10. Показа строки `Jira:` — Ticket 07 той же Wave; `TICKETS.md` правит он.

## Где в коде

- `src/main/jira/plan.ts`, `src/shared/ipc/jira-plan.ts` (новые); `src/main/jira/store.ts` (Ticket-ы 01 и 09)
- `src/main/actions/launch.ts` — как «Ship ticket» открывает Session Node, `prFollow` `:437` — как пишет в открытую
- `src/shared/projects/action-templates.ts` — `ACTIONS` `:32`, `LATER_ACTIONS`, шаблоны обоих Harness-ов
- `src/renderer/jira/ScopingPart.tsx` (Ticket-ы 05 и 09)
- `harness/skills/to-tickets/SKILL.md`, `harness/skills/to-spec/SKILL.md`
- Read only: `src/shared/masking/placeholders.ts:219` — `takeOver`; `src/main/masking/store.ts` — `saveTable`; `src/shared/masking/model-line.ts` —
  `MODEL_LINE`; `src/shared/binding/resolve.ts:35` — имя Epic-а; `harness/lib/workflow-traces.cjs:88` — след имени Epic-а
- Правка `harness/` — читай `rules-history.md` Profile-а до начала

## Готово, когда

Каждый test красный без своего изменения.

- [ ] Contract test: «Plan it» открыла одну Session с путём к `scoping.md`; пути к `snapshot.json` в сообщении нет.
- [ ] Component test: «What the Session gets» показывает ровно тот текст, который записан в `scoping.md` перед запуском.
- [ ] Contract test: файл плана хранит основу взятых story; вторая «Plan it» не берёт те же story и даёт второй файл; «Research again» файл
      плана не меняет.
- [ ] Contract test «Make Tickets»: команда ушла в Session плана один раз и только по нажатию; без `acceptedAt` кнопки нет; Session не поднимается —
      текст команды на экране, ничего не отправлено.
- [ ] Команда `/worfy:to-tickets` не первым сообщением проверена в запущенном приложении; что вышло, записано в «Итог».
- [ ] Contract test: Epic с ожидаемым именем не появился — экран называет имя.
- [ ] Contract test: таблица новой Session содержит строки Jira link-а; тот же секрет в сообщении человека получает тот же номер.
- [ ] Contract test: неудачный запуск не оставляет ни плана, ни имени Epic-а в `link.json`.
- [ ] Unit test: имя `PROJ-210`, `proj-210`, занятое имя и имя не по форме отклонены с причиной.
- [ ] Unit test: файл настроек без нового действия читается с его шаблоном; Linked machine старой версии не ломает список.
- [ ] Test skill-ов Harness: в `to-tickets` нет ветки чужого tracker-а, шаблон Ticket-а называет строку `Jira:`.
- [ ] Component test: список story, имя Epic-а, взятые story помечены; снимки в обеих темах посмотрены.
- [ ] В репозиторий Project-а сам worfy ничего не записал.
- [ ] `pnpm lint`, `pnpm typecheck`, `pnpm test` — exit 0; `ci-ok` зелёный на head PR.
