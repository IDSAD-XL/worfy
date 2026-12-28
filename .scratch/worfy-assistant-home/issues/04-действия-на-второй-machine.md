# 04: Assistant действует в Project-ах второй Machine

Type: task
Status: done 2026-12-28T07:15Z
PR: #3589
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

- [x] Contract test: Full access — действие выполнено на второй Machine один раз, текст написал её main, строка Journal у неё.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/contract/assistant-home-acts.test.ts --repeats 9` exit 0 · mac - · 0ceccc9875692e90eb9b12f76abc5c6bdb023674
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/contract/assistant-home-acts.test.ts --repeats 9` exit 0 · mac - · c30ffbce3c98a8587f1f614be3998241d97e65f0
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/contract/assistant-home-acts.test.ts --repeats 9` exit 0 · mac - · fcedf17662b05d3191b589ff55df82572e22797b
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/contract/assistant-home-acts.test.ts --repeats 9` exit 0 · mac - · 24b5e0bf99b11c3da35ab293dcadb979b13930bd
  - evidence: review pass · PR #3560 · - - · 7e6258360c19cfde203882105805b4e21e7c3f9d
- [x] Contract test: Read only, Off, меньшая `version` и третья Machine — отказ в main второй Machine; в Session ничего не ушло.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/contract/assistant-home-acts.test.ts --repeats 9` exit 0 · mac - · 0ceccc9875692e90eb9b12f76abc5c6bdb023674
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/contract/assistant-home-acts.test.ts --repeats 9` exit 0 · mac - · c30ffbce3c98a8587f1f614be3998241d97e65f0
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/contract/assistant-home-acts.test.ts --repeats 9` exit 0 · mac - · fcedf17662b05d3191b589ff55df82572e22797b
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/contract/assistant-home-acts.test.ts --repeats 9` exit 0 · mac - · 24b5e0bf99b11c3da35ab293dcadb979b13930bd
  - evidence: review pass · PR #3560 · - - · 7e6258360c19cfde203882105805b4e21e7c3f9d
- [x] Contract test: связи с `home` нет — Session второй Machine после сброса лимита продолжена один раз; escalation разбудила модель после соединения один раз.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/contract/assistant-home-acts.test.ts test/contract/assistant-home-serve-app.test.ts --repeats 9` exit 0 · mac - · 0ceccc9875692e90eb9b12f76abc5c6bdb023674
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/contract/assistant-home-acts.test.ts test/contract/assistant-home-serve-app.test.ts --repeats 9` exit 0 · mac - · c30ffbce3c98a8587f1f614be3998241d97e65f0
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/contract/assistant-home-acts.test.ts test/contract/assistant-home-serve-app.test.ts --repeats 9` exit 0 · mac - · fcedf17662b05d3191b589ff55df82572e22797b
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/contract/assistant-home-acts.test.ts test/contract/assistant-home-serve-app.test.ts --repeats 9` exit 0 · mac - · 24b5e0bf99b11c3da35ab293dcadb979b13930bd
  - evidence: review pass · PR #3560 · - - · 7e6258360c19cfde203882105805b4e21e7c3f9d
- [x] Contract test: доступ снижен до Read only — проход остановлен без перезапуска; вернули Full access — снова идёт.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/contract/assistant-home-acts.test.ts --repeats 9` exit 0 · mac - · 0ceccc9875692e90eb9b12f76abc5c6bdb023674
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/contract/assistant-home-acts.test.ts --repeats 9` exit 0 · mac - · c30ffbce3c98a8587f1f614be3998241d97e65f0
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/contract/assistant-home-acts.test.ts --repeats 9` exit 0 · mac - · fcedf17662b05d3191b589ff55df82572e22797b
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/contract/assistant-home-acts.test.ts --repeats 9` exit 0 · mac - · 24b5e0bf99b11c3da35ab293dcadb979b13930bd
  - evidence: review pass · PR #3560 · - - · 7e6258360c19cfde203882105805b4e21e7c3f9d
- [x] Contract test: режим `ask` сам не выполняется; лишнее поле в `act` отклонено схемой; седьмое пробуждение за сутки отклонено.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/contract/assistant-home-acts.test.ts --repeats 9` exit 0 · mac - · 0ceccc9875692e90eb9b12f76abc5c6bdb023674
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/contract/assistant-home-acts.test.ts --repeats 9` exit 0 · mac - · c30ffbce3c98a8587f1f614be3998241d97e65f0
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/contract/assistant-home-acts.test.ts --repeats 9` exit 0 · mac - · fcedf17662b05d3191b589ff55df82572e22797b
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/contract/assistant-home-acts.test.ts --repeats 9` exit 0 · mac - · 24b5e0bf99b11c3da35ab293dcadb979b13930bd
  - evidence: review pass · PR #3560 · - - · 7e6258360c19cfde203882105805b4e21e7c3f9d
