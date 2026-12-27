# 02: Пункты обеих Machine в одном списке и отметка, которая может не пройти

Type: task
Status: open
Blocked by: 01
Source: [spec.md](../spec.md), «Пункты второй Machine»; «Состояние сегодня и при переезде» («Id»); «Masking и учётные записи»; «Wave-ы», Wave 2

Кто: агент. Глубина review — `high` (тексты уходят на другую Machine; потерянный срок Snooze — потерянный пункт). Номера строк — по main `b794937de`.

## Что получает человек

Ничего нового: пару ещё нельзя создать. На паре, которую создал test, Machine Assistant-а (`home`) видит в одном списке пункты своих Project-ов и
Project-ов второй Machine (`partner`). Snooze и Dismiss на чужом пункте либо срабатывают, либо говорят, почему нет.

## Что строить

### 1. Каналы

| Канал | Пометка | Ответ |
|---|---|---|
| `assistantHome.items` | `project` `read` | `{ readAt, projects, items, rules, journal }` |
| `assistantHome.itemsChanged` | событие, `project` `read` | пусто: «прочитай снова» |
| `assistantHome.mark` | `project` `write` | вход `{ itemId, from, to }`, ответ `{ state }` |

- Handler первым делом проверяет, что звонит `partner` записи Ticket-а 01 (`LinkSender.machineId`, `src/main/link/ipc-adapter.ts:91`). Другой Linked machine
  — отказ и при Full access. Общая функция: её возьмут все каналы Epic-а.
- `projects` — id и имя; без `localOnly`. `items` — пункты этих Project-ов в форме `AttentionItem` (`src/shared/assistant/attention.ts`), в любом состоянии,
  какие ещё держит ядро. Пункты без Project-а не уходят.
- Id пункта — digest, как в `waiting()` (`src/main/assistant/window/view.ts:546`). `revision` — тоже digest: у Health в ней текст проверки
  (`src/main/assistant/core/sources.ts:394`).
- `text`, `whole`, `subject.label`, `pr.title` и `message` закрывает Machine Project-а так же, как `assistant.waiting`: `linkedAnswer` и `maskedQuote`
  (`src/main/agent/client-events.ts:175,216`). Строка, обрезанная для списка, закрывается целиком и режется снова (`view.ts:535-540`).
- `rules` — `assistantRules` этих Project-ов; `journal` — строки Journal за 14 дней об их пунктах; тексты закрыты так же.

### 2. Id: функция `turn`

Чистая функция переводит данные с точки зрения одной Machine на точку зрения другой: свой id Project-а `x` становится `<machineId>/x`, а `<id другой>/x` — `x`.
Для пунктов то же с digest; обратно digest ищется среди своих пунктов, не найден — запись отбрасывается. Что она переводит:

- `memory.json`: `duties[].projects`, `rules[].projectId`, ключи `items`, `proposals[].item` и `prepare.projectId`;
- `window.json`: `snoozes` (`itemId`, `scope`, `revision`), ключи `ratings` вида `item:<id>` и `counted.item`, `card.told`, `notices.told`;
- `wake.json`: ключи `delivered` и `pendingSince`, `escalated`;
- экран (Ticket 03): `projectId`, id пунктов и цели Open.

Если `revision` срока Snooze не совпала ни с одним своим пунктом, срок считается наступившим.

### 3. Общее ядро

- `joined-core.ts` даёт форму `WindowCore` (`view.ts:93-97`) поверх своего ядра и последнего снимка. Вне пары это просто своё ядро.
- Рядом — список Project-ов: свои и `partner`-а, чужие с именем Machine. Его берут раздел (`src/main/assistant/window/app.ts:95`), планировщик
  (`src/main/assistant/wake/app.ts:34`), Session (`src/main/assistant/session/app.ts:93`) и `Duties` (`src/main/assistant/duties/app.ts:29-30`: `projects` и
  `projectRules`). Закрытый список (`src/main/assistant/actions/app.ts:64`) берёт только свои.
- Снимок хранится в `assistant/partner-items.json` и читается при старте. Чтение — при соединении и по `itemsChanged`, не чаще раза в секунду, последнее побеждает.
- **Без связи** пункты снимка остаются в `items()`, но отмечены как недоступные: раздел показывает их приглушённо, планировщик их не берёт в `visible`.
- `LinkedWaits` (`src/main/assistant/window/linked.ts`) не спрашивает Machine своей пары: иначе её пункты стоят дважды. Третью Machine — спрашивает.

### 4. Отметка может не пройти

`WindowCore.mark` получает ответ: своё ядро отвечает сразу, чужое — Promise, который отклоняется с причиной.

