# 04: Assistant действует в Project-ах второй Machine

Type: task
Status: open
Blocked by: 02
Source: [spec.md](../spec.md), «Действия на второй Machine»; «Решено владельцем», 1; «Wave-ы», Wave 3

Кто: агент. Глубина review — `high` (меняется граница 5 ADR-0114: Assistant впервые действует на другой Machine). Номера строк — по main `b794937de`.

## Что получает человек

Пока ничего: пару создаёт Ticket 05. На паре, которую создал test, Assistant на Machine `home` может разбудить Orchestrator-а и продолжить Session на второй
Machine, если та дала Full access. Session-ы второй Machine продолжаются после сброса лимита и тогда, когда `home` спит.

## Что строить

### 1. Кто выполняет

Действие выполняет main **Machine Project-а**. Там стоят все проверки `act()`: пункт показан, режим, Session жива, Project не на паузе, Run не ведёт её,
Limits, не больше шести пробуждений за сутки (`src/main/assistant/actions/closed-list.ts:1-20,61,140,186-204`). Проверки не копируются на `home`.

### 2. Настройки Duties для второй Machine

- `assistantHome.serve`, `project` `write`, вход `{ version, duties, assistantSchedule }`. `duties` — часть `memory.json` без proposals, commitments и
  answers (`withoutSessionPart`, `src/main/assistant/duties/memory.ts`); id переводит `turn` из Ticket-а 02.
- Зовёт `home`: при соединении, при изменении Duties, правил или `assistantSchedule` и когда вторая дала Full access.
- Вторая пишет `duties` в **свой** `memory.json` через новый метод `Duties.replace()`, а `assistantSchedule` — в свой `app-settings.json`. Свои proposals,
  commitments и answers остаются. Поэтому `appDuties()` подменять не нужно.

### 3. Закрытый список на второй Machine

- Пока она «обслуживает пару» (Ticket 01) и приняла настройки, там работает `startClosedList` (`src/main/assistant/actions/app.ts:54`) с автоматическим
  проходом. Связь с `home` для этого не нужна.
- Доступ снижен, пара кончилась, Assistant выключен человеком или переезжает сюда — запуск останавливается.
- `assistantHome.act`, `project` `write`, вход `{ version, action, itemId }`, ответ — `ActionResult`. `action` — только `wake-orchestrator` и
  `continue-session`. Поля для текста нет: его пишет main второй Machine. Действует всегда `assistant`.
- `version` меньше своей — отказ, и вторая шлёт свою запись. Звонит не Machine пары — отказ (функция Ticket-а 02).

### 4. Escalation

Проход на второй Machine не помог — она пишет строку Journal с `outcome: 'escalated'`, а своей модели там нет. `home` видит строку в снимке Ticket-а 02 и зовёт
`escalate` планировщика (`src/main/assistant/wake/planner.ts:156`). Время последней учтённой строки хранится в `partner-items.json`: `handOver` убирает id из
`escalated` после пробуждения (`:242`), и без отметки та же строка будила бы модель снова.

### 5. `worfy-app`: чем пользуется модель

В `src/main/mcp/app-server.ts`:

| Где | Сейчас | В паре |
|---|---|---|
| `ownProject` `:430`, `checkPrepare` `:480` | чужой Project — отказ | Project второй Machine с Full access — можно подготовить Session |
| `refuseLinkedItem` `:457` | пункт другой Machine — отказ | остаётся для третьей Machine и для пары с Read only |
| `projects_list` `:542`, `items_list` `:556` | чужое отдельно, `readOnly: true` | Project-ы и пункты второй Machine в общем списке, с именем Machine и уровнем доступа |
| `item_close` `:757` | свой пункт | пункт второй — отметка Ticket-а 02 |
| `action_run` `:770` | `closedList.act` | пункт второй — `assistantHome.act`; режим проверен здесь и ещё раз там |
| `autopilot-start` `:518`, `schedule_propose` `:842` | свой Project | Project второй Machine — отказ: «Start it on <Machine>» |

