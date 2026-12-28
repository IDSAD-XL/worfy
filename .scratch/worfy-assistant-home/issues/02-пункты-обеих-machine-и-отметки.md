# 02: Пункты обеих Machine в одном списке и отметка, которая может не пройти

Type: task
Status: done 2026-12-28T03:03Z
PR: #3554
Branch: worfy-assistant-home/02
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

- [x] Contract test: **Snooze кончился, пока связи нет.** Срок цел после нескольких `tick()`; после соединения пункт стал `new` ровно один раз, срок удалён.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/contract/assistant-home-items.test.ts test/contract/assistant-joined-app.test.ts test/contract/assistant-home-wire.test.ts --repeats 9` exit 0 · mac - · 844412e1861e466d3d13a2564b288ebda5f8879e
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/unit/assistant-partner-items.test.ts test/unit/assistant-window.test.ts test/contract/assistant-home-items.test.ts test/contract/assistant-joined-app.test.ts test/contract/assistant-home-wire.test.ts --repeats 9` exit 0 · mac - · 230bc2c54b0a5f2d3b758b325db5dc642c7ea5af
  - evidence: review pass · PR #3553 · - - · 2f1317f52257815083d5d82a1d8772d1e57e8570
- [x] Contract test: Snooze и Dismiss без связи отвечают причиной; пункт, срок и счётчики прежние.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/contract/assistant-home-items.test.ts test/contract/assistant-joined-app.test.ts test/contract/assistant-home-wire.test.ts --repeats 9` exit 0 · mac - · 844412e1861e466d3d13a2564b288ebda5f8879e
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/unit/assistant-partner-items.test.ts test/unit/assistant-window.test.ts test/contract/assistant-home-items.test.ts test/contract/assistant-joined-app.test.ts test/contract/assistant-home-wire.test.ts --repeats 9` exit 0 · mac - · 230bc2c54b0a5f2d3b758b325db5dc642c7ea5af
  - evidence: review pass · PR #3553 · - - · 2f1317f52257815083d5d82a1d8772d1e57e8570
- [x] Contract test: ответ на Snooze потерян. Отметка прошла — срок остался; не прошла — срок удалён.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/contract/assistant-home-items.test.ts test/contract/assistant-joined-app.test.ts test/contract/assistant-home-wire.test.ts --repeats 9` exit 0 · mac - · 844412e1861e466d3d13a2564b288ebda5f8879e
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/unit/assistant-partner-items.test.ts test/unit/assistant-window.test.ts test/contract/assistant-home-items.test.ts test/contract/assistant-joined-app.test.ts test/contract/assistant-home-wire.test.ts --repeats 9` exit 0 · mac - · 230bc2c54b0a5f2d3b758b325db5dc642c7ea5af
  - evidence: review pass · PR #3553 · - - · 2f1317f52257815083d5d82a1d8772d1e57e8570
- [x] Contract test: пункт `snoozed` без срока возвращается; на второй Machine пары `tick()` его не трогает.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/contract/assistant-home-items.test.ts test/contract/assistant-joined-app.test.ts test/contract/assistant-home-wire.test.ts --repeats 9` exit 0 · mac - · 844412e1861e466d3d13a2564b288ebda5f8879e
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/unit/assistant-partner-items.test.ts test/unit/assistant-window.test.ts test/contract/assistant-home-items.test.ts test/contract/assistant-joined-app.test.ts test/contract/assistant-home-wire.test.ts --repeats 9` exit 0 · mac - · 230bc2c54b0a5f2d3b758b325db5dc642c7ea5af
  - evidence: review pass · PR #3553 · - - · 2f1317f52257815083d5d82a1d8772d1e57e8570
- [x] Contract test: связь пропала и вернулась — прежние пункты модель не будят, отметки карточек целы, новый пункт будит один раз.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/contract/assistant-home-items.test.ts test/contract/assistant-joined-app.test.ts test/contract/assistant-home-wire.test.ts --repeats 9` exit 0 · mac - · 844412e1861e466d3d13a2564b288ebda5f8879e
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/unit/assistant-partner-items.test.ts test/unit/assistant-window.test.ts test/contract/assistant-home-items.test.ts test/contract/assistant-joined-app.test.ts test/contract/assistant-home-wire.test.ts --repeats 9` exit 0 · mac - · 230bc2c54b0a5f2d3b758b325db5dc642c7ea5af
  - evidence: review pass · PR #3553 · - - · 2f1317f52257815083d5d82a1d8772d1e57e8570
