# 484 — Autopilot и Session-ы: шесть мелких неправд после сна, main-red, Update и передачи Session

Type: task
Status: done 2026-12-26T12:12Z
PR: #3504
Branch: worfy-polish/484
Blocked by: None — can start immediately
Source: остатки прежних review и scan-ов, перечитаны в коде 2026-12-26 на `d6e58642a`

Кто: агент. Глубина review — `medium`.

## Что происходит и что делаем

Каждый пункт начинается с красного test-а. Пункт, который не подтвердился, не чинится: «Итог» говорит, чем это доказано.

1. **Сон компьютера считается работой.** `settleTimer` и время `wait.grace` в `src/main/autopilot/run.ts` — обычные таймеры: после сна Wave, которая завершала тикеты, сразу считается незаконченной. Ticket 425 уже вычитает сон из `tasksTimer`; здесь то же правило и та же функция.
2. **`main-red` теряет застрявшие тикеты.** `continueTickets` там же: main красный, Run останавливается, а Ticket-ы, которые продолжение должно было взять, в `run-stopped` не названы, и следующий Run их не берёт. Ticket 444 записал это как остаток.
3. **Строка «Continuation …» называет закрытый Ticket.** Wave ждала окна или бюджета, за это время Ticket закрыли. Сам список Wave верный, строка — нет.
4. **`wave-brief` после Update-а идёт без аккаунта Project-а.** `brief` в `src/main/agent/app-orchestrators.ts` и `waveBriefOf` в `src/main/update/wave-boundary.ts`: `gh` внутри скрипта берёт активный аккаунт. Когда он не видит репозиторий, Orchestrator читает «gh exit N» вместо своих PR. Окружение то же, что у других вызовов `gh` этого Project-а (`accountForGh`, `GH_TOKEN`). Непрочитанный Profile не останавливает «continue»: brief идёт как сейчас. Token не попадает ни в log, ни в текст.
5. **Сообщение в минуту передачи Session.** `giveBack` в `src/main/schedules/run.ts`: очередь пуста, агент отвечает медленно, человек пишет. Сообщение уходит в процесс, который ещё unattended, и на запросы разрешения отвечают правила run-а, а не человек. Сообщение ждёт конца передачи, как ждёт уже стоявшая очередь.
6. **Stop, пока процесс запускается, ничего не говорит.** `stopNow` в `src/main/agent/session.ts` без `handle`: в чате нет строки о прерванном ходе. Строка та же, что при обычном Interrupt, один раз.
7. **Чат при снятии паузы неправ, когда Wave забрал новый Update.** `staysWithPerson` в `src/main/agent/continuity.ts`: человек убрал сообщение во время паузы, более новый Update взял Wave в своё ожидание, а чат говорит «does not go by itself», хотя перезапуск в этот Update её продолжит.

## Готово, когда

- [ ] Test на каждый подтверждённый пункт, красный без исправления; пункты 5 и 6 на обоих Vendor-ах, где это возможно.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs --repeats 9` on the 9 changed test files exit 0; 25 of the tests were red before the change · mac - · 3ff69431cec290bbb0d69f0ab7e3ec201928ebd3
  - evidence: test-run pass · after the review: `node scripts/vitest-electron.mjs --repeats 9` on the 9 changed test files exit 0; 7 new tests were red first · mac - · f442555b6a404348585046cfbb8e3b193fac7035
  - evidence: review pass · PR #3503 · - - · 622d2894440e9881b1b9c5271d62df4e7cb3e782
- [ ] Прежние test-ы Autopilot, Schedules, Session, очередей и Update зелёные; страницы `docs/features/` говорят то же, что код.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs` on 185 test files of the touched modules and their callers exit 0, `node scripts/check-feature-docs.mjs` exit 0 · mac - · 3ff69431cec290bbb0d69f0ab7e3ec201928ebd3
  - evidence: test-run pass · after the review: `node scripts/vitest-electron.mjs` on 190 test files exit 0, `node scripts/check-feature-docs.mjs` exit 0 · mac - · f442555b6a404348585046cfbb8e3b193fac7035
  - evidence: review pass · PR #3503 · - - · 622d2894440e9881b1b9c5271d62df4e7cb3e782
- [ ] CI PR-а зелёный.
  - evidence: review pass · PR #3503 · - - · 622d2894440e9881b1b9c5271d62df4e7cb3e782

## Где в коде

- `src/main/autopilot/run.ts` — 1, 2, 3
- `src/main/agent/app-orchestrators.ts`, `src/main/update/wave-boundary.ts` — 4
- `src/main/schedules/run.ts`, `src/main/agent/session.ts` — 5, 6
- `src/main/agent/continuity.ts` — 7

## Чего не делаем

Masking, окна (485), Harness и Link (486). Русские страницы.

## Итог

Подтвердились и исправлены все семь пунктов, по одному commit-у на пункт.