Тексты для модели меняются вместе с кодом: `src/main/mcp/agent-instructions-app.md:50-51`, `harness/hooks/rules/assistant.md:78`,
`src/shared/assistant/app-tools.ts:138,140`. Новый текст границы 5 — в spec-е.

### 6. Ловушки

- `startClosedList` второй раз не начинается, пока первый работает: `running !== null` (`actions/app.ts:56`). При переезде сюда «обслуживающий» запуск
  останавливается **до** `startAssistant`, иначе Assistant начнёт без закрытого списка и без escalation.
- `Duties` держит память в процессе (`src/main/assistant/duties/duties.ts:116,131`): записать файл мимо `replace()` недостаточно. `replace()` зовёт `onChange`.
- `appDuties().useWaits` ставит и снимает тот же запуск (`actions/app.ts:73,104`).
- Ядро второй Machine берёт порог «Work stands» из своих Duties (`src/main/assistant/core/app.ts:42`): после `serve` он уже общий. При Read only порог остаётся
  её собственным.
- Счёт шести пробуждений живёт в Journal второй Machine и переживает её перезапуск; `home` его не ведёт.

## Размер

Около 400 строк исходного кода: `serve` и `replace` 110, запуск на второй Machine 80, `act` и escalation 90, `worfy-app` 120.

## Чего здесь нет

- Start подготовленной Session из окна — Ticket 03. Чтения конца Session, workflow, PR и Run-ов — Ticket 06.
- Start Autopilot и карточек Schedule на второй Machine: их подтверждение `local` и открылось бы на чужом экране.

## Где в коде

- `src/shared/ipc/assistant-home-acts.ts`, `src/main/ipc/assistant-home-acts.ts`, `src/main/assistant/home/serve.ts` (новые)
- `src/main/assistant/actions/app.ts`, `src/main/assistant/duties/duties.ts`, `src/main/assistant/home/partner-items.ts`
- `src/main/mcp/app-server.ts`, `src/shared/assistant/app-tools.ts`, `src/main/mcp/agent-instructions-app.md`, `harness/hooks/rules/assistant.md`
- `test/unit/link-access.test.ts`, `test/contract/assistant-two-machines.test.ts` (`:121` и `:219` утверждают прежнюю границу: перепиши их, а не удаляй)
- Ticket 03 той же Wave правит `window/` и `src/renderer/`: их не трогай.

## Готово, когда

Каждый test красный без своего изменения; в «Итог» — какой mutant это показал. Папки Project-ов — из `mkdtemp`, `platform` не подменяется; test ждёт
состояние, а не время.

- [ ] Contract test: Full access — действие выполнено на второй Machine один раз, текст написал её main, строка Journal у неё.
- [ ] Contract test: Read only, Off, меньшая `version` и третья Machine — отказ в main второй Machine; в Session ничего не ушло.
- [ ] Contract test: связи с `home` нет — Session второй Machine после сброса лимита продолжена один раз; escalation разбудила модель после соединения один раз.
- [ ] Contract test: доступ снижен до Read only — проход остановлен без перезапуска; вернули Full access — снова идёт.
- [ ] Contract test: режим `ask` сам не выполняется; лишнее поле в `act` отклонено схемой; седьмое пробуждение за сутки отклонено.
- [ ] Contract test: `serve` изменил Duties второй Machine сразу, её proposals и commitments прежние; переезд на неё начал Assistant с закрытым списком.
- [ ] Contract test `worfy-app`: `action_run` и `proposal_create` с Prepare проходят для Project-а второй Machine при Full access и отклонены при Read only;
      Autopilot и Schedule отклонены с причиной.
- [ ] Тексты для модели не говорят больше, что Project-ы другой Machine всегда только для чтения; test на этот текст есть.
- [ ] `link-access.test.ts`: `serve` и `act` — `write`, поимённо.
- [ ] `pnpm lint`, `pnpm typecheck`, `pnpm test` — exit 0.
- [ ] `ci-ok` зелёный на head PR.