- [x] Contract test: `serve` изменил Duties второй Machine сразу, её proposals и commitments прежние; переезд на неё начал Assistant с закрытым списком.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/contract/assistant-home-acts.test.ts test/unit/assistant-closed-list-app.test.ts --repeats 9` exit 0 · mac - · 0ceccc9875692e90eb9b12f76abc5c6bdb023674
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/contract/assistant-home-acts.test.ts test/unit/assistant-closed-list-app.test.ts --repeats 9` exit 0 · mac - · c30ffbce3c98a8587f1f614be3998241d97e65f0
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/contract/assistant-home-acts.test.ts test/unit/assistant-closed-list-app.test.ts --repeats 9` exit 0 · mac - · fcedf17662b05d3191b589ff55df82572e22797b
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/contract/assistant-home-acts.test.ts test/unit/assistant-closed-list-app.test.ts --repeats 9` exit 0 · mac - · 24b5e0bf99b11c3da35ab293dcadb979b13930bd
  - evidence: review pass · PR #3560 · - - · 7e6258360c19cfde203882105805b4e21e7c3f9d
- [x] Contract test `worfy-app`: `action_run` и `proposal_create` с Prepare проходят для Project-а второй Machine при Full access и отклонены при Read only;
      Autopilot и Schedule отклонены с причиной.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/contract/assistant-two-machines.test.ts test/contract/assistant-home-serve-app.test.ts --repeats 9` exit 0 · mac - · 0ceccc9875692e90eb9b12f76abc5c6bdb023674
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/contract/assistant-two-machines.test.ts test/contract/assistant-home-serve-app.test.ts --repeats 9` exit 0 · mac - · c30ffbce3c98a8587f1f614be3998241d97e65f0
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/contract/assistant-two-machines.test.ts test/contract/assistant-home-serve-app.test.ts --repeats 9` exit 0 · mac - · fcedf17662b05d3191b589ff55df82572e22797b
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/contract/assistant-two-machines.test.ts test/contract/assistant-home-serve-app.test.ts --repeats 9` exit 0 · mac - · 24b5e0bf99b11c3da35ab293dcadb979b13930bd
  - evidence: review pass · PR #3560 · - - · 7e6258360c19cfde203882105805b4e21e7c3f9d
- [x] Тексты для модели не говорят больше, что Project-ы другой Machine всегда только для чтения; test на этот текст есть.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/contract/assistant-two-machines.test.ts --repeats 9` exit 0 · mac - · 0ceccc9875692e90eb9b12f76abc5c6bdb023674
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/contract/assistant-two-machines.test.ts --repeats 9` exit 0 · mac - · c30ffbce3c98a8587f1f614be3998241d97e65f0
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/contract/assistant-two-machines.test.ts --repeats 9` exit 0 · mac - · fcedf17662b05d3191b589ff55df82572e22797b
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/contract/assistant-two-machines.test.ts --repeats 9` exit 0 · mac - · 24b5e0bf99b11c3da35ab293dcadb979b13930bd
  - evidence: review pass · PR #3560 · - - · 7e6258360c19cfde203882105805b4e21e7c3f9d
- [x] `link-access.test.ts`: `serve` и `act` — `write`, поимённо.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/unit/link-access.test.ts --repeats 9` exit 0 · mac - · 0ceccc9875692e90eb9b12f76abc5c6bdb023674
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/unit/link-access.test.ts --repeats 9` exit 0 · mac - · c30ffbce3c98a8587f1f614be3998241d97e65f0
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/unit/link-access.test.ts --repeats 9` exit 0 · mac - · fcedf17662b05d3191b589ff55df82572e22797b
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/unit/link-access.test.ts --repeats 9` exit 0 · mac - · 24b5e0bf99b11c3da35ab293dcadb979b13930bd
  - evidence: review pass · PR #3560 · - - · 7e6258360c19cfde203882105805b4e21e7c3f9d
- [ ] `pnpm lint`, `pnpm typecheck`, `pnpm test` — exit 0.
- [ ] `ci-ok` зелёный на head PR.

## Итог

На паре, которую создал test, Assistant на Machine `home` будит Orchestrator-а и продолжает Session на второй Machine, если та дала Full access. Session-ы
второй Machine продолжаются после сброса лимита и без связи с `home`. Для человека ничего не меняется: пару создаёт Ticket 05. Код — `src/main/assistant/home/`
(`serve.ts` — правила, `serve-app.ts` — связь с приложением) и `src/main/ipc/assistant-home-acts.ts`.

**Решено по ходу**

