# 08: Plan it — из колонки `Can start` в Session, spec и Ticket-ы с ключами

Type: task
Status: open
Blocked by: 09
Source: [spec.md](../spec.md), «Основной путь», 6; «Данные»; «Чужой текст и Masking», 5; «Швы в коде» («Старт Session-а», «Нарезка», «Silent
mode»); «Wave-ы», Wave 5

Кто: агент. Глубина review — `high` (чужой текст доходит до обычной Session; таблица с настоящими значениями). Номера строк — по main
`225fe6286`.

**После Wave 4 — остановка.** Ticket берут, если экран разбора изменил решение человека или дал вопрос, о котором он не подумал.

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
- Она пишет `spec.md` через `/worfy:to-spec`. Человек читает и принимает. Потом `/worfy:to-tickets` нарезает Ticket-ы. Оба skill-а может
  вызвать только человек (`disable-model-invocation`): первый приходит первым сообщением, о втором Session напоминает в конце.
- worfy сам не пишет ни `spec.md`, ни Ticket-ы, ни статус (ADR-0002, ADR-0005).

### 3. Placeholder-ы

- Session получает нужные строки таблицы этого Jira link-а в свою таблицу до первого сообщения. Тогда чат показывает значения, а новый
  секрет не получит уже занятый номер.
- Файлы, которые пишет агент, worfy обратно не раскрывает: `MODEL_LINE` просит оставить placeholder как есть. Значит, placeholder, который
  агент перенёс в `spec.md`, там и останется. Настоящих значений в репозитории быть не должно; prompt просит описать такое место словами.

### 4. Файл плана

- `epics/<id>/plans/<Epic>.json`: story плана и их основа на момент «Plan it», скопированная из `base.json`. Дальше её меняет только
  «Accept» (Ticket 10). Формат с местом для нескольких планов завёл Ticket 09.
- В `link.json` — имя Epic-а и время. Взятая story помечена на экране именем своего Epic-а, второй раз её не взять. Вторая «Plan it» даёт
  второй план и второй Epic.
- Session не открылась — плана нет. Запуск повторяется без следа от первой попытки.

### 5. Skills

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
- `src/main/actions/launch.ts` — как «Ship ticket» открывает Session Node
- `src/shared/projects/action-templates.ts` — `ACTIONS` `:32`, `LATER_ACTIONS`, шаблоны обоих Harness-ов
- `src/renderer/jira/ScopingPart.tsx` (Ticket-ы 05 и 09)
- `harness/skills/to-tickets/SKILL.md`, `harness/skills/to-spec/SKILL.md`
- Read only: `src/shared/masking/placeholders.ts:219` — `takeOver`; `src/main/masking/store.ts` — `saveTable`; `src/shared/masking/model-line.ts` —
  `MODEL_LINE`; `src/shared/binding/resolve.ts:35` — имя Epic-а; `harness/lib/workflow-traces.cjs:88` — след имени Epic-а
- Правка `harness/` — читай `rules-history.md` Profile-а до начала

## Готово, когда

Каждый test красный без своего изменения.

- [ ] Contract test: «Plan it» открыла одну Session с путём к `scoping.md`; пути к `snapshot.json` в сообщении нет.
- [ ] Contract test: файл плана хранит основу взятых story; вторая «Plan it» не берёт те же story и даёт второй файл; «Research again» файл
      плана не меняет.
- [ ] Contract test: таблица новой Session содержит строки Jira link-а; тот же секрет в сообщении человека получает тот же номер.
- [ ] Contract test: неудачный запуск не оставляет ни плана, ни имени Epic-а в `link.json`.
- [ ] Unit test: имя `PROJ-210`, `proj-210`, занятое имя и имя не по форме отклонены с причиной.
- [ ] Unit test: файл настроек без нового действия читается с его шаблоном; Linked machine старой версии не ломает список.
- [ ] Test skill-ов Harness: в `to-tickets` нет ветки чужого tracker-а, шаблон Ticket-а называет строку `Jira:`.
- [ ] Component test: список story, имя Epic-а, взятые story помечены; снимки в обеих темах посмотрены.
- [ ] В репозиторий Project-а сам worfy ничего не записал.
- [ ] `pnpm lint`, `pnpm typecheck`, `pnpm test` — exit 0; `ci-ok` зелёный на head PR.
