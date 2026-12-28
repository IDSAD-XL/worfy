# 528: Limits после досрочного сброса и extra usage не останавливают Schedules, часы вперёд тоже

Type: task
Status: open
Blocked by: None — can start immediately
Source: поиск ошибок 2026-12-28, область «sched», head `17d054100`

Кто: агент. Глубина review — `high`: Limits решают, работает ли что-нибудь без человека. Номера строк — по этому head.

## Что получает человек

Limits сбросили раньше срока или тариф подняли — Schedules, Autopilot и Assistant идут сразу. Запуск, который доработал на extra usage, заканчивается как Done. Часы, которые неделю
стояли вперёд, не отключают Schedule.

## Что делаем

1. **[med] Старый `rejected` переживает новую долю** (`src/shared/agent/limits.ts:167`, `:197`, `:332-336`): читать `status` окна из `unifiedWindows`; известная новая доля меньше 1 снимает `rejected` этого окна.
   Всё, что спрашивает Limits, получает один ответ: `src/main/schedules/limits.ts:52`, `src/main/agent/limits-gate.ts:44`, ожидание Autopilot и Auto-continue. Событие без доли по-прежнему не снимает отказ.
2. **[med] Успешный run на extra usage — «Needs you»** (`src/shared/vendors/claude/events.ts:418-429`, `src/main/schedules/run.ts:623-624`): отказ Limits — причина, только если ход кончился ошибкой. Та же проверка, что в
   `src/main/autopilot/limits-wait.ts:12-16`, одна на всех. Форма событий — из типов SDK, это записать.
3. **[med] Часы ушли вперёд и вернулись** (`src/main/schedules/scheduler.ts`, `dealWith` → `markHandled`; `src/main/schedules/store.ts:240`): `handledUntil` в будущем возвращается к текущему времени, даты не запускаются дважды. То же место
   искать у других отметок времени на диске (Assistant, Habits, ожидание Limits).
4. **Подозрение:** Remove from queue во время Wave нельзя отменить до её конца (`src/shared/ipc/autopilot.ts`, `queueAction`; `src/main/autopilot/run.ts:2043`): только описать в «Итог», что понадобилось бы.

## Готово, когда