- Main второй Machine проверяет сам, на каждом вызове и до закрытого списка: звонит ли Machine пары, та же ли `version`, стоит ли Full access и включён ли
  Assistant. Адаптер связи отказывает раньше, но эти проверки на него не полагаются.
- Большая `version` — тоже отказ: вторая шлёт свою запись, `home` отвечает новой.
- Id переводит принимающая сторона: сырые id пунктов есть только у неё. `home` отдаёт счётчики лишь пунктов второй Machine, а у правил памяти о своих пунктах
  стирает `from`: id пункта может содержать текст источника.
- Duty, ограниченная только Project-ами `home`, на второй Machine не действует нигде. Без этого пустая область читалась бы там как All Projects.
- Schedule уходит всеми полями: пропущенное поле оставило бы на второй Machine её прежнее значение.
- Новый файл `assistant/served.json` называет `home`, чьи настройки приняты. По нему закрытый список идёт и после перезапуска без связи. Файл удаляется, когда
  пара кончилась или Assistant работает здесь.
- Закрытый список один: свой Assistant занимает место списка для пары, в каком бы порядке ни пришли события.
- `act` отвечает digest-ом пункта, без текста пункта: закрытый Masking текст приходит снимком. Ответ потерян — модели сказано, что действие могло пройти.
- `serve` повторяется через 60 с после неудачи; вызов всегда один, и после него уходит последнее состояние.