- [x] Unit test: `turn` туда и обратно даёт исходное для каждого поля списка; одинаковые id Project-ов двух Machine не смешиваются.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/unit/assistant-home-ids.test.ts --repeats 9` exit 0 · mac - · 844412e1861e466d3d13a2564b288ebda5f8879e
  - evidence: review pass · PR #3553 · - - · 2f1317f52257815083d5d82a1d8772d1e57e8570
- [x] Contract test: не уходят Project `localOnly`, пункт без Project-а, сырой id пункта и `revision`; секрет приходит placeholder-ом.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/contract/assistant-home-items.test.ts test/contract/assistant-joined-app.test.ts test/contract/assistant-home-wire.test.ts --repeats 9` exit 0 · mac - · 844412e1861e466d3d13a2564b288ebda5f8879e
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/unit/assistant-partner-items.test.ts test/unit/assistant-window.test.ts test/contract/assistant-home-items.test.ts test/contract/assistant-joined-app.test.ts test/contract/assistant-home-wire.test.ts --repeats 9` exit 0 · mac - · 230bc2c54b0a5f2d3b758b325db5dc642c7ea5af
  - evidence: review pass · PR #3553 · - - · 2f1317f52257815083d5d82a1d8772d1e57e8570
- [x] Contract test: третья Machine с Full access получает отказ на каждом канале; Machine пары не стоит в списке `linked` второй раз.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/contract/assistant-home-items.test.ts test/contract/assistant-joined-app.test.ts test/contract/assistant-home-wire.test.ts --repeats 9` exit 0 · mac - · 844412e1861e466d3d13a2564b288ebda5f8879e
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/unit/assistant-partner-items.test.ts test/unit/assistant-window.test.ts test/contract/assistant-home-items.test.ts test/contract/assistant-joined-app.test.ts test/contract/assistant-home-wire.test.ts --repeats 9` exit 0 · mac - · 230bc2c54b0a5f2d3b758b325db5dc642c7ea5af
  - evidence: review pass · PR #3553 · - - · 2f1317f52257815083d5d82a1d8772d1e57e8570
- [x] `link-access.test.ts`: `items` и `itemsChanged` — `read`, `mark` — `write`, поимённо; `assistant.*` остались `local`.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/unit/link-access.test.ts --repeats 9` exit 0 · mac - · 844412e1861e466d3d13a2564b288ebda5f8879e
  - evidence: review pass · PR #3553 · - - · 2f1317f52257815083d5d82a1d8772d1e57e8570
- [ ] `pnpm lint`, `pnpm typecheck`, `pnpm test` — exit 0.
- [ ] `ci-ok` зелёный на head PR.

## Итог

На паре, которую создал test, Machine Assistant-а показывает пункты обеих Machine одним списком; Snooze, Wake now и Dismiss на чужом пункте проходят или
говорят, почему нет. Без записи о паре всё как раньше: прежние test-ы Assistant-а зелёные. Код — `src/main/assistant/home/` (`ids.ts` — `turn`;
`partner-items.ts` — снимок и отметка; `joined-core.ts`, `joined-app.ts` — общий список; `caller.ts` — кто может звонить) и `src/main/ipc/assistant-home.ts`.

**Решено по ходу**

- Одно правило `away(id)`: известное о чужом пункте может быть старым — нет связи, доступ `Off`, после соединения ещё не было удачного чтения, ответ на
  отметку потерян, запись о паре не читается. Пока так, пункт приглушён, модель не будит, системного уведомления не даёт, а сроки, `delivered`, `escalated`,
  `pendingSince`, отметки карточки и уведомлений и область Duty по нему не чистятся. Поэтому переезд без снимка (Ticket 05) ничего не потеряет.
- Доступ `Off` связь не рвёт и `epoch` не меняет: снимок старел бы молча. Это нашёл test на настоящей связи, теперь `sharing` входит в `away`.
- Ответ потерян и тогда, когда связь оборвалась при вызове («is unreachable»), и когда ответ вне контракта. Решает первое чтение, **начатое** после отметки:
  начатое раньше и пришедшее позже не берётся, ни после подтверждения, ни после потери.
- Отказ возвращает прежний срок пункта, если он был, а не просто удаляет новый.
- У пункта одна отметка за раз: второй щелчок получает «Another change of this item is on its way». Пункт уже в другом состоянии — «This item changed meanwhile»,
  и список берёт настоящее.
- Срок с `unconfirmed` пишется раньше отметки и для своих пунктов: иначе правило 6 вернуло бы пункт между отметкой и записью срока.
- `tick()` молчит и тогда, когда запись о паре ещё не прочлась: неизвестно, чьи это сроки. Повтор неудачной отметки — не раньше 55 с, то есть следующим
  минутным `tick()`, а не на каждое изменение ядра.
- `assistantHome.items` собирает пункт поле за полем: новое поле ядра само на другую Machine не уйдёт. Digest-ом идут и `condition`, id сообщения источника.
- Строка Journal, обрезанная для списка, целого текста которой уже нет, уходит как «Not shown here»: на месте обреза могло остаться начало секрета.
- Правила Project-а, чьи настройки не прочлись, в ответ не входят; `home` держит прежние, и пункт не теряет Duty.
- `turn`: правило памяти остаётся без пункта (`from: ''`), карточка настроек или Schedule — с `item: null`; остальные записи о пункте, которого нет, отбрасываются.

- **После review.** Assistant уехал на вторую Machine и вернулся по той же связи: `epoch` прежний, и снимок считался свежим, хотя событий этого времени здесь никто
  не слышал. Сроки Snooze удалялись, а отданные пункты будили модель снова. Теперь с уходом Assistant-а и с концом пары всё прочитанное и все чтения в пути
  перестают считаться.