- [ ] Пункт 1: test на досрочный сброс с тем же временем сброса, на подъём тарифа, на событие без доли и на поздний старый ответ; красный без исправления.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/unit/limits.test.ts test/unit/limits-usage.test.ts test/unit/schedule-limits.test.ts test/unit/limits-wait-still-refused.test.ts` exit 0 · mac - · 386b3dd27803be6e0eb9ff324afa38d9675ba5dc
- [ ] Пункт 2: test на `rejected` с успешным концом хода и на `rejected` с ошибкой.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/unit/schedule-run-outcome.test.ts` exit 0 · mac - · 386b3dd27803be6e0eb9ff324afa38d9675ba5dc
- [ ] Пункт 3: test на часы вперёд и назад, на переход часового пояса; ни одна дата не запущена дважды.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/unit/schedule-scheduler.test.ts test/unit/assistant-usage-ledger.test.ts` exit 0 · mac - · 386b3dd27803be6e0eb9ff324afa38d9675ba5dc
- [ ] CI PR-а зелёный.

## Где в коде

- `src/shared/agent/limits.ts`, `src/shared/vendors/claude/events.ts`, `src/main/schedules/`

## Итог

Отказ Limits снимается, как только Limits сбросили раньше срока или подняли тариф. Запуск, доработавший на extra usage, заканчивается как Done. Часы, которые стояли вперёд и вернулись, не останавливают Schedule.

### 1. Что снимает отказ окна

- **Снимают:** доля меньше 1 из события SDK или из ответа usage request; статус `allowed` или `allowed_warning` этого окна в `unifiedWindows`; время сброса больше чем на час позже прежнего (новое окно); конец самого отказа (его сброс, а без времени сброса — час). Незнакомое слово вместо статуса, событие без доли и новости другого окна не снимают ничего.
- **Status line отказ не снимает**, хотя Ticket говорит «известная новая доля». Терминал перерисовывает числа своего последнего ответа, а он может быть старше отказа. Взамен usage request спрашивает об отказанном окне каждые 30 минут, какими бы свежими ни были остальные источники. Цена: если работают одни терминалы, о раннем сбросе worfy узнаёт не сразу, а в пределах 30 минут.
- **Поздний старый ответ:** ответ usage request помечен временем вопроса, а не ответа, поэтому отказ, пришедший между ними, новее его.
- **Ожидания, которые уже идут** (Autopilot, Auto-continue, Sessions на Canvas), кончаются в пределах минуты после такой новости. Условия: окно было отказано, когда ожидание началось; пришли данные новее; ни одно окно сейчас не отказывает.

### 2. Extra usage

- Проверка вынесена из `LimitsWait.hitOf` в `src/main/agent/limits-refusal.ts` (`refusalOf`), её спрашивают Autopilot, Auto-continue, ожидания Sessions и запуск Schedule. Отказ есть, только если ход кончился ошибкой.
- «the Limits ran out» теперь приходит в конце хода, а не в момент `rejected`.
- **Форма событий** — из типов SDK 0.3.354, `SDKRateLimitInfo`: `status`, `resetsAt`, `rateLimitType`, `utilization`, `overageStatus`, `isUsingOverage`, `overageInUse`. `unifiedWindows` в типах нет, его `status` виден в записи `test/fixtures/sdk-messages/init.jsonl`. `isUsingOverage` не читается: решает ошибка хода, как в Autopilot. Живого события с extra usage никто не видел.
- Новый запуск по-прежнему не начинается, пока окно отказано, даже с extra usage: оно стоит денег.

### 3. Часы

- `handledUntil` из будущего возвращается к последнему взгляду планировщика до поправки, не раньше чем на час назад: дата между поправкой и взглядом не теряется. После старта worfy и после сна момент поправки неизвестен, и отметка возвращается к текущему времени.
- Дата, у которой есть запуск в History или которая ждёт очереди, второго не получает. Дата, которая по чужим часам была только Skipped или Missed, в своё время запускается.
- **Предел:** History хранит 50 строк. Schedule, который по спешащим часам запустился больше 50 раз, может повторить самые старые из этих дат.
- **То же место в других отметках времени, исправлено:** `limits.json` (данные из будущего не пускали новые), 2 часа идущего запуска, счёт трёх ошибок подряд после Resume, дневной счёт автоматических wake-ов Assistant-а и запросов Summary.
- **Проверено, исправлять нечего:** у Habits на диске только `createdAt`; проверки источников Assistant-а часы назад уже учитывают.
- **Названо, не исправлено:** `src/main/autopilot/turn-retry.ts` (файл Ticket-а 517) ждёт по часам и после поправки ждал бы долго; недельные окна одной модели (`seven_day_opus`) usage request не приносит, их ранний сброс виден только из события SDK; ожидание на Codex раньше срока не кончается.

### 4. Remove from queue во время Wave (только описание)

Подозрение верно. Epic, который уйдёт после Wave, лежит в `run.edits.remove`. `queueAction` отвечает для него `null`, и пункта в меню нет. Если бы он был, `edit` в `src/main/autopilot/run.ts` ответил бы на `add` «уже в очереди», потому что Epic ещё в `run.queue`. Понадобилось бы:

1. В `edit`: `add` для Epic-а из `run.edits.remove` вычёркивает его оттуда, до проверок `queued` и `full`; Epic остаётся на своём месте. Остальное уже есть: `journalEdits` пишет, что ждёт, и после restart-а worfy отмена не теряется.
2. В `queueAction`: третий ответ, например `keep`, вместо `null`.
3. В меню «⋯» Epic-а — пункт для этого ответа, рядом с пометкой, что Epic уйдёт после Wave.
4. Test-ы: отмена во время Wave, отмена после restart-а, отмена при полной очереди, отмена и новое Remove подряд.

### Проверено

Test-файлы, где назван изменённый модуль, и правила repository; проверка типов; весь lint. 40 своих mutant-ов: 36 красные сразу, для трёх дописаны test-ы, четвёртый показал лишнее условие, и оно убрано. Не проверены: настоящий ранний сброс, живое событие с extra usage, e2e, окно приложения, Windows, gate целиком.