**После review (PR #3560)**

- Assistant выключили и включили снова: `serve` уходил раньше записи о паре, вторая Machine его отклоняла и до минуты работала по прежним Duties. Теперь
  `HomeAgreement.agreed()` знает, какую запись вторая уже держит: она отвечает каждой взятой записью. `serve` ждёт этого ответа и уходит сразу после него.
- `served.json` хранит и `version` записи. Закрытый список идёт, только когда она равна `version` записи о паре, и после перезапуска тоже.
- `item_close` на пункте второй Machine закрывает его там через `AttentionCore.close`: `closed` с причиной. Новое событие открывает пункт снова, отказом
  человека это не считается. У `assistantHome.mark` появились `closed` и `why`; вторая сама отказывает для пункта, причину которого worfy проверяет без модели.
- Ключи учтённых строк `escalated` накапливаются и удаляются через 14 дней: Project, который был только местным, не будит модель старыми строками.
- Новая пара по той же связи получает Duties заново. worfy, который канала не знает, спрашивается только по новой связи, а не каждую минуту.
- В паре слышна только вторая Machine этой пары. Пока своей записи нет, хранится последнее слово: вторая может записать новую пару первой. Test-ы создают две
  пары подряд. Повтор той же записи слушателей не зовёт: иначе отклонённый `serve` уходил бы снова, не дожидаясь 60 с.
- `closed` вторая принимает, только пока Assistant включён, работает на `home` и имеет Full access (`servesPair()`). Snooze и Dismiss человека идут и без этого.
- worfy, который знает `mark`, но не `closed`, отвечает «invalid input»; модель получает «Update worfy on» и имя Machine.
- Test связи после обрыва падал через раз: связь рвалась, пока ответ на `serve` шёл на `home`. Теперь он ждёт ответ и обрыв на обеих сторонах.

**Разошлось с текстом Ticket-а**

- В `partner-items.json` хранится не время последней учтённой строки, а ключи учтённых строк `escalated`: часы второй Machine могут пойти назад. Строки первого
  снимка пары и файла прежней версии считаются учтёнными.
- `itemsChanged` приходит теперь и на новую строку Journal (`src/main/ipc/assistant-home.ts`): иначе escalation ждала бы другого изменения.
- Схемы памяти Duties переехали в `src/shared/assistant/duty-memory.ts`: их читает контракт канала. Исходного кода вышло вдвое больше, чем 400 строк.
- `item_close` на пункте второй Machine — не отметка Ticket-а 02 как есть, а новое её состояние `closed` с причиной.

**Для следующих Ticket-ов**

- 03, 05: Settings на второй Machine показывают Duties `home`, а в области стоят id чужих Project-ов.
- 05: после конца пары на второй Machine остаются Duties `home`, пока нет `before-pair/`; область из одних Project-ов `home` тогда читается как All Projects.
- 05: `join` должен записать новую пару через `keep()` в `agreement.ts` и потом позвать `settle()`. Покрыты оба порядка записей. Вторая пишет первой, как в
  Ticket-е 05: её слово ждёт записи `home`, и `serve` уходит сразу. `home` пишет первой: `serve` ждёт слова второй. Слово прежней пары с другой `version`
  стирается. С той же `version` его не отличить: `serve` может уйти раньше записи, получить отказ и повториться через 60 с.
- 05: при переезде и при снижении доступа список теряет известные ему ожидания лимита, как при перезапуске worfy.
- 06: чтение workflow, PR, Run-ов и Schedule Project-а второй Machine пока отклоняется, причина названа.
- Без связи вторая Machine работает по последним принятым настройкам: режим, сниженный на `home`, или выключенный там Assistant дойдут после соединения.
- ADR-0005 всё ещё говорит о `partner-items.json` «файла ещё нет».

**Какой mutant что показал.** В первом раунде 42, красные все. Два сначала выжили. К M18 (один список за раз) дописан test. M14 в первом виде ничего не менял:
proposals и commitments хранит сам store; mutant перенесён в store и красный. После первого review 26: 25 красные (один — после дописанного
test-а), один выжил — `heard` в конце пары. После второго 10, красные все, и тот, что выжил, тоже; после третьего 6, красные все. Список говорит только о названных условиях.

| Пункт | Mutant | Красный test |
|---|---|---|
| 1 | в ответ попал текст пункта; действие записано за `main`; `worfy-app` зовёт свой список вместо чужого | `assistant-home-acts.test.ts`, «is done on the Machine of the Project, once…»; `assistant-two-machines.test.ts` |
| 2 | нет проверки пары, `version`, своей записи в ответ, Full access; взят Project `localOnly` | `assistant-home-acts.test.ts`, «main of the Machine that acts refuses…» и «reaches no item of a Project that stays…» |
| 3 | `served.json` не читается; учтённые строки не хранятся; первый снимок считается новым; escalation не доходит до планировщика; нет события на строку Journal | там же, «without the home…», «what it did not help with…», «while they are connected…»; `assistant-home-serve-app.test.ts` |
| 4 | доступ не спрошен; его изменение не замечено | там же, «stops when the access is lowered…» |
| 5 | лишнее поле проходит; не тот, кто действует | там же, «takes no field but its own…», «does not run in the mode `ask`…» |
| 6 | `replace()` не зовёт слушателей, не меняет память, стирает proposals; Schedule не принят; область Duty; два списка сразу; старый stop гасит новый список | там же, «the duties of the home», «the Assistant moves…»; `assistant-closed-list-app.test.ts` |
| 6, отправка | без Full access; без новой связи; без изменения Duties или настроек; два вызова сразу | `assistant-home-serve-app.test.ts`, `assistant-home-serve.test.ts` |
| 7 | Full access не проверен; Autopilot, Prepare, Schedule не различают Machine; связь частей в приложении; потерянный ответ принят за отказ | `assistant-two-machines.test.ts`, `assistant-home-serve-app.test.ts`, `assistant-home-serve.test.ts` |
| 8 | прежний текст в правилах и в инструкции | `assistant-two-machines.test.ts`, «what the model is told…» |
| 9 | `act` помечен `read` | `link-access.test.ts` |
| Review, запись | `serve` не ждёт ответа второй Machine; ответ никого не зовёт; список не смотрит на `version` или на `home` | `assistant-home-serve-link.test.ts` (две настоящие службы связи), `assistant-home-acts.test.ts`, «turned off and on again…» |
| Review, `agreed()` | не сравнивает `version`; берёт старую запись или запись пары с третьей Machine | `assistant-home.test.ts`, «knows that the other Machine holds…» |
| Review, `item_close` | `dismissed` или `closed` без причины; источник не проверен; причина при другом состоянии | `assistant-home-acts.test.ts`, «an item the Assistant read is done»; `assistant-two-machines.test.ts` |
| Review 2 | `heard` не стирается между парами; берётся от Machine не этой пары; повтор записи зовёт слушателей | `assistant-home.test.ts`, «hears the other Machine anew…», «knows that the other Machine holds…» |
| Review 2, `closed` | `servesPair()` не спрошен; спрошен и для отметок человека; сырой ответ старого worfy | `assistant-home-acts.test.ts`, «is not closed for the pair while…»; `assistant-partner-items.test.ts` |
| Review 3 | слово без своей записи не хранится; новая пара стирает и его; старое слово не уступает новому; `null` после слова не учтён | `assistant-home.test.ts`, «the other Machine writes the record of a new pair first…»; `assistant-home-serve-link.test.ts`, «a new pair over the same connection…» |
| Review, остальное | ключи берутся только из снимка или не удаляются; новая пара; старый worfy; `from` правила | `assistant-home-serve.test.ts` |

**Не проверено**

- Полный `pnpm test`, gate fast и e2e не запускались: их запускает CI. Windows не запускалась. `assistant-session-claude.test.ts` не запускался: он открывает
  настоящую Session. Настоящие два компьютера не соединялись: в test-ах связь настоящая или настоящий адаптер каналов, но в одном процессе.
