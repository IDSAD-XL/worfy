# 535: Autopilot не зависает без своей Wave и помнит остановленные Tickets каждого Epic

Type: task
Status: done 2026-12-28T07:15Z
PR: #3589
Blocked by: None — can start immediately
Source: поиск ошибок 2026-12-28, область «run», head `17d054100`

Кто: агент. Глубина review — `high`: Autopilot без человека. Номера строк — по этому head, пути от `src/main/autopilot/`.

## Что получает человек

Сообщение Wave, убранное из очереди, не оставляет Autopilot вечно «running». Tickets после Force stop остаются за своим Epic, даже если между запусками работал другой. Ошибка в разговоре человека не будит
Autopilot раньше Start window.

## Что делаем

1. **[med] Wave убрана из очереди Orchestrator** (`run.ts:3457-3458`, `:4616`; `src/renderer/session/composer/Queue.tsx`): если Wave не началась и её сообщения нет ни в очереди, ни в ходе, run заканчивается с понятной причиной, keep-awake
   снят. То же для сообщений-продолжений run-а и для «Stop и send». Удержанная очередь по-прежнему не конец.
2. **[med] Остаток run-а хранится по Epic** (`src/shared/autopilot/checkpoint.ts:444-453`, `run.ts:1666-1672`): run B не стирает Tickets и «Unknown side effects» run-а A; отменённый старт B — тоже. B по-прежнему не получает Tickets от A. Кнопка Autopilot на A
   активна, когда есть что продолжить (`src/renderer/canvas/actions/AutopilotAction.tsx:699`). Старые журналы читаются как прежде, запись не растёт без конца.
3. **[med] Ошибка API в ходе человека во время ожидания** (`run.ts:1459`, `:4323`, `:4409`, `:2377-2408`): `retryTurn` смотрит на фазу, как `limitsHit`. Start window и ожидание бюджета остаются в силе; выход из worfy в это время даёт `run-suspended`.
4. **[low] Cancel во время проверок старта** (`run.ts:1907`): `start-cancelled`, ход человека не прерван.
5. **[low] Строка `continuing 01 (2 of 2)`** во время откладывания Ticket (`run.ts:5389-5390`).
6. **Подозрения, проверить:** «Start again…» после run-а по названным Tickets открывает весь Epic (`src/renderer/project-panel/ResumeAsk.tsx`); нечитаемые настройки Masking и конец `interrupted`; `session-closed` не называет Tickets следующему run-у.

## Готово, когда

- [ ] Пункты 1–5: test, красный без исправления, с тем же порядком событий, что у настоящего Session.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/unit/autopilot-run.test.ts test/contract/autopilot-faults-process.test.ts` exit 0 · mac - · 288c222a037b94e3860e9a1b240cd467a01290bf
  - evidence: review pass · PR #3573 · - - · 7e6258360c19cfde203882105805b4e21e7c3f9d
- [ ] Пункт 2: test на A–B–A, на отменённый B, на перезапуск worfy между ними и на журнал прежней сборки.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/contract/autopilot-epics-left.test.ts test/unit/autopilot-checkpoint.test.ts test/unit/canvas-actions.test.tsx` exit 0 · mac - · 288c222a037b94e3860e9a1b240cd467a01290bf
  - evidence: review pass · PR #3573 · - - · 7e6258360c19cfde203882105805b4e21e7c3f9d
- [ ] Каждое подозрение подтверждено и исправлено или записано в «Итог».
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/unit/autopilot-run.test.ts -t "Masking settings that do not read"` exit 0; the other two are in the result section · mac - · 288c222a037b94e3860e9a1b240cd467a01290bf
  - evidence: review pass · PR #3573 · - - · 7e6258360c19cfde203882105805b4e21e7c3f9d
- [ ] CI PR-а зелёный.

## Где в коде

- `src/main/autopilot/run.ts`, `src/shared/autopilot/checkpoint.ts`, `src/renderer/canvas/actions/AutopilotAction.tsx`

## Итог

Пункты 1–5 подтвердились и исправлены. Из трёх подозрений одно оказалось ошибкой и исправлено, два — принятое поведение.

1. **Сообщение run-а убрано из очереди.** Run узнаёт об этом по событию `queue`: своё сообщение ушло, а `prompt` в том же вызове не пришёл. Тогда run заканчивается как после
   Stop, с `user-stop` и текстом «Autopilot's message was removed from the Orchestrator's queue, so the run stopped». Ход человека не прерывается, keep-awake снимается, когда он
   закончится. Tickets в работе из Wave, которая ждала в очереди или которую продолжало убранное сообщение, достаются следующему run-у. Ticket, который за это время взял человек,
   остаётся у человека. Убранный текст Stop-а ничего не меняет: run и так закончится с этим ходом. Команды «Stop и send» в worfy нет; пункт понят как этот текст и как продолжение.
2. **Остаток по Epic.** `leftOvers` читает журналы 30 последних run-ов Project-а, как и раньше, но хранит остаток отдельно для каждого Epic: Tickets, пометки Unknown side effects и
   claims. Новых файлов нет. Run другого Epic ничего не берёт и ничего не теряет. Очередь Epics берёт остаток, когда доходит до Epic. Состояние получило необязательное поле `left`, по
   нему кнопка на A активна и после перезапуска.
   Правило Ticket-а 511 сохранено: при старте run пишет в свой журнал `ticket-status` тех Tickets другого Epic, чей claim не знает ни один журнал. Поэтому claim, который человек
   сделал во время run-а B, — его, и run A такой Ticket не возьмёт. Закрытый, заблокированный или снова открытый Ticket из остатка уходит.
3. **Ошибка API в ходе человека.** Между двумя Waves `retryTurn` ничего не делает. Ожидание и его время остаются, выход из worfy пишет `run-suspended`.
4. **Cancel во время проверок.** Stop и Force stop проверяются сразу после проверок, до Orchestrator-а, также после Start now и когда сама проверка отказала.
5. **Строка `continuing`.** Перед ходом, который откладывает Ticket, она убирается.

Подозрения:

- **«Start again…» открывает весь Epic** — так задумано: `docs/features/project-panel.md` и `autopilot.md` говорят «this Start Autopilot window over its Epic». Не менялось.
- **Настройки Masking не читаются** — подтверждено. Session сам держит очередь, а run заканчивался с `interrupted`, хотя никто не прерывал. Теперь это `send-failed` с текстом «The
  Orchestrator held its queue, so "Run wave" did not go. Its chat says why». Tickets такой Wave, как и после `interrupted` с Wave в очереди, достаются следующему run-у.
- **`session-closed` не называет Tickets** — записанное решение: дополнение к ADR-0050 от 2026-11-06 оставляет `turn-error` и `session-closed` «как раньше». Не менялось.

Что стоит знать:

- Остаток, который старше 30 последних run-ов Project-а, пропадает. Раньше его стирал уже следующий run другого Epic.
- Claim, сделанный между Force stop посреди Wave и стартом следующего run-а любого Epic, по-прежнему считается claim-ом run-а: так решил Ticket 511.
- Journal I3 (`test/autopilot-invariants.ts`) различает Tickets по номеру без Epic. Сценария с двумя Epics под этой проверкой пока нет.

Mutant-ы: 11, все красные. Один сначала выжил в test-е с настоящим Session: test смотрел раньше, чем run дочитывал очередь; test исправлен. gate fast, e2e, окно приложения, Windows,
Linked machine и Codex не запускались.