1. **Снимок меняется только после подтверждения** Machine Project-а.
2. Отметка несёт ожидаемое состояние `from`. Пункт уже в другом состоянии — ничего не меняется, в ответе настоящее. Поэтому повтор безопасен.
3. **Срок кончился.** `tick()` ставит `new`, но срок удаляет, только когда пункт больше не `snoozed`. Не прошло — следующая попытка через минуту, тем же `tick()`.
4. **Щелчок Snooze.** Сначала срок с пометкой `unconfirmed`, потом отметка.
   - Подтверждено — пометка снята.
   - Отказ или связи не было — срок удалён, щелчок отвечает причиной.
   - Ответ потерян — щелчок отвечает причиной, срок остаётся `unconfirmed`. Решает первый снимок новее отметки: пункт `snoozed` — срок остаётся, иначе удаляется.
5. **Dismiss и Wake now** меняют счётчики Duty (`react`) и сроки только после подтверждения. **Open** открывает всегда; его отметка `seen` может не пройти
   молча.
6. **Пункт `snoozed` без срока** `tick()` возвращает в `new`. Так возвращаются отложенные при создании пары и после её конца.
7. На второй Machine пары `tick()` не идёт: сроки ведёт `home`, и правило 6 вернуло бы там всё отложенное. Его зовут из двух мест: раз в минуту
   (`src/main/assistant/window/app.ts:177-179`) и на каждое изменение ядра (`watch()` в `view.ts`).

### 5. Ловушки

- `tick()` сегодня ставит отметку и в том же проходе удаляет срок (`view.ts:620-634`); он же удаляет срок пункта, который ещё не `snoozed` (`:629`). Без
  `unconfirmed` срок пропал бы между щелчком и ответом.
- `handOver` оставляет в `delivered` только id, которые есть сейчас (`src/main/assistant/wake/planner.ts:229-242`). Исчезни пункты без связи — каждое
  соединение будило бы модель заново. Так же чистятся отметки карточек и уведомлений (`view.ts:366-392`).
- `escalate` и `pending` смотрят на `state === 'new'` и `events` (`planner.ts:156-185`): в снимке нужны оба.
- Запись по связи не повторяется сама (`src/main/link/remote-calls.ts:215-256`). Повтор здесь — только `tick()`, и только потому, что есть `from`.

## Размер

Около 450 строк исходного кода: каналы и ответ 130, `turn` 90, общее ядро и снимок 130, отметки 100.

## Чего здесь нет

- Экрана на второй Machine — Ticket 03. Действий и настроек Duties для неё — Ticket 04. Limits и Health второй Machine — не в этом Epic-е.
- `assistant.waiting` не меняется.

## Где в коде

- `src/shared/ipc/assistant-home.ts`, `src/main/ipc/assistant-home.ts` (новые)
- `src/main/assistant/home/ids.ts`, `joined-core.ts`, `partner-items.ts`, `caller.ts` (новые)
- `src/main/assistant/window/view.ts`, `window/store.ts` (`unconfirmed`), `window/app.ts`, `window/linked.ts`
- `src/main/assistant/wake/app.ts`, `src/main/assistant/session/app.ts`, `src/main/assistant/duties/app.ts`
- `test/unit/link-access.test.ts`, `test/contract/assistant-two-machines.test.ts`

## Готово, когда

Каждый test красный без своего изменения; в «Итог» — какой mutant это показал. Папки Project-ов — из `mkdtemp`, `platform` не подменяется; test ждёт
состояние, а не время.

- [ ] Contract test: **Snooze кончился, пока связи нет.** Срок цел после нескольких `tick()`; после соединения пункт стал `new` ровно один раз, срок удалён.
- [ ] Contract test: Snooze и Dismiss без связи отвечают причиной; пункт, срок и счётчики прежние.
- [ ] Contract test: ответ на Snooze потерян. Отметка прошла — срок остался; не прошла — срок удалён.
- [ ] Contract test: пункт `snoozed` без срока возвращается; на второй Machine пары `tick()` его не трогает.
- [ ] Contract test: связь пропала и вернулась — прежние пункты модель не будят, отметки карточек целы, новый пункт будит один раз.
- [ ] Unit test: `turn` туда и обратно даёт исходное для каждого поля списка; одинаковые id Project-ов двух Machine не смешиваются.
- [ ] Contract test: не уходят Project `localOnly`, пункт без Project-а, сырой id пункта и `revision`; секрет приходит placeholder-ом.
- [ ] Contract test: третья Machine с Full access получает отказ на каждом канале; Machine пары не стоит в списке `linked` второй раз.
- [ ] `link-access.test.ts`: `items` и `itemsChanged` — `read`, `mark` — `write`, поимённо; `assistant.*` остались `local`.
- [ ] `pnpm lint`, `pnpm typecheck`, `pnpm test` — exit 0.
- [ ] `ci-ok` зелёный на head PR.
