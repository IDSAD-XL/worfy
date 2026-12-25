# 474 — «continue <epic>» не теряется молча

Type: task
Status: open
Blocked by: 462
Source: review 462 (раунды 2 и 3), 2026-12-25; пункты 1–6 показаны probe-ом reviewer-а

Кто: агент. Глубина review — `medium`.

## Что происходит и что делаем

После Update worfy сам пишет Orchestrator-у «continue <epic>». В редких случаях это сообщение не доходит, Epic стоит, а чат об этом не говорит или говорит неправду.

1. **Очередь вернулась удержанной, а ход ещё идёт.** `src/main/agent/session.ts`, отправка в удержанную очередь: «continue» ложится за чужим сообщением, ход кончается, Epic стоит до «Send queued», а чат пишет, что «continue» отправлено. То же в коротком окне, когда паузу сняли, пока Orchestrator перезапускается и ждёт выхода старого процесса (`src/main/agent/app-orchestrators.ts`, `behind`).
2. **Агент умер в ходе, конца которого ждёт Epic.** Session в `error`, а ожидание снимает только `idle` (`app-orchestrators.ts`, `lift`). Снимать его и тогда, либо сказать в чате, что Epic стоит.
3. **Обещание чата после перезапуска.** Новое сообщение человека держит Epic, worfy перезапустили, сообщение убрали: Epic не идёт, хотя чат обещал «removing it lets the Epic go on». При старте сказать в чате, что «continue» уже не уйдёт само.
4. **Второй сорванный Update.** Сообщение человека, которое уже держало Wave, после второго Update попадает в `stood`, и «continue» уходит мимо него. Не вносить в `stood` то, что уже держит Wave.
5. **Interrupt хода, конца которого ждёт Epic.** Сейчас «continue» уходит сразу после остановки. Решение: Interrupt человека держит Epic так же, как его новое сообщение, до следующего хода человека или «Send queued», и чат говорит об этом один раз.
6. **Записка пишется, пока worfy собирает `wave-brief`** (до 60 с, `src/main/agent/continuity.ts`): человек написал в это время, а «continue» всё равно уходит. Спросить очередь и ход ещё раз прямо перед отправкой.
7. **worfy упал между записью Wave и отправкой** (`continuity.ts`): «continue» потеряно. Следующий старт шлёт его один раз.
8. Фраза «that message» в `docs/features/updates.md` читается как старая записка: назвать новое сообщение прямо. Test-ы на два выживших mutant-а: `needs_permission` считается идущим ходом; `held` ставится каждому сообщению.

Границы: правила 462 (новое сообщение человека важнее Epic-а, старая записка его не держит, «continue» не уходит дважды) не меняются. ADR-0108 получает Amendment.

## Готово, когда

- [ ] Test на каждый пункт 1–7 через настоящую сборку приложения (`test/contract/app-orchestrators-pause.test.ts`), красный без исправления; пункты 1, 2, 5 на обоих Vendor-ах.
- [ ] Прежние test-ы Continuity, Update и Limits зелёные; ни в одном из случаев «continue» не уходит дважды и Epic не стоит без слова в чате.
- [ ] CI PR-а зелёный.

## Где в коде

- `src/main/agent/app-orchestrators.ts` — `behind`, `stood`, `lift`
- `src/main/agent/continuity.ts` — `oneWave`, `queueChanged`
- `src/main/agent/session.ts` — отправка в удержанную очередь
- `docs/features/updates.md`, `docs/adr/0108-work-continues-after-a-restart-of-worfy.md`
