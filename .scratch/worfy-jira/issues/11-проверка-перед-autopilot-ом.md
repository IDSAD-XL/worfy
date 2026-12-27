# 11: Окно старта Autopilot-а говорит о непринятых изменениях в Jira

Type: task
Status: open
Blocked by: 06, 08
Source: [spec.md](../spec.md), «Решено владельцем», 11; «Сбои и границы» («Опрос»); «Швы в коде» («Autopilot»); «Wave-ы», Wave 7

Кто: агент. Глубина review — `medium`. Номера строк — по main `225fe6286`.

## Что получает человек

Он ставит Epic на ночь. Окно старта до запуска говорит, что в Jira поменялись story этого Epic-а, а не утром, когда всё сделано по
старому тексту.

## Что строить

1. При открытии окна worfy один раз перечитывает Jira epic-и, из которых выросли выбранные Epic-и, функцией Ticket-а 06.
2. У чтения короткий предел времени. Jira не ответила — окно открывается всё равно и говорит, на какое время верны сведения. Старт
   это не задерживает.
3. Строка у Epic-а, в котором есть непринятые изменения: сколько их, ключ Jira epic-а и ссылка в вид Jira. Предложение текста: «PROJ-210: 2 changes in
   Jira are not accepted». У очереди из нескольких Epic-ов строка стоит у каждого своего.
4. Непринятое — правка взятой story, которой нет в основе плана. Изменения story, которые этот план не взял, не считаются.
5. Старт не запрещён: человек решает сам. Идущий Run окно не трогает: он идёт до конца по принятому плану.
6. Epic без Jira link-а — окно прежнее, ни одного вызова Jira.
7. Поле в ответе канала **необязательное**: старый worfy на другой Machine его не присылает и не понимает. До Ticket-а 14 клиент Linked machine
   его не получает.

## Чего здесь нет

- Accept, New Ticket и Ignore — Ticket 10 той же Wave; окно только ведёт в вид Jira. Проверки при старте без окна: Schedules в этом Epic-е не меняем.

## Где в коде

- `src/main/autopilot/prepare.ts` — `prepareAutopilot` `:73`, источники `PrepareSources`
- `src/shared/ipc/autopilot-prepare.ts` — `autopilotPrepareAnswerSchema`
- `src/main/ipc/autopilot-prepare.ts` — откуда берутся источники приложения
- `src/renderer/autopilot/StartAutopilotModal.tsx`
- `test/contract/autopilot-prepare.test.ts`
- Read only: `src/main/jira/watch.ts` (Ticket 06), `src/main/jira/plan.ts` (Ticket 08)

## Готово, когда

Каждый test красный без своего изменения.

- [ ] Contract test: изменённая взятая story даёт строку у своего Epic-а; изменение невзятой story — нет.
- [ ] Contract test: Epic без Jira link-а не вызвал Jira ни разу.
- [ ] Contract test: Jira не отвечает — ответ окна пришёл в свой предел, время последнего чтения названо.
- [ ] Contract test: ответ без нового поля (старый worfy) окно читает; клиент Linked machine поля не получает.
- [ ] Component test: строка у нужного Epic-а в очереди из двух; кнопка старта активна; снимки в обеих темах посмотрены.
- [ ] `pnpm lint`, `pnpm typecheck`, `pnpm test` — exit 0; `ci-ok` зелёный на head PR.