- `tick()`: Project, чьи пункты не читаются, не трогается и не мешает другим; сначала будятся пункты, потом чистится файл; ошибка не мешает остальным слушателям ядра.
- Время в ответе другой Machine ограничено тем, что вмещает `Date`: иначе запись времени для модели останавливала бы пробуждение. Такой ответ не берётся целиком.

**Разошлось с текстом Ticket-а**

- Новых файлов больше, чем названо: `joined-app.ts` (связь частей в приложении), три файла contract test-ов рядом с `assistant-two-machines.test.ts` и `test/unit/assistant-partner-items.test.ts`.
- `HomeAgreement` получил `unread()`: `record()` отвечает `null` и без пары, и пока файл не прочёлся.

**Для следующих Ticket-ов**

- 03: цель Open чужого пункта пока не открывается, а `{ kind: 'health' }` открыла бы Health этой Machine; Journal `partner`-а лежит в снимке, но в раздел не
  выведен; щелчок Snooze на второй Machine пары вернёт `home`. Причина приглушения в тексте не названа.
- 03: доступ снизили до Read only, пока срок Snooze кончался: причина стоит только в log. Показать её вместе с текстом у приглушённого пункта.
- После конца пары может остаться копия нечитаемого файла `partner-items.json.unreadable-…`; её тексты закрыты Masking.
- 04: `itemsChanged` не приходит на новую строку Journal и на правку `assistantRules`; tools `worfy-app` чужих пунктов ещё не видят.
- 05: Settings → Assistant показывает только свои Project-ы. ADR-0005 говорит о `partner-items.json` «ещё нет»: файл появился.
- Пункт с источником, которого эта сборка не знает, делает неверным весь ответ: остаётся прежний снимок, приглушённый, до обновления worfy.
- Правило, написанное после dislike чужого пункта, называет Project его id, а не именем.

**Какой mutant что показал.** В первом раунде 109: четыре сначала выжили, и к ним дописаны test-ы. Review нашёл
в чтении снимка ещё пять условий без test-а и шесть таких мест рядом; теперь test есть у каждого. Во втором раунде 25 mutant-ов этих мест и исправлений: три
сначала выжили, test-ы дополнены, красные все. Полным такой список не считается: он говорит только о названных условиях.

| Пункт | Mutant | Красный test |
|---|---|---|
| 1 | `tick()` удаляет срок вместе с отметкой; не спрашивает `away`; повтор без паузы | `assistant-home-items.test.ts`, «the end of a Snooze» |
| 2 | нет проверки связи; срок не возвращён; прежний срок потерян; Dismiss посчитан до ответа; снимок изменён до ответа | там же, «without a connection…», «a refusal puts back…» |
| 3 | потеря принята за отказ, за успех; нет `unconfirmed`; срок не подтверждается; срок пишется после отметки; взято старое чтение | там же, «the answer to a Snooze is lost…», «a read that began before…» |
| 3, связь | обрыв при вызове не считается потерей; доступ `Off` не замечен | `assistant-home-wire.test.ts`, `assistant-home-items.test.ts` |
| 4 | нет правила 6; `tick()` идёт на второй Machine | `assistant-home-items.test.ts`, `assistant-joined-app.test.ts` |
| 5 | `away` снят в `visible`, `delivered`, `escalated`, `pendingSince`, отметках карточки, уведомлениях, области Duty | `assistant-home-items.test.ts`, «a connection that breaks off…» |
| 6 | каждое поле `turn` по одному; срок с чужой `revision` не наступает; `/` после `\|` | `assistant-home-ids.test.ts` |
| 7 | `localOnly`, пункт без Project-а, сырые id, `revision`, `condition`; без Masking; каждое поле текста; обрез до Masking | `assistant-home-items.test.ts`, «what leaves the other Machine» |
| 8 | нет проверки на каждом канале; событие после конца пары; `partner` в `linked` | `assistant-home-items.test.ts`, `assistant-joined-app.test.ts` |
| Чтение | удачным сочтено неудачное чтение, чтение без связи, ответ прежней связи, ответ после конца пары; два чтения сразу; таймер после `stop()` | `assistant-partner-items.test.ts` |
| Переезд туда и обратно | снимок остался свежим; взят ответ на чтение до переезда | `assistant-partner-items.test.ts`, `assistant-home-items.test.ts` |
| `tick()` | Project, который не читается, останавливает всё или теряет срок; чистка файла раньше пробуждения | `assistant-window.test.ts` |
| 9 | `mark` помечен `read` | `link-access.test.ts` |
| Приложение | каждая связь частей в `wake/app.ts`, `session/app.ts`, `duties/app.ts`, `window/app.ts`, `joined-app.ts` | `assistant-joined-app.test.ts` |

**Не проверено**

- Полный `pnpm test`, gate fast и e2e не запускались: их запускает CI. Windows не запускалась. Настоящие два компьютера не соединялись; связь в
  `assistant-home-wire.test.ts` настоящая, но обе стороны в одном процессе. Приглушённый пункт снят в обеих темах, широко и узко, из HTML, не в приложении.