1. **Сон не входит в ожидание.** `awakeLimit` (`src/main/autopilot/run.ts:4369`) вычитает сон, как ticket 425 делал для `tasksTimer`. Теперь по ней идут и `tasksTimer`, и `settleTimer`, и `wait.grace`.
2. **`main-red` называет застрявшие Ticket-ы.** `continueTickets` запоминает продолжение до чтения main, а `main-red` вошёл в остановки, чьи Ticket-ы берёт следующий Run (`src/shared/autopilot/checkpoint.ts:69`).
   Test ticket-а 444, который ждал, что `main-red` никого не называет, теперь ждёт Ticket `01`: ticket 444 записал это как остаток.
3. **Строка «Continuation …» без закрытого Ticket-а.** После ожидания цикл отдаёт список, который Wave берёт на самом деле, и номер попытки по нему (`src/shared/autopilot/cycle.ts:520`).
4. **`wave-brief` идёт аккаунтом Project-а.** `briefAccount` (`src/main/agent/app-orchestrators.ts:781`) даёт скрипту `GH_TOKEN`. Profile не прочитан или у `gh` нет такого login-а — brief идёт как раньше, причина в log, token-а нет ни в log, ни в тексте.
   `waveBriefOf` не менялась: окружение она получает готовым.
5. **Сообщение ждёт конца передачи Session.** Пока агент отвечает, Session ничего не отдаёт процессу (`startHandOver`, `src/main/agent/session.ts:755`). Агент ответил — сообщение уходит само, один раз; отказал или не ответил за 60 с — ждёт «Send queued», как очередь, которая стояла раньше.
   Так же ждёт и «Send queued», нажатый в эту минуту. Сообщение, написанное после Interrupt, идёт мимо удержанных Interrupt-ом, как в обычной Session.
6. **Stop до старта агента виден в чате.** Та же строка, что при Interrupt, один раз (`src/main/agent/session.ts:905`).
7. **Чат молчит о Wave, которую взял следующий Update.** `staysWithPerson` (`src/main/agent/continuity.ts:994`) при снятии паузы проверяет, ждёт ли Update перезапуска вместе с этой Wave. Пройдены оба конца: перезапуск в новый Update и его неудача; «continue» уходит один раз.

Test-ы `schedule-run-outcome.test.ts` о передаче Session стояли на поддельной Session, которая повторяла устройство очереди. Теперь они на настоящей. Один из них (сообщение написано и удержано в эту минуту) переехал в `schedule-run-handover.test.ts`, с настоящим Interrupt.

**После review:**

- Удержанное до передачи сообщение убрали из очереди, а новые сообщения всё равно оставались «Held»: одно не уходило совсем, из двух уходило только второе. Теперь пустая очередь снова ничего не держит (`src/main/agent/session.ts:609`).
  Тот же исход, если сообщение убрали после первого нового. Правки сообщения в очереди и «Send now» в worfy нет, а «Send queued» это условие уже снимал.
- Агент умер или Session остановили (`halt`), пока идёт передача: очередь остаётся удержанной, а не уходит сама (`holdQueue`, `src/main/agent/session.ts:770`).
- Update, который взял Wave, прождал свои 3 часа без перезапуска: «continue» уже никто не принесёт, поэтому чат при снятии паузы говорит, что Epic сам не пойдёт (`boundaryWaits` в `src/main/update/wave-boundary.ts`).
- Добавлены test-ы: номер попытки двух Ticket-ов с разными попытками, корень Project-а, для которого читают Profile, и снятие таймера, который ищет сон.

**Осталось:**

- Run ждёт фоновые задачи, и человек пишет: это сообщение и начинает передачу, поэтому уходит в процесс run-а сразу. Чтобы и оно ждало, Session должна знать о передаче заранее, а это новый механизм.
- Красный main в момент, когда Ticket пора отложить, по-прежнему никого не называет: такой Ticket ждёт человека.

Проверено:

- До исправления красные 25 новых или изменённых test-ов: пункты 1–4 по три, пункт 5 — девять, пункты 6 и 7 — по два. Пункты 5 и 6 проверены на Claude Code и Codex.
- 20 mutant-ов: 19 красные. Для одного из них (снятие ожидания после сна) добавлен test. Выжил один: `redactSecrets` в `briefAccount`, потому что текст ошибки Profile уже очищен раньше, в `accountUnreadReason`.
- `node scripts/vitest-electron.mjs` на 185 test-файлах затронутых модулей и тех, кто их вызывает: exit 0. Девять изменённых test-файлов с `--repeats 9`: exit 0.
- После review: 7 новых test-ов красные до исправления, 9 mutant-ов красные; 190 test-файлов, повторы, typecheck и остальные проверки прошли снова: exit 0.
- `pnpm typecheck`, eslint изменённых файлов, `check-feature-docs`, `check-personal`: exit 0.

Не проверено: настоящий сон компьютера, окно приложения, e2e, настоящие Claude Code, Codex и `gh`, Windows и Linux (их проверит CI). Весь набор test-ов и gate fast по брифу не запускались.
